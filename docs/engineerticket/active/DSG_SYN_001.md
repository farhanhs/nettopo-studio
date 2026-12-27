# DSG_SYN_001 — 同步架構、欄位與衝突契約

| 欄位 | 值 |
|---|---|
| Group / Feature / Priority / Status | DSG / SYN / P1 / DONE |
| Planned Order / Parent | SYN02 / PM_SYN_001 |
| Owner / Next owner | DSG（設計已核收） / DEV_SYN_001 |
| Development Branch / Worktree | dustool / C:/Users/DUS/Desktop/project/nettopo-studio（治理文件；非產品開工樹） |
| Base Commit | d3f2a64517523b8471ce17889f0db3de2e68238f + dirty，非受測版本 |
| Integration Target | codex/company-sync（提案，未建立或核准；產品 base、工作樹及確切路徑開工前另鎖） |
| Created / Updated | 2026-12-27 |
| Dependency | PM_SYN_001 方向核准 |
| Checkpoint / Authority | D47 已確認 [R2.1](../contracts/COMPANY-SYNC-R2.1.md)＋R2；僅設計結案，產品另驗 |

## 2026-12-27 D46 同票修訂

WAITING_APPROVAL → READY（僅設計）。依 [D46](../DECISION-LOG.md) 寫獨立完整 COMPANY-SYNC-R2.md，保留 R1 原文。只准 root docs/engineerticket/contracts/COMPANY-SYNC-R2.md、docs/dev開發紀錄/2026-12-27-dsg-syn-001-r2.md、本票與 register SYN02 列。補 S11 可攜版隔離、S12 新圖首傳、S13 逐圖離線期限、S14 衝突與保存、S15 治理一致性。完稿停 WAITING_APPROVAL。

依 [工作包](../../開發計畫/2026-12-27-company-sync.md)。下列 D45／D46 是審查歷史，D47 僅放行獨立本機模組及其 QA，commit 前停。

## 目標與驗收（R1 S01–S10，R2 S01–S15）

- [x] 2026-12-27 D46 同票 READY → IN_PROGRESS → WAITING_APPROVAL。[完整 R2](../contracts/COMPANY-SYNC-R2.md)／[修訂紀錄](../../dev開發紀錄/2026-12-27-dsg-syn-001-r2.md)。§7 為新版設計對照，§8 交 PM 核對與使用者確認；保留 R1 歷史，未派工。

設計公司模式；交付架構圖、欄位字典、狀態與雙人衝突流程、驗收對照及使用者需決策事項。

- [x] 2026-12-27 READY → IN_PROGRESS → WAITING_APPROVAL。交 [COMPANY-SYNC-R1](../contracts/COMPANY-SYNC-R1.md) 與 [設計紀錄](../../dev開發紀錄/2026-12-27-dsg-syn-001.md)，只改契約、日誌、本票與 register SYN02 列。下一責任 PM 審查後交使用者；未啟動下游。

允許範圍限上述文件；唯讀核對已指定來源，不改產品及既有契約。產品驗證 NOT RUN。保留阻擋與重驗歷史。
