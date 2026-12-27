# DEV_SYN_001 — 本機離線工作副本與待傳佇列

| 欄位 | 值 |
|---|---|
| Group / Feature / Priority / Status | DEV / SYN / P1 / QA_PASSED |
| Planned Order / Parent | SYN03 / PM_SYN_001 |
| Owner / Next owner | DEV 已停寫，PM 已核收本機 L1–5 / 使用者審查 PRE-COMMIT |
| Development Branch / Worktree | codex/doc-offline-import / C:/Users/DUS/Desktop/project/nettopo-studio/.local/worktrees/doc-offline-import（票與日誌在 root dustool） |
| Base Commit | 4efc4779ad909eaa1b0cc917c96af65031864294 + dirty CVT；只接受另列固定模組與必要依賴，不以 HEAD 代驗 |
| Integration Target | 獨立模組，未接產品；codex/company-sync 仍為提案，不建分支、不整合 |
| Created / Updated | 2026-12-27 |
| Dependency | DSG_SYN_001 + D47 已核准 |
| Checkpoint / Authority | D47／R2.1 僅本機模組與隔離合成驗收，PRE-COMMIT，不 stage／commit／push |

依 [工作包](../../開發計畫/2026-12-27-company-sync.md)、[R2.1＋R2](../contracts/COMPANY-SYNC-R2.1.md) 與 [R3](../contracts/DEVOPS-AGILE-WORKFLOW.md)。D47 取代原設計停令僅限本機 L1–L5。

## 目標與驗收（S01、S02、S05、S06、S11–S13、S15）

[D46](../DECISION-LOG.md) 同票調整（限規格）：新圖離線 ID、公司專屬儲存、24 小時鎖定、治理及事件隨圖保存，未收到首傳回執前不可當中央正式圖。

本機保存與待傳紀錄同一交易；隔離公司、身分與拓樸，維持 Community 純離線。

- [x] DEV 本機自測：隔離儲存 abort 零半寫、頁面重啟待傳仍在、切帳不越權；無自動上傳。獨立 QA 另驗。

## D47 精確範圍｜2026-12-27

PM 結案核對：下方封版後交獨立 QA，固定 c38ed4d7 本機 20/20，[查核表](../../開發計畫/2026-12-27-syn-001-checklist.md)。QA_SYN_001 全案仍 BLOCKED。

DOC 僅新增 app/lib/company-sync/*.ts、tests/dev-syn-001*.mjs、.local/dev-syn-001/ 自有測具與證據。root 只更新本票、register SYN03、docs/dev開發紀錄/2026-12-27-dev-syn-001.md。測試先行、真 Browser 雙頁與交易、定向型別與 lint，自測完成交固定 manifest 並停寫。

只讀既有乾淨模型與已安裝相依，核對版次、dirty、輸入及工具雜湊。不得讀寫現用資料、env、公司系統或 4317，禁安裝、製包、部署、改 CVT／Auth／Community 或舊測具。全矩陣 NOT RUN。

開工：DOC 4efc477 + dirty，未綁現用程式。公開介面、紅綠及封版證據見 [本票日誌](../../dev開發紀錄/2026-12-27-dev-syn-001.md)。

封版：DOC `.local/dev-syn-001/candidate-r1.json` SHA256 `c38ed4d7dd556c29b6799c3152e04f37aa646ae1888ad07df27b3267188e48af`。DEV Browser 12/12、Node 2/2、strict tsc／scoped ESLint 通過，測前後 33,599 檔一致，owned cleanup 完成。只到本機 READY_FOR_QA，DEV writer-stop，交 PM 安排 QA_SYN_001。本票未授權 Git 寫入、公司登入、中央整合、工具包或部署。
