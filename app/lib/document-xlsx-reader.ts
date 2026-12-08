import type { CellValue } from "exceljs-hardened";
import { DOCUMENT_LIMITS, DocumentImportError } from "./document-import-types.ts";
import type { DocumentTable, RedactedCell, RedactedReadResult } from "./document-import-types.ts";
import { preflightXlsx } from "./document-xlsx-preflight.ts";
import { boundedDocumentTables, documentFileId } from "./document-text-reader.ts";
import { redactDocumentTables, redactDocumentText } from "./document-redaction.ts";
import { canonicalDocumentName } from "./document-import-gate.ts";

function displayCell(value: CellValue, format: string): RedactedCell {
  if (value === null || value === undefined) return { text: "", kind: "empty" };
  if (typeof value === "string") return { text: value, kind: "text" };
  if (typeof value === "number") return { text: Number.isFinite(value) ? String(value) : "", kind: "number", issue: !Number.isSafeInteger(value) || (format && format !== "General") ? "DOC_NUMBER_FORMAT_UNSUPPORTED" : undefined };
  if (typeof value === "boolean") return { text: String(value), kind: "boolean" };
  if (value instanceof Date) return { text: Number.isFinite(value.getTime()) ? value.toISOString() : "", kind: "date" };
  if ("error" in value) return { text: "", kind: "empty", issue: "DOC_CELL_ERROR" };
  if ("formula" in value || "sharedFormula" in value) return { ...displayCell(value.result, format), formula: value.result === undefined || value.result === null ? "missing" : "cached" };
  if ("richText" in value) {
    let text = "";
    for (const part of value.richText) { text += part.text; if (text.length > DOCUMENT_LIMITS.cellText) throw new DocumentImportError("DOC_LIMIT_EXCEEDED"); }
    return { text, kind: "text" };
  }
  if ("text" in value) return { text: value.text, kind: "text" };
  return { text: "", kind: "empty" };
}

export async function readXlsxDocument(bytes: Uint8Array, name: string): Promise<RedactedReadResult> {
  preflightXlsx(bytes);
  const { default: ExcelJS } = await import("exceljs-hardened/dist/exceljs.min.js");
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(new Uint8Array(bytes).buffer, {
      maxEntryUncompressedSize: DOCUMENT_LIMITS.entryBytes, maxTotalUncompressedSize: DOCUMENT_LIMITS.expandedBytes,
      maxMergeCells: DOCUMENT_LIMITS.cells, maxDataValidationCells: DOCUMENT_LIMITS.cells, maxDefinedNameCells: DOCUMENT_LIMITS.cells,
      ignoreNodes: ["dataValidations", "conditionalFormatting", "drawing", "legacyDrawing", "extLst"],
    });
    const tables: DocumentTable[] = [];
    for (const [index, sheet] of workbook.worksheets.entries()) {
      const table: DocumentTable = { id: `sheet-${index + 1}`, name: sheet.name, visibility: sheet.state ?? "visible", rows: [] };
      sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (row.cellCount > DOCUMENT_LIMITS.columns || rowNumber > DOCUMENT_LIMITS.rows) throw new DocumentImportError("DOC_LIMIT_EXCEEDED");
        const cells: RedactedCell[] = [];
        for (let column = 1; column <= row.cellCount; column++) {
          const cell = row.getCell(column);
          const display = cell.isMerged && cell.master.address !== cell.address ? { text: "", kind: "empty" as const } : displayCell(cell.value, cell.numFmt);
          cells.push({ ...display, hidden: Boolean(sheet.getColumn(column).hidden) });
        }
        table.rows.push({ row: rowNumber, hidden: Boolean(row.hidden), cells });
      });
      tables.push(table);
    }
    boundedDocumentTables(tables);
    return { fileId: await documentFileId(bytes), fileName: redactDocumentText(canonicalDocumentName(name)), kind: "xlsx", tables: redactDocumentTables(tables) };
  } catch (error) {
    if (error instanceof DocumentImportError) throw error;
    throw new DocumentImportError("DOC_XLSX_INVALID");
  }
}
