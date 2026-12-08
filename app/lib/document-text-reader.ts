import Papa from "papaparse";
import { DOCUMENT_LIMITS, DocumentImportError } from "./document-import-types.ts";
import type { DocumentKind, DocumentRow, DocumentTable, RedactedReadResult, SourceEncoding } from "./document-import-types.ts";
import { canonicalDocumentName, hasStandardEnvelope } from "./document-import-gate.ts";
import { redactDocumentTables, redactDocumentText } from "./document-redaction.ts";

export function decodeDocument(bytes: Uint8Array, encoding: SourceEncoding = "utf-8") {
  if (!["utf-8", "big5", "windows-1252"].includes(encoding)) throw new DocumentImportError("DOC_ENCODING_INVALID");
  try { return new TextDecoder(encoding, { fatal: true }).decode(bytes); }
  catch { throw new DocumentImportError("DOC_ENCODING_INVALID"); }
}

export async function documentFileId(bytes: Uint8Array) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)));
  return [...hash.subarray(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function boundedDocumentTables(tables: DocumentTable[]) {
  let rows = 0, cells = 0, textBytes = 0;
  const encoder = new TextEncoder();
  for (const table of tables) for (const row of table.rows) {
    rows += 1; cells += row.cells.length;
    if (rows > DOCUMENT_LIMITS.rows || cells > DOCUMENT_LIMITS.cells || row.cells.length > DOCUMENT_LIMITS.columns) throw new DocumentImportError("DOC_LIMIT_EXCEEDED");
    for (const cell of row.cells) {
      if (cell.text.length > DOCUMENT_LIMITS.cellText) throw new DocumentImportError("DOC_LIMIT_EXCEEDED");
      textBytes += encoder.encode(cell.text).byteLength;
      if (textBytes > DOCUMENT_LIMITS.textBytes) throw new DocumentImportError("DOC_LIMIT_EXCEEDED");
    }
  }
}

function parseDelimited(text: string, delimiter?: string): DocumentRow[] {
  const rows: DocumentRow[] = [];
  let error: DocumentImportError | undefined;
  let previousCursor = 0;
  let line = 1;
  let cells = 0;
  Papa.parse<string[]>(text, {
    // Apply greedy empty-row filtering in step so physical line offsets are retained.
    header: false, skipEmptyLines: false, delimiter,
    step(result, parser) {
      cells += result.data.length;
      if (result.errors.some((issue) => issue.code !== "UndetectableDelimiter")) error = new DocumentImportError("DOC_FILE_UNSUPPORTED");
      if (rows.length >= DOCUMENT_LIMITS.rows || result.data.length > DOCUMENT_LIMITS.columns || cells > DOCUMENT_LIMITS.cells
        || result.data.some((value) => value.length > DOCUMENT_LIMITS.cellText)) error = new DocumentImportError("DOC_LIMIT_EXCEEDED");
      if (error) { parser.abort(); return; }
      if (result.data.some((value) => value.trim())) rows.push({ row: line, hidden: false, cells: result.data.map((value) => ({ text: value, kind: value ? "text" : "empty" })) });
      line += (text.slice(previousCursor, result.meta.cursor).match(/\r\n|\n|\r/g) ?? []).length;
      previousCursor = result.meta.cursor;
    },
  });
  if (error) throw error;
  return rows;
}

function markdownTables(text: string): DocumentTable[] {
  const tables: DocumentTable[] = [];
  let rows: DocumentRow[] = [];
  function flush() {
    if (rows.length) tables.push({ id: `table-${tables.length + 1}`, name: `表格 ${tables.length + 1}`, visibility: "visible", rows });
    rows = [];
  }
  for (const [index, line] of text.split(/\r\n|\n|\r/).entries()) {
    if (!line.includes("|")) { flush(); continue; }
    const content = line.trim().replace(/^\|/, "").replace(/\|$/, "");
    const fields = content.split(/(?<!\\)\|/).map((value) => value.trim().replace(/\\\|/g, "|"));
    if (fields.every((value) => /^:?-{3,}:?$/.test(value))) continue;
    rows.push({ row: index + 1, hidden: false, cells: fields.map((value) => ({ text: value, kind: value ? "text" : "empty" })) });
    if (rows.length > DOCUMENT_LIMITS.rows) throw new DocumentImportError("DOC_LIMIT_EXCEEDED");
  }
  flush();
  return tables;
}

export async function readTextDocument(bytes: Uint8Array, name: string, encoding: SourceEncoding = "utf-8"): Promise<RedactedReadResult> {
  if (bytes.byteLength > DOCUMENT_LIMITS.fileBytes) throw new DocumentImportError("DOC_LIMIT_EXCEEDED");
  const canonical = canonicalDocumentName(name);
  const kind: DocumentKind = canonical.endsWith(".md") ? "markdown" : canonical.endsWith(".csv") ? "csv" : "txt";
  const text = decodeDocument(bytes, encoding);
  let tables = kind === "markdown" ? markdownTables(text) : [];
  if (!tables.length) tables = [{ id: "table-1", name: "表格 1", visibility: "visible", rows: parseDelimited(text, kind === "txt" && text.includes("\t") ? "\t" : undefined) }];
  if (kind === "csv" && tables.some((table) => hasStandardEnvelope(table.rows.map((row) => row.cells.map((cell) => cell.text))))) {
    throw new DocumentImportError("DOC_FILE_UNSUPPORTED");
  }
  boundedDocumentTables(tables);
  return { fileId: await documentFileId(bytes), fileName: redactDocumentText(canonical), kind, sourceEncoding: encoding, tables: redactDocumentTables(tables) };
}
