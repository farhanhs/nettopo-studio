import type { Device, Group, Link } from "./topology-types.ts";
import type { ImportBundlePlan, MaskedCredentialRow } from "./topology-transfer.ts";

export type DocumentKind = "xlsx" | "csv" | "txt" | "markdown";
export type EntityKind = "device" | "link" | "group";
export type SourceRef = {
  fileId: string;
  fileName: string;
  sheetId?: string;
  sheetName?: string;
  tableId?: string;
  line?: number;
  row?: number;
  column?: number;
  cell?: string;
  recordIndex?: number;
};
export type ConversionIssueCode =
  | "DOC_FILE_UNSUPPORTED" | "DOC_ENCODING_INVALID" | "DOC_LIMIT_EXCEEDED"
  | "DOC_XLSX_INVALID" | "DOC_XLSX_ACTIVE_CONTENT" | "DOC_XLSX_ENCRYPTED"
  | "DOC_HEADER_REQUIRED" | "DOC_MAPPING_REQUIRED" | "DOC_MAPPING_CONFLICT"
  | "DOC_DEVICE_TYPE_UNKNOWN" | "DOC_LINK_KIND_UNKNOWN"
  | "DOC_ENDPOINT_NOT_FOUND" | "DOC_ENDPOINT_AMBIGUOUS" | "DOC_DUPLICATE_ID"
  | "DOC_GROUP_NOT_FOUND" | "DOC_GROUP_AMBIGUOUS" | "DOC_SECRET_ORPHANED"
  | "DOC_STALE_REVISION" | "DOC_CANCELLED" | "DOC_INTERNAL_SAFE_FAILURE"
  | "DOC_FORMULA_CACHED" | "DOC_FORMULA_NO_RESULT" | "DOC_CELL_ERROR"
  | "DOC_NUMBER_FORMAT_UNSUPPORTED" | "DOC_SECRET_REDACTED" | "DOC_FIELD_DROPPED" | "DOC_GOVERNANCE_INVALID";
export type ConversionIssue = {
  code: ConversionIssueCode;
  severity: "blocking" | "warning" | "info";
  safeMessage: string;
  source?: SourceRef;
  draftId?: string;
  candidateIds?: string[];
};
export type RedactedCell = {
  text: string;
  kind: "text" | "number" | "boolean" | "date" | "empty" | "redacted";
  formula?: "cached" | "missing";
  issue?: "DOC_CELL_ERROR" | "DOC_NUMBER_FORMAT_UNSUPPORTED";
  hidden?: boolean;
};
export type DocumentRow = { row: number; hidden: boolean; cells: RedactedCell[]; credential?: { usernameMasked?: string; secretMasked: "********" } };
export type DocumentTable = {
  id: string;
  name: string;
  visibility: "visible" | "hidden" | "veryHidden";
  rows: DocumentRow[];
};
export type SheetDescriptor = Omit<DocumentTable, "rows"> & {
  rowCount: number;
  candidateHeaderRows: number[];
  boundedPreview: DocumentRow[];
};
export type DocumentDescriptor = {
  fileId: string;
  fileName: string;
  kind: DocumentKind;
  sheets: SheetDescriptor[];
};
export type RedactedReadResult = Omit<DocumentDescriptor, "sheets"> & { tables: DocumentTable[]; sourceEncoding?: SourceEncoding };
export type FieldBinding = {
  target: string;
  sourceColumn: number;
  transform: "trim" | "preserve" | "boolean" | "integer" | "deviceType" | "linkKind";
};
export type MappingSelection = {
  sheetOrTableId: string;
  entityKind: EntityKind;
  headerRow: number;
  firstDataRow: number;
  bindings: FieldBinding[];
  includeHiddenRows?: boolean;
};
export type SourceEncoding = "utf-8" | "big5" | "windows-1252";
export type MappingProfile = {
  version: 1 | 2; sourceKind: DocumentKind; sourceEncoding?: SourceEncoding;
  headerSignature: string; selections: MappingSelection[];
};
export type DraftScope = { site?: string; group?: string };
export type DraftDevice = {
  governance?: import("./equipment-governance.ts").GovernanceRecord;
  draftId: string; source: SourceRef; scope: DraftScope;
  sourceId?: string; value: Partial<Device> & { id: string; name: string };
};
export type DraftLink = {
  draftId: string; source: SourceRef; scope: DraftScope;
  sourceId?: string; fromRef: string; toRef: string;
  value: Partial<Link> & { id: string };
};
export type DraftGroup = {
  draftId: string; source: SourceRef; sourceId?: string;
  value: Partial<Group> & { id: string; name: string };
};
export type EndpointDecisions = Record<string, { from?: string; to?: string }>;
export type ConversionDecisions = {
  corrections?: Record<string, Record<string, string>>;
  endpoints?: EndpointDecisions;
  excludedIds?: string[];
};
export type ConversionDraft = {
  revision: number; sourceIds: string[]; mapping: MappingProfile;
  devices: DraftDevice[]; links: DraftLink[]; groups: DraftGroup[];
  maskedCredentials: MaskedCredentialRow[]; issues: ConversionIssue[];
  exclusions: Array<{ draftId: string; source: SourceRef; reason: string }>;
  lossReport: Array<{ source: SourceRef; sourceHeader: string; reason: string }>;
};
export type PreparedDocument = { draft: ConversionDraft; plan: ImportBundlePlan };

export const DOCUMENT_LIMITS = Object.freeze({
  files: 5, fileBytes: 10 * 1024 * 1024, batchBytes: 25 * 1024 * 1024,
  entries: 2048, entryBytes: 16 * 1024 * 1024, expandedBytes: 64 * 1024 * 1024,
  rows: 30000, cells: 300000, columns: 256, cellText: 8192,
  textBytes: 16 * 1024 * 1024, readMs: 15000, convertMs: 10000,
});

const MESSAGES: Record<ConversionIssueCode, string> = {
  DOC_GOVERNANCE_INVALID: "設備治理欄位不合規，請檢查分類、數量或識別資料；禁止填入帳密。",
  DOC_FILE_UNSUPPORTED: "檔案格式或組合不支援。",
  DOC_ENCODING_INVALID: "檔案編碼無法讀取，請確認編碼或轉存後重試。",
  DOC_LIMIT_EXCEEDED: "檔案超過處理上限，請縮小資料範圍。",
  DOC_XLSX_INVALID: "Excel 檔案結構不合法。",
  DOC_XLSX_ACTIVE_CONTENT: "Excel 含不支援的外部連結或主動內容。",
  DOC_XLSX_ENCRYPTED: "不支援加密的 Excel 檔案。",
  DOC_HEADER_REQUIRED: "請選擇有效的標題列。",
  DOC_MAPPING_REQUIRED: "請完成必要欄位對照。",
  DOC_MAPPING_CONFLICT: "欄位對照重複或無效。",
  DOC_DEVICE_TYPE_UNKNOWN: "請指定有效的設備類型，或排除此筆設備。",
  DOC_LINK_KIND_UNKNOWN: "請指定有線或無線連線，或排除此筆連線。",
  DOC_ENDPOINT_NOT_FOUND: "找不到連線端點，請指定設備或排除此筆連線。",
  DOC_ENDPOINT_AMBIGUOUS: "連線端點有多個候選，請明確指定設備。",
  DOC_DUPLICATE_ID: "來源識別碼重複，請修正或排除重複資料。",
  DOC_GROUP_NOT_FOUND: "找不到參照群組，請修正群組對照。",
  DOC_GROUP_AMBIGUOUS: "參照群組有多個候選，請使用唯一識別碼。",
  DOC_SECRET_ORPHANED: "已遮罩憑證無法對應唯一設備，未納入。",
  DOC_STALE_REVISION: "來源已變更，請重新產生預覽。",
  DOC_CANCELLED: "已取消。",
  DOC_INTERNAL_SAFE_FAILURE: "文件處理失敗，請確認檔案後重試。",
  DOC_FORMULA_CACHED: "公式使用檔案內既存結果，請確認資料是否仍有效。",
  DOC_FORMULA_NO_RESULT: "公式沒有既存結果，此欄位保持空白。",
  DOC_CELL_ERROR: "來源儲存格含錯誤，此欄位保持空白。",
  DOC_NUMBER_FORMAT_UNSUPPORTED: "數字格式可能遺失前導零，請改為文字或手動修正。",
  DOC_SECRET_REDACTED: "已移除來源中的敏感欄位。",
  DOC_FIELD_DROPPED: "部分來源欄位不屬於拓樸資料，未納入。",
};
export function conversionIssue(code: ConversionIssueCode, severity: ConversionIssue["severity"] = "blocking", source?: SourceRef, draftId?: string): ConversionIssue {
  return { code, severity, safeMessage: MESSAGES[code], source, draftId };
}
export class DocumentImportError extends Error {
  readonly code: ConversionIssueCode;
  constructor(code: ConversionIssueCode) { super(MESSAGES[code]); this.name = "DocumentImportError"; this.code = code; }
}
export function safeDocumentError(error: unknown): ConversionIssue {
  return conversionIssue(error instanceof DocumentImportError ? error.code : "DOC_INTERNAL_SAFE_FAILURE");
}
