import { MASKED_SECRET, maskCredentialUsername } from "./credential-masking.ts";
import { DOCUMENT_LIMITS, DocumentImportError } from "./document-import-types.ts";
import type { DocumentRow, DocumentTable, RedactedCell } from "./document-import-types.ts";

const SENSITIVE = /(?:username|user.?name|password|passwd|secret|token|credential|api.?key|private.?key|密碼|帳號|账号|金鑰|憑證)/i;
const USERNAME_HEADER = /^(?:username|user.?name|user|user.?id|account|login|login.?account|帳號|账号|管理帳號)$/i;
export function isCredentialHeader(text: string) { const normalized = text.normalize("NFKC").trim(); return SENSITIVE.test(normalized) || USERNAME_HEADER.test(normalized); }
export function redactDocumentText(text: string) {
  if (text.length > DOCUMENT_LIMITS.cellText) throw new DocumentImportError("DOC_LIMIT_EXCEEDED");
  const detection = text.normalize("NFKC");
  if ((SENSITIVE.test(detection) || /\b(?:user|account|login)\s*[:=]/i.test(detection)) && /[:=：]/.test(detection)) return MASKED_SECRET;
  if (/\b(?:Bearer\s+\S+|sk-[a-zA-Z0-9_-]{12,}|eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+)\b/i.test(detection)
    || /[a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:[^\s/@]+@/i.test(detection)
    || /-----BEGIN [^-]*PRIVATE KEY-----/.test(detection)) return MASKED_SECRET;
  return text;
}

// Detect headers before exposing any preview, including headers below title rows.
export function redactDocumentTables(tables: DocumentTable[]): DocumentTable[] {
  const values = new Set<string>();
  for (const table of tables) {
    const columns = new Set<number>();
    for (const row of table.rows) row.cells.forEach((cell, index) => { if (isCredentialHeader(cell.text)) columns.add(index); });
    for (const row of table.rows) for (const column of columns) {
      const value = row.cells[column]?.text;
      if (value && !isCredentialHeader(value)) values.add(value);
    }
  }
  if (values.size > 5000) throw new DocumentImportError("DOC_LIMIT_EXCEEDED");
  const secrets = [...values];
  return tables.map((table) => redactDocumentTable(table, secrets));
}

export function redactDocumentTable(table: DocumentTable, knownSecrets: string[] = []): DocumentTable {
  const secretColumns = new Set<number>();
  const usernameColumns = new Set<number>();
  const sensitiveValues = new Set<string>();
  for (const row of table.rows) for (const [index, cell] of row.cells.entries()) {
    if (isCredentialHeader(cell.text)) secretColumns.add(index);
    if (USERNAME_HEADER.test(cell.text.normalize("NFKC").trim())) usernameColumns.add(index);
  }
  for (const row of table.rows) for (const index of secretColumns) {
    const value = row.cells[index]?.text;
    if (value && !isCredentialHeader(value)) sensitiveValues.add(value);
  }
  const rows = table.rows.map((row): DocumentRow => ({ ...row,
    credential: [...secretColumns].some((column) => row.cells[column]?.text && !isCredentialHeader(row.cells[column].text)) ? {
      usernameMasked: maskCredentialUsername([...usernameColumns].map((column) => row.cells[column]?.text).find((value) => value && !isCredentialHeader(value))),
      secretMasked: MASKED_SECRET,
    } : undefined,
    cells: row.cells.map((cell, index): RedactedCell => {
    const text = redactDocumentText(cell.text);
    if ((secretColumns.has(index) && cell.text) || sensitiveValues.has(cell.text) || knownSecrets.some((secret) => cell.text.includes(secret)) || text === MASKED_SECRET) {
      return { text: MASKED_SECRET, kind: "redacted", hidden: cell.hidden };
    }
    return { ...cell, text };
  }) }));
  return { ...table, name: knownSecrets.some((secret) => table.name.includes(secret)) ? MASKED_SECRET : redactDocumentText(table.name), rows };
}
