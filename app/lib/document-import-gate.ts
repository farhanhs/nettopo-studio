import type { ImportFileDescriptor } from "./topology-transfer.ts";
import { DOCUMENT_LIMITS, DocumentImportError } from "./document-import-types.ts";

const MEMBERS = new Set(["devices.csv", "links.csv", "groups.csv", "credentials.masked.csv", "missing-info.csv"]);
export function canonicalDocumentName(name: string) {
  const canonical = name.normalize("NFKC").trim().toLowerCase();
  if (!canonical || /[\\/:\u0000-\u001f\u007f]/.test(canonical) || canonical === "." || canonical === "..") {
    throw new DocumentImportError("DOC_FILE_UNSUPPORTED");
  }
  return canonical;
}

export function gateDocumentFiles(files: ImportFileDescriptor[]): "standard" | "document" {
  if (!files.length || files.length > DOCUMENT_LIMITS.files) throw new DocumentImportError("DOC_LIMIT_EXCEEDED");
  let size = 0;
  const names = new Set<string>();
  for (const file of files) {
    if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > DOCUMENT_LIMITS.fileBytes) throw new DocumentImportError("DOC_LIMIT_EXCEEDED");
    size += file.size;
    if (size > DOCUMENT_LIMITS.batchBytes) throw new DocumentImportError("DOC_LIMIT_EXCEEDED");
    const name = canonicalDocumentName(file.name);
    if (names.has(name)) throw new DocumentImportError("DOC_FILE_UNSUPPORTED");
    names.add(name);
  }
  if ([...names].some((name) => MEMBERS.has(name))) return "standard";
  if (files.length !== 1) throw new DocumentImportError("DOC_FILE_UNSUPPORTED");
  const name = [...names][0];
  if (name.endsWith(".json")) return "standard";
  if (!/\.(xlsx|csv|txt|md)$/.test(name)) throw new DocumentImportError("DOC_FILE_UNSUPPORTED");
  return "document";
}

export function hasStandardEnvelope(rows: string[][]) {
  return rows.some((row) => row.some((cell) => /^(schemaVersion|sharing)$/i.test(cell.normalize("NFKC").trim())));
}
