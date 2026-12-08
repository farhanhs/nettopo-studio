import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { apply, preview, validate, defaultRecord, projectSnapshot, projectForSharing, assertBackupCapacity } from '../app/lib/equipment-governance.ts';
import { cloneProject } from '../app/lib/topology-types.ts';
import { sanitizeProject } from '../app/lib/topology-validation.ts';
import { canonicalProjectForTransfer, createProjectExport, projectToCsvFiles, buildImportPlan, materializeImport } from '../app/lib/topology-transfer.ts';

const base = () => ({ devices: [{ id: 'd1', name: 'Synthetic device', type: 'switch', x: 0, y: 0 }], links: [], groups: [] });
const at = '2026-12-07T00:00:00.000Z';
const intent = (patch = {}) => ({ deviceId: 'd1', record: { ...defaultRecord('d1'), deviceId: undefined, ...patch } });
function edit(patch = {}) { const value = intent(patch); delete value.record.deviceId; return value; }
const op = project => ({ eventId: randomUUID(), at, expectedSnapshot: projectSnapshot(project) });
function saved(patch = {}) { const project = base(), result = apply(project, edit({ recordKind: 'individual', assetNumber: '001', ...patch }), op(project)); assert.equal(result.ok, true); return result.project; }

test('EAM old graph remains unchanged; noop creates neither sidecar nor event', () => {
  const project = base();
  const result = apply(project, edit(), op(project));
  assert.equal(result.ok, true); assert.equal(result.outcome, 'noop');
  assert.deepEqual(result.project, project); assert.equal(Object.hasOwn(result.project, 'governance'), false);
  assert.equal(apply(project, { ...edit(), quantity: 1 }, op(project)).outcome, 'noop');
});
test('EAM identity normalization preserves leading zeros and codepoint limits', () => {
  const project = saved({ assetNumber: '  001  ', custodianName: ' Jose\u0301 ' });
  assert.equal(project.governance.records[0].assetNumber, '001');
  assert.equal(project.governance.records[0].custodianName, 'Jos\u00e9');
  for (const n of [63, 64, 65]) assert.equal(preview(base(), edit({ recordKind: 'individual', assetNumber: '\u{1f680}'.repeat(n) })).ok, n <= 64);
  assert.equal(preview(base(), edit({ recordKind: 'individual', assetNumber: 123 })).ok, false);
  assert.equal(preview(base(), edit({ purpose: 'x\ny' })).ok, false);
});
test('EAM quantity and kind validate jointly; retirement preserves links and coordinates', () => {
  const project = base(); project.devices.push({ id: 'd2', name: 'Second', type: 'client', x: 220, y: 0 }); project.links.push({ id: 'l1', from: 'd1', to: 'd2', kind: 'wired' });
  assert.equal(preview(project, { ...edit({ recordKind: 'individual' }), quantity: 2 }).ok, false);
  assert.equal(preview(project, { ...edit({ recordKind: 'aggregate' }), quantity: 2 }).ok, true);
  assert.equal(preview(project, edit({ recordKind: 'aggregate' })).ok, false);
  assert.equal(preview(project, edit({ recordKind: 'nonPhysical', serialNumber: '01' })).ok, false);
  assert.equal(preview(project, edit({ lifecycleStatus: 'retired' })).ok, false);
  const result = apply(project, { ...edit({ lifecycleStatus: 'retired' }), reason: 'Synthetic retirement' }, op(project));
  assert.equal(result.ok, true); assert.deepEqual(result.project.links, project.links); assert.deepEqual(result.project.devices, project.devices);
  assert.equal(result.project.governance.events.length, 1);
});
test('EAM replay is idempotent, stale and same-ID different content reject', () => {
  const project = base(), operation = op(project), change = edit({ recordKind: 'individual', assetNumber: '001' });
  const first = apply(project, change, operation); assert.equal(first.ok, true);
  const replay = apply(first.project, change, operation); assert.equal(replay.ok, true); assert.equal(replay.outcome, 'already-saved');
  assert.equal(replay.project.governance.events.length, 1);
  assert.equal(apply(first.project, edit({ purpose: 'different' }), operation).ok, false);
  assert.equal(apply(first.project, change, { ...operation, expectedSnapshot: projectSnapshot(first.project) }).ok, false);
  const changed = structuredClone(project); changed.devices[0].x = 12;
  assert.equal(apply(changed, change, operation).ok, false);
});
test('EAM copies, sanitizer and canonical full retain independent nested history', () => {
  const project = saved();
  assert.throws(() => sanitizeProject(project), /EAM_PROFILE_UNSUPPORTED/);
  for (const copy of [cloneProject(project), sanitizeProject(project, { allowGovernance: true }), canonicalProjectForTransfer(project)]) {
    assert.deepEqual(copy.governance, project.governance);
    copy.governance.events[0].changes[0].after = 'nonPhysical';
    assert.equal(project.governance.events[0].changes[0].after, 'individual');
  }
  const malformed = { ...project, governance: { ...project.governance, governanceVersion: 2 } };
  assert.throws(() => sanitizeProject(malformed), /EAM_/);
  assert.equal(malformed.governance.governanceVersion, 2);
});
test('EAM strict event fields, references, normalized differences and IDs reject invalid history', () => {
  const project = saved();
  const bad = mutate => { const copy = structuredClone(project); mutate(copy.governance); assert.equal(validate(copy).ok, false); };
  bad(g => { g.extra = 'invalid'; });
  bad(g => { g.records.push(g.records[0]); });
  bad(g => { g.events[0].deviceId = 'missing'; });
  bad(g => { g.events.push(g.events[0]); });
  bad(g => { g.events[0].changes = [{ field: 'password', before: null, after: 'hidden' }]; });
  bad(g => { g.events[0].changes = [{ field: 'recordKind', after: 'individual' }]; });
  bad(g => { g.events[0].changes = [{ field: 'purpose', before: ' same ', after: 'same' }]; });
  bad(g => { g.events[0].changes.reverse(); });
  bad(g => { g.events[0].at = 'not-a-date'; });
});
test('EAM duplicate identifiers warn without merging; unknown placeholders do not collide', () => {
  const project = saved(); project.devices.push({ ...project.devices[0], id: 'd2' });
  project.governance.records.push({ ...project.governance.records[0], deviceId: 'd2' });
  const result = validate(project); assert.equal(result.ok, true); assert.equal(result.issues[0].code, 'EAM_IDENTITY_DUPLICATE');
  for (const value of ['UNKNOWN', 'n/a', '未知', '待確認']) { for (const record of project.governance.records) record.assetNumber = value; assert.deepEqual(validate(project).issues, []); }
});
test('EAM event count accepts 50 and refuses 51 without mutating the source', () => {
  const project = saved(); const event = project.governance.events[0];
  project.governance.events = Array.from({ length: 50 }, () => ({ ...structuredClone(event), eventId: randomUUID() }));
  assert.equal(validate(project).ok, true);
  const before = JSON.stringify(project);
  assert.equal(apply(project, edit({ recordKind: 'individual', assetNumber: '002' }), op(project)).ok, false);
  assert.equal(JSON.stringify(project), before);
});
test('EAM project event limit 999/1000/1001 and explicit quantity-only retry are bounded', () => {
  const project = saved(), template = project.governance.events[0];
  for (let i = 2; i <= 21; i++) { project.devices.push({ ...project.devices[0], id: `d${i}` }); project.governance.records.push({ ...project.governance.records[0], deviceId: `d${i}` }); }
  for (const count of [999, 1000, 1001]) {
    project.governance.events = Array.from({ length: count }, (_, i) => ({ ...structuredClone(template), eventId: randomUUID(), deviceId: `d${Math.floor(i / 50) + 1}` }));
    assert.equal(validate(project).ok, count <= 1000);
  }
  const old = base(), operation = op(old), change = { ...edit(), quantity: 2 };
  const first = apply(old, change, operation); assert.equal(first.ok, true);
  assert.equal(apply(first.project, change, operation).outcome, 'already-saved');
});
test('EAM recognized secrets are refused in records and event metadata; issues contain no input', () => {
  for (const secret of ['password=EAM_SYNTHETIC_123', 'Bearer EAM_SYNTHETIC_123', 'postgres://fake:onlysynthetic@example.invalid/test', 'sk-synthetic000000000000']) {
    for (const change of [edit({ purpose: secret }), { ...edit({ purpose: 'allowed' }), actorLabel: secret }, { ...edit({ lifecycleStatus: 'inUse' }), reason: secret }]) {
      const result = apply(base(), change, op(base())); assert.equal(result.ok, false); assert.equal(JSON.stringify(result).includes(secret), false);
    }
    const project = saved(); project.governance.events[0].reason = secret; assert.equal(validate(project).ok, false);
  }
  assert.equal(preview(base(), edit({ custodianName: '陳工程師', purpose: '測試設備' })).ok, true);
});

test('EAM record and UTF-8 byte caps accept the exact boundary without truncation', () => {
  const project = { devices: Array.from({ length: 5001 }, (_, i) => ({ ...base().devices[0], id: `d${i}` })), links: [], groups: [] };
  for (const count of [4999, 5000, 5001]) {
    project.governance = { governanceVersion: 1, records: project.devices.slice(0, count).map(device => defaultRecord(device.id)), events: [] };
    assert.equal(validate(project).ok, count <= 5000);
  }
  const records = project.devices.slice(0, 5000).map(device => ({ ...defaultRecord(device.id), purpose: 'x' }));
  project.governance = { governanceVersion: 1, records, events: [] };
  let remaining = 1024 * 1024 - Buffer.byteLength(JSON.stringify(project.governance));
  assert.ok(remaining > 0);
  for (const record of records) { const added = Math.min(239, remaining); record.purpose += 'x'.repeat(added); remaining -= added; }
  assert.equal(remaining, 0); assert.equal(Buffer.byteLength(JSON.stringify(project.governance)), 1024 * 1024);
  assert.equal(validate(project).ok, true);
  const room = records.find(record => record.purpose.length < 240); room.purpose += 'x';
  assert.equal(validate(project).issues[0].code, 'EAM_SIZE_LIMIT');
  room.purpose = room.purpose.slice(0, -2); assert.equal(validate(project).ok, true);
});

test('EAM complete backup cap includes the actual name/envelope at limit-1/limit/limit+1', () => {
  const project = saved();
  const envelope = { kind: 'nettopo-project', schemaVersion: 2, sharing: 'full', exportedAt: at, topologyName: '', project };
  const room = 10 * 1024 * 1024 - Buffer.byteLength(JSON.stringify(envelope));
  for (const delta of [-1, 0]) assert.doesNotThrow(() => assertBackupCapacity(project, 'x'.repeat(room + delta), at));
  assert.throws(() => assertBackupCapacity(project, 'x'.repeat(room + 1), at), /EAM_BACKUP_LIMIT/);
});
test('EAM safe removes complete governance; EAM002 v2 replaces interim JSON guard, CSV still needs consent', () => {
  const project = saved({ custodianName: 'SYNTHETIC_PRIVATE_NAME' });
  assert.equal(Object.hasOwn(projectForSharing(project, 'safe'), 'governance'), false);
  assert.equal(JSON.stringify(canonicalProjectForTransfer(project, { safe: true })).includes('SYNTHETIC_PRIVATE_NAME'), false);
  for (const safe of [true, false]) {
    assert.equal(createProjectExport(project, { safe }).schemaVersion, safe ? 1 : 2);
    assert.throws(() => projectToCsvFiles(project, { safe }), /EAM_CSV_CONFIRM_REQUIRED/);
  }
  const plan = buildImportPlan([{ name: 'test.json', text: JSON.stringify(project) }]); assert.equal(plan.canApply, false);
  const old = buildImportPlan([{ name: 'old.json', text: JSON.stringify(base()) }]);
  assert.equal(materializeImport(project, old, 'replace').governance, undefined);
  assert.doesNotThrow(() => createProjectExport(base()));
  assert.throws(() => assertBackupCapacity(project, 'x'.repeat(10 * 1024 * 1024), at), /EAM_BACKUP_LIMIT/);
});
