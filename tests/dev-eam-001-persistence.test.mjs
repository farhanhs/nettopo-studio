import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { apply, defaultRecord, projectSnapshot } from '../app/lib/equipment-governance.ts';

const root = path.resolve(import.meta.dirname, '..');
const owned = path.join(root, '.local/dev-eam-001', `store-${randomUUID()}`);
fs.mkdirSync(owned, { recursive: true });
const storage = new Map();
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
globalThis.window = {};
let requests = [];
globalThis.fetch = async url => { requests.push(url); return new Response(JSON.stringify({ profile: 'local-beta', storageMode: 'indexeddb', capabilities: { localBeta: true, demoSeed: false } })); };
async function load(localBeta) {
  const outfile = path.join(owned, localBeta ? 'local.mjs' : 'other.mjs');
  await build({ stdin: { contents: 'export {useTopologyStore} from "./app/lib/topology-store.ts"; export {fixture} from "./tests/fixtures/dev-eam-001/store-db.mjs";', resolveDir: root, loader: 'ts' }, outfile, bundle: true, platform: 'node', format: 'esm', packages: 'external',
    define: { 'process.env.NEXT_PUBLIC_LOCAL_BETA': JSON.stringify(localBeta ? '1' : '0'), 'process.env.NEXT_PUBLIC_TOPOLOGY_STORAGE': '"local"' },
    plugins: [{ name: 'synthetic-db', setup(b) { b.onResolve({ filter: /^\.\/topology-db$/ }, () => ({ path: path.join(root, 'tests/fixtures/dev-eam-001/store-db.mjs') })); } }] });
  return import(pathToFileURL(outfile).href);
}
const { useTopologyStore: store, fixture } = await load(true);
const graph = () => ({ devices: [{ id: 'd1', name: 'Synthetic', type: 'switch', x: 0, y: 0 }], links: [], groups: [] });
const at = '2026-12-07T00:00:00.000Z';
const edit = () => { const record = defaultRecord('d1'); delete record.deviceId; return { deviceId: 'd1', record: { ...record, recordKind: 'individual', assetNumber: '001' } }; };
const operation = project => ({ eventId: randomUUID(), at, expectedSnapshot: projectSnapshot(project) });
const customer = { id: 'c1', name: 'Synthetic customer', createdAt: at, updatedAt: at };
const row = (project = graph(), id = 't1') => ({ id, customerId: 'c1', name: 'Synthetic topology', versionLabel: 'v1', project, createdAt: at, updatedAt: at });
async function reset(project = graph(), extra = []) {
  requests = []; fixture.reset({ customers: [customer], topologies: [row(project), ...extra], meta: [{ key: 'activeCustomerId', value: 'c1' }, { key: 'activeTopologyId', value: 't1' }] });
  await store.getState().initialize();
}
const persisted = () => fixture.rows().topologies.find(row => row.id === 't1').project;

test('EAM transaction abort is zero-write, retry and lost-result replay persist one event', async () => {
  await reset(); const before = fixture.rows(); const op = operation(store.getState().project);
  fixture.failure = true;
  assert.equal((await store.getState().commitGovernance('t1', edit(), op)).ok, false);
  assert.deepEqual(fixture.rows(), before); assert.equal(store.getState().project.governance, undefined);
  fixture.failure = false;
  const unsubscribe = store.subscribe(state => { if (state.project.governance) throw new Error('synthetic lost acknowledgement'); });
  assert.equal((await store.getState().commitGovernance('t1', edit(), op)).ok, false); unsubscribe();
  assert.equal(persisted().governance.events.length, 1);
  const retry = await store.getState().commitGovernance('t1', edit(), op);
  assert.equal(retry.ok, true); assert.equal(retry.outcome, 'already-saved'); assert.equal(persisted().governance.events.length, 1);
});
test('EAM transaction rechecks mode, target and stale snapshot before writing', async () => {
  await reset(); let op = operation(store.getState().project);
  fixture.afterRead = () => store.setState({ localEditing: false });
  const denied = await store.getState().commitGovernance('t1', edit(), op);
  assert.equal(denied.ok, false); assert.equal(persisted().governance, undefined);
  await reset(); op = operation(store.getState().project);
  await store.getState().setProject(current => ({ ...current, devices: current.devices.map(device => ({ ...device, x: 12 })) }));
  assert.equal((await store.getState().commitGovernance('t1', edit(), op)).ok, false); assert.equal(persisted().governance, undefined);
});
test('EAM recognized secret never reaches Zustand or storage on any governance confirmation', async () => {
  await reset(); const before = fixture.rows(), sentinel = 'EAM_SYNTHETIC_STORE_SENTINEL_771';
  for (const field of ['purpose', 'actorLabel', 'reason']) {
    const change = edit(); if (field === 'purpose') change.record.purpose = `password=${sentinel}`; else change[field] = `password=${sentinel}`;
    assert.equal((await store.getState().commitGovernance('t1', change, operation(store.getState().project))).ok, false);
    assert.deepEqual(fixture.rows(), before); assert.equal(JSON.stringify(store.getState()).includes(sentinel), false);
  }
});
test('EAM normal graph edits preserve sidecar; raw overwrite, direct governance mutation and removal fail closed', async () => {
  await reset(); await store.getState().commitGovernance('t1', edit(), operation(store.getState().project));
  const governance = structuredClone(persisted().governance);
  await store.getState().setProject(current => ({ ...current, devices: current.devices.map(device => ({ ...device, x: 10 })) }));
  assert.deepEqual(persisted().governance, governance);
  await store.getState().setProject(graph()); assert.equal(persisted().devices[0].x, 10);
  await store.getState().setProject(current => ({ ...current, governance: { ...current.governance, records: [] } }));
  assert.deepEqual(persisted().governance, governance);
  await store.getState().setProject(current => ({ ...current, devices: [] })); assert.equal(persisted().devices.length, 1);
});
test('EAM defaults are read without eager rewrite and do not block later graph edits', async () => {
  const project = { ...graph(), governance: { governanceVersion: 1, records: [{ deviceId: 'd1' }], events: [] } };
  await reset(project); assert.deepEqual(persisted(), project);
  await store.getState().setProject(current => ({ ...current, devices: current.devices.map(device => ({ ...device, x: 9 })) }));
  assert.equal(persisted().devices[0].x, 9); assert.equal(persisted().governance.records[0].lifecycleStatus, 'unknown');
});
test('EAM quarantines unknown version without changing bytes, other topologies still open; batch delete refuses', async () => {
  const bad = { ...graph(), governance: { governanceVersion: 99, records: [], events: [] } };
  await reset(bad, [row(graph(), 't2')]);
  assert.equal(store.getState().activeTopologyId, 't2'); assert.deepEqual(persisted(), bad);
  assert.equal(store.getState().unavailableTopologies.length, 1);
  await assert.rejects(store.getState().deleteCustomer('c1'), /EAM_/); assert.deepEqual(persisted(), bad);
  await reset(bad); assert.equal(store.getState().activeTopologyId, undefined); assert.deepEqual(persisted(), bad);
});
test('EAM template duplicate and delete require bound confirmation, remove only attached history', async () => {
  await reset(); await store.getState().commitGovernance('t1', edit(), operation(store.getState().project));
  const source = persisted(); const confirm = { snapshots: { t1: projectSnapshot(source) } };
  await assert.rejects(store.getState().duplicateTopology('t1'), /EAM_CONFIRMATION_REQUIRED/);
  await store.getState().duplicateTopology('t1', confirm);
  assert.deepEqual(persisted(), source); assert.equal(fixture.rows().topologies.find(row => row.id !== 't1').project.governance, undefined);
  await store.getState().selectTopology('t1');
  await assert.rejects(store.getState().removeGovernedDevice('t1', 'd1', { snapshots: { t1: 'stale' } }), /EAM_/);
  await store.getState().removeGovernedDevice('t1', 'd1', confirm);
  assert.deepEqual(persisted(), { devices: [], links: [], groups: [] });
});
test('EAM imports without EAM002 prepared context cannot overwrite governance or copy it into new topologies', async () => {
  await reset(); await store.getState().commitGovernance('t1', edit(), operation(store.getState().project));
  const before = fixture.rows();
  for (const strategy of ['new', 'merge', 'replace']) await assert.rejects(store.getState().importProject(graph(), strategy, 'No write'), /EAM_IMPORT_PREVIEW_REQUIRED/);
  assert.deepEqual(fixture.rows(), before);
});
test('EAM queued full replacement cannot overwrite a newer committed graph', async () => {
  await reset();
  const stale = structuredClone(store.getState().project);
  const first = store.getState().setProject(current => ({ ...current, devices: current.devices.map(device => ({ ...device, x: 27 })) }));
  const second = store.getState().setProject({ ...stale, devices: stale.devices.map(device => ({ ...device, name: 'Stale replacement' })) });
  await first; await second;
  assert.equal(persisted().devices[0].x, 27); assert.equal(persisted().devices[0].name, 'Synthetic');
  assert.ok(store.getState().writeError);
});
test('EAM unsupported legacy localStorage is retained and never seeded as an empty topology', async () => {
  const raw = JSON.stringify({ ...graph(), governance: { governanceVersion: 99 } });
  storage.set('nettopo-studio-v1', raw); fixture.reset({ customers: [], topologies: [], meta: [] });
  try {
    await assert.rejects(store.getState().initialize(), /EAM_LEGACY_UNSUPPORTED/);
    assert.equal(fixture.rows().topologies.length, 0); assert.equal(storage.get('nettopo-studio-v1'), raw);
  } finally { storage.delete('nettopo-studio-v1'); }
});
test('EAM unsupported local profile isolates governance and rejects mutation without API traffic', async () => {
  const other = await load(false); const project = apply(graph(), edit(), operation(graph())).project;
  other.fixture.reset({ customers: [customer], topologies: [row(project), row(graph(), 't2')], meta: [] });
  requests = []; await other.useTopologyStore.getState().initialize();
  const before = other.fixture.rows(); assert.equal(other.useTopologyStore.getState().activeTopologyId, 't2');
  for (const call of [() => other.useTopologyStore.getState().deleteTopology('t1'), () => other.useTopologyStore.getState().duplicateTopology('t1'), () => other.useTopologyStore.getState().renameTopology('t1', 'blocked'), () => other.useTopologyStore.getState().deleteCustomer('c1')]) await assert.rejects(call(), /EAM_PROFILE_UNSUPPORTED/);
  assert.deepEqual(other.fixture.rows(), before);
  assert.equal(requests.some(url => url !== '/api/runtime-capabilities'), false);
});
