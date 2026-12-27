import type { Capabilities, Checkout, Draft, Pending, Session, Stored, WorkspaceCopy, Save } from "./contract.ts";
import { create, download, edit, grantSchema, send, receiptSchema } from "./contract.ts";
import type { Freeze, Receipt, Grant } from "./contract.ts";
import { leases, requestHash, uncertain, verifyAck } from "./outbox.ts";
import { removalPreview, transition } from "./history.ts";
import { authorize, identity, session } from "./authority.ts";
import { check, canonical, digest, inspect, parse, project, uuid, WorkspaceError } from "./validation.ts";
import type { Clock, Store } from "./vault.ts";
import { vault } from "./vault.ts";

const iso = (ms: number) => new Date(ms).toISOString();
const uuidFor = () => crypto.randomUUID();

function expose(item: Stored): WorkspaceCopy {
  const { grant, generation, removedDevices, removedEvents, previousEdit, ...result } = item;
  void grant; void generation; void removedDevices; void removedEvents; void previousEdit;
  return structuredClone(result);
}

async function enqueue(item: Stored, opId: string) {
  const job: Pending = {
    opId, seq: item.editSeq, phase: "queued", attempts: 0, schema: 2, epoch: item.grant.epoch,
    payload: item.draft, digest: "",
    ...(item.topologyId ? { kind: "save", topologyId: item.topologyId, scopeVersion: item.scopeVersion, baseV: item.baseV }
      : { kind: "create", clientDraftId: item.localId }),
  };
  if (item.base) {
    const removal = removalPreview(item.base, item.draft, item.editSeq, item.baseV);
    if (removal) job.confirmedRemoval = removal;
  }
  job.digest = await requestHash(item.grant.companyId, job);
  item.queued = job;
  if (!item.frozen) item.state = item.topologyId ? "queued" : "newDraft";
}

type Transaction = {
  store: Store; now: number; clock: Clock;
  guard: (item: Stored, write?: boolean, remove?: boolean) => void;
  verify: (checkpoint: () => void) => void;
  requireOnline: () => void;
};

export async function openWorkspace(caps: Capabilities) {
  check(typeof caps?.verifyGrant === "function" && typeof caps?.authorize === "function", "LOCKED");
  const first = session(caps), owner = identity(first);
  check(typeof document !== "undefined" && typeof indexedDB !== "undefined" &&
    typeof BroadcastChannel !== "undefined" && navigator.locks && crypto.subtle, "LOCKED");
  const { companyId, subjectId, workspaceId } = owner;
  const name = "nettopo-company-" + await digest([companyId, subjectId, workspaceId]);
  const db = vault(name);
  const lease = leases(name);
  let closed = false;
  let interrupted = false;
  const channel = new BroadcastChannel(name);
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  function notifyLock() {
    lease.close();
    timers.forEach(clearTimeout);
    timers.clear();
    caps.onLock?.();
  }
  channel.onmessage = event => {
    interrupted = event.data === "interrupted";
    notifyLock();
  };
  function monitor(item: Stored) {
    const id = item.localId;
    clearTimeout(timers.get(id));
    const delay = Date.parse(item.offlineUntil) - current().now;
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      if (!closed) void read(id).catch(() => caps.onLock?.(id));
    }, Math.max(1, delay)));
  }
  function wake() {
    if (closed) return;
    for (const id of timers.keys()) void read(id).catch(() => caps.onLock?.(id));
  }
  globalThis.addEventListener("pageshow", wake);
  document.addEventListener("visibilitychange", wake);
  const keyRef = first.keyRef;
  function current() {
    check(!closed, "LOCKED");
    try {
      const s = session(caps, owner);
      check(s.keyRef === keyRef, "LOCKED");
      return s;
    } catch {
      interrupted = true;
      notifyLock();
      channel.postMessage("interrupted");
      throw new WorkspaceError("LOCKED");
    }
  }

  async function checkpoint(s: Session, forceLock: boolean) {
    let locked = false;
    await db.transaction(s.key, async store => {
      const clock = await store.clock();
      if (!clock) {
        check(!forceLock && !(await store.ids()).length && !(await store.fenced()), "LOCKED");
        return;
      }
      check(clock.keyRef === keyRef, "LOCKED");
      const fenced = await store.fenced();
      locked = forceLock || fenced || s.now < clock.lastSeenAt;
      if (locked) {
        clock.generation++;
        clock.lockedAt = Math.max(clock.lastSeenAt, s.now);
        if (fenced) await store.clearFence();
      }
      if (!locked && s.now === clock.lastSeenAt) return;
      clock.lastSeenAt = Math.max(clock.lastSeenAt, s.now);
      await store.tick(clock);
    });
    if (locked) {
      interrupted = false;
      notifyLock();
      channel.postMessage("locked");
    }
  }

  async function run<T>(task: (tx: Transaction) => Promise<T>): Promise<T> {
    let start: Session;
    try { start = current(); }
    catch {
      if (!closed) await db.fence().catch(() => { });
      throw new WorkspaceError("LOCKED");
    }
    let finalCheck = () => { };
    let rollback = false;
    const watched = new Map<string, Stored>();
    try {
      if (interrupted) await checkpoint(start, true);
      const result = await db.transaction(start.key, async store => {
        const clock = await store.clock() ?? { lastSeenAt: 0, keyRef, generation: 0 };
        check(clock.keyRef === keyRef, "LOCKED");
        check(!await store.fenced(), "LOCKED");
        const now = current().now;
        rollback = now < start.now || now < clock.lastSeenAt;
        check(!rollback, "LOCKED");
        const guards: Array<(s: Session) => void> = [];
        function add(checkpoint: (s: Session) => void) {
          checkpoint(current());
          guards.push(checkpoint);
        }
        finalCheck = () => {
          const s = current();
          rollback = s.now < Math.max(now, clock.lastSeenAt);
          check(!rollback && !interrupted && s.key === start.key, "LOCKED");
          for (const guard of guards) guard(s);
          clock.lastSeenAt = s.now;
        };
        const result = await task({
          store, clock, now,
          verify: add,
          requireOnline: () => add(s => check(s.online === true, "LOCKED")),
          guard: (item, write = false, remove = false) => add(s => {
            check(item.generation === clock.generation, "LOCKED");
            authorize(caps, s, item, write, remove);
            watched.set(item.localId, item);
          }),
        });
        finalCheck();
        await store.tick(clock);
        finalCheck();
        return result;
      });
      finalCheck();
      for (const item of watched.values()) monitor(item);
      return result;
    } catch (e) {
      if (!closed && (rollback || interrupted || (e instanceof WorkspaceError && e.code === "LOCKED"))) {
        try { await checkpoint(start, rollback || interrupted); } catch { interrupted = true; }
      }
      if (e instanceof WorkspaceError) throw e;
      throw new WorkspaceError("IO");
    }
  }

  try {
    await checkpoint(first, false);
    await run(async () => { });
  } catch (error) {
    close();
    if (error instanceof WorkspaceError) throw error;
    throw new WorkspaceError("IO");
  }

  async function recover(store: Store, item: Stored, now: number) {
    if (item.frozen?.phase === "sent" && !await lease.held(item.localId)) {
      uncertain(item, now);
      await store.store(item);
    }
  }

  async function read(localId: string) {
    return run(async ({ store, guard, now }) => {
      const item = await store.load(parse(uuid, localId));
      guard(item);
      await recover(store, item, now);
      return expose(item);
    });
  }

  async function list() {
    return run(async ({ store, guard, now }) => {
      const summaries = [];
      for (const id of await store.ids()) {
        const item = await store.load(id);
        try { guard(item); }
        catch (e) {
          if (e instanceof WorkspaceError && (e.code === "DENIED" || e.code === "LOCKED")) continue;
          throw e;
        }
        await recover(store, item, now);
        summaries.push({ localId: id, name: item.name, state: item.state, editSeq: item.editSeq, offlineUntil: item.offlineUntil });
      }
      return summaries;
    });
  }

  async function createDraft(input: Draft) {
    inspect(input);
    const { name, permit, opId } = parse(create, input), draft = project(input.project);
    check(!permit.resourceId, "LOCKED");
    const hash = await digest(input);
    return run(async ({ store, guard, clock, now }) => {
      const prior = await store.operation(opId);
      if (prior) {
        const item = await store.load(prior.localId);
        guard(item, true);
        check(prior.fingerprint === hash, "OP_REUSE");
        return expose(item);
      }
      const localId = uuidFor();
      check(!clock.lockedAt || Date.parse(permit.issuedAt) > clock.lockedAt, "LOCKED");
      const item: Stored = {
        localId, clientDraftId: localId, name, draft, editSeq: 0, savedAt: iso(now), state: "newDraft",
        offlineUntil: permit.offlineUntil, grant: permit, generation: clock.generation, conflicts: [], removedDevices: [], removedEvents: []
      };
      guard(item, true);
      await enqueue(item, opId);
      await store.store(item);
      await store.remember(opId, { localId, fingerprint: hash });
      return expose(item);
    });
  }

  async function checkout(input: Checkout) {
    inspect(input);
    const data = parse(download, input), draft = project(data.project);
    const { topologyId, customerId, siteId, scopeVersion, grant, expected, V, name, projectHash } = data;
    check(await digest(draft) === projectHash);
    return run(async ({ store, guard, clock, now, requireOnline }) => {
      requireOnline();
      const prior = await store.find(topologyId);
      check(!clock.lockedAt || Date.parse(grant.issuedAt) > clock.lockedAt, "LOCKED");
      const incoming: Stored = {
        topologyId, customerId, siteId, scopeVersion, grant, name, localId: prior?.localId ?? uuidFor(),
        draft, base: draft, baseV: V, baseHash: projectHash, offlineUntil: grant.offlineUntil,
        editSeq: prior ? prior.editSeq + 1 : 0, savedAt: iso(now), state: "clean", generation: clock.generation,
        conflicts: [], removedDevices: prior?.removedDevices ?? [], removedEvents: prior?.removedEvents ?? [],
      };
      guard(incoming);
      if (prior) {
        guard(prior);
        check(prior.customerId === customerId && prior.siteId === siteId && prior.scopeVersion === scopeVersion, "LOCKED");
        check(prior.baseV && BigInt(V.rev) >= BigInt(prior.baseV.rev), "STALE");
        if (V.rev === prior.baseV.rev) {
          check(projectHash === prior.baseHash, "STALE");
          return expose(prior);
        }
        // Refresh is not an import path: known history cannot be stripped by
        // presenting a newer version number with a different projection.
        check(prior.base);
        const published = { ...prior, draft: prior.base, removedDevices: [], removedEvents: [] };
        const removed = removalPreview(prior.base, draft, prior.editSeq, prior.baseV);
        const delta = transition(published, draft, removed);
        if (prior.state !== "clean" || expected?.editSeq !== prior.editSeq || canonical(expected.baseV) !== canonical(prior.baseV)) {
          if (!prior.conflicts.some(c => c.remoteV?.rev === V.rev)) {
            prior.conflicts.push({
              caseId: uuidFor(), localSeq: prior.editSeq, local: prior.draft, base: prior.base, baseV: prior.baseV,
              remote: draft, remoteV: V, createdAt: iso(now)
            });
            prior.state = "conflict";
            await store.store(prior);
          }
          return expose(prior);
        }
        if (removed) {
          incoming.removedDevices.push(...removed.deviceIds);
          incoming.removedEvents.push(...delta.removedEvents);
        }
      } else check(!expected, "STALE");
      await store.store(incoming);
      return expose(incoming);
    });
  }

  async function save(input: Save) {
    inspect(input);
    const { localId, editSeq, opId, confirmedRemoval } = parse(edit, input), draft = project(input.project);
    const hash = await digest(input);
    return run(async ({ store, guard, now }) => {
      const item = await store.load(localId);
      guard(item, true);
      const prior = await store.operation(opId);
      if (prior) {
        check(prior.localId === localId && prior.fingerprint === hash, "OP_REUSE");
        return expose(item);
      }
      check(item.state !== "conflict" && editSeq <= item.editSeq, "STALE");
      // A concurrent proposal must extend the history it actually saw, not
      // the winner's new events. It remains a candidate, never a queued write.
      const base = item.previousEdit?.editSeq === editSeq ? { ...item, ...item.previousEdit } : item;
      const delta = transition(base, draft, confirmedRemoval);
      if (delta.removal) guard(item, true, true);
      if (item.editSeq !== editSeq) {
        item.conflicts.push({
          caseId: uuidFor(), localSeq: item.editSeq, local: item.draft, base: item.base, baseV: item.baseV,
          candidate: draft, createdAt: iso(now)
        });
        item.state = "conflict";
        await store.store(item);
        await store.remember(opId, { localId, fingerprint: hash });
        return expose(item);
      }
      if (canonical(item.draft) === canonical(draft)) return expose(item);
      item.previousEdit = { draft: item.draft, editSeq: item.editSeq, baseV: item.baseV };
      if (delta.removal) {
        item.removedDevices.push(...delta.removal.deviceIds);
        item.removedEvents.push(...delta.removedEvents);
      }
      item.editSeq++;
      item.draft = draft;
      item.savedAt = iso(now);
      await enqueue(item, opId);
      await store.store(item);
      await store.remember(opId, { localId, fingerprint: hash });
      return expose(item);
    });
  }

  async function revalidate(localId: string, permission: Grant) {
    inspect(permission);
    const grant = parse(grantSchema, permission);
    return run(async ({ store, requireOnline, clock, guard }) => {
      requireOnline();
      const item = await store.load(parse(uuid, localId));
      check(grant.resourceId === (item.topologyId ?? localId) && item.grant.epoch === grant.epoch
        && grant.grantId !== item.grant.grantId && grant.issuedAt > item.grant.issuedAt
        && (!clock.lockedAt || Date.parse(grant.issuedAt) >= clock.lockedAt), "LOCKED");
      item.generation = clock.generation;
      item.grant = grant;
      item.offlineUntil = grant.offlineUntil;
      guard(item);
      await store.store(item);
      return expose(item);
    });
  }

  async function lock() {
    try { await checkpoint(current(), true); }
    catch { throw new WorkspaceError("LOCKED"); }
  }

  async function freeze(input: Freeze) {
    inspect(input);
    const { localId, opId, editSeq, target } = parse(send, input);
    check(await lease.acquire(localId), "BUSY");
    try {
      return await run(async ({ store, guard, requireOnline, now, verify }) => {
        requireOnline();
        const item = await store.load(localId);
        guard(item, true);
        check(item.state !== "conflict", "STALE");
        const job = item.frozen ?? item.queued;
        check(job && job.opId === opId && job.seq === editSeq, "STALE");
        if (job.confirmedRemoval) guard(item, true, true);
        if (item.frozen) {
          check(job.phase === "uncertain", "BUSY");
          check(!target || canonical(job.target) === canonical(target), "OP_REUSE");
          check(!job.nextRetryAt || now >= Date.parse(job.nextRetryAt), "BUSY");
        } else {
          if (job.kind === "create") {
            check(target, "DENIED");
            job.target = target;
          } else check(!target);
          job.digest = await requestHash(owner.companyId, job);
          item.frozen = job;
          delete item.queued;
        }
        if (job.kind === "create") verify(() =>
          check(job.target && caps.verifyTarget?.({ ...job.target }, localId) === true, "DENIED"));
        job.phase = "sent";
        job.attempts++;
        delete job.nextRetryAt;
        item.state = "sent";
        await store.store(item);
        return expose(item);
      });
    } catch (e) {
      lease.release(localId);
      throw e;
    }
  }

  async function markUncertain(localId: string, opId: string) {
    check(lease.has(localId), "BUSY");
    const result = await run(async ({ store, guard, now }) => {
      const item = await store.load(parse(uuid, localId));
      guard(item);
      check(item.frozen?.opId === parse(uuid, opId), "STALE");
      uncertain(item, now);
      await store.store(item);
      return expose(item);
    });
    lease.release(localId);
    return result;
  }

  async function acknowledge(localId: string, input: Receipt, permission?: Grant) {
    inspect(input);
    if (permission !== undefined) inspect(permission);
    const receipt = parse(receiptSchema, input);
    const grant = permission === undefined ? undefined : parse(grantSchema, permission);
    const result = await run(async ({ store, guard, requireOnline, now, verify }) => {
      requireOnline();
      const item = await store.load(parse(uuid, localId));
      guard(item, true);
      const job = await verifyAck(item, receipt);
      verify(() => check(caps.verifyReceipt?.({ ...receipt }, {
        localId, topologyId: receipt.topologyId,
        siteId: job.target?.siteId ?? item.siteId, customerId: job.target?.customerId ?? item.customerId,
        scopeVersion: receipt.scopeVersion
      }) === true, "DENIED"));
      check(Date.parse(receipt.committedAt) <= now, "STALE");
      if (job.kind === "create") {
        check(grant && job.target, "LOCKED");
        const linked = {
          ...item, topologyId: receipt.topologyId, siteId: job.target.siteId, customerId: job.target.customerId,
          name: job.target.name, scopeVersion: receipt.scopeVersion, grant, offlineUntil: grant.offlineUntil,
          baseV: { epoch: receipt.epoch, rev: receipt.resultRev }
        };
        guard(linked, true);
        if (await store.find(receipt.topologyId)) {
          item.state = "conflict";
          item.conflicts.push({ caseId: uuidFor(), localSeq: item.editSeq, local: item.draft, createdAt: iso(now) });
          await store.store(item);
          return expose(item);
        }
        // Keep the old grant and resource in the original guard until commit.
        const previous = { ...item };
        guard(previous, true);
        Object.assign(item, linked);
      } else check(!grant);
      item.baseV = { epoch: receipt.epoch, rev: receipt.resultRev };
      item.baseHash = receipt.projectHash;
      item.base = job.payload;
      item.lastAckAt = receipt.committedAt;
      delete item.frozen;
      item.state = "clean";
      if (item.editSeq > job.seq) {
        const rebasedId = uuidFor();
        await enqueue(item, rebasedId);
        await store.remember(rebasedId, { localId, fingerprint: item.queued!.digest });
      }
      if (item.conflicts.length) item.state = "conflict";
      await store.store(item);
      return expose(item);
    });
    lease.release(localId);
    return result;
  }

  function close() {
    closed = true;
    channel.close();
    globalThis.removeEventListener("pageshow", wake);
    document.removeEventListener("visibilitychange", wake);
    timers.forEach(clearTimeout);
    timers.clear();
    lease.close();
    db.close();
  }
  return { createDraft, checkout, save, read, list, freeze, markUncertain, acknowledge, revalidate, lock, close };
}
