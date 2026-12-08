import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import { projectSnapshot, assertBackupCapacity } from '../app/lib/equipment-governance.ts';
import { buildImportPlan, createProjectExport, projectExportToJson, canonicalProjectForTransfer, projectToCsvFiles, projectToCsvBundleZip, materializeImportBundle, applyImportPlanExclusions, prepareImportOperation, assertImportPlan } from '../app/lib/topology-transfer.ts';

export const sample = () => ({ devices: [{ id: 'd1', name: 'Synthetic', type: 'switch', x: 0, y: 0, ip: '192.0.2.1', mac: '00:11:22:33:44:55', location: 'private-location', url: 'https://example.invalid' }], links: [], groups: [], governance: {
  governanceVersion: 1, records: [{ deviceId: 'd1', recordKind: 'individual', lifecycleStatus: 'inUse', assetNumber: '001', custodianName: 'PRIVATE_PERSON', purpose: 'PRIVATE_PURPOSE' }],
  events: [{ eventId: randomUUID(), deviceId: 'd1', at: '2026-12-07T00:00:00.000Z', actorLabel: 'PRIVATE_ACTOR', reason: 'PRIVATE_REASON', changes: [{ field: 'lifecycleStatus', before: 'unknown', after: 'inUse' }, { field: 'assetNumber', before: 'PRIVATE_OLD', after: '001' }] }],
} });
const parse = value => buildImportPlan([{ name: 'synthetic-eam-v2.json', text: typeof value === 'string' ? value : JSON.stringify(value) }]);
const plain = () => { const p = sample(); delete p.governance; return p; };

test('full v2 canonical round trip retains all current/history, while old v1 still works', () => {
  const p = sample(), text = projectExportToJson(p, { safe: false, topologyName: 'Synthetic' });
  assert.equal(JSON.parse(text).schemaVersion, 2); assert.equal(text.includes('\n'), false);
  const plan = parse(text); assert.equal(plan.canApply, true);
  assert.deepEqual(canonicalProjectForTransfer(plan.project), canonicalProjectForTransfer(p));
  assert.equal(createProjectExport(plain(), { safe: false }).schemaVersion, 1);
  assert.equal(parse(createProjectExport(plain(), { safe: false })).canApply, true);
  assert.equal(parse({ ...createProjectExport(plain(), { safe: false }), ownerAccount: 'synthetic legacy metadata' }).canApply, true);
});

test('safe actual parsed project equals one-sided oracle; full strips raw device credentials', () => {
  const p = sample(); p.devices[0].username = 'RAW_CREDENTIAL_SENTINEL'; p.devices[0].password = 'RAW_CREDENTIAL_SENTINEL';
  const safe = projectExportToJson(p), full = projectExportToJson(p, { safe: false });
  assert.doesNotMatch(safe, /governance|PRIVATE_|RAW_CREDENTIAL_SENTINEL|192\.0\.2\.1|private-location/);
  assert.doesNotMatch(full, /RAW_CREDENTIAL_SENTINEL|password|username/);
  assert.deepEqual(parse(safe).project, canonicalProjectForTransfer(p, { safe: true }));
  assert.equal(JSON.parse(safe).schemaVersion, 1);
});

test('envelope truth precedes fallback: reserved/unknown/secret fields fail with safe issues', () => {
  const full = createProjectExport(sample(), { safe: false });
  const rejected = [sample(), { ...full, schemaVersion: 1 }, { ...full, schemaVersion: '2' }, { ...full, schemaVersion: 3 }, { ...full, sharing: 'safe' }, { ...full, extra: 'INPUT_SENTINEL' }, { ...full, project: { ...full.project, extra: 'INPUT_SENTINEL' } }];
  for (const alter of [p => p.governance.governanceVersion = 2, p => p.devices[0].extra = 'INPUT_SENTINEL', p => p.governance.records[0].assetNumber = 1, p => p.governance.events[0].reason = 'password=INPUT_SENTINEL']) {
    const v = structuredClone(full); alter(v.project); rejected.push(v);
  }
  for (const value of rejected) { const plan = parse(value); assert.equal(plan.canApply, false); assert.equal(JSON.stringify(plan).includes('INPUT_SENTINEL'), false); assert.equal(plan.project.devices.length, 0); }
  assert.equal(parse('{secret malformed INPUT_SENTINEL').canApply, false);
  const v2Plain = { ...full, project: plain() }; assert.equal(parse(v2Plain).canApply, true);
});

test('CSV stays exactly five original files with bound omission consent, bytes carry no governance', async () => {
  const p = sample();
  assert.throws(() => projectToCsvFiles(p), /EAM_CSV_CONFIRM_REQUIRED/);
  assert.throws(() => projectToCsvFiles(p, { governanceOmissionSnapshot: 'stale' }), /EAM_CSV_CONFIRM_REQUIRED/);
  for (const safe of [false, true]) {
    const files = projectToCsvFiles(p, { safe, governanceOmissionSnapshot: projectSnapshot(p) });
    assert.deepEqual(Object.keys(files), ['devices.csv', 'links.csv', 'groups.csv', 'credentials.masked.csv', 'missing-info.csv']);
    const zip = unzipSync(await projectToCsvBundleZip(p, { safe, governanceOmissionSnapshot: projectSnapshot(p) }));
    for (const [name, bytes] of Object.entries(zip)) { assert.deepEqual(Buffer.from(bytes), Buffer.from(files[name])); assert.doesNotMatch(strFromU8(bytes), /PRIVATE_|governance|assetNumber|eventId/); }
    assert.equal(buildImportPlan(Object.entries(files).map(([name, text]) => ({ name, text }))).canApply, true);
  }
});

test('merge remaps record and event device refs, fixed new event UUID, preserves original', () => {
  const p = sample(), before = projectSnapshot(p), plan = parse(createProjectExport(p, { safe: false })), nextId = randomUUID();
  const result = materializeImportBundle(p, plan, 'merge', () => nextId).project;
  assert.equal(result.devices[1].id, 'd1-import-2');
  assert.equal(result.governance.records[1].deviceId, 'd1-import-2');
  assert.equal(result.governance.events[1].deviceId, 'd1-import-2');
  assert.equal(result.governance.events[0].eventId, p.governance.events[0].eventId);
  assert.equal(result.governance.events[1].eventId, nextId);
  assert.deepEqual(result.governance.events[1].changes, p.governance.events[0].changes);
  assert.equal(projectSnapshot(p), before);
  const op = prepareImportOperation(p, plan, 'merge', { topologyId: 't', customerId: 'c', name: 'Synthetic' });
  assert.equal(op.before, before); assert.equal(op.after, projectSnapshot(op.project)); assert.equal(op.outputTopologyId, 't');
  assert.ok(op.plan.issues.some(issue => issue.code === 'EAM_IDENTITY_DUPLICATE' && issue.severity === 'warning'));
});

test('new preserves IDs; replace old/safe source removes history; exclusions remove only source references', () => {
  const p = sample(), plan = parse(createProjectExport(p, { safe: false }));
  assert.deepEqual(materializeImportBundle(plain(), plan, 'new').project.governance, p.governance);
  assert.equal(materializeImportBundle(p, parse(createProjectExport(plain())), 'replace').project.governance, undefined);
  const excluded = applyImportPlanExclusions(plan, { deviceIds: ['d1'] });
  assert.equal(excluded.project.governance.records.length, 0); assert.equal(excluded.project.governance.events.length, 0);
  assert.equal(p.governance.events.length, 1);
  const bad = parse({ ...createProjectExport(p, { safe: false }), schemaVersion: 99 });
  assert.equal(applyImportPlanExclusions(bad, { deviceIds: ['d1'] }).canApply, false);
});

test('Apply fails even with a forged canApply flag, blocking/missing/warning remain enforced', () => {
  const plan = parse(createProjectExport(sample(), { safe: false }));
  for (const patch of [{ canApply: false }, { issues: [{ severity: 'error', message: 'blocked', code: 'test' }] }, { summary: { ...plan.summary, missingBlocking: 1 } }]) assert.throws(() => assertImportPlan({ ...plan, ...patch }, true));
  assert.throws(() => assertImportPlan({ ...plan, issues: [{ severity: 'warning', code: 'test', message: 'test' }] }, false), /ACK/);
});

test('actual compact v2 capacity uses envelope and real name, exact 10 MiB allowed', () => {
  const p = sample(), at = '2026-12-07T00:00:00.000Z', name = 'Synthetic';
  const base = JSON.stringify(createProjectExport(p, { safe: false, exportedAt: at, topologyName: name }));
  const remaining = 10 * 1024 * 1024 - Buffer.byteLength(base);
  p.devices[0].model = 'x'.repeat(remaining - Buffer.byteLength(',"model":""'));
  assert.equal(Buffer.byteLength(projectExportToJson(p, { safe: false, exportedAt: at, topologyName: name })), 10 * 1024 * 1024);
  p.devices[0].model += 'x'; assert.throws(() => assertBackupCapacity(p, name, at), /EAM_BACKUP_LIMIT/);
});

test('archived 001 reader rejects actual v2 full, does not pretend legacy restoration succeeded', { skip: !process.env.NETTOPO_HISTORICAL_READER_ROOT && 'Historical reader is not part of a fresh checkout; supply NETTOPO_HISTORICAL_READER_ROOT explicitly' }, async () => {
  const old = await import(pathToFileURL(path.resolve(process.env.NETTOPO_HISTORICAL_READER_ROOT, 'app/lib/topology-transfer.ts')).href);
  const plan = old.buildImportPlan([{ name: 'synthetic-eam-v2.json', text: projectExportToJson(sample(), { safe: false }) }]);
  assert.equal(plan.canApply, false); assert.equal(plan.project.devices.length, 0);
});
