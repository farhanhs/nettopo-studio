import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { readTextDocument } from '../app/lib/document-text-reader.ts';
import { createMappingProfile, suggestBindings } from '../app/lib/document-mapping.ts';
import { convertDocument, prepareConvertedDocument } from '../app/lib/document-converter.ts';
import { buildImportPlan, materializeImport, canonicalProjectForTransfer, projectExportToJson, projectToCsvFiles } from '../app/lib/topology-transfer.ts';

async function fixture() {
  const input = await readTextDocument(await readFile(new URL('../examples/document-import/synthetic-handover.md', import.meta.url)), 'synthetic-handover.md');
  const kinds = ['device', 'link', 'group'];
  const selections = input.tables.map((table, index) => ({ sheetOrTableId: table.id, entityKind: kinds[index], headerRow: table.rows[0].row,
    firstDataRow: table.rows[0].row + 1, bindings: suggestBindings(table.rows[0].cells.map(c => c.text), kinds[index]) }));
  const mapping = await createMappingProfile(input, selections);
  const draft = await convertDocument(input, mapping, {}, 1);
  return prepareConvertedDocument(draft);
}

test('H02 synthetic handover maps devices, explicit link and group without invented structure', async () => {
  const plan = await fixture(); assert.equal(plan.canApply, true);
  assert.equal(plan.project.devices.length, 2); assert.equal(plan.project.links.length, 1); assert.equal(plan.project.groups.length, 1);
  assert.equal(plan.project.devices[1].quantity, 5);
  assert.equal(plan.project.devices[0].groupId, plan.project.groups[0].id);
  assert.equal(plan.project.links[0].from, plan.project.devices[0].id); assert.equal(plan.project.links[0].to, plan.project.devices[1].id);
  assert.equal(plan.project.links[0].fromPort, '01'); assert.equal(plan.project.groups[0].collapsed, false);
});

test('H03 full JSON preserves all supported fields and coordinates, not unknown V2 fields', async () => {
  const original = (await fixture()).project;
  original.devices[0] = { ...original.devices[0], x: 402.5, y: 219, name: 'Edited Switch', interfaceV2: { unknown: true } };
  original.links[0] = { ...original.links[0], fromPort: '24', toPort: 'LAN2', vlan: '20,30', speed: '10 Gbps' };
  const text = projectExportToJson(original, { safe: false, topologyName: 'Synthetic handover' });
  assert.equal(JSON.parse(text).sharing, 'full'); assert.doesNotMatch(text, /interfaceV2/);
  const plan = buildImportPlan([{ name: 'handover.json', text }]); assert.equal(plan.canApply, true);
  const restored = materializeImport({ devices: [], links: [], groups: [] }, plan, 'new');
  assert.deepEqual(canonicalProjectForTransfer(restored), canonicalProjectForTransfer(original));
  assert.deepEqual(restored.devices.map(d => d.id), original.devices.map(d => d.id));
});

test('H04 safe outputs equal safeCanonical(original), without sanitizing the restored side', async () => {
  const original = (await fixture()).project;
  const safeJson = JSON.parse(projectExportToJson(original)); assert.equal(safeJson.sharing, 'safe');
  const expected = canonicalProjectForTransfer(original, { safe: true });
  assert.deepEqual(safeJson.project, expected);
  const csv = projectToCsvFiles(original);
  const plan = buildImportPlan(Object.entries(csv).map(([name, text]) => ({ name, text })));
  assert.equal(plan.canApply, true); assert.deepEqual(canonicalProjectForTransfer(plan.project), expected);
  for (const device of safeJson.project.devices) for (const key of ['ip', 'mac', 'location', 'url']) assert.equal(key in device, false);
  assert.equal(safeJson.project.devices[0].x, original.devices[0].x);
});

test('H05 malformed preview cannot apply and legacy credential fields never enter JSON/CSV', async () => {
  const original = (await fixture()).project, before = structuredClone(original);
  const plan = buildImportPlan([{ name: 'bad.json', text: '{broken' }]);
  assert.equal(plan.canApply, false); assert.throws(() => materializeImport(original, plan, 'replace'));
  assert.deepEqual(original, before);
  original.devices[0] = { ...original.devices[0], username: 'H05_SYNTHETIC_USER', password: 'H05_SYNTHETIC_SECRET' };
  for (const safe of [true, false]) {
    assert.doesNotMatch(projectExportToJson(original, { safe }), /H05_SYNTHETIC/);
    assert.doesNotMatch(Object.values(projectToCsvFiles(original, { safe })).join('\n'), /H05_SYNTHETIC/);
  }
});

test('H03 merge collision uses documented ID suffix and preserves device/link/group references', async () => {
  const original = (await fixture()).project;
  const plan = buildImportPlan([{ name: 'backup.json', text: projectExportToJson(original, { safe: false }) }]);
  const merged = materializeImport(original, plan, 'merge');
  const device = merged.devices[2], link = merged.links[1], group = merged.groups[1];
  assert.equal(device.id, original.devices[0].id + '-import-2'); assert.equal(group.id, original.groups[0].id + '-import-2');
  assert.equal(device.groupId, group.id); assert.equal(link.from, device.id); assert.equal(link.to, merged.devices[3].id);
});
