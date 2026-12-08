import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { projectSnapshot } from '../app/lib/equipment-governance.ts';
import { buildImportPlan, createProjectExport, prepareImportOperation } from '../app/lib/topology-transfer.ts';
const root = path.resolve(import.meta.dirname, '..'), owned = path.join(root, '.local/dev-eam-002', `store-${randomUUID()}`);
fs.mkdirSync(owned, { recursive: true });
const storage = new Map(); globalThis.localStorage = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) }; globalThis.window = {};
globalThis.fetch = async () => new Response(JSON.stringify({ profile: 'local-beta', storageMode: 'indexeddb', capabilities: { localBeta: true, demoSeed: false } }));
const outfile = path.join(owned, 'local.mjs');
await build({ stdin: { contents: 'export {useTopologyStore} from "./app/lib/topology-store.ts"; export {fixture} from "./tests/fixtures/dev-eam-002/store-db.mjs";', resolveDir: root, loader: 'ts' }, outfile, bundle: true, platform: 'node', format: 'esm', packages: 'external',
  define: { 'process.env.NEXT_PUBLIC_LOCAL_BETA': '"1"', 'process.env.NEXT_PUBLIC_TOPOLOGY_STORAGE': '"local"' }, plugins: [{ name: 'fixture', setup(b) { b.onResolve({ filter: /^\.\/topology-db$/ }, () => ({ path: path.join(root, 'tests/fixtures/dev-eam-002/store-db.mjs') })); } }] });
const { useTopologyStore: store, fixture } = await import(pathToFileURL(outfile).href);
const graph = () => ({ devices: [{ id: 'd1', name: 'Synthetic', type: 'switch', x: 0, y: 0 }], links: [], groups: [] });
const governed = () => ({ ...graph(), governance: { governanceVersion: 1, records: [{ deviceId: 'd1', recordKind: 'individual', lifecycleStatus: 'unknown', assetNumber: '001' }], events: [{ eventId: randomUUID(), deviceId: 'd1', at: '2026-12-07T00:00:00.000Z', changes: [{ field: 'assetNumber', before: null, after: '001' }] }] } });
async function reset(project = graph()) { fixture.reset({ customers: [{ id: 'c1', name: 'Synthetic' }], topologies: [{ id: 't1', customerId: 'c1', name: 'Synthetic', project, createdAt: '2026-12-07T00:00:00.000Z', updatedAt: '2026-12-07T00:00:00.000Z' }], meta: [{ key: 'activeCustomerId', value: 'c1' }, { key: 'activeTopologyId', value: 't1' }] }); await store.getState().initialize(); }
function prepare(strategy, source = governed()) {
  const plan = buildImportPlan([{ name: 'synthetic.json', text: JSON.stringify(createProjectExport(source, { safe: false })) }]);
  return prepareImportOperation(store.getState().project, plan, strategy, { topologyId: 't1', customerId: 'c1', name: 'Synthetic' });
}
const commit = (op, extra = {}) => store.getState().importProject(op.project, op.strategy, op.name, undefined, { operation: op, warningAcknowledged: true, replaceSnapshot: op.before, ...extra });

test('new/merge/replace IO abort zero-write, same preview retry and lost-result replay never duplicate', async () => {
  for (const strategy of ['new', 'merge', 'replace']) {
    await reset(governed()); const op = prepare(strategy), before = fixture.rows();
    fixture.failure = true; await assert.rejects(commit(op)); assert.deepEqual(fixture.rows(), before);
    fixture.failure = false; let lost = true;
    const off = store.subscribe(state => { if (lost && projectSnapshot(state.project) === op.after) { lost = false; throw new Error('synthetic lost acknowledgement'); } });
    await assert.rejects(commit(op)); off(); const committed = fixture.rows();
    await commit(op); assert.deepEqual(fixture.rows(), committed);
    assert.equal(fixture.rows().topologies.length, strategy === 'new' ? 2 : 1);
    assert.equal(store.getState().project.governance.events.length, strategy === 'merge' ? 2 : 1);
  }
});

test('import mode/target/stale are rechecked inside transaction; no mutation', async () => {
  for (const strategy of ['new', 'merge', 'replace']) {
    await reset(); const op = prepare(strategy), before = fixture.rows();
    fixture.afterRead = () => store.setState({ localEditing: false });
    await assert.rejects(commit(op), /EAM_READ_ONLY/); assert.deepEqual(fixture.rows(), before);
    await reset(); const stale = prepare(strategy);
    await store.getState().setProject(p => ({ ...p, devices: p.devices.map(d => ({ ...d, x: 12 })) }));
    const changed = fixture.rows(); await assert.rejects(commit(stale), /EAM_STALE_PREVIEW/); assert.deepEqual(fixture.rows(), changed);
  }
});

test('replace consent is bound, source omissions remove all old governance only when confirmed', async () => {
  await reset(governed()); const op = prepare('replace', graph()), before = fixture.rows();
  await assert.rejects(commit(op, { replaceSnapshot: undefined }), /CONFIRM/); assert.deepEqual(fixture.rows(), before);
  await assert.rejects(commit(op, { replaceSnapshot: 'stale' }), /CONFIRM/); assert.deepEqual(fixture.rows(), before);
  await commit(op); assert.equal(store.getState().project.governance, undefined);
});

test('direct governance import without prepared context, tampered results, missing ack fail closed', async () => {
  await reset(); const op = prepare('merge'), before = fixture.rows();
  await assert.rejects(store.getState().importProject(op.project, 'merge'), /PREVIEW/);
  await assert.rejects(commit({ ...op, after: 'tampered' }), /CONFLICT/);
  const warned = { ...op, plan: { ...op.plan, issues: [{ code: 'warning', severity: 'warning', message: 'synthetic' }] } };
  await assert.rejects(commit(warned, { warningAcknowledged: false }), /ACK/);
  assert.deepEqual(fixture.rows(), before);
});

test('same operation ID with different intent is rejected, including after a failed attempt', async () => {
  await reset(); const op = prepare('new'); fixture.failure = true; await assert.rejects(commit(op)); fixture.failure = false;
  const different = prepare('new'); different.operationId = op.operationId;
  const before = fixture.rows(); await assert.rejects(commit(different), /EAM_OPERATION_CONFLICT/); assert.deepEqual(fixture.rows(), before);
  await commit(op); const saved = fixture.rows();
  await assert.rejects(commit({ ...op, name: 'Changed intent' }), /EAM_OPERATION_CONFLICT/); assert.deepEqual(fixture.rows(), saved);
});

test('permission withdrawal after an awaited write aborts all new/merge/replace effects before commit', async () => {
  for (const strategy of ['new', 'merge', 'replace']) {
    await reset(); const op = prepare(strategy), before = fixture.rows();
    fixture.afterWrite = () => store.setState({ localEditing: false });
    await assert.rejects(commit(op), /EAM_READ_ONLY/); assert.deepEqual(fixture.rows(), before);
    assert.equal(store.getState().project.governance, undefined);
  }
});
