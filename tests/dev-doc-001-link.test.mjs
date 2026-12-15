import assert from 'node:assert/strict';
import test from 'node:test';
import { linkPreviewProject } from './fixtures/dev-doc-link-r1/project.mjs';
import { buildImportPlan, materializeImport, projectExportToJson, canonicalProjectForTransfer } from '../app/lib/topology-transfer.ts';
const planFor = project => buildImportPlan([{ name: 'synthetic-links.json', text: JSON.stringify(project) }]);

test('L01 same names remain distinct by preview IDs, not current canvas names', () => {
  const project = linkPreviewProject(), plan = planFor(project);
  assert.equal(plan.canApply, true); assert.equal(plan.project.devices[0].name, plan.project.devices[1].name);
  assert.notEqual(plan.project.devices[0].id, plan.project.devices[1].id);
  assert.deepEqual(plan.project.links.map(l => [l.from, l.to]), project.links.map(l => [l.from, l.to]));
});
test('L01 unknown endpoint stays blocking and cannot materialize', () => {
  const project = linkPreviewProject(); project.links[0].to = 'unresolved-synthetic-device';
  const plan = planFor(project); assert.equal(plan.canApply, false);
  assert.ok(plan.issues.some(i => i.code === 'link.device-missing' && i.blocking));
  assert.throws(() => materializeImport({ devices: [], links: [], groups: [] }, plan, 'new'));
});
test('L02 four per-end port combinations retain text and details', () => {
  const original = linkPreviewProject(), plan = planFor(original);
  assert.deepEqual(plan.project.links, original.links);
  assert.equal(plan.project.links[0].fromPort, '01');
  assert.equal(plan.project.links[1].toPort, undefined); assert.equal(plan.project.links[2].fromPort, undefined);
  assert.equal(plan.project.links[3].fromPort, undefined); assert.equal(plan.project.links[3].toPort, undefined);
});
test('L04 full JSON and new/merge/replace retain each endpoint and its port', () => {
  const project = linkPreviewProject(), before = structuredClone(project), plan = planFor(project);
  for (const strategy of ['new', 'replace', 'merge']) {
    const result = materializeImport(project, plan, strategy);
    const roundTrip = buildImportPlan([{ name: 'handover.json', text: projectExportToJson(result, { safe: false }) }]);
    assert.equal(roundTrip.canApply, true);
    assert.deepEqual(canonicalProjectForTransfer(roundTrip.project), canonicalProjectForTransfer(result));
    const imported = result.links.slice(-4);
    assert.deepEqual(imported.map(l => [l.fromPort, l.toPort]), project.links.map(l => [l.fromPort, l.toPort]));
    for (const link of imported) { assert.ok(result.devices.some(d => d.id === link.from)); assert.ok(result.devices.some(d => d.id === link.to)); }
  }
  assert.deepEqual(project, before);
});
