import { gateDocumentFiles } from "./document-import-gate.ts";
import { readTextDocument } from "./document-text-reader.ts";
import { createMappingProfile, importMappingProfile } from "./document-mapping.ts";
import { convertDocument, prepareConvertedDocument } from "./document-converter.ts";
import { DocumentImportError, safeDocumentError } from "./document-import-types.ts";
import type { ConversionDecisions, DocumentDescriptor, MappingSelection, RedactedReadResult, SourceEncoding } from "./document-import-types.ts";

type Command = {
  jobId: number; revision: number;
  type: "inspect" | "convert" | "mapping-import" | "cancel";
  payload: { file?: File; encoding?: SourceEncoding; selections?: MappingSelection[]; decisions?: ConversionDecisions; profileText?: string; previewRows?: Record<string, number> };
};
let input: RedactedReadResult | undefined;
let encoding: SourceEncoding = "utf-8";
let generation = 0;

self.onmessage = async (event: MessageEvent<Command>) => {
  const command = event.data;
  const current = ++generation;
  if (command.type === "cancel") { input = undefined; return; }
  try {
    let payload: unknown;
    if (command.type === "inspect") {
      const file = command.payload.file;
      if (!file || gateDocumentFiles([{ name: file.name, size: file.size }]) !== "document") throw new DocumentImportError("DOC_FILE_UNSUPPORTED");
      encoding = command.payload.encoding ?? "utf-8";
      const bytes = new Uint8Array(await file.arrayBuffer());
      input = file.name.toLowerCase().endsWith(".xlsx")
        ? await (await import("./document-xlsx-reader.ts")).readXlsxDocument(bytes, file.name)
        : await readTextDocument(bytes, file.name, encoding);
      const descriptor: DocumentDescriptor = {
        fileId: input.fileId, fileName: input.fileName, kind: input.kind,
        sheets: input.tables.map((table) => ({
          id: table.id, name: table.name, visibility: table.visibility, rowCount: table.rows.length,
          candidateHeaderRows: table.rows.filter((row) => !row.hidden).slice(0, 12).map((row) => row.row),
          boundedPreview: table.rows.filter((row) => row.row >= (command.payload.previewRows?.[table.id] ?? 1)).slice(0, 20),
        })),
      };
      payload = descriptor;
    } else if (command.type === "mapping-import") {
      if (!input) throw new DocumentImportError("DOC_STALE_REVISION");
      payload = await importMappingProfile(command.payload.profileText ?? "", input);
    } else {
      if (!input) throw new DocumentImportError("DOC_STALE_REVISION");
      const mapping = await createMappingProfile(input, command.payload.selections ?? [], encoding);
      const draft = await convertDocument(input, mapping, command.payload.decisions, command.revision);
      payload = { draft, plan: prepareConvertedDocument(draft) };
    }
    if (current === generation) self.postMessage({ jobId: command.jobId, revision: command.revision, type: "result", payload });
  } catch (error) {
    if (current === generation) self.postMessage({ jobId: command.jobId, revision: command.revision, type: "error", payload: safeDocumentError(error) });
  }
};
