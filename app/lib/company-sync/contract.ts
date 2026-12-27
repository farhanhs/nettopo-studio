import { z } from "zod";
import type { Project } from "../topology-types.ts";
import { id, title, uuid, seq, version, iso, hash, removal } from "./validation.ts";

export const principal = z.strictObject({ companyId: uuid, subjectId: id, workspaceId: uuid, epoch: uuid });
export const grantSchema = principal.extend({
  grantId: uuid, resource: z.enum(["draft", "topology"]), resourceId: id.optional(),
  permitId: uuid.optional(), scopeVersion: uuid.optional(), access: z.enum(["read", "write", "create"]),
  issuedAt: iso, offlineUntil: iso, signedProof: z.string().min(1).max(8192),
});
export const download = z.strictObject({
  syncSchema: z.literal(2), topologyId: id, customerId: id, siteId: id, name: title, V: version,
  scopeVersion: uuid, project: z.unknown(), projectHash: hash, grant: grantSchema,
  expected: z.strictObject({ editSeq: seq, baseV: version }).optional(),
});
export const create = z.strictObject({ name: title, project: z.unknown(), permit: grantSchema, opId: uuid });
export const edit = z.strictObject({ localId: uuid, editSeq: seq, opId: uuid, project: z.unknown(), confirmedRemoval: removal.optional() });
export const targetSchema = z.strictObject({ customerId: id, siteId: id, targetVersion: uuid, name: title, firstGrantId: uuid.optional() });
export const send = z.strictObject({ localId: uuid, editSeq: seq, opId: uuid, target: targetSchema.optional() });
export const receiptSchema = z.strictObject({
  opId: uuid, clientDraftId: uuid.optional(), topologyId: id, epoch: uuid, baseRev: version.shape.rev.optional(),
  resultRev: version.shape.rev, scopeVersion: uuid, requestHash: hash, projectHash: hash, committedAt: iso,
});
export type Grant = z.infer<typeof grantSchema>;
export type Target = z.infer<typeof targetSchema>;
export type Receipt = z.infer<typeof receiptSchema>;
export type Version = z.infer<typeof version>;
export type Principal = z.infer<typeof principal>;
export type Session = Principal & {
  keyRef: string; key: CryptoKey; now: number; trusted: boolean; unlocked: boolean; online: boolean;
};
export type Resource = { localId: string; topologyId?: string; customerId?: string; siteId?: string; scopeVersion?: string };
export type Rights = { read: boolean; write: boolean; governanceRead: boolean; governanceWrite: boolean; remove: boolean };
export interface Capabilities {
  // Synchronous snapshots from the trusted host; never perform network IO inside a transaction.
  current(): Session;
  verifyGrant(grant: Grant, resource: Resource): boolean;
  authorize(resource: Resource): Rights;
  verifyTarget?(target: Target, localId: string): boolean;
  verifyReceipt?(receipt: Receipt, resource: Resource): boolean;
  onLock?(localId?: string): void;
}
export type Pending = {
  kind: "create" | "save"; opId: string; seq: number; schema: 2; payload: Project; digest: string;
  phase: "queued" | "sent" | "uncertain"; attempts: number; nextRetryAt?: string;
  epoch: string; clientDraftId?: string; topologyId?: string; baseV?: Version; scopeVersion?: string;
  target?: Target; confirmedRemoval?: z.infer<typeof removal>;
};
export type WorkspaceCopy = Resource & {
  clientDraftId?: string; name: string; baseV?: Version; baseHash?: string; base?: Project;
  draft: Project; editSeq: number; savedAt: string; lastAckAt?: string;
  state: "newDraft" | "clean" | "queued" | "sent" | "uncertain" | "conflict";
  queued?: Pending; frozen?: Pending; offlineUntil: string;
  conflicts: {
    caseId: string; localSeq: number; local: Project; base?: Project; baseV?: Version;
    remote?: Project; remoteV?: Version; candidate?: Project; createdAt: string
  }[];
};
export type Stored = WorkspaceCopy & {
  grant: Grant; generation: number; removedDevices: string[]; removedEvents: string[];
  previousEdit?: { draft: Project; editSeq: number; baseV?: Version };
};
export type Save = Omit<z.infer<typeof edit>, "project"> & { project: Project };
export type Checkout = Omit<z.infer<typeof download>, "project"> & { project: Project };
export type Draft = Omit<z.infer<typeof create>, "project"> & { project: Project };
export type Freeze = z.infer<typeof send>;
