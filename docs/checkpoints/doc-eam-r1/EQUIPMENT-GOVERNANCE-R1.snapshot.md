# EQUIPMENT-GOVERNANCE-R1 — 本機設備治理窄契約

2026-12-07｜DSG_EAM_001 交 PM 核定。產品未開工。

## 1. Traceability 與範圍

- User Intent：在現有本機拓樸記錄設備身分、保管、狀態與變更，重開及 JSON 交接後仍可查。依 [EAM-R0 同日派工與 E01–E09](../../開發計畫/2026-12-07-equipment-governance-modules.md)；派工未解除產品停寫。
- Historical Sources／Approved Decisions：DOC-HANDOVER-R1 的已驗 H01–H06 為相容性基線；D22/D23 保持五檔 strict v2、安全分享及預覽；D42/R3 管單一 writer 和固定候選。D43/NTM 的工程真值不由 EAM 替換。
- EXTEND：本機 Project 可選資料、編輯／刪除操作、JSON/DOC 交換介面及 Inspector。保留 Device.id、Link/Group、preview/confirm、既有 Dexie、權限、秘密邊界。無 DB/API、財務、人事、多人、設備控制、NTM V2、製包。
- Conflict check：DOC 的 Project schema 對頂層 strict，Device schema 會 strip；store 與 transfer 各有 clone／正規化；local-beta 既有 setProject 已提交後才發佈，其他路徑不能假定有同保證。不可僅在 Inspector 加欄位或把欄位塞入 Device.name/location。詳見 §8 檔案與 §9 Regression Map。
- 可行性來源：[DEV 唯讀 preflight §4–6](../../dev開發紀錄/2026-12-07-dev-eam-001-preflight.md)。不以 preflight 代替實測。
- Rollback/no-path：驗證失敗／不支援的 reader、storage profile 或舊寫入路徑一律禁止改寫有 EAM 的記錄，保留原始 bytes；先用支援 R1 的版本完整備份。撤回未發布實作只處理本票 hunk／新候選，不能以舊程式開新資料後覆存、清庫或改固定 snapshot。

## 2. M1–M3：資料與單一真值

只在既有本機 Dexie topology record 的 `project.governance?` 持久化。不新增 table、Dexie schema version、索引欄、平行 Device 寫入副本或 localStorage。Project 沒有治理資料時省略此鍵。Zustand 展示已提交快照，不是第二個真值；畫布、篩選與 Inspector 由它讀取。

首期只在既有 local-beta＋IndexedDB＋允許本機編輯時開啟 EAM 寫入。普通 local optimistic 與 server 不新增 EAM 寫入；舊資料與原功能照常，有治理的陌生記錄或輸入不得被這些 profile 覆寫、刪除、複製或送入 API。local-beta 唯讀模式可檢視可解析治理，但不寫入。EAM 功能驗收以隔離 local-beta build 作證，不透過本契約授權製包或佔用 4317。

唯一持久化 clone 保留 records、events、changes 的獨立物件與陣列；所有三陣列重建處明示「保留／重映射／確認後移除／只讀投影」，包括 sanitize、Group 操作、layout、transfer、switch、copy、delete、load repair。載入先在原始 Project 判別治理鍵與版本，才 sanitize；未知／畸形治理資料將該拓樸隔離為「此版本無法開啟」，保留原始 bytes、不得當空畫布接手或自動回寫；其他相容拓樸仍能開啟。clear/replace/delete 等批次操作如會碰隔離資料，整個該操作拒絕。

NTM 僅在現有 page 只讀分析入口傳入明列 devices/links/groups 的獨立 legacy 投影；不改 NTM strict schema，不把投影或 downcast 交回 store。此投影對同一拓樸 graph 不因有無 EAM 而變；其他輸出若要丟掉治理，須依各自明示契約。

```ts
type GovernanceR1 = {
  governanceVersion: 1;
  records: GovernanceRecord[];
  events: GovernanceEvent[];
};
type GovernanceRecord = {
  deviceId: string;
  recordKind: "unspecified" | "individual" | "aggregate" | "nonPhysical";
  lifecycleStatus: "unknown" | "inUse" | "spare" | "maintenance" | "retired";
  assetNumber?: string; serialNumber?: string;
  custodianName?: string; custodianUnit?: string; purpose?: string;
};
```

| 欄位 | 規則 |
|---|---|
| deviceId | 精確引用同 Project 已存在 Device.id；每設備最多一筆，不另發資產 ID |
| assetNumber、serialNumber | 各最多 64 Unicode code points；保留大小寫與前導零；僅 individual 可有 |
| custodianName、custodianUnit、purpose | 分別 80／120／240 code points；純文字可空；保管人與單位不是登入帳號、站點或 RBAC |
| recordKind | 缺值讀 unspecified；quantity 缺省視為 1。individual/nonPhysical 僅 quantity=1；aggregate 必須 >1；unspecified 不猜實體類型，quantity>1 顯示「數量集合（未分類）」 |
| lifecycleStatus | 缺值讀 unknown。不因匯入或網路狀況推導狀態 |

字串 trim+NFC；空白為 absent，拒絕控制字元；禁止數值強制轉換。資產號／序號的重複比較用 NFC 後的 ASCII 大小寫不敏感等值，兩欄分開、限最終單一 Project 的 individual，僅 warning、不合併；省略及明確未知佔位（unknown、N/A、未知、待確認）不當唯一鍵。格式、超限、違反 quantity/kind、懸空或重複引用 blocking。quantity 變更若造成不相容，必須連同分類／識別欄修正預覽並原子確認，不拆成 N 台。SSID / VM 等可由操作者選非實體，不由 DeviceType 或名稱猜。

生命週期可在五狀態間明確變更，含退役後恢復（同樣要理由）；同值不產事件。狀態與保管資料皆非必填；改狀態不刪 Link、不移設備、不探測或下指令。

## 3. M4：異動與原子保存

事件為 `{eventId, deviceId, at, actorLabel?, reason?, changes}`；app 本機操作以每次確認最多一筆／設備。ID 為固定一次的 UUID；UTC ISO 毫秒時間；actorLabel／reason 最多 80／160 code points；生命週期變更要求 reason，其他可空。匯入該事件只保存聲明，不寫入已認證 actor 或系統 audit。以 append 順序顯示，匯入時保留來源順序，不用時間判勝。缺 actor 顯示「未填寫（本機紀錄）」。

`changes` 是嚴格 discriminated list：只接受上表七個可編輯治理欄（不含 deviceId），每欄至多一次，依固定欄序，before/after 為該欄的正常化值或 null，禁止相等及空 changes；不存 Project、任意 key、文件原文、帳密、token 或錯誤對象。當前 record 是真值，不由歷史 replay 重建；事件嚴格驗型別／引用／ID 唯一，但不是證明其真人、時間或舊值真實。預覽、noop、失敗和載入既有歷史不生成功事件。

每 Project 最多 5,000 records、每設備 50 事件、每 Project 1,000 事件、正規化 governance compact JSON UTF-8 最多 1 MiB；等於上限可，超限 blocking，不無聲截斷或自建 archive。identity/文字欄限額同樣適用歷史；已達上限仍可製圖，提供完整備份與限制提示，不因限制跳過必要事件；刪除設備可按 §4 移除附屬歷史。

唯一核心小介面：`validate(project)`、`preview(project, intent)`、`apply(project, confirmedIntent, operationContext)`、`projectForSharing(project, sharing)`。純函式、結構化結果／safe issue code，不碰 I/O；時間與 UUID 由呼叫端注入。schema/clone/transfer 共用治理驗證；不複製領域規則到 React。

在既有 Zustand 的本機交易佇列加具回傳結果的確認操作：帶 topology ID、目標 ID、捕獲快照版本（對已提交相關資料做精確比對，不僅毫秒 updatedAt）、一次生成事件 ID；交易中重讀、核模式／可寫／過期、重算並驗證、一次寫 Project（含 events）及 updatedAt，提交後才發佈快照。畫布／匯入／刪除等舊入口須保留 sidecar 且共用佇列，不可拿 stale Project 整份覆蓋；不得把治理傳給 PostgreSQL。取消、過期、不相容、被撤寫權、IO abort 都不改 Project／歷史；UI 顯示固定錯誤與重新預覽。失敗重試沿用相同 ID／時間；若已提交但 UI 未收到結果，交易重讀見同 ID 且同操作結果便回已保存，不重追加；同 ID 異內容拒絕。匯入重試使用同一預覽產生的目標 Project/Topology ID 及提交前後比對，不能重複 new/merge；確認過期則重開預覽。沒有另設操作表或跨分頁同步承諾。

每次確認先在本次 UI session 固定 operationId、目標與預期 before/after；編輯的 eventId 與該次操作綁定。先核執行模式、目標與可寫條件，再比對是否為已保存的相同操作結果，再判 stale；無差異回 no-op，不更新時間或事件。跨重開沒有 retry token，不自動重播；重新選檔是新操作（merge 仍 append）。僅在交易完成後顯示「已保存」，有 pending 時不能宣稱成功。

## 4. 操作表

| 操作 | 設備、引用與歷史 |
|---|---|
| 舊檔／舊 IndexedDB | 不做 eager rewrite，空治理是 unspecified/unknown、零歷史；如有 EAM 鍵卻不支援，拒絕，不 fallback。舊檔本身無治理時保持可用 |
| new | 新 topology ID；保留來源 Device ID／有效治理與歷史；CSV 或無映射 DOC 不生欄位或歷史 |
| merge | 沿既有 append 型 ID remap；只將來源 records/events 的 deviceId 用同一 deviceMap 重映射，與 Link 一致；eventId 碰撞僅改匯入端（預覽生成固定映射、重試重用），不改歷史內容；不同來源即使同資產號、IP、MAC 也不更新同一筆。驗最終容量、重複與引用 |
| replace | 預覽明示目標治理／歷史將整份移除的數量（包括來源是舊檔／safe／CSV）；來源完整作新快照，不接上舊歷史。要求明確確認；可先下載完整 JSON 備份 |
| duplicate topology（含任何複製 Project 的入口） | 新 topology 下保留畫布圖形與內部引用；若有治理先提示「只複製拓樸，不複製治理與歷史」，確認後省略整個 governance，原件不變；不聲稱複本是另一台資產。無法攔截的複製入口遇治理先阻擋 |
| 移除設備／拓樸 | 與退役分開。確認前顯示設備、相連線及將永久移除的治理／歷史數；設備移除沿用現有 Link cascade，並在同一交易移除該設備 record/events，無 tombstone；整個拓樸刪除同理預告，未確認零寫入。沒有合成「刪除成功」事件留在已刪設備上 |

所有 destructive preview 綁定實際目標快照；匯入排除設備同時排除其來源 record/events，不誤刪目標。實際 Apply 再跑最終 relation/schema/容量，不能只靠按鈕 disabled。

## 5. M5：JSON、CSV、文件

- JSON：新的 `kind:"nettopo-project", schemaVersion:2` 保留原 sharing/exportedAt/topologyName envelope，project 可含嚴格治理 v1；數字識別版本不 coercion。full 有治理輸出 v2、無治理仍輸出既有 v1；safe 移除治理後可輸出 v1。新 reader 在任何 strip/fallback 前辨認 envelope／保留鍵；未知 JSON 或治理版本、v1/raw 帶 EAM 鍵、v2 未知欄與 shape 不合一律 blocking；舊 reader 不應接到舊版相容命名的 v2 full，下載標示「需支援 EAM 的版本」，用舊 reader 驗證明確拒絕，不宣稱向下可還原。
- 新版 JSON 完整 canonical equality 包含治理 record（按 deviceId canonical 排序）及事件順序／ID／前後值；new 還原可驗；merge/remap 另依操作表。版本 2 可合法無治理；safe 宣告卻攜治理時拒絕，不能拿 safe 標籤蓋掉原資料。
- 不提高既有 10 MiB 單檔 gate。以將實際發出的 compact UTF-8 full v2 bytes 為準；對有治理的 Project，交易 commit 前檢查完整 JSON 可在既有限額內還原（包含 envelope／實際名稱），超過則阻擋該次增量並提示縮減或先分成較小拓樸；禁止生成號稱完整但無法重匯的檔、截斷歷史或改 gate。原本就超限的舊拓樸仍可閱讀和使用原流程，不因 EAM 批次重寫。
- CSV strict v2：五個檔、欄、版本完全不動，full/safe 均不帶治理、歷史；不偷塞 missing-info、masked credential 或額外列。含治理時匯出前明示數量及「不含設備治理／歷史，完整備份請選完整 JSON」，需確認；匯入以既有 contract，不能在 strict 失敗時轉一般 CSV。對外不宣稱 CSV 對 EAM 無損。
- 一般 DOC/XLSX/MD/TXT/CSV：只透過既有設備 mapping seam 額外提供七欄的 allowlist；不接受 deviceId/event/actor/time/reason 外部映射、不猜狀態或人員、不讀自由欄作歷史。解析文字／布林等沿 DOC 原安全規則；EAM identity 欄遵守原數字格式損失 blocking。生成可追溯 draft，以既有 SourceRef 回報欄位不合（不用原值拼錯誤）；明選映射、修正／排除後 revalidate，再走同一 Preview/Apply。mapping profile 不含值，舊 reader 對新版 mapping artifact 明確拒絕（既有 profile 繼續讀；如需擴 target allowlist，只有 EAM profile 發新版）。

## 6. 安全投影

- safe 一律在最外層移除整個 governance，含當前／舊資產號、序號、保管資訊、用途、actor、理由、事件 ID／時間與差異。仍先驗來源合法，既有網路欄／credential projection 不變。oracle：`canonical(import(exportSafe(input))) == safeCanonical(input)`，且檢查實際 bytes 無治理鍵／sentinel，不能在比較左側再遮蔽。
- full 僅使用者主動選擇、再確認、不記憶；提醒包含個資與歷史、只交可信接收者。兩模式都禁止帳密；不得從 credential、任意鍵、raw 文件拷入治理。沿既有 DOC secret redaction／Project credential guard；明顯密碼、token、可用 DSN 等可辨識模式在 Worker 或表單暫存驗證後拒絕，不跨 durable seam；未知自由文字無法保證識別，欄位附禁填提示。測試合成、具可辨識結構的秘密在 Project/Zustand/Dexie/DOM、日誌、網路、下載零命中；合法個資只在本機有權編輯／full JSON 出現，不能把姓名誤列為帳密。錯誤只帶 safe code/field/location，不含值。PDF/畫布輸出不新增治理顯示；回歸確認未從 Inspector 側漏。

## 7. 最小 Inspector

原 Inspector 放可摺疊「設備治理」區（預設收合），分身分／保管／狀態與只讀最近異動，逐頁每次最多 20 事件，支援狀態篩選（含未知）且不改畫布資料。桌面不擴原欄寬；窄畫面沿現有 Inspector 覆蓋／堆疊容器、欄位單欄、長文字換行、區內可捲動，不擠壓畫布。支援鍵盤 label、可見 focus、錯誤帶回欄位、確認後回焦；唯讀可看但無寫入入口。草稿跟隨設備／revision，切換設備前提示捨棄，不把 A 的草稿套 B。狀態標籤不用「在線」或探測圖示；事件旁固定標註本機填寫、未認證。

## 8. 給 PM 核定的最小實作清單

| 票 | 只建議這些產品路徑（DOC 樹） |
|---|---|
| DEV_EAM_001 | 新 `app/lib/equipment-governance.ts`、`app/components/EquipmentGovernanceInspector.tsx`；`app/lib/topology-types.ts`（type/clone）、`app/lib/topology-validation.ts`（本機保存與 secret guard）、`app/lib/topology-transfer.ts`（僅共用 schema/clone）、`app/lib/topology-store.ts`（交易與各本機寫入入口）、`app/page.tsx` Inspector／刪除／複製／NTM 只讀 projection 小段、`app/globals.css` scoped UI、`tests/dev-eam-001-core.test.mjs`、`tests/dev-eam-001-persistence.test.mjs`、`tests/dev-eam-001-browser.mjs` |
| DEV_EAM_002 | `app/lib/topology-transfer.ts`（嚴格 schema、marker、remap、投影、preview）、`document-import-types.ts`、`document-mapping.ts`、`document-converter.ts`（allowlist、安全 draft）；`app/components/import/DocumentImportEditor.tsx`、`ImportPreviewModal.tsx` 及 `app/page.tsx` transfer 局部、DEV 合成 fixture/測試、繁中操作說明。具名 reader/worker adapter 只有證明現有傳遞缺口才報 PM 納入，不動套件 |

001 未接交換前，有治理快照的 exchange 必須阻擋而不是匯出後靜默丟失（可由 001 在 transfer UI 小段做暫時護欄，002 替換）；若路徑盤點另發現未涵蓋的寫入入口或舊 parser 無法安全拒絕，回 PM 核增最小 scope。保留 c5/Handover/package 快照及其 manifest；用新的獨立候選承載 EAM。DEV preflight 仍唯讀；先由 PM 核准本文、精確路徑與快照隔離後才解除產品停寫。

## 9. Regression Map：必要 QA（全部 NOT RUN）

| ID | 通過證據 |
|---|---|
| E01 | 舊 JSON／五檔 CSV／DOC 真預覽、Apply、Browser 編輯重開；未補造生命週期或事件 |
| E02 | 單台、數量集合、非實體與未分類；001 前導零、重複提示、錯 kind/quantity 零寫 |
| E03 | 保管修改不授權；合法狀態含理由；取消／唯讀／過期／blocking 零保存、事件數不變 |
| E04 | Dexie 故障注入，內容與事件皆不提交；重試與提交回報遺失各只存一次；限制等值／超限；重開見本機聲明 |
| E05 | 真下載 full v2→乾淨 context new→治理與歷史 canonical equality→再編輯、重開；舊 reader 拒收 |
| E06 | 真五檔不改 schema，明示資料省略；合成 XLSX＋文字映射及舊版回歸；未知版本／欄位零寫 |
| E07 | safe 當前＋歷史 sentinel 無命中、單側 equality；full 不含憑證；舊值、actor/reason 及所有保存／傳輸面分別驗 |
| E08 | 合併碰撞、replace 舊檔、duplicate、刪除前後及取消；映射後 Link/Group/治理引用完整 |
| E09 | 桌面與手機、鍵盤、長欄位、錯誤焦點、生命週期篩選、畫布互動及 NTM 只讀投影回歸；輸出若有受影響才重驗 PDF |

使用合成資料與隔離 Browser。新候選鎖定後才執行正式 QA；A10、真正 4317、現有包均不動。PM 核定項只有：採本機 sidecar＋完整 JSON v2／CSV 明示有損，以及複製不帶治理、刪除同時清除歷史的操作表（推薦照定案）；不涉及新產品方向，無另行使用者決策。下一責任組 PM。
