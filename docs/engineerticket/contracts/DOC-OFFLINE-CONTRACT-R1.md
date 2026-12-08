# DOC-OFFLINE-CONTRACT-R1 — 離線設備／連線文件轉換契約

| 欄位 | 值 |
|---|---|
| Contract | DOC-OFFLINE-R1 |
| Owner | DSG_DOC_001 |
| Scope | browser-only XLSX／TXT／MD／一般 CSV → 既有 Import Preview／Apply |
| Authority | 2026-11-19 使用者核准；`topology-transfer.ts` 仍是唯一可寫入 Project 的契約 |
| Excluded | LLM、PDF、OCR、DOCX、API／DB／migration、直接寫 Dexie／store |

## 1. 不可變條件與模組邊界

本功能是「離線讀取與整理 adapter」，不是第二套 topology schema。讀取器只把不可信文件轉為 `ConversionDraft`；最後仍須依序通過 `ProjectSchema`、relation validation、Missing Info、既有 Preview、使用者確認、`materializeImport` 與 Zustand `importProject`。元件、Worker、reader 均不得直接寫 Project、Dexie 或 PostgreSQL。

```text
File Gate
  ├─ strict v2 bundle ───────────────> existing strict bundle pipeline
  └─ general document
       → Offline Reader Worker
       → table/sheet/header selection
       → MappingProfile
       → normalized rows + SourceRef
       → endpoint/type resolver
       → correction/exclusion + revalidation
       → existing Import Preview
       → confirm-time fail-closed check
       → materializeImport → Zustand importProject
```

依賴方向固定為：

```text
React import UI
  → document-import-controller (revision/state machine)
    → document-reader-client (Worker messages)
      → adapters: xlsx | delimited-text | markdown
    → document-converter (pure)
      → endpoint-resolver (pure)
      → topology-missing-info
      → topology-transfer public prepare adapter
```

`topology-transfer.ts` 只新增最小公開 adapter，禁止複製私有 build-plan 規則。XLSX library、ZIP entry、worksheet cell、route/selection state 都不得進 durable `Device`／`Link`／`Group`。

## 2. Reader 決議與套件核准點

### 2.1 推薦

- XLSX reader：**`exceljs-hardened@5.1.1` 精確鎖版**，來源 `https://github.com/mateocallec/exceljs-hardened`／npm 同名套件，MIT。PM 已以 DOC-DEP-01 核准有界開發／驗證；此核准不是 release PASS，仍須記錄 lockfile integrity、audit、license notice 與 clean build 證據。
- ZIP actual-byte preflight：沿用已安裝 **`fflate@0.8.3`**，來源 `https://github.com/101arrowz/fflate`，MIT。
- Streaming XML counter：直接精確依賴 **`saxes@5.0.1`**，來源 `https://github.com/lddubeau/saxes`，ISC。PM 已以 DOC-DEP-01 核准有界開發／驗證；repository 已於 2025-12-31 archived，此維護風險必須留在 dependency evidence。不得靠 npm hoist 私自使用未鎖定 transitive package。
- 禁止採用 upstream `exceljs@4.4.0`：截至本契約日期有未修補的 prototype-pollution、資源耗盡與舊 transitive dependency 風險。

### 2.2 為何仍需雙層檢查

Reader 內建的 declared-size guard 不能證明實際展開量。Worker 必須先以 `fflate.Unzip` 串流展開同一個 immutable `ArrayBuffer`，逐 chunk 累計實際 bytes、entries，並串流掃描 worksheet XML 的 row/cell 數；全部通過後才可交給 XLSX reader。不得使用 `unzipSync`、central-directory 宣告值或 reader 的 `sheetRows` 當作唯一限額。

Reader 只執行 load/read。不得寫 workbook、執行 formula、解析巨集、載入外部 URL 或把資料傳出瀏覽器。若套件的 browser build、Worker bundling、license、lock closure 或安全掃描任一不通過，DEV 必須停止在 `DEPENDENCY_REVIEW_REQUIRED`，不得改回有已知風險的 upstream 套件。

## 3. 資料契約

```ts
type DocumentKind = "xlsx" | "csv" | "txt" | "markdown";
type EntityKind = "device" | "link" | "group";

type SourceRef = {
  fileId: string;             // SHA-256(file bytes) 的前 16 bytes hex；不含本機 path
  fileName: string;           // canonical basename
  sheetId?: string;           // workbook-local stable id
  sheetName?: string;
  tableId?: string;
  line?: number;              // 1-based
  row?: number;               // 1-based worksheet row
  column?: number;            // 1-based
  cell?: string;              // A1 notation
  recordIndex?: number;       // 0-based normalized record
};

type SheetDescriptor = {
  id: string;
  name: string;
  visibility: "visible" | "hidden" | "veryHidden";
  candidateHeaderRows: number[];
  boundedPreview: RedactedCell[][];
};

type FieldBinding = {
  target: string;             // contract allowlist canonical field
  sourceColumn: number;
  transform: "trim" | "preserve" | "boolean" | "integer" | "deviceType" | "linkKind";
};

type MappingProfile = {
  version: 1;
  sourceKind: DocumentKind;
  sourceEncoding?: "utf-8" | "big5" | "windows-1252";
  headerSignature: string;    // canonical header names/order hash；不含 cell value
  selections: Array<{
    sheetOrTableId: string;
    entityKind: EntityKind;
    headerRow: number;
    firstDataRow: number;
    bindings: FieldBinding[];
  }>;
};

type MappingProfileArtifact = {
  contract: "nettopo-document-mapping";
  version: 1;
  profile: MappingProfile;
  exportedAt: string;
};

type EndpointCandidate = {
  deviceDraftId: string;
  match: "id" | "name" | "ip" | "mac";
  scope: { site?: string; group?: string };
  source: SourceRef;
};

type ConversionIssueCode =
  | "DOC_FILE_UNSUPPORTED" | "DOC_ENCODING_INVALID" | "DOC_LIMIT_EXCEEDED"
  | "DOC_XLSX_INVALID" | "DOC_XLSX_ACTIVE_CONTENT" | "DOC_XLSX_ENCRYPTED"
  | "DOC_HEADER_REQUIRED" | "DOC_MAPPING_REQUIRED" | "DOC_MAPPING_CONFLICT"
  | "DOC_NUMBER_FORMAT_UNSUPPORTED"
  | "DOC_DEVICE_TYPE_UNKNOWN" | "DOC_ENDPOINT_NOT_FOUND" | "DOC_ENDPOINT_AMBIGUOUS"
  | "DOC_DUPLICATE_ID" | "DOC_SECRET_ORPHANED" | "DOC_STALE_REVISION"
  | "DOC_CANCELLED" | "DOC_INTERNAL_SAFE_FAILURE";

type ConversionIssue = {
  code: ConversionIssueCode;
  severity: "blocking" | "warning" | "info";
  safeMessage: string;
  source?: SourceRef;
  candidateIds?: string[];    // internal draft IDs only; no raw cell/secret
};

type ConversionDraft = {
  revision: number;
  sourceIds: string[];
  mapping: MappingProfile;
  devices: DraftDevice[];
  links: DraftLink[];
  groups: DraftGroup[];
  maskedCredentials: MaskedCredentialRow[];
  issues: ConversionIssue[];
  exclusions: Array<{ draftId: string; source: SourceRef; reason: string }>;
  lossReport: Array<{ source: SourceRef; sourceHeader: string; reason: string }>;
};
```

Reader output is untrusted metadata plus redacted preview only. `SourceRef` 不得包含完整 local path、公式、原始帳密或整列內容。Stable draft ID 為 `doc:<fileId>:<sheet/table id>:<entity kind>:<source row>`；使用者改名不改 ID。真正 Project ID 由既有 materialization/remap 規則決定。

## 4. File Gate 與模式分流

通用 file gate 在 `File.text()`、Papa Parse 或 XLSX load 前執行：最多 5 個檔、單檔最多 10 MiB、批次最多 25 MiB；canonical basename 做 Unicode NFC、case-fold 與 path-segment 拒絕。空檔、未知副檔名、同 canonical name、directory/path spoof 均 blocking。

| 輸入 | 判定 | 行為 |
|---|---|---|
| 五個 canonical v2 CSV member | standard-v2 | 只進既有 strict v2 gate |
| 任一 canonical v2 filename、`schemaVersion`／`sharing` envelope 或與 v2 members 混合 | v2-intent | strict 驗證；錯誤即 blocking，絕不退回一般 CSV |
| v1 三檔 canonical bundle | standard-v1 | 只走既有 v1 相容流程；不得降低 v2 gate |
| 恰好一個非 canonical `.csv` 且無 v1/v2 signal | general-csv | 進文件選表頭／mapping |
| 恰好一個 `.txt`／`.md`／`.xlsx` | general-document | 進離線 reader；一個 workbook 可選多個 sheet/table |
| 兩份以上 general-document／general-csv | unsupported batch | blocking；使用者須逐份完成 preview/apply |
| ZIP、XLS、DOCX、PDF、圖片或其他 | unsupported | safe reject；ZIP import 不支援 |

五檔只屬 standard v2 bundle；一般文件模式每次恰好一份 source，不得用 5-file allowance 混入多份一般文件。

TXT／MD／CSV 預設 strict UTF-8（可有 BOM）。UTF-8 解碼失敗時不得自動猜碼；UI 可讓使用者明確重選 `Big5/CP950` 或 `Windows-1252（ANSI Western）`，顯示重新解碼的 bounded preview 並再次確認。`ANSI` 必須顯示具名 code page，不得以作業系統 locale 隱式決定。選擇寫入 `MappingProfile.sourceEncoding`。CSV 使用 Papa Parse `header=false`、`skipEmptyLines="greedy"` 產生 table descriptor，再由使用者選 header row，不以單一固定表頭限制產品承諾。

## 5. XLSX 安全讀取與選擇規則

### 5.1 實際限額

| 項目 | hard limit |
|---|---:|
| entries | 2,048 |
| actual uncompressed total | 64 MiB |
| actual uncompressed single entry | 16 MiB |
| worksheet rows（全 workbook） | 30,000 |
| worksheet cells（全 workbook） | 300,000 |
| worksheet columns | 256 |
| single merge range area | 10,000 cells |
| 單格顯示文字 | 8,192 UTF-16 code units |
| 累計顯示文字 | 16 MiB UTF-8 |
| read/preflight wall clock | 15,000 ms |
| normalize/convert wall clock | 10,000 ms |

所有 size/count limit 採 **`observed <= limit` 接受、`observed > limit` 拒絕**，與既有 10 MiB／25 MiB gate 一致。Worker 內部以 `performance.now()` 在每個 inflate chunk 與 XML event 檢查 elapsed；main thread 另設獨立 wall-clock watchdog，read/preflight 於 `>=15,000 ms`、normalize/convert 於 `>=10,000 ms` 直接 `worker.terminate()`。外部 watchdog 不依賴 Worker 回應，因此 parser/reader 卡住也能停止。拒絕回 `DOC_LIMIT_EXCEEDED` 且不產生 partial draft。這些是預設首期 hard limits，不可由 query/client profile 放寬。檔案若在 limit 邊界內仍造成 browser memory failure，只能回 safe failure；不得宣稱 JS heap 有硬上限。

### 5.2 ZIP／OOXML gate

- magic 必須為 ZIP，且包含唯一、正規化後無 collision 的 `[Content_Types].xml`、`xl/workbook.xml` 與合法 relationships。
- 拒絕 absolute/`..` path、backslash ambiguity、NUL、case collision、Unicode normalization collision、duplicate entry、symlink/reparse-like external member。
- encrypted package、VBA/ActiveX/OLE、external relationships、DDE、embedded package 均回 blocking；圖片、圖表與樣式可忽略但不得取代資料 cell。
- preflight 串流實際展開並計數；worksheet XML 使用 `TextDecoder(..., {fatal:true})` streaming decode，固定小 chunk 餵給 `SaxesParser`，逐 structured open/close event 計 row/cell/merge，不得用 regex、DOM 全量 parse 或手寫 XML parser，也不以 declared compressed/original size 放行。
- parser 一見 `doctype` event、`<!ENTITY`、unknown/custom entity、XML external identifier 即停止並回 `DOC_XLSX_ACTIVE_CONTENT`；不得註冊自訂 entity、讀 DTD 或解析外部資源。只允許 XML 內建五個 entity。
- `<mergeCell ref>` 必須解析為單一合法 A1 rectangular range；兩端 row/column 都需在契約上限內。單一 area `<=10,000`，所有 merge area 加入 workbook 300,000 cell budget；不信任 worksheet `dimension`。invalid/overlap 導致 header ambiguity 時 blocking，reader 不得先 materialize 巨型 merge range。

### 5.3 Sheet／cell 規則

- 預設第一個有資料的 visible sheet；hidden/veryHidden 永不自動選，UI 顯示 badge，只有使用者明確選擇才讀入。
- header 候選只做 deterministic 建議；使用者必須看到並確認 sheet、header row、entity kind、mapping。
- merged range 只採左上 cell；covered cells 為空。header 若以 merge 造成 target 欄位不唯一，blocking，需換 header 或 mapping。
- formula 永不執行；只讀既存 cached result，且產生需 acknowledgement 的 warning。無 cached result 視為空並 warning。公式文字、外部參照及 content instructions 不傳到 DOM。
- hidden row/column 預設不納入；UI 顯示排除數量，只有使用者明確選擇「包含隱藏資料」才讀取並重新產生 revision。
- 文字型 cell 保留 leading zero。Reader 的 `Cell.text` 不保證套用 Excel numFmt；若 ID/IP/MAC/port/name/from/to 等識別欄來源為 numeric cell 且 numFmt/顯示可能與 raw number 不同，產生 `DOC_NUMBER_FORMAT_UNSUPPORTED` blocking，顯示「數字格式可能遺失前導零」，要求使用者手動輸入正確文字或把來源欄改成文字後重匯。不得自行實作第三套 formatter，也不得默默把 `001` 降成 `1`。純 `General` safe integer 可轉十進位文字，但 preview 必須標示 numeric source。
- 日期、boolean、error、rich text 轉成 bounded display text；error cell 為 warning/空值。空白統一為 `undefined`。

## 6. Mapping、解析與端點消歧

每個被選 table/sheet region 明確指派 `device`、`link` 或 `group`。同一 source column 最多綁定一個 canonical target；必填 target：device `name`、link `from/to`、group `name`。alias 只產生建議，不自動承諾正確。

MappingProfile 可下載／匯入為 UTF-8 JSON `MappingProfileArtifact`，只含 source kind、具名 encoding、sheet/table selector、header row、canonical bindings、transform 與 header signature；禁止 cell value、filename path、credential、endpoint decision、correction/exclusion。匯入先以 Zod strict schema 驗證，再比對目前 source kind 與 header signature；不符即 blocking，不得部分套用或 fuzzy 對欄。Artifact 本身不授權 Apply，套用後仍必須重跑完整轉換與 Preview。

未知 device type 不得默認為 `client`；產生 `DOC_DEVICE_TYPE_UNKNOWN` blocking，使用者需選既有 `DeviceType` 或排除。Link kind 未明示時不得默認 wired。VM、gateway、同列出現或相同 subnet/IP 不構成物理連線；只有明確 from/to 欄、箭頭或 port pair evidence 才可建立 link。

Endpoint resolver 固定次序：

1. 同 draft 的 exact stable/source ID；
2. 同明確 site/group scope 的 exact normalized name；
3. 同明確 scope 的 exact normalized MAC；
4. 同明確 scope 的 exact normalized IP。

每一步只有 **恰好一個** candidate 才成功。0 個為 `DOC_ENDPOINT_NOT_FOUND`，多個為 `DOC_ENDPOINT_AMBIGUOUS`；不同 site 的同名／同 IP 永不自動合併。UI 必須列 candidate 的安全辨識欄位與來源，讓使用者選 source/target，或排除該 link。禁止 first-match、輸入順序或 fuzzy score 決勝。

Duplicate source ID、同 scope 的相同設備唯一鍵及 self-link 交由既有 validation 再驗；blocking 不得 acknowledgement 略過。

## 7. 修正、排除、revision 與取消

Controller state：

```text
idle → reading → selecting → mapping → resolving → preview-ready
        └──────── cancelled/failed
preview-ready → applying → applied
       └─ input/mapping/correction/exclusion changed → revision+1 → revalidate
```

- 每次換檔、sheet/header/mapping、cell correction、endpoint choice 或 exclusion 都令 `revision += 1`、取消舊 job、清除舊 plan/canApply/acknowledgement，重新跑 schema/relation/Missing Info。
- Worker message 必帶 `{jobId, revision, type, payload}`；response revision 不等於目前 revision 一律丟棄並記 `DOC_STALE_REVISION` telemetry（不含內容）。取消同時送 cancel 並 terminate Worker；晚到結果不能更新 React state。
- 排除 device 前顯示受影響 link 與 masked credential 數量；確認後 cascade 排除，再重算。排除 link 僅限該 record。排除 group 前顯示受影響 device 數量；確認後將這些 draft device 的 `groupId` 清為 `undefined`、產生既有 warning/Missing Info 並重跑 schema/relation，禁止留下懸空 reference。
- corrections/exclusions 僅存在 preview session，不改來源檔。取消後 Project、Zustand、Dexie、PostgreSQL、audit 均零寫入。
- Apply handler 不信任 disabled button：再次檢查 current revision、plan identity、`canApply===true`、blocking=0、warning acknowledgement、策略與名稱，並重新 parse Project；任一不符即 zero write。

## 8. Preview、safe/full 與 round-trip

文件模式必須復用單一 Import Preview：來源摘要、設備、連線、群組、Missing Info、masked credentials、loss report 與 issues。`new/merge/replace` 仍只在確認後 materialize。

- Safe export 永遠預設；full 必須主動選擇並再次確認，且不記憶。權限沿既有 policy；文件來源不能提升 sharing/credential 權限。
- 一般 CSV 不得偽裝 standard v2；strict v2 失敗不可經文件 mapping 救回。
- full 驗收：`canonicalProject(import(export(fullProject)))` deepEqual canonical input（排除契約明示不可持久的 checklist state／raw secrets）。
- safe 驗收：`canonicalProject(import(export(safeProject)))` deepEqual `safeCanonical(inputProject)`；不得在 imported side 再套 `safeCanonical` 掩蓋敏感欄位殘留。被 safe 清空的 ip/mac/location/url 不在可還原範圍。
- masked credential 僅 preview/reference，永不寫 credentials API，也不代表可還原密碼。

## 9. Secret／DOM／網路邊界

- Worker 可以在其記憶體短暫讀原始 cell；識別 credential alias 或 mapping 後立即依既有 mask 規則轉成 `usernameMasked`／固定 `********`，不得把 raw username/password/secret/token 傳回 main thread。
- 未映射 preview 在傳回前即對 credential-like header/value redaction；長文字截斷。不得把整列放 DOM data attribute、React dev snapshot、console、audit、error、source ref 或 telemetry。
- Project、Zustand、Dexie、PostgreSQL、JSON、CSV、ZIP、network request、audit 中不得出現 raw secret。測試 sentinel 必須全邊界掃描。
- `= + - @ TAB CR` 開頭內容視為 inert text；不得執行公式或 content instructions。輸出仍用既有 formula-neutralization。
- Worker 與 reader 禁止 `fetch`、XHR、WebSocket、remote `importScripts`；browser E2E 以 network oracle 證明匯入期間無外部請求。

## 10. 公開 seam（最小 API）

```ts
export type OfflineReader = {
  inspect(input: ArrayBuffer, meta: ImportFileDescriptor, signal: AbortSignal): Promise<DocumentDescriptor>;
  read(input: ArrayBuffer, selection: ReadSelection, signal: AbortSignal): Promise<RedactedReadResult>;
};

export function convertDocument(
  input: RedactedReadResult,
  mapping: MappingProfile,
  decisions: ConversionDecisions,
  revision: number,
): ConversionDraft;

export function resolveDocumentEndpoints(draft: ConversionDraft, decisions: EndpointDecisions): ConversionDraft;

// topology-transfer.ts 的唯一新增 seam；內部仍使用同一 schema/buildImportPlan。
export function prepareDraftImport(input: PreparedTopologyDraft, options: PrepareImportOptions): ImportBundlePlan;
```

`DocumentDescriptor` 只含檔案/sheet/table metadata 與 bounded redacted preview；`RedactedReadResult` 不含 library workbook object。Reader adapter 可替換，converter/resolver unit tests 不需 XLSX library。

## 11. 錯誤呈現

所有錯誤都用 typed code + 固定繁中 safe message；UI 不顯 stack、library error、XML、公式、完整 cell、local path 或 secret。內部 diagnostic 僅允許 code、job/revision、檔案 hash prefix、limit name/observed bounded integer。Reader 未知例外一律映射 `DOC_INTERNAL_SAFE_FAILURE`。

Blocking 顯示「無法繼續匯入，請修正或排除此記錄」；warning 才可使用既有固定 acknowledgement；info 不強制。`DOC_CANCELLED` 不顯為錯誤且零寫入。

## 12. DOC-A01–A11 驗收 oracle

| ID | 必須證明 | Pass oracle |
|---|---|---|
| A01 | source routing | valid XLSX bounded read；invalid v2 零 fallback；unsupported safe reject |
| A02 | workbook/table fidelity | sheet/header/mapping profile import/export、UTF-8與手動Big5/Windows-1252、leading zero、merged/hidden/formula、SourceRef fixture 全符合 |
| A03 | conversion correctness | golden devices/links/groups；duplicate/multi-site same-IP/ambiguous blocking；VM/gateway 零猜測 link |
| A04 | preview state | correction/exclusion cascade；revision/cancel late result無效；blocking/cancel 零 store write |
| A05 | browser critical flow | mapping→Preview→new/merge/replace→reload；窄螢幕、長欄、鍵盤可操作 |
| A06 | transfer compatibility | full canonical 與 safeCanonical round-trip deepEqual；strict negative 持續 reject |
| A07 | secret/content safety | sentinel 不在 Project/state/DOM/log/network/audit/export；公式與 instructions 不執行 |
| A08 | actual bounds | 10/25 MiB、actual inflate、entry/row/cell/text/time、cancel 各自有 boundary±1 fixture；超限無 partial result |
| A09 | engineering regression | tsc、scoped lint、build、既有 transfer/validation/credential tests PASS |
| A10 | offline/worker/dependency | 本樹離線功能、Worker/local 依賴、無外部 API；clean install/build 是開發證據；隔離新建包／乾淨無 Node 環境未具備時將相依 case 列 `BLOCKED`，不沿用 BTA 證據、不修改固定 r2 |
| A11 | candidate integrity | 測前後 hash、固定 Beta r2 hash 未變、synthetic fixture 清理、manifest/lock closure 可追溯 |

Unit 測 converter/resolver/state reducer；reader fixture 測 OOXML/encoding/bounds；integration 測 public prepare seam；browser E2E 測完整 UI/write boundary；QA 以固定 candidate hash 獨立重跑，不修改產品換 PASS。

## 13. DEV／QA 交接與停止條件

### DEV_DOC_001 建議順序

1. 契約 types、controller reducer、typed codes（無 reader dependency）。
2. TXT/MD/general CSV adapters 與 mapping/resolver pure tests。
3. 依 DOC-DEP-01 精確安裝 `exceljs-hardened@5.1.1` 與 `saxes@5.0.1`；記錄 resolved version、integrity、license、audit、saxes archived 維護風險。核准僅供有界開發／驗證，不代表 release PASS。
4. Worker actual-inflate preflight + XLSX adapter/boundary fixtures。
5. 既有 Preview/Apply 最小 wiring；不複製 schema。
6. secret/network/round-trip/regression 自測，形成固定 packet 後 writer-stop 交 QA。

### Stop / no-path

遇到以下任一項立即停止，不降級繞過：lock/audit/license 或 browser Worker build 不通；actual inflate/XML structure/merge/cell/external-timeout guard 無法在 load 前執行；v2 可能 fallback；raw secret 離開 Worker；unresolved endpoint 被自動選定；Apply 可繞過 current plan；需修改 schema/migration/Auth/RBAC；固定 Beta 候選 hash 改變。

QA_DOC_001 必須拿 DEV 固定 hash 獨立驗 A01–A11。`QA_PASSED` 不代表 commit；依使用者指示全部通過後仍停在 commit 前，不 stage／commit／push／merge／deploy。
