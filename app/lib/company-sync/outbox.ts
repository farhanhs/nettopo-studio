import Dexie from "dexie";
import type { Pending, Stored, Receipt } from "./contract.ts";
import { check, digest, WorkspaceError } from "./validation.ts";

// The browser owns the lease, not an expiring timestamp. A dead page releases
// its locks even when no unload handler executes.
export function leases(partition: string) {
  const active = new Map<string, () => void>();
  async function acquire(id: string) {
    check(navigator.locks && !active.has(id), "BUSY");
    let release!: () => void;
    const hold = new Promise<void>(done => { release = done; });
    const acquired = await new Promise<boolean>((resolve, reject) => {
      navigator.locks.request(partition + ":" + id, { ifAvailable: true }, lock => {
        resolve(Boolean(lock));
        if (lock) return hold;
      }).catch(() => reject(new WorkspaceError("LOCKED")));
    });
    if (acquired) active.set(id, release);
    return acquired;
  }
  function release(id: string) {
    active.get(id)?.();
    active.delete(id);
  }
  async function held(id: string) {
    const snapshot = await Dexie.waitFor(navigator.locks.query());
    return snapshot.held?.some(lock => lock.name === partition + ":" + id);
  }
  return { acquire, release, held, has: (id: string) => active.has(id), close: () => Array.from(active.keys()).forEach(release) };
}

export function uncertain(item: Stored, now: number) {
  const job = item.frozen;
  check(job && job.phase === "sent", "STALE");
  job.phase = "uncertain";
  if (job.attempts <= 3) job.nextRetryAt = new Date(now + 1000 * 2 ** job.attempts).toISOString();
  else delete job.nextRetryAt;
  if (item.state !== "conflict") item.state = "uncertain";
}

// Transport metadata (attempt count, backoff, phase) is not request content.
export function requestHash(companyId: string, job: Pending) {
  const { kind, opId, schema, epoch, clientDraftId, target, topologyId, baseV, scopeVersion, confirmedRemoval, payload } = job;
  return Dexie.waitFor(digest({
    companyId, kind, opId, syncSchema: schema, epoch, clientDraftId, target,
    topologyId, baseV, scopeVersion, confirmedRemoval, project: payload
  }));
}

export async function verifyAck(item: Stored, receipt: Receipt) {
  const job = item.frozen;
  check(job && job.opId === receipt.opId && job.digest === receipt.requestHash && job.epoch === receipt.epoch
    && job.seq <= item.editSeq && receipt.projectHash === await Dexie.waitFor(digest(job.payload)), "STALE");
  if (job.kind === "create") {
    check(job.target && !item.topologyId && receipt.clientDraftId === item.localId && !receipt.baseRev && receipt.resultRev === "1", "STALE");
  } else {
    check(!receipt.clientDraftId && job.baseV && job.baseV.rev === receipt.baseRev && job.topologyId === receipt.topologyId
      && item.baseV?.rev === job.baseV.rev && receipt.scopeVersion === job.scopeVersion
      && BigInt(job.baseV.rev) + 1n === BigInt(receipt.resultRev), "STALE");
  }
  return job;
}
