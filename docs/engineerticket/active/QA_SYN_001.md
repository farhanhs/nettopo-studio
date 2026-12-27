# QA_SYN_001 — 雙端離線與回網獨立驗收

D47：[獨立驗收紀錄](../../dev測試紀錄/qa-syn-001-2026-12-27.md)。R1 停寫後 BLOCKED → IN_QA → **本機 L1–L5 QA_PASSED**，20/20。全案雙端仍 BLOCKED，交 PM，commit 前停。

| 欄位 | 值 |
|---|---|
| Group / Feature / Priority / Status | QA / SYN / P1 / BLOCKED（全案）；QA_PASSED（僅 D47 本機） |
| Planned Order / Parent | SYN09 / PM_SYN_001 |
| Owner / Next owner | QA（本機已驗） / PM（PRE-COMMIT） |
| Development Branch / Worktree | codex/doc-offline-import / C:/Users/DUS/Desktop/project/nettopo-studio/.local/worktrees/doc-offline-import（票與日誌在 root dustool） |
| Base Commit | 4efc4779ad909eaa1b0cc917c96af65031864294 + dirty CVT；只接受另列固定模組與必要依賴，不以 HEAD 代驗 |
| Integration Target | 獨立模組，未接產品；codex/company-sync 仍為提案，不建分支、不整合 |
| Created / Updated | 2026-12-27 |
| Dependency | 本機 L1–5 待 DEV_SYN_001 封版；全案仍需 DEV_SYN_001–005 + OPS_SYN_001 + 固定候選 |
| Checkpoint / Authority | D47／R2.1 僅本機模組與隔離合成驗收，PRE-COMMIT，不 stage／commit／push |

依 [工作包](../../開發計畫/2026-12-27-company-sync.md)、[R2.1＋R2](../contracts/COMPANY-SYNC-R2.1.md) 與 [R3](../contracts/DEVOPS-AGILE-WORKFLOW.md)。D47 取代原設計停令僅限本機 L1–L5。

## 目標與驗收（S01–S15）

[D46](../DECISION-LOG.md) 同票調整（限規格）：補公司 ZIP 隔離冷啟、首次上傳重試、24 小時鎖定、90 天／20 版雙門檻與 EAM 一致性；舊版測試不能代驗。

獨立驗證完整矩陣與 Community 回歸；區分模組、Browser、真隔離 DB 和未驗環境。

- [ ] 固定候選前後 hash、兩個隔離設定檔、重試與衝突零遺失證據；同票退修、清理後交 PM，未測不可標 PASS。

## D47 精確範圍｜2026-12-27

DOC 僅新增 tests/qa-syn-001*.mjs、.local/qa-syn-001/ 自有測具與證據。root 只更新本票、register SYN09、docs/dev測試紀錄/qa-syn-001-2026-12-27.md。本機階段獨立核驗 L1–L5，不以 DEV 自測替代，不改產品或 DEV 測試；保留失敗、清理自有資源後交回。

只讀既有乾淨模型與已安裝相依，核對版次、dirty、輸入及工具雜湊。不得讀寫現用資料、env、公司系統或 4317，禁安裝、製包、部署、改 CVT／Auth／Community 或舊測具。全矩陣 NOT RUN。
