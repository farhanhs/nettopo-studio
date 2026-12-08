"use client";

import { create } from "zustand";
import { topologyDb } from "./topology-db";
import {
  cloneProject,
  EMPTY_PROJECT,
  type CustomerRecord,
  type Project,
  type SiteRecord,
  type TopologyRecord,
  type UserRecord,
} from "./topology-types";
import { containsProjectCredentials, sanitizeProject, stripProjectCredentials } from "./topology-validation";
import { apply as applyGovernance, assertBackupCapacity, assertExchangeReady, GovernanceError, hasGovernance, projectSnapshot, type GovernanceIntent, type GovernanceOperation, type GovernanceResult } from "./equipment-governance";
import { assertImportPlan, type ImportOperation } from "./topology-transfer";

const LEGACY_STORAGE_KEY = "nettopo-studio-v1";
const ACTIVE_CUSTOMER_KEY = "nettopo-active-customer-id";
const ACTIVE_TOPOLOGY_KEY = "nettopo-active-topology-id";
const DEV_USER_EMAIL_KEY = "nettopo-dev-user-email";
const USE_SERVER_STORAGE = process.env.NEXT_PUBLIC_TOPOLOGY_STORAGE === "server";
const LOCAL_BETA_BUILD = process.env.NEXT_PUBLIC_LOCAL_BETA === "1";

type ProjectUpdater = Project | ((current: Project) => Project);
export type GovernanceConfirmation = { snapshots: Record<string, string> };
type LocalCommand = { action: "createCustomer" | "createTopology" | "renameCustomer" | "renameTopology" | "duplicateCustomer" | "duplicateTopology" | "deleteCustomer" | "deleteTopology" | "removeDevice"; id?: string; name?: string; copyCurrent?: boolean; confirmation?: GovernanceConfirmation };

type TopologyStore = {
  customers: CustomerRecord[];
  topologies: TopologyRecord[];
  sites: SiteRecord[];
  currentUser?: UserRecord;
  permissions: {
    canCreate: boolean;
    canWriteAll: boolean;
    canReadAll: boolean;
  };
  activeCustomerId?: string;
  activeTopologyId?: string;
  project: Project;
  ready: boolean;
  saving: boolean;
  localEditing: boolean;
  writeError?: string;
  unavailableTopologies: Array<{ id: string; customerId: string }>;
  devUserEmail: string;
  initialize: () => Promise<void>;
  setDevUserEmail: (email: string) => Promise<void>;
  setProject: (updater: ProjectUpdater) => Promise<void>;
  commitGovernance: (topologyId: string, intent: GovernanceIntent, operation: GovernanceOperation) => Promise<GovernanceResult>;
  removeGovernedDevice: (topologyId: string, deviceId: string, confirmation: GovernanceConfirmation) => Promise<void>;
  saveDeviceCredential: (projectDeviceId: string, username?: string, secret?: string) => Promise<void>;
  selectCustomer: (customerId: string) => Promise<void>;
  selectTopology: (topologyId: string) => Promise<void>;
  createCustomer: (name: string, siteId?: string) => Promise<void>;
  createTopology: (name: string, copyCurrent?: boolean, siteId?: string, confirmation?: GovernanceConfirmation) => Promise<void>;
  importProject: (project: Project, strategy: "new" | "merge" | "replace", name?: string, siteId?: string,
    confirmation?: { operation: ImportOperation; warningAcknowledged: boolean; replaceSnapshot?: string }) => Promise<void>;
  renameCustomer: (customerId: string, name: string) => Promise<void>;
  renameTopology: (topologyId: string, name: string) => Promise<void>;
  duplicateCustomer: (customerId: string, confirmation?: GovernanceConfirmation) => Promise<void>;
  duplicateTopology: (topologyId: string, confirmation?: GovernanceConfirmation) => Promise<void>;
  deleteCustomer: (customerId: string, confirmation?: GovernanceConfirmation) => Promise<void>;
  deleteTopology: (topologyId: string, confirmation?: GovernanceConfirmation) => Promise<void>;
};

function uid(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function nowIso() {
  return new Date().toISOString();
}

function safeLegacyProject(value: string | null) {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value) as Project;
    if (hasGovernance(parsed)) throw new GovernanceError("EAM_LEGACY_UNSUPPORTED");
    if (Array.isArray(parsed.devices) && Array.isArray(parsed.links) && Array.isArray(parsed.groups)) return sanitizeProject(parsed);
  } catch (error) {
    if (error instanceof GovernanceError) throw error;
    return undefined;
  }
  return undefined;
}

function sortByUpdatedAt<T extends { updatedAt: string }>(records: T[]) {
  return [...records].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

type RepositoryDataset = {
  customers: CustomerRecord[];
  topologies: TopologyRecord[];
  sites?: SiteRecord[];
  currentUser?: UserRecord;
  permissions?: {
    canCreate: boolean;
    canWriteAll: boolean;
    canReadAll: boolean;
  };
};

function safeProject(project: Project) {
  if (hasGovernance(project) && (!LOCAL_BETA_BUILD || USE_SERVER_STORAGE)) throw new GovernanceError("EAM_PROFILE_UNSUPPORTED");
  return sanitizeProject(project, { allowGovernance: LOCAL_BETA_BUILD && !USE_SERVER_STORAGE });
}

function safeTopology(topology: TopologyRecord): TopologyRecord {
  return { ...topology, project: safeProject(topology.project) };
}

function safeTopologies(topologies: TopologyRecord[]) {
  return topologies.map(safeTopology);
}

const LOCAL_ADMIN_USER: UserRecord = {
  id: "user-sean-sie",
  email: "local@example.invalid",
  name: "本機使用者",
  role: "engineer",
  siteIds: [],
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
};

const DEFAULT_DEV_USER_EMAIL = "";
type RuntimeCapabilities = {
  profile?: string;
  storageMode?: string;
  capabilities?: {
    localBeta?: boolean;
    demoSeed?: boolean;
  };
};

function readDevUserEmail() {
  if (LOCAL_BETA_BUILD) return "";
  if (typeof window === "undefined") return DEFAULT_DEV_USER_EMAIL;
  return localStorage.getItem(DEV_USER_EMAIL_KEY) || DEFAULT_DEV_USER_EMAIL;
}

function topologyHeaders(): Record<string, string> {
  if (LOCAL_BETA_BUILD) return {};
  const email = readDevUserEmail();
  return email ? { "x-nettopo-dev-user-email": email } : {};
}

async function readRuntimeCapabilities() {
  try {
    const response = await fetch("/api/runtime-capabilities", { cache: "no-store" });
    if (!response.ok) throw new Error("Capability unavailable");
    const payload = await response.json() as RuntimeCapabilities;
    const localEditing = payload.profile === "local-beta" && payload.storageMode === "indexeddb" && payload.capabilities?.localBeta === true;
    if (LOCAL_BETA_BUILD && (!localEditing || USE_SERVER_STORAGE)) throw new Error("BTA_PROFILE_INVALID");
    return { demoSeed: !LOCAL_BETA_BUILD && Boolean(payload.capabilities?.demoSeed), localEditing };
  } catch {
    if (LOCAL_BETA_BUILD) throw new Error("BTA_PROFILE_INVALID");
    return { demoSeed: false, localEditing: false };
  }
}

async function fetchServerDataset() {
  const response = await fetch("/api/topology", { cache: "no-store", headers: topologyHeaders() });
  if (!response.ok) throw new Error(await topologyResponseMessage(response));
  return await response.json() as RepositoryDataset;
}

async function serverAction(body: Record<string, unknown>) {
  const response = await fetch("/api/topology", {
    method: "POST",
    headers: { "content-type": "application/json", ...topologyHeaders() },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await topologyResponseMessage(response));
  return await response.json() as RepositoryDataset;
}

let serverWriteQueue: Promise<unknown> = Promise.resolve();
let pendingLocalWrites = 0;

function queueServerWrite<T>(write: () => Promise<T>) {
  const pending = serverWriteQueue.then(write, write);
  serverWriteQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

async function serverCredentialAction(body: Record<string, unknown>) {
  const response = await fetch("/api/credentials", {
    method: "POST",
    headers: { "content-type": "application/json", ...topologyHeaders() },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await topologyResponseMessage(response));
}

async function topologyResponseMessage(response: Response) {
  try {
    const payload = await response.json() as { error?: string };
    return payload.error || `Topology API failed with HTTP ${response.status}.`;
  } catch {
    return `Topology API failed with HTTP ${response.status}.`;
  }
}

function saveActiveSelection(customerId?: string, topologyId?: string) {
  if (!customerId || !topologyId) return;
  localStorage.setItem(ACTIVE_CUSTOMER_KEY, customerId);
  localStorage.setItem(ACTIVE_TOPOLOGY_KEY, topologyId);
}

function buildActiveState(dataset: RepositoryDataset, preferredTopologyId?: string, preferredCustomerId?: string) {
  const customers = sortByUpdatedAt(dataset.customers);
  const topologies = sortByUpdatedAt(safeTopologies(dataset.topologies));
  const preferredTopology = topologies.find((topology) => topology.id === preferredTopologyId);
  const customerTopology = preferredCustomerId
    ? sortByUpdatedAt(topologies.filter((topology) => topology.customerId === preferredCustomerId))[0]
    : undefined;
  const activeTopology = preferredTopology ?? customerTopology ?? topologies[0];
  const activeCustomerId = activeTopology?.customerId ?? customers[0]?.id;
  const activeTopologyId = activeTopology?.id;
  saveActiveSelection(activeCustomerId, activeTopologyId);

  return {
    customers,
    topologies,
    sites: dataset.sites ?? [],
    currentUser: dataset.currentUser ?? (LOCAL_BETA_BUILD ? undefined : LOCAL_ADMIN_USER),
    permissions: dataset.permissions ?? { canCreate: true, canWriteAll: true, canReadAll: true },
    activeCustomerId,
    activeTopologyId,
    project: safeProject(activeTopology?.project ?? EMPTY_PROJECT),
  };
}

function readStoredActiveState(dataset: RepositoryDataset) {
  return buildActiveState(
    dataset,
    localStorage.getItem(ACTIVE_TOPOLOGY_KEY) ?? undefined,
    localStorage.getItem(ACTIVE_CUSTOMER_KEY) ?? undefined,
  );
}

async function seedInitialData(demoSeed: boolean) {
  const timestamp = nowIso();
  const customer: CustomerRecord = {
    id: uid("customer"),
    name: LOCAL_BETA_BUILD ? "新客戶" : "示範客戶",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const topology: TopologyRecord = {
    id: uid("topology"),
    customerId: customer.id,
    ownerUserId: LOCAL_BETA_BUILD ? undefined : LOCAL_ADMIN_USER.id,
    createdByUserId: LOCAL_BETA_BUILD ? undefined : LOCAL_ADMIN_USER.id,
    updatedByUserId: LOCAL_BETA_BUILD ? undefined : LOCAL_ADMIN_USER.id,
    name: "我的網路架構",
    versionLabel: "v1",
    project: safeProject(safeLegacyProject(localStorage.getItem(LEGACY_STORAGE_KEY)) ?? (!LOCAL_BETA_BUILD && demoSeed ? (await import("./topology-types")).SAMPLE_PROJECT : EMPTY_PROJECT)),
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  await topologyDb.transaction("rw", topologyDb.customers, topologyDb.topologies, topologyDb.meta, async () => {
    await topologyDb.customers.add(customer);
    await topologyDb.topologies.add(topology);
    await topologyDb.meta.bulkPut([
      { key: "activeCustomerId", value: customer.id },
      { key: "activeTopologyId", value: topology.id },
    ]);
  });

  return { customer, topology };
}

async function ensureSeanSpineLeafDemo(customerId: string, demoSeed: boolean) {
  if (LOCAL_BETA_BUILD || !demoSeed) return;
  const {
    SEAN_SPINE_LEAF_PROJECT,
    SEAN_SPINE_LEAF_TOPOLOGY_ID,
    SEAN_SPINE_LEAF_TOPOLOGY_NAME,
  } = await import("./demo-topologies");
  if (await topologyDb.topologies.get(SEAN_SPINE_LEAF_TOPOLOGY_ID)) return;
  const timestamp = nowIso();
  await topologyDb.topologies.add({
    id: SEAN_SPINE_LEAF_TOPOLOGY_ID,
    customerId,
    ownerUserId: LOCAL_ADMIN_USER.id,
    createdByUserId: LOCAL_ADMIN_USER.id,
    updatedByUserId: LOCAL_ADMIN_USER.id,
    name: SEAN_SPINE_LEAF_TOPOLOGY_NAME,
    versionLabel: "v1",
    project: safeProject(SEAN_SPINE_LEAF_PROJECT),
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

function makeEmptyCustomer(name = LOCAL_BETA_BUILD ? "新客戶" : "示範客戶") {
  const timestamp = nowIso();
  const customer: CustomerRecord = {
    id: uid("customer"),
    name,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const topology: TopologyRecord = {
    id: uid("topology"),
    customerId: customer.id,
    name: "現況拓樸",
    versionLabel: "v1",
    project: safeProject(EMPTY_PROJECT),
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  return { customer, topology };
}

async function readActiveData() {
  const runtime = await readRuntimeCapabilities();
  let customers = await topologyDb.customers.toArray();
  let topologies = await topologyDb.topologies.toArray();
  let activeCustomerId = (await topologyDb.meta.get("activeCustomerId"))?.value;
  let activeTopologyId = (await topologyDb.meta.get("activeTopologyId"))?.value;

  if (customers.length === 0 || topologies.length === 0) {
    const seeded = await seedInitialData(runtime.demoSeed);
    customers = [seeded.customer];
    topologies = [seeded.topology];
    activeCustomerId = seeded.customer.id;
    activeTopologyId = seeded.topology.id;
  }

  if (!LOCAL_BETA_BUILD) await ensureSeanSpineLeafDemo(activeCustomerId ?? customers[0].id, runtime.demoSeed);
  topologies = await topologyDb.topologies.toArray();

  const unavailableTopologies: Array<{ id: string; customerId: string }> = [];
  const sanitizedTopologies = topologies.flatMap(topology => {
    try { return [safeTopology(topology)]; } catch (error) {
      if (!hasGovernance(topology.project)) throw error;
      unavailableTopologies.push({ id: topology.id, customerId: topology.customerId });
      return [];
    }
  });
  const updates = sanitizedTopologies.filter(topology => {
    const original = topologies.find(row => row.id === topology.id)!;
    return !hasGovernance(original.project) && containsProjectCredentials(original.project);
  });
  if (updates.length > 0) {
    await topologyDb.transaction("rw", topologyDb.topologies, async () => {
      for (const topology of updates) {
        await topologyDb.topologies.update(topology.id, { project: cloneProject(topology.project) });
      }
    });
  }
  topologies = sanitizedTopologies;

  let activeTopology = topologies.find((topology) => topology.id === activeTopologyId);
  if (!activeTopology) activeTopology = sortByUpdatedAt(topologies)[0];
  activeTopologyId = activeTopology?.id;
  activeCustomerId = activeTopology?.customerId;

  await topologyDb.meta.bulkPut([
    { key: "activeCustomerId", value: activeCustomerId ?? "" },
    { key: "activeTopologyId", value: activeTopologyId ?? "" },
  ]);

  return {
    customers: sortByUpdatedAt(customers),
    topologies: sortByUpdatedAt(topologies),
    sites: [],
    currentUser: LOCAL_BETA_BUILD ? undefined : LOCAL_ADMIN_USER,
    localEditing: Boolean(runtime.localEditing),
    unavailableTopologies,
    permissions: { canCreate: true, canWriteAll: true, canReadAll: true },
    activeCustomerId,
    activeTopologyId,
    project: safeProject(activeTopology?.project ?? EMPTY_PROJECT),
  };
}

export const useTopologyStore = create<TopologyStore>((set, get) => {
  const importOperations = new Map<string, string>();
  function writable() {
    if (!LOCAL_BETA_BUILD || USE_SERVER_STORAGE || !get().localEditing) throw new GovernanceError("EAM_READ_ONLY");
  }
  function confirmed(rows: TopologyRecord[], confirmation?: GovernanceConfirmation) {
    for (const row of rows) {
      const snapshot = projectSnapshot(safeProject(row.project));
      if (hasGovernance(row.project) && !confirmation) throw new GovernanceError("EAM_CONFIRMATION_REQUIRED");
      if (confirmation && confirmation.snapshots[row.id] !== snapshot) throw new GovernanceError("EAM_STALE_PREVIEW");
    }
    if (confirmation && Object.keys(confirmation.snapshots).some(id => !rows.some(row => row.id === id))) throw new GovernanceError("EAM_STALE_PREVIEW");
  }
  async function unsupportedTarget(id?: string, customer = false) {
    const rows = USE_SERVER_STORAGE ? get().topologies : await topologyDb.topologies.toArray();
    if (rows.some(row => (customer ? row.customerId === id : row.id === id) && hasGovernance(row.project))) throw new GovernanceError("EAM_PROFILE_UNSUPPORTED");
  }
  async function queued<T>(work: () => Promise<T>) {
    pendingLocalWrites++;
    set({ saving: true, writeError: undefined });
    try { return await queueServerWrite(work); }
    catch (error) { set({ writeError: error instanceof GovernanceError ? "設備治理操作未保存，請重新預覽；原資料已保留。" : "本機儲存失敗，原資料已保留。" }); throw error; }
    finally { set({ saving: --pendingLocalWrites > 0 }); }
  }
  async function localCommand(command: LocalCommand) {
    writable();
    const origin = get().activeTopologyId;
    await queued(async () => {
      await topologyDb.transaction("rw", topologyDb.topologies, topologyDb.customers, topologyDb.meta, async () => {
        writable();
        if (get().activeTopologyId !== origin) throw new GovernanceError("EAM_STALE_PREVIEW");
        const all = await topologyDb.topologies.toArray();
        const customerOperation = ["duplicateCustomer", "deleteCustomer", "renameCustomer"].includes(command.action);
        const targets = customerOperation ? all.filter(row => row.customerId === command.id) : all.filter(row => row.id === (command.id ?? origin));
        for (const row of targets) safeProject(row.project);
        const source = targets[0];
        const timestamp = nowIso();
        const name = command.name?.trim();
        const destructive = ["duplicateCustomer", "duplicateTopology", "deleteCustomer", "deleteTopology", "removeDevice"].includes(command.action) || command.action === "createTopology" && command.copyCurrent;
        if (destructive) confirmed(targets, command.confirmation);
        let select: TopologyRecord | undefined;
        if (command.action === "createCustomer") {
          const empty = makeEmptyCustomer(name); empty.customer.name = name || "新客戶";
          await topologyDb.customers.add(empty.customer); await topologyDb.topologies.add(empty.topology); select = empty.topology;
        } else if (command.action === "renameCustomer") {
          if (name) await topologyDb.customers.update(command.id!, { name, updatedAt: timestamp });
        } else if (command.action === "renameTopology") {
          if (!source) throw new GovernanceError("EAM_TARGET_MISSING");
          assertBackupCapacity(source.project, name || source.name, timestamp);
          if (name) await topologyDb.topologies.update(source.id, { name, updatedAt: timestamp });
        } else if (command.action === "createTopology" || command.action === "duplicateTopology") {
          if (!source) throw new GovernanceError("EAM_TARGET_MISSING");
          const project = cloneProject(command.action === "duplicateTopology" || command.copyCurrent ? source.project : EMPTY_PROJECT);
          delete project.governance;
          select = { ...source, id: uid("topology"), name: name || `${source.name} 複本`, project, createdAt: timestamp, updatedAt: timestamp };
          await topologyDb.topologies.add(select);
        } else if (command.action === "duplicateCustomer") {
          const original = await topologyDb.customers.get(command.id!);
          if (!original) throw new GovernanceError("EAM_TARGET_MISSING");
          const customer = { ...original, id: uid("customer"), name: `${original.name} 複本`, createdAt: timestamp, updatedAt: timestamp };
          await topologyDb.customers.add(customer);
          for (const row of targets.length ? targets : [makeEmptyCustomer().topology]) {
            const project = cloneProject(row.project); delete project.governance;
            const copy = { ...row, id: uid("topology"), customerId: customer.id, project, createdAt: timestamp, updatedAt: timestamp };
            await topologyDb.topologies.add(copy); select ??= copy;
          }
        } else if (command.action === "removeDevice") {
          if (!source) throw new GovernanceError("EAM_TARGET_MISSING");
          const deviceId = command.name!;
          const project = cloneProject(source.project);
          project.devices = project.devices.filter(device => device.id !== deviceId);
          project.links = project.links.filter(link => link.from !== deviceId && link.to !== deviceId);
          if (project.governance) {
            project.governance.records = project.governance.records.filter(record => record.deviceId !== deviceId);
            project.governance.events = project.governance.events.filter(event => event.deviceId !== deviceId);
            if (!project.governance.records.length && !project.governance.events.length) delete project.governance;
          }
          await topologyDb.topologies.update(source.id, { project: safeProject(project), updatedAt: timestamp });
        } else {
          if (!source) throw new GovernanceError("EAM_TARGET_MISSING");
          if (command.action === "deleteCustomer") await topologyDb.customers.delete(command.id!);
          for (const row of targets) await topologyDb.topologies.delete(row.id);
          const rest = all.filter(row => !targets.some(target => target.id === row.id));
          if (command.action === "deleteTopology" && !rest.some(row => row.customerId === source.customerId)) {
            const replacement = { ...makeEmptyCustomer().topology, customerId: source.customerId };
            await topologyDb.topologies.add(replacement); rest.push(replacement);
            if (source.id === origin) select = replacement;
          }
          if (!rest.length) {
            const empty = makeEmptyCustomer();
            await topologyDb.customers.add(empty.customer);
            await topologyDb.topologies.add(empty.topology); select = empty.topology;
          } else if (targets.some(row => row.id === origin)) select = rest.find(row => { try { safeProject(row.project); return true; } catch { return false; } });
        }
        if (select) await topologyDb.meta.bulkPut([{ key: "activeCustomerId", value: select.customerId }, { key: "activeTopologyId", value: select.id }]);
        writable();
        if (get().activeTopologyId !== origin) throw new GovernanceError("EAM_STALE_PREVIEW");
      });
      set(await readActiveData());
    });
  }
  return ({
  customers: [],
  topologies: [],
  sites: [],
  currentUser: LOCAL_BETA_BUILD ? undefined : LOCAL_ADMIN_USER,
  localEditing: false,
  permissions: { canCreate: true, canWriteAll: true, canReadAll: true },
  project: EMPTY_PROJECT,
  ready: false,
  saving: false,
  unavailableTopologies: [],
  devUserEmail: DEFAULT_DEV_USER_EMAIL,

  initialize: async () => {
    if (typeof window === "undefined") return;
    if (LOCAL_BETA_BUILD && USE_SERVER_STORAGE) throw new Error("BTA_STORAGE_MODE_INVALID");
    const devUserEmail = readDevUserEmail();
    if (USE_SERVER_STORAGE) {
      const dataset = await fetchServerDataset();
      set({ ...readStoredActiveState(dataset), devUserEmail, ready: true });
      return;
    }
    const data = await readActiveData();
    set({ ...data, devUserEmail, ready: true });
  },

  setDevUserEmail: async (email) => {
    if (LOCAL_BETA_BUILD) throw new Error("BTA_API_DENIED");
    const nextEmail = email.trim() || DEFAULT_DEV_USER_EMAIL;
    localStorage.setItem(DEV_USER_EMAIL_KEY, nextEmail);
    if (USE_SERVER_STORAGE) {
      set({ ready: false, devUserEmail: nextEmail });
      const dataset = await fetchServerDataset();
      set({ ...readStoredActiveState(dataset), devUserEmail: nextEmail, ready: true });
      return;
    }
    set({ devUserEmail: nextEmail });
  },

  commitGovernance: async (topologyId, intent, operation) => {
    try {
      writable();
      return await queued(async () => {
        const result = await topologyDb.transaction("rw", topologyDb.topologies, async (): Promise<GovernanceResult> => {
          writable();
          if (get().activeTopologyId !== topologyId) throw new GovernanceError("EAM_STALE_PREVIEW");
          const row = await topologyDb.topologies.get(topologyId);
          if (!row) throw new GovernanceError("EAM_TARGET_MISSING");
          const result = applyGovernance(safeProject(row.project), intent, operation);
          if (!result.ok || result.outcome !== "saved") return result;
          assertBackupCapacity(result.project, row.name, operation.at);
          writable();
          if (get().activeTopologyId !== topologyId) throw new GovernanceError("EAM_STALE_PREVIEW");
          await topologyDb.topologies.update(topologyId, { project: safeProject(result.project), updatedAt: operation.at });
          writable();
          return result;
        });
        if (result.ok) set(state => ({
          ...(state.activeTopologyId === topologyId ? { project: cloneProject(result.project) } : {}),
          topologies: state.topologies.map(row => row.id === topologyId ? { ...row, project: cloneProject(result.project), ...(result.outcome === "saved" ? { updatedAt: operation.at } : {}) } : row),
        }));
        return result;
      });
    } catch (error) { return { ok: false, issues: [{ code: error instanceof GovernanceError ? error.code : "EAM_SAVE_FAILED", severity: "error" }] }; }
  },
  removeGovernedDevice: async (topologyId, deviceId, confirmation) => localCommand({ action: "removeDevice", id: topologyId, name: deviceId, confirmation }),

  setProject: async (updater) => {
    const current = get();
    if (LOCAL_BETA_BUILD && !current.localEditing) throw new Error("BTA_PROFILE_INVALID");
    const activeTopologyId = current.activeTopologyId;
    if (LOCAL_BETA_BUILD) {
      if (!activeTopologyId) return;
      pendingLocalWrites++;
      set({ saving: true, writeError: undefined });
      await queueServerWrite(async () => {
        // Derive queued edits from the last committed record, then publish only after commit.
        const saved = await topologyDb.transaction("rw", topologyDb.topologies, async () => {
          writable();
          const record = await topologyDb.topologies.get(activeTopologyId);
          if (!record) throw new Error("Missing local topology");
          writable();
          if (get().activeTopologyId !== activeTopologyId) throw new GovernanceError("EAM_STALE_PREVIEW");
          const committed = safeProject(record.project);
          if (typeof updater !== "function" && projectSnapshot(committed) !== projectSnapshot(current.project)) throw new GovernanceError("EAM_STALE_PREVIEW");
          const next = safeProject(typeof updater === "function" ? updater(cloneProject(committed)) : updater);
          const governanceSnapshot = (project: Project) => projectSnapshot({ devices: [], links: [], groups: [], ...(hasGovernance(project) ? { governance: project.governance } : {}) });
          if (governanceSnapshot(next) !== governanceSnapshot(committed)) throw new GovernanceError("EAM_CONFIRMATION_REQUIRED");
          assertBackupCapacity(next, record.name, nowIso());
          const changes = { project: safeProject(stripProjectCredentials(next)), updatedAt: nowIso() };
          await topologyDb.topologies.update(activeTopologyId, changes);
          writable();
          return changes;
        });
        set((state) => ({
          ...(state.activeTopologyId === activeTopologyId ? { project: cloneProject(saved.project) } : {}),
          topologies: sortByUpdatedAt(state.topologies.map(t => t.id === activeTopologyId ? { ...t, ...saved } : t)),
        }));
      }).catch(() => set({ writeError: "本機儲存失敗，原資料已保留。" })).finally(() => set({ saving: --pendingLocalWrites > 0 }));
      return;
    }
    if (hasGovernance(current.project)) throw new GovernanceError("EAM_PROFILE_UNSUPPORTED");
    await unsupportedTarget(activeTopologyId);
    const nextProject = typeof updater === "function" ? updater(current.project) : updater;
    const persistedProject = safeProject(stripProjectCredentials(nextProject));
    const timestamp = nowIso();
    const nextTopologies = current.topologies.map((topology) =>
      topology.id === activeTopologyId
        ? { ...topology, project: cloneProject(persistedProject), updatedAt: timestamp }
        : topology,
    );
    set({ project: cloneProject(persistedProject), topologies: sortByUpdatedAt(nextTopologies), saving: true });
    if (!activeTopologyId) return;
    if (USE_SERVER_STORAGE) {
      void queueServerWrite(() => serverAction({
        action: "saveProject",
        topologyId: activeTopologyId,
        project: cloneProject(persistedProject),
      }))
        .then((dataset) => set((state) => ({ ...readStoredActiveState(dataset), project: state.project })))
        .finally(() => set({ saving: false }));
      return;
    }

    void topologyDb.transaction("rw", topologyDb.topologies, async () => {
      await unsupportedTarget(activeTopologyId);
      await topologyDb.topologies.update(activeTopologyId, { project: cloneProject(persistedProject), updatedAt: timestamp });
    }).catch(() => set({ writeError: "此版本無法改寫此拓樸，原資料已保留。" }))
      .finally(() => set({ saving: false }));
  },

  saveDeviceCredential: async (projectDeviceId, username, secret) => {
    if (!USE_SERVER_STORAGE) {
      if (username || secret) {
        throw new Error("本機模式尚未提供安全的帳密保存；帳密不會寫入 Project、IndexedDB 或匯出檔。請切換 PostgreSQL server mode 後再儲存設備帳密。");
      }
      return;
    }
    if (!secret) return;
    const topologyId = get().activeTopologyId;
    if (!topologyId) throw new Error("No active topology is available for this credential.");
    await queueServerWrite(() => serverCredentialAction({
      action: "upsert",
      topologyId,
      projectDeviceId,
      kind: "device_admin",
      username: username?.trim() || undefined,
      secret,
    }));
  },

  selectCustomer: async (customerId) => {
    const customerTopologies = sortByUpdatedAt(get().topologies.filter((topology) => topology.customerId === customerId));
    const nextTopology = customerTopologies[0];
    if (!nextTopology) return;

    if (USE_SERVER_STORAGE) {
      saveActiveSelection(customerId, nextTopology.id);
      set({
        activeCustomerId: customerId,
        activeTopologyId: nextTopology.id,
        project: cloneProject(nextTopology.project),
      });
      return;
    }

    await topologyDb.meta.bulkPut([
      { key: "activeCustomerId", value: customerId },
      { key: "activeTopologyId", value: nextTopology.id },
    ]);
    set({
      activeCustomerId: customerId,
      activeTopologyId: nextTopology.id,
      project: cloneProject(nextTopology.project),
    });
  },

  selectTopology: async (topologyId) => {
    const nextTopology = get().topologies.find((topology) => topology.id === topologyId);
    if (!nextTopology) return;

    if (USE_SERVER_STORAGE) {
      saveActiveSelection(nextTopology.customerId, topologyId);
      set({
        activeCustomerId: nextTopology.customerId,
        activeTopologyId: topologyId,
        project: cloneProject(nextTopology.project),
      });
      return;
    }

    await topologyDb.meta.bulkPut([
      { key: "activeCustomerId", value: nextTopology.customerId },
      { key: "activeTopologyId", value: nextTopology.id },
    ]);
    set({
      activeCustomerId: nextTopology.customerId,
      activeTopologyId: topologyId,
      project: cloneProject(nextTopology.project),
    });
  },

  createCustomer: async (name, siteId) => {
    if (LOCAL_BETA_BUILD) return localCommand({ action: "createCustomer", name });
    const trimmed = name.trim();
    if (!trimmed) return;
    if (USE_SERVER_STORAGE) {
      const dataset = await serverAction({ action: "createCustomer", name: trimmed, siteId });
      const newestCustomer = sortByUpdatedAt(dataset.customers)[0];
      set(buildActiveState(dataset, undefined, newestCustomer?.id));
      return;
    }
    const timestamp = nowIso();
    const customer: CustomerRecord = {
      id: uid("customer"),
      name: trimmed,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const topology: TopologyRecord = {
      id: uid("topology"),
      customerId: customer.id,
      siteId: siteId || undefined,
      name: "現況拓樸",
      versionLabel: "v1",
      project: cloneProject(EMPTY_PROJECT),
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    await topologyDb.transaction("rw", topologyDb.customers, topologyDb.topologies, topologyDb.meta, async () => {
      await topologyDb.customers.add(customer);
      await topologyDb.topologies.add(topology);
      await topologyDb.meta.bulkPut([
        { key: "activeCustomerId", value: customer.id },
        { key: "activeTopologyId", value: topology.id },
      ]);
    });

    set((state) => ({
      customers: sortByUpdatedAt([customer, ...state.customers]),
      topologies: sortByUpdatedAt([topology, ...state.topologies]),
      activeCustomerId: customer.id,
      activeTopologyId: topology.id,
      project: cloneProject(topology.project),
    }));
  },

  createTopology: async (name, copyCurrent = true, siteId, confirmation) => {
    if (LOCAL_BETA_BUILD) return localCommand({ action: "createTopology", name, copyCurrent, confirmation });
    await unsupportedTarget(get().activeTopologyId);
    const current = get();
    if (!current.activeCustomerId) return;
    if (USE_SERVER_STORAGE) {
      const dataset = await serverAction({
        action: "createTopology",
        customerId: current.activeCustomerId,
        name: name.trim() || "新拓樸",
        project: safeProject(copyCurrent ? current.project : EMPTY_PROJECT),
        siteId,
      });
      const newestTopology = sortByUpdatedAt(dataset.topologies.filter((topology) => topology.customerId === current.activeCustomerId))[0];
      set(buildActiveState(dataset, newestTopology?.id, current.activeCustomerId));
      return;
    }
    const timestamp = nowIso();
    const siblingCount = current.topologies.filter((topology) => topology.customerId === current.activeCustomerId).length;
    const topology: TopologyRecord = {
      id: uid("topology"),
      customerId: current.activeCustomerId,
      siteId: siteId || undefined,
      ownerUserId: current.currentUser?.id,
      createdByUserId: current.currentUser?.id,
      updatedByUserId: current.currentUser?.id,
      name: name.trim() || `拓樸 ${siblingCount + 1}`,
      versionLabel: `v${siblingCount + 1}`,
      project: safeProject(copyCurrent ? current.project : EMPTY_PROJECT),
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    await topologyDb.transaction("rw", topologyDb.topologies, topologyDb.meta, async () => {
      await topologyDb.topologies.add(topology);
      await topologyDb.meta.bulkPut([
        { key: "activeCustomerId", value: topology.customerId },
        { key: "activeTopologyId", value: topology.id },
      ]);
    });

    set((state) => ({
      topologies: sortByUpdatedAt([topology, ...state.topologies]),
      activeTopologyId: topology.id,
      project: cloneProject(topology.project),
    }));
  },

  importProject: async (project, strategy, name, siteId, confirmation) => {
    if (LOCAL_BETA_BUILD) {
      writable();
      const operation = confirmation?.operation;
      if (!operation && (hasGovernance(project) || hasGovernance(get().project))) throw new GovernanceError("EAM_IMPORT_PREVIEW_REQUIRED");
      if (operation) {
        assertImportPlan(operation.plan, confirmation!.warningAcknowledged);
        if (strategy !== operation.strategy || projectSnapshot(project) !== operation.after || name !== operation.name
          || !operation.operationId || !operation.outputTopologyId || !Number.isFinite(Date.parse(operation.at))) throw new GovernanceError("EAM_OPERATION_CONFLICT");
        if (strategy === "replace" && confirmation?.replaceSnapshot !== operation.before) throw new GovernanceError("EAM_IMPORT_CONFIRM_REQUIRED");
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([
          operation.operationId, operation.targetTopologyId, operation.outputTopologyId, operation.customerId,
          operation.strategy, operation.name, operation.at, operation.before, operation.after,
        ]))));
        const fingerprint = [...digest].map(byte => byte.toString(16).padStart(2, "0")).join("");
        const previous = importOperations.get(operation.operationId);
        if (previous && previous !== fingerprint) throw new GovernanceError("EAM_OPERATION_CONFLICT");
        importOperations.set(operation.operationId, fingerprint);
      }
      const origin = operation?.targetTopologyId ?? get().activeTopologyId;
      const customerId = operation?.customerId ?? get().activeCustomerId;
      const expected = operation?.before ?? projectSnapshot(get().project);
      const outputId = operation?.outputTopologyId ?? (strategy === "new" ? uid("topology") : origin);
      const imported = safeProject(project);
      await queued(async () => {
        await topologyDb.transaction("rw", topologyDb.topologies, topologyDb.meta, async () => {
          writable();
          if (!origin || !customerId || !outputId || get().activeCustomerId !== customerId
            || ![origin, outputId].includes(get().activeTopologyId ?? "")) throw new GovernanceError("EAM_STALE_PREVIEW");
          const row = await topologyDb.topologies.get(origin);
          writable();
          if (get().activeCustomerId !== customerId || ![origin, outputId].includes(get().activeTopologyId ?? "")) throw new GovernanceError("EAM_STALE_PREVIEW");
          if (!row || row.customerId !== customerId) throw new GovernanceError("EAM_TARGET_MISSING");
          if (operation) {
            assertImportPlan(operation.plan, confirmation!.warningAcknowledged);
            const output = strategy === "new" ? await topologyDb.topologies.get(outputId) : row;
            writable();
            if (get().activeCustomerId !== customerId || ![origin, outputId].includes(get().activeTopologyId ?? "")) throw new GovernanceError("EAM_STALE_PREVIEW");
            if (output && output.customerId === customerId && projectSnapshot(safeProject(output.project)) === operation.after
              && (strategy !== "new" || output.name === operation.name)) return;
            if (strategy === "new" && output) throw new GovernanceError("EAM_OPERATION_CONFLICT");
          }
          if (get().activeTopologyId !== origin) throw new GovernanceError("EAM_STALE_PREVIEW");
          if (projectSnapshot(safeProject(row.project)) !== expected) throw new GovernanceError("EAM_STALE_PREVIEW");
          const timestamp = operation?.at ?? nowIso();
          assertBackupCapacity(imported, strategy === "new" ? name?.trim() || "匯入拓樸" : row.name, timestamp);
          if (strategy === "new") {
            const copy = { ...row, id: outputId, name: name?.trim() || "匯入拓樸", project: imported, createdAt: timestamp, updatedAt: timestamp };
            await topologyDb.topologies.add(copy);
            await topologyDb.meta.bulkPut([{ key: "activeCustomerId", value: customerId }, { key: "activeTopologyId", value: copy.id }]);
          } else await topologyDb.topologies.update(origin, { project: imported, updatedAt: timestamp });
          writable();
          if (get().activeTopologyId !== origin || get().activeCustomerId !== customerId) throw new GovernanceError("EAM_STALE_PREVIEW");
        });
        set(await readActiveData());
      });
      return;
    }
    assertExchangeReady(project);
    await unsupportedTarget(get().activeTopologyId);
    const current = get();
    const importedProject = safeProject(project);
    if (!current.activeCustomerId) throw new Error("匯入前必須先選擇客戶。");

    if (strategy === "new") {
      const topologyName = name?.trim() || `匯入拓樸 ${current.topologies.length + 1}`;
      if (USE_SERVER_STORAGE) {
        const dataset = await serverAction({
          action: "createTopology",
          customerId: current.activeCustomerId,
          name: topologyName,
          project: safeProject(importedProject),
          siteId,
        });
        const newestTopology = sortByUpdatedAt(
          dataset.topologies.filter((topology) => topology.customerId === current.activeCustomerId),
        )[0];
        set(buildActiveState(dataset, newestTopology?.id, current.activeCustomerId));
        return;
      }

      const timestamp = nowIso();
      const siblingCount = current.topologies.filter((topology) => topology.customerId === current.activeCustomerId).length;
      const topology: TopologyRecord = {
        id: uid("topology"),
        customerId: current.activeCustomerId,
        ownerUserId: current.currentUser?.id,
        createdByUserId: current.currentUser?.id,
        updatedByUserId: current.currentUser?.id,
        name: topologyName,
        versionLabel: `v${siblingCount + 1}`,
        project: safeProject(importedProject),
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      await topologyDb.transaction("rw", topologyDb.topologies, topologyDb.meta, async () => {
        await topologyDb.topologies.add(topology);
        await topologyDb.meta.bulkPut([
          { key: "activeCustomerId", value: topology.customerId },
          { key: "activeTopologyId", value: topology.id },
        ]);
      });
      set((state) => ({
        topologies: sortByUpdatedAt([topology, ...state.topologies]),
        activeTopologyId: topology.id,
        project: cloneProject(topology.project),
      }));
      return;
    }

    if (!current.activeTopologyId) throw new Error("沒有可更新的目前拓樸。");
    set({ saving: true });
    try {
      if (USE_SERVER_STORAGE) {
        const dataset = await serverAction({
          action: "saveProject",
          topologyId: current.activeTopologyId,
          project: safeProject(importedProject),
        });
        set(buildActiveState(dataset, current.activeTopologyId, current.activeCustomerId));
        return;
      }

      const timestamp = nowIso();
      await topologyDb.topologies.update(current.activeTopologyId, {
        project: safeProject(importedProject),
        updatedAt: timestamp,
      });
      set((state) => ({
        project: safeProject(importedProject),
        topologies: sortByUpdatedAt(state.topologies.map((topology) =>
          topology.id === current.activeTopologyId
            ? { ...topology, project: cloneProject(importedProject), updatedAt: timestamp }
            : topology,
        )),
      }));
    } finally {
      set({ saving: false });
    }
  },

  renameCustomer: async (customerId, name) => {
    if (LOCAL_BETA_BUILD) return localCommand({ action: "renameCustomer", id: customerId, name });
    await unsupportedTarget(customerId, true);
    const trimmed = name.trim();
    if (!trimmed) return;
    if (USE_SERVER_STORAGE) {
      const dataset = await serverAction({ action: "renameCustomer", customerId, name: trimmed });
      set(readStoredActiveState(dataset));
      return;
    }
    const timestamp = nowIso();
    await topologyDb.customers.update(customerId, { name: trimmed, updatedAt: timestamp });
    set((state) => ({
      customers: sortByUpdatedAt(state.customers.map((customer) =>
        customer.id === customerId ? { ...customer, name: trimmed, updatedAt: timestamp } : customer,
      )),
    }));
  },

  renameTopology: async (topologyId, name) => {
    if (LOCAL_BETA_BUILD) return localCommand({ action: "renameTopology", id: topologyId, name });
    await unsupportedTarget(topologyId);
    const trimmed = name.trim();
    if (!trimmed) return;
    if (USE_SERVER_STORAGE) {
      const dataset = await serverAction({ action: "renameTopology", topologyId, name: trimmed });
      set(readStoredActiveState(dataset));
      return;
    }
    const timestamp = nowIso();
    await topologyDb.topologies.update(topologyId, { name: trimmed, updatedAt: timestamp });
    set((state) => ({
      topologies: sortByUpdatedAt(state.topologies.map((topology) =>
        topology.id === topologyId ? { ...topology, name: trimmed, updatedAt: timestamp } : topology,
      )),
    }));
  },

  duplicateCustomer: async (customerId, confirmation) => {
    if (LOCAL_BETA_BUILD) return localCommand({ action: "duplicateCustomer", id: customerId, confirmation });
    await unsupportedTarget(customerId, true);
    const current = get();
    const sourceCustomer = current.customers.find((customer) => customer.id === customerId);
    if (!sourceCustomer) return;
    if (USE_SERVER_STORAGE) {
      const dataset = await serverAction({ action: "duplicateCustomer", customerId });
      const newestCustomer = sortByUpdatedAt(dataset.customers)[0];
      set(buildActiveState(dataset, undefined, newestCustomer?.id));
      return;
    }
    const timestamp = nowIso();
    const customer: CustomerRecord = {
      ...sourceCustomer,
      id: uid("customer"),
      name: `${sourceCustomer.name} 複本`,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const sourceTopologies = current.topologies.filter((topology) => topology.customerId === customerId);
    const topologies = (sourceTopologies.length > 0 ? sourceTopologies : [makeEmptyCustomer().topology]).map((topology, index): TopologyRecord => ({
      ...topology,
      id: uid("topology"),
      customerId: customer.id,
      name: topology.name,
      versionLabel: topology.versionLabel || `v${index + 1}`,
      project: safeProject(topology.project),
      createdAt: timestamp,
      updatedAt: timestamp,
    }));
    const activeTopology = topologies[0];

    await topologyDb.transaction("rw", topologyDb.customers, topologyDb.topologies, topologyDb.meta, async () => {
      await topologyDb.customers.add(customer);
      await topologyDb.topologies.bulkAdd(topologies);
      await topologyDb.meta.bulkPut([
        { key: "activeCustomerId", value: customer.id },
        { key: "activeTopologyId", value: activeTopology.id },
      ]);
    });

    set((state) => ({
      customers: sortByUpdatedAt([customer, ...state.customers]),
      topologies: sortByUpdatedAt([...topologies, ...state.topologies]),
      activeCustomerId: customer.id,
      activeTopologyId: activeTopology.id,
      project: safeProject(activeTopology.project),
    }));
  },

  duplicateTopology: async (topologyId, confirmation) => {
    if (LOCAL_BETA_BUILD) return localCommand({ action: "duplicateTopology", id: topologyId, confirmation });
    await unsupportedTarget(topologyId);
    const current = get();
    const source = current.topologies.find((topology) => topology.id === topologyId);
    if (!source) return;
    if (USE_SERVER_STORAGE) {
      const dataset = await serverAction({ action: "duplicateTopology", topologyId });
      const newestTopology = sortByUpdatedAt(dataset.topologies.filter((topology) => topology.customerId === source.customerId))[0];
      set(buildActiveState(dataset, newestTopology?.id, source.customerId));
      return;
    }
    const timestamp = nowIso();
    const siblingCount = current.topologies.filter((topology) => topology.customerId === source.customerId).length;
    const topology: TopologyRecord = {
      ...source,
      id: uid("topology"),
      name: `${source.name} 複本`,
      versionLabel: `v${siblingCount + 1}`,
      project: safeProject(source.project),
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    await topologyDb.transaction("rw", topologyDb.topologies, topologyDb.meta, async () => {
      await topologyDb.topologies.add(topology);
      await topologyDb.meta.bulkPut([
        { key: "activeCustomerId", value: topology.customerId },
        { key: "activeTopologyId", value: topology.id },
      ]);
    });

    set((state) => ({
      topologies: sortByUpdatedAt([topology, ...state.topologies]),
      activeCustomerId: topology.customerId,
      activeTopologyId: topology.id,
      project: cloneProject(topology.project),
    }));
  },

  deleteCustomer: async (customerId, confirmation) => {
    if (LOCAL_BETA_BUILD) return localCommand({ action: "deleteCustomer", id: customerId, confirmation });
    await unsupportedTarget(customerId, true);
    const current = get();
    if (USE_SERVER_STORAGE) {
      const dataset = await serverAction({ action: "deleteCustomer", customerId });
      set(buildActiveState(dataset));
      return;
    }
    const deletingActive = current.activeCustomerId === customerId;
    let customers = current.customers.filter((customer) => customer.id !== customerId);
    let topologies = current.topologies.filter((topology) => topology.customerId !== customerId);
    let activeCustomerId = current.activeCustomerId;
    let activeTopologyId = current.activeTopologyId;
    let activeProject = current.project;
    let fallback: ReturnType<typeof makeEmptyCustomer> | undefined;

    if (customers.length === 0 || topologies.length === 0) {
      fallback = makeEmptyCustomer();
      customers = [fallback.customer];
      topologies = [fallback.topology];
      activeCustomerId = fallback.customer.id;
      activeTopologyId = fallback.topology.id;
      activeProject = safeProject(fallback.topology.project);
    } else if (deletingActive) {
      const nextTopology = sortByUpdatedAt(topologies)[0];
      activeCustomerId = nextTopology.customerId;
      activeTopologyId = nextTopology.id;
      activeProject = safeProject(nextTopology.project);
    }

    await topologyDb.transaction("rw", topologyDb.customers, topologyDb.topologies, topologyDb.meta, async () => {
      await topologyDb.customers.delete(customerId);
      await topologyDb.topologies.where("customerId").equals(customerId).delete();
      if (fallback) {
        await topologyDb.customers.add(fallback.customer);
        await topologyDb.topologies.add(fallback.topology);
      }
      await topologyDb.meta.bulkPut([
        { key: "activeCustomerId", value: activeCustomerId ?? "" },
        { key: "activeTopologyId", value: activeTopologyId ?? "" },
      ]);
    });

    set({
      customers: sortByUpdatedAt(customers),
      topologies: sortByUpdatedAt(topologies),
      activeCustomerId,
      activeTopologyId,
      project: activeProject,
    });
  },

  deleteTopology: async (topologyId, confirmation) => {
    if (LOCAL_BETA_BUILD) return localCommand({ action: "deleteTopology", id: topologyId, confirmation });
    await unsupportedTarget(topologyId);
    const current = get();
    const deleting = current.topologies.find((topology) => topology.id === topologyId);
    if (!deleting) return;
    if (USE_SERVER_STORAGE) {
      const dataset = await serverAction({ action: "deleteTopology", topologyId });
      set(buildActiveState(dataset, undefined, deleting.customerId));
      return;
    }
    let topologies = current.topologies.filter((topology) => topology.id !== topologyId);
    const customers = current.customers;
    let activeCustomerId = current.activeCustomerId;
    let activeTopologyId = current.activeTopologyId;
    let activeProject = current.project;
    let replacement: TopologyRecord | undefined;

    const remainingForCustomer = topologies.filter((topology) => topology.customerId === deleting.customerId);
    if (remainingForCustomer.length === 0) {
      const timestamp = nowIso();
      replacement = {
        id: uid("topology"),
        customerId: deleting.customerId,
        name: "現況拓樸",
        versionLabel: "v1",
        project: safeProject(EMPTY_PROJECT),
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      topologies = [replacement, ...topologies];
    }

    if (current.activeTopologyId === topologyId) {
      const nextTopology = sortByUpdatedAt(topologies.filter((topology) => topology.customerId === deleting.customerId))[0] ?? sortByUpdatedAt(topologies)[0];
      activeCustomerId = nextTopology.customerId;
      activeTopologyId = nextTopology.id;
      activeProject = safeProject(nextTopology.project);
    }

    await topologyDb.transaction("rw", topologyDb.topologies, topologyDb.meta, async () => {
      await topologyDb.topologies.delete(topologyId);
      if (replacement) await topologyDb.topologies.add(replacement);
      await topologyDb.meta.bulkPut([
        { key: "activeCustomerId", value: activeCustomerId ?? "" },
        { key: "activeTopologyId", value: activeTopologyId ?? "" },
      ]);
    });

    set({
      customers: sortByUpdatedAt(customers),
      topologies: sortByUpdatedAt(topologies),
      activeCustomerId,
      activeTopologyId,
      project: activeProject,
    });
  },
  });
});
