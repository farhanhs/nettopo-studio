import { z } from "zod";
import type { Project } from "./topology-types.ts";

export const GOVERNANCE_FIELDS = ["recordKind", "lifecycleStatus", "assetNumber", "serialNumber", "custodianName", "custodianUnit", "purpose"] as const;
export const RECORD_KINDS = ["unspecified", "individual", "aggregate", "nonPhysical"] as const;
export const LIFECYCLE_STATUSES = ["unknown", "inUse", "spare", "maintenance", "retired"] as const;
export type GovernanceField = typeof GOVERNANCE_FIELDS[number];
export type GovernanceIssue = { code: string; field?: GovernanceField | "reason" | "actorLabel" | "quantity"; severity: "error" | "warning" };
export class GovernanceError extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.name = "GovernanceError"; this.code = code; }
}

export function hasGovernance(value: unknown): boolean {
  return Boolean(value && typeof value === "object" && Object.hasOwn(value, "governance"));
}

function sensitive(value: string) {
  const text = value.normalize("NFKC");
  return /(?:password|passwd|secret|token|credential|api.?key|private.?key|username|密碼|帳號|金鑰|憑證)\s*[:=：]/i.test(text)
    || /\b(?:Bearer\s+\S+|sk-[\w-]{12,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/i.test(text)
    || /[a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:[^\s/@]+@/i.test(text)
    || /-----BEGIN [^-]*PRIVATE KEY-----/.test(text);
}

function text(max: number) {
  return z.string().refine(value => !/[\u0000-\u001f\u007f-\u009f]/u.test(value), "EAM_TEXT_INVALID")
    .transform(value => value.trim().normalize("NFC"))
    .refine(value => [...value].length <= max, "EAM_TEXT_LIMIT")
    .refine(value => !sensitive(value), "EAM_SECRET_REJECTED");
}
const optionalText = (max: number) => text(max).transform(value => value || undefined).optional();
const fields = {
  recordKind: z.enum(RECORD_KINDS).default("unspecified"),
  lifecycleStatus: z.enum(LIFECYCLE_STATUSES).default("unknown"),
  assetNumber: optionalText(64), serialNumber: optionalText(64),
  custodianName: optionalText(80), custodianUnit: optionalText(120), purpose: optionalText(240),
};
const id = z.string().min(1).max(128);
export const GovernanceRecordSchema = z.object({ deviceId: id, ...fields }).strict();
const historyFields = { ...fields, recordKind: z.enum(RECORD_KINDS), lifecycleStatus: z.enum(LIFECYCLE_STATUSES) };
const changeSchemas = GOVERNANCE_FIELDS.map(field => z.object({
  field: z.literal(field), before: historyFields[field].nullable(), after: historyFields[field].nullable(),
}).strict());
const ChangeSchema = z.union([changeSchemas[0], changeSchemas[1], ...changeSchemas.slice(2)])
  .refine(change => change.before !== undefined && change.after !== undefined && change.before !== change.after, "EAM_CHANGE_INVALID");
const EventSchema = z.object({
  eventId: z.uuid(), deviceId: id,
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/).refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value),
  actorLabel: optionalText(80), reason: optionalText(160), changes: z.array(ChangeSchema).min(1).max(7),
}).strict().refine(event => event.changes.every((change, index, array) => index === 0 || GOVERNANCE_FIELDS.indexOf(array[index - 1].field) < GOVERNANCE_FIELDS.indexOf(change.field)), "EAM_CHANGE_ORDER")
  .refine(event => !event.changes.some(change => change.field === "lifecycleStatus") || Boolean(event.reason), "EAM_REASON_REQUIRED");
export const GovernanceSchema = z.object({ governanceVersion: z.literal(1), records: z.array(GovernanceRecordSchema).max(5000), events: z.array(EventSchema).max(1000) }).strict();
export type GovernanceRecord = z.infer<typeof GovernanceRecordSchema>;
export type GovernanceEvent = z.infer<typeof EventSchema>;
export type GovernanceR1 = z.infer<typeof GovernanceSchema>;
export type GovernanceIntent = { deviceId: string; record: Omit<GovernanceRecord, "deviceId">; quantity?: number; actorLabel?: string; reason?: string };
export type GovernanceOperation = { eventId: string; at: string; expectedSnapshot: string };
export type GovernanceResult = { ok: true; project: Project; issues: GovernanceIssue[]; outcome: "saved" | "already-saved" | "noop" } | { ok: false; issues: GovernanceIssue[] };
const failure = (code: string, field?: GovernanceIssue["field"]): GovernanceResult => ({ ok: false, issues: [{ code, field, severity: "error" }] });
export const defaultRecord = (deviceId: string): GovernanceRecord => ({ deviceId, recordKind: "unspecified", lifecycleStatus: "unknown" });

export function projectSnapshot(project: Project): string {
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => [k, canonical(v)])) : value;
  return JSON.stringify(canonical(project));
}

export function validate(project: Project): GovernanceResult {
  if (!hasGovernance(project)) return { ok: true, project: structuredClone(project), issues: [], outcome: "noop" };
  if (Array.isArray(project.governance?.events) && project.governance.events.length > 1000) return failure("EAM_EVENT_LIMIT");
  if (Array.isArray(project.governance?.records) && project.governance.records.length > 5000) return failure("EAM_RECORD_LIMIT");
  const parsed = GovernanceSchema.safeParse(project.governance);
  if (!parsed.success) return failure("EAM_INVALID_GOVERNANCE");
  const governance = parsed.data;
  if (!Array.isArray(project.devices) || project.devices.some(device => !device || typeof device.id !== "string")) return failure("EAM_REFERENCE_INVALID");
  const devices = new Map(project.devices.map(device => [device.id, device]));
  const records = new Set<string>(), eventIds = new Set<string>(), counts = new Map<string, number>();
  const warnings: GovernanceIssue[] = [];
  for (const record of governance.records) {
    const device = devices.get(record.deviceId);
    if (!device || records.has(record.deviceId)) return failure("EAM_REFERENCE_INVALID");
    records.add(record.deviceId);
    const quantity = device.quantity ?? 1;
    if ((record.recordKind === "individual" || record.recordKind === "nonPhysical") && quantity !== 1
      || record.recordKind === "aggregate" && quantity <= 1) return failure("EAM_QUANTITY_KIND", "recordKind");
    if (record.recordKind !== "individual" && (record.assetNumber || record.serialNumber)) return failure("EAM_IDENTITY_KIND", "recordKind");
  }
  for (const event of governance.events) {
    if (!records.has(event.deviceId) || eventIds.has(event.eventId)) return failure("EAM_REFERENCE_INVALID");
    eventIds.add(event.eventId);
    const count = (counts.get(event.deviceId) ?? 0) + 1;
    if (count > 50) return failure("EAM_EVENT_LIMIT");
    counts.set(event.deviceId, count);
  }
  for (const field of ["assetNumber", "serialNumber"] as const) {
    const seen = new Set<string>();
    for (const record of governance.records) {
      const value = record[field]?.replace(/[A-Z]/g, c => c.toLowerCase());
      if (!value || ["unknown", "n/a", "未知", "待確認"].includes(value)) continue;
      if (seen.has(value)) warnings.push({ code: "EAM_IDENTITY_DUPLICATE", field, severity: "warning" });
      seen.add(value);
    }
  }
  if (new TextEncoder().encode(JSON.stringify(governance)).length > 1024 * 1024) return failure("EAM_SIZE_LIMIT");
  return { ok: true, project: { ...structuredClone(project), governance }, issues: warnings, outcome: "noop" };
}

export function requireValidGovernance(project: Project): Project {
  const result = validate(project);
  if (!result.ok) throw new GovernanceError(result.issues[0].code);
  return result.project;
}

const IntentSchema = z.object({ deviceId: id, record: z.object(fields).strict(), quantity: z.number().int().min(1).max(10000).optional(), actorLabel: optionalText(80), reason: optionalText(160) }).strict();
function parseIntent(intent: GovernanceIntent) {
  const result = IntentSchema.safeParse(intent);
  if (result.success) return { ok: true as const, value: result.data };
  const field = result.error.issues[0]?.path.at(-1);
  return { ok: false as const, issue: { code: "EAM_INPUT_INVALID", severity: "error" as const,
    field: typeof field === "string" && [...GOVERNANCE_FIELDS, "quantity", "reason", "actorLabel"].includes(field) ? field as GovernanceIssue["field"] : undefined } };
}

export function preview(project: Project, intent: GovernanceIntent): GovernanceResult {
  const source = validate(project);
  if (!source.ok) return source;
  const parsed = parseIntent(intent);
  if (!parsed.ok) return { ok: false, issues: [parsed.issue] };
  const value = parsed.value;
  if (!project.devices.some(device => device.id === value.deviceId)) return failure("EAM_TARGET_MISSING");
  const before = source.project.governance?.records.find(record => record.deviceId === value.deviceId) ?? defaultRecord(value.deviceId);
  if (before.lifecycleStatus !== value.record.lifecycleStatus && !value.reason) return failure("EAM_REASON_REQUIRED", "reason");
  const next = structuredClone(source.project);
  if (value.quantity !== undefined) next.devices = next.devices.map(device => device.id === value.deviceId && (device.quantity ?? 1) !== value.quantity ? { ...device, quantity: value.quantity } : device);
  const record = { ...value.record, deviceId: value.deviceId };
  const changed = GOVERNANCE_FIELDS.some(field => (before[field] ?? null) !== (record[field] ?? null));
  if (changed) {
    next.governance ??= { governanceVersion: 1, records: [], events: [] };
    next.governance.records = [...next.governance.records.filter(item => item.deviceId !== value.deviceId), record];
  }
  const result = validate(next);
  if (!result.ok) return result;
  return { ...result, outcome: projectSnapshot(source.project) === projectSnapshot(result.project) ? "noop" : "saved" };
}

export function apply(project: Project, intent: GovernanceIntent, operation: GovernanceOperation): GovernanceResult {
  const parsed = parseIntent(intent);
  if (!parsed.ok) return { ok: false, issues: [parsed.issue] };
  const source = validate(project);
  if (!source.ok) return source;
  const prior = source.project.governance?.events.find(event => event.eventId === operation.eventId);
  if (prior || projectSnapshot(source.project) !== operation.expectedSnapshot) {
    // Replay requires the exact previous snapshot and resulting operation, not merely an event ID.
    let base: Project;
    try { base = JSON.parse(operation.expectedSnapshot); } catch { return failure("EAM_STALE_PREVIEW"); }
    if (!base || typeof base !== "object" || base.governance?.events?.some(event => event.eventId === operation.eventId)) return failure("EAM_OPERATION_CONFLICT");
    const checkedBase = validate(base);
    if (!checkedBase.ok || projectSnapshot(checkedBase.project) !== operation.expectedSnapshot) return failure("EAM_STALE_PREVIEW");
    const replay = apply(base, intent, operation);
    if (!replay.ok || projectSnapshot(replay.project) !== projectSnapshot(source.project)) return failure("EAM_OPERATION_CONFLICT");
    return { ...source, outcome: "already-saved" };
  }
  const next = preview(source.project, parsed.value);
  if (!next.ok || next.outcome === "noop") return next;
  const before = source.project.governance?.records.find(record => record.deviceId === intent.deviceId) ?? defaultRecord(intent.deviceId);
  const after = next.project.governance?.records.find(record => record.deviceId === intent.deviceId) ?? before;
  const changes = GOVERNANCE_FIELDS.filter(field => (before[field] ?? null) !== (after[field] ?? null))
    .map(field => ({ field, before: before[field] ?? null, after: after[field] ?? null }));
  if (changes.length) {
    const event = EventSchema.safeParse({ eventId: operation.eventId, at: operation.at, deviceId: intent.deviceId, actorLabel: parsed.value.actorLabel, reason: parsed.value.reason, changes });
    if (!event.success) return failure("EAM_EVENT_INVALID");
    next.project.governance!.events.push(event.data);
  }
  const final = validate(next.project);
  return final.ok ? { ...final, outcome: "saved" } : final;
}

export function projectForSharing(project: Project, sharing: "safe" | "full"): Project {
  const result = requireValidGovernance(project);
  if (sharing === "safe") delete result.governance;
  return result;
}

export function assertExchangeReady(project: Project) {
  if (hasGovernance(project)) throw new GovernanceError("EAM_EXCHANGE_PENDING");
}

export function assertBackupCapacity(project: Project, topologyName: string | undefined, at: string) {
  if (!hasGovernance(project)) return;
  const bytes = new TextEncoder().encode(JSON.stringify({ kind: "nettopo-project", schemaVersion: 2, sharing: "full", exportedAt: at, topologyName, project }));
  if (bytes.length > 10 * 1024 * 1024) throw new GovernanceError("EAM_BACKUP_LIMIT");
}
