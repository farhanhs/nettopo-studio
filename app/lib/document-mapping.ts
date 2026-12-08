import { z } from "zod";
import { GOVERNANCE_FIELDS } from "./equipment-governance.ts";
import { DocumentImportError, DOCUMENT_LIMITS } from "./document-import-types.ts";
import type { EntityKind, MappingProfile, MappingSelection, RedactedReadResult, SourceEncoding } from "./document-import-types.ts";

export const DOCUMENT_FIELDS = {
  device: ["id", "name", "type", "ip", "mac", "model", "location", "url", "quantity", "groupId", "site", ...GOVERNANCE_FIELDS],
  link: ["id", "from", "to", "kind", "fromPort", "toPort", "vlan", "speed", "site", "groupId"],
  group: ["id", "name", "kind", "color", "collapsed"],
} as const;
const selectionSchema = z.object({
  sheetOrTableId: z.string().min(1).max(80), entityKind: z.enum(["device", "link", "group"]),
  headerRow: z.number().int().min(1).max(DOCUMENT_LIMITS.rows),
  firstDataRow: z.number().int().min(2).max(DOCUMENT_LIMITS.rows + 1),
  bindings: z.array(z.object({ target: z.string().max(40), sourceColumn: z.number().int().min(1).max(DOCUMENT_LIMITS.columns), transform: z.enum(["trim", "preserve", "boolean", "integer", "deviceType", "linkKind"]) }).strict()).max(32),
  includeHiddenRows: z.boolean().optional(),
}).strict();
const mappingSchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]), sourceKind: z.enum(["xlsx", "csv", "txt", "markdown"]),
  sourceEncoding: z.enum(["utf-8", "big5", "windows-1252"]).optional(),
  headerSignature: z.string().regex(/^[a-f0-9]{64}$/),
  selections: z.array(selectionSchema).min(1).max(128),
}).strict();
const artifactSchema = z.object({ contract: z.literal("nettopo-document-mapping"), version: z.union([z.literal(1), z.literal(2)]), profile: mappingSchema, exportedAt: z.string().datetime() }).strict();
const governanceField = (field: string) => (GOVERNANCE_FIELDS as readonly string[]).includes(field);
const mappingVersion = (selections: MappingSelection[]) => selections.some(selection => selection.entityKind === "device" && selection.bindings.some(binding => governanceField(binding.target))) ? 2 : 1;

export function validateMappingShape(input: unknown): MappingProfile {
  // Bound hostile collections before Zod traverses their members.
  if (!input || typeof input !== "object" || !("selections" in input) || !Array.isArray(input.selections)
    || input.selections.length > 128 || input.selections.some((selection) => !selection || !Array.isArray(selection.bindings) || selection.bindings.length > 32)) {
    throw new DocumentImportError("DOC_MAPPING_CONFLICT");
  }
  const parsed = mappingSchema.safeParse(input);
  if (!parsed.success) throw new DocumentImportError("DOC_MAPPING_CONFLICT");
  if (parsed.data.version !== mappingVersion(parsed.data.selections)) throw new DocumentImportError("DOC_MAPPING_CONFLICT");
  const seen = new Set<string>();
  for (const selection of parsed.data.selections) {
    if (seen.has(selection.sheetOrTableId) || selection.firstDataRow <= selection.headerRow) throw new DocumentImportError("DOC_MAPPING_CONFLICT");
    seen.add(selection.sheetOrTableId);
    const columns = new Set<number>(), targets = new Set<string>();
    for (const binding of selection.bindings) {
      if (!(DOCUMENT_FIELDS[selection.entityKind] as readonly string[]).includes(binding.target)
        || columns.has(binding.sourceColumn) || targets.has(binding.target)) throw new DocumentImportError("DOC_MAPPING_CONFLICT");
      if ((binding.transform === "integer" && binding.target !== "quantity") || (binding.transform === "boolean" && binding.target !== "collapsed")
        || (binding.transform === "deviceType" && binding.target !== "type") || (binding.transform === "linkKind" && (selection.entityKind !== "link" || binding.target !== "kind"))) throw new DocumentImportError("DOC_MAPPING_CONFLICT");
      columns.add(binding.sourceColumn); targets.add(binding.target);
    }
    const required = selection.entityKind === "link" ? ["from", "to"] : ["name"];
    if (required.some((target) => !targets.has(target))) throw new DocumentImportError("DOC_MAPPING_REQUIRED");
  }
  return parsed.data;
}

export async function headerSignature(input: RedactedReadResult, selections: MappingSelection[]) {
  const headers = selections.map((selection) => {
    const table = input.tables.find((table) => table.id === selection.sheetOrTableId);
    const row = table?.rows.find((row) => row.row === selection.headerRow);
    if (!row) throw new DocumentImportError("DOC_HEADER_REQUIRED");
    return { table: selection.sheetOrTableId, row: selection.headerRow, cells: row.cells.map((cell) => cell.text.normalize("NFC").trim()) };
  });
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(headers))));
  return [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function createMappingProfile(input: RedactedReadResult, selections: MappingSelection[], sourceEncoding: SourceEncoding = "utf-8"): Promise<MappingProfile> {
  return validateMappingShape({ version: mappingVersion(selections), sourceKind: input.kind, sourceEncoding, headerSignature: await headerSignature(input, selections), selections });
}

export async function validateMappingForSource(input: RedactedReadResult, profile: MappingProfile) {
  const parsed = validateMappingShape(profile);
  if (parsed.sourceKind !== input.kind || (parsed.sourceEncoding ?? "utf-8") !== (input.sourceEncoding ?? "utf-8") || parsed.headerSignature !== await headerSignature(input, parsed.selections)) throw new DocumentImportError("DOC_MAPPING_CONFLICT");
  return parsed;
}

export function exportMappingProfile(profile: MappingProfile) {
  return JSON.stringify({ contract: "nettopo-document-mapping", version: profile.version, profile: validateMappingShape(profile), exportedAt: new Date().toISOString() }, null, 2);
}

export async function importMappingProfile(text: string, input: RedactedReadResult) {
  if (new TextEncoder().encode(text).length > 64 * 1024) throw new DocumentImportError("DOC_LIMIT_EXCEEDED");
  try {
    const raw: unknown = JSON.parse(text);
    if (!raw || typeof raw !== "object" || !("profile" in raw)) throw new DocumentImportError("DOC_MAPPING_CONFLICT");
    validateMappingShape(raw.profile);
    const artifact = artifactSchema.safeParse(raw);
    if (!artifact.success || artifact.data.version !== artifact.data.profile.version) throw new DocumentImportError("DOC_MAPPING_CONFLICT");
    return await validateMappingForSource(input, artifact.data.profile);
  } catch (error) { if (error instanceof DocumentImportError) throw error; throw new DocumentImportError("DOC_MAPPING_CONFLICT"); }
}

const ALIASES: Record<string, string> = {
  設備名稱: "name", 名稱: "name", 設備類型: "type", 類型: "type", 型號: "model", 位置: "location", 數量: "quantity",
  來源: "from", 來源設備: "from", 目的: "to", 目標設備: "to", 來源埠: "fromPort", 目的埠: "toPort", 速度: "speed", 站點: "site", 群組: "groupId", 連線類型: "kind",
};
export function suggestBindings(header: string[], entityKind: EntityKind) {
  const seen = new Set<string>();
  return header.flatMap((text, index) => {
    const key = text.normalize("NFKC").trim();
    const target = ALIASES[key] ?? DOCUMENT_FIELDS[entityKind].find((field) => field.toLowerCase() === key.toLowerCase());
    if (!target || governanceField(target) || !(DOCUMENT_FIELDS[entityKind] as readonly string[]).includes(target) || seen.has(target)) return [];
    seen.add(target);
    return [{ target, sourceColumn: index + 1, transform: "preserve" as const }];
  });
}
