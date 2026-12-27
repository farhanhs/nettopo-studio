import type { Capabilities, Grant, Principal, Resource, Session, Stored } from "./contract.ts";
import { principal } from "./contract.ts";
import { check, WorkspaceError } from "./validation.ts";

export const day = 24 * 60 * 60 * 1000;
export function identity(s: Session): Principal {
  return { companyId: s.companyId, workspaceId: s.workspaceId, subjectId: s.subjectId, epoch: s.epoch };
}
export function binding(item: Resource): Resource {
  const { localId, topologyId, customerId, siteId, scopeVersion } = item;
  return { localId, topologyId, customerId, siteId, scopeVersion };
}
export function session(caps: Capabilities, expected?: Principal): Session {
  try {
    const s = caps.current();
    check(s.unlocked === true && s.trusted === true && Number.isSafeInteger(s.now) && s.now > 0);
    check(typeof s.keyRef === "string" && s.keyRef.length > 0);
    check(s.key instanceof CryptoKey && !s.key.extractable && s.key.type === "secret" && s.key.algorithm.name === "AES-GCM"
      && (s.key.algorithm as AesKeyAlgorithm).length === 256 && s.key.usages.includes("encrypt") && s.key.usages.includes("decrypt"));
    const p = identity(s);
    check(principal.safeParse(p).success && (!expected || same(p, expected)));
    return { ...s };
  } catch {
    throw new WorkspaceError("LOCKED");
  }
}
function same(a: Principal, b: Principal) {
  return a.companyId === b.companyId && a.subjectId === b.subjectId && a.workspaceId === b.workspaceId && a.epoch === b.epoch;
}

export function authorize(caps: Capabilities, s: Session, item: Stored, write: boolean, remove = false) {
  const grant: Grant = item.grant;
  const issued = Date.parse(grant.issuedAt), until = Date.parse(grant.offlineUntil);
  check(same(s, grant) && issued <= s.now && s.now < until && until - issued <= day, "LOCKED");
  if (item.topologyId) {
    check(grant.resource === "topology" && grant.resourceId === item.topologyId && grant.scopeVersion === item.scopeVersion
      && grant.access !== "create" && !grant.permitId && item.baseV?.epoch === s.epoch, "LOCKED");
  } else {
    check(grant.resource === "draft" && grant.access === "create" && grant.permitId && !grant.scopeVersion
      && (!grant.resourceId || grant.resourceId === item.localId), "LOCKED");
  }
  check(caps.verifyGrant({ ...grant }, binding(item)) === true, "LOCKED");
  const rights = caps.authorize(binding(item));
  check(rights?.read === true, "DENIED");
  if (write || item.draft.governance || item.base?.governance || item.frozen?.payload.governance ||
    item.conflicts.some(c => c.candidate?.governance || c.remote?.governance || c.local.governance || c.base?.governance)) {
    check(rights.governanceRead === true, "DENIED");
  }
  if (write) check(grant.access !== "read" && rights.write === true && rights.governanceWrite === true, "DENIED");
  if (remove) check(rights.remove === true, "DENIED");
}
