import { z } from "zod";
import type { Project } from "../topology-types.ts";
import { validateProject } from "../topology-validation.ts";
import { projectSnapshot } from "../equipment-governance.ts";

export type Code = "INVALID" | "LOCKED" | "DENIED" | "STALE" | "OP_REUSE" | "IO" | "BUSY" | "NOT_FOUND";
export class WorkspaceError extends Error {
  readonly code: Code;
  constructor(code: Code) {
    super(code);
    this.code = code;
  }
}
export function check(condition: unknown, code: Code = "INVALID"): asserts condition {
  if (!condition) throw new WorkspaceError(code);
}

function safeText(value: string) {
  const text = value.normalize("NFKC");
  return !/[\p{Cc}\p{Cs}]/u.test(text)
    && !/(?:passw(?:or)?d|pwd|secret|token|credential|api[._ -]?key|private.?key|user(?:name)?|cookie|authorization|ciphertext|nonce|密碼|帳號|金鑰|憑證)["']?\s*[:=]/i.test(text)
    && !/(?:\bBearer\s+\S+|\bsk-[\w-]{12,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+|-----BEGIN [^-]*PRIVATE KEY-----|\*{3,}|•{3,}|^\*$)/i.test(text)
    && !/\/\/[^\s/?#]*@|(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\//i.test(text);
}

export const id = z.string().min(1).max(128).refine(s => s.trim() === s && safeText(s));
export const title = z.string().min(1).refine(s => s.trim() === s && [...s].length <= 120 && safeText(s));
export const uuid = z.uuid().refine(s => s === s.toLowerCase());
export const iso = z.iso.datetime({ precision: 3 }).refine(s => Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s);
export const seq = z.number().int().nonnegative();
export const hash = z.string().regex(/^[0-9a-f]{64}$/);
export const version = z.strictObject({ epoch: uuid, rev: z.string().refine(v => /^[1-9]\d{0,18}$/.test(v) && BigInt(v) <= 9223372036854775807n) });
export const removal = z.strictObject({
  editSeq: seq, baseV: version.optional(), deviceIds: z.array(id), links: seq, records: seq, events: seq,
});
export type Removal = z.infer<typeof removal>;

export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  check(result.success);
  return result.data;
}

// Inspect own keys before any transform or structured clone can drop them.
export function inspect(value: unknown, depth = 0): void {
  check(depth <= 16);
  if (typeof value === "string") {
    check(value.length <= 8192 && safeText(value));
    return;
  }
  if (typeof value !== "object" || !value) {
    check(value === null || typeof value === "boolean" || Number.isFinite(value));
    return;
  }
  const array = Array.isArray(value);
  check(Object.getPrototypeOf(value) === (array ? Array.prototype : Object.prototype));
  const keys = Reflect.ownKeys(value);
  if (array) check(keys.length === value.length + 1);
  for (const key of keys) {
    if (array && key === "length") continue;
    check(typeof key === "string" && (!array || (String(Number(key)) === key && Number(key) >= 0 && Number(key) < value.length)));
    const prop = Object.getOwnPropertyDescriptor(value, key);
    check(prop?.enumerable && "value" in prop);
    inspect(prop.value, depth + 1);
  }
}

export function project(value: unknown): Project {
  try {
    inspect(value);
    const result = validateProject(value, { allowGovernance: true });
    const canonical = projectSnapshot(result);
    check(new TextEncoder().encode(canonical).length <= 10 * 1024 * 1024);
    // Strict exchange: no dropped keys, no coercion, no invented defaults.
    check(canonical === projectSnapshot(value as Project));
    return result;
  } catch {
    throw new WorkspaceError("INVALID");
  }
}

export function canonical(value: unknown) {
  return projectSnapshot(value as Project);
}

export async function digest(value: unknown) {
  const data = new TextEncoder().encode(canonical(value));
  const result = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(result), b => b.toString(16).padStart(2, "0")).join("");
}

export async function projectHash(input: Project): Promise<string> {
  return digest(project(input));
}
