# PM_SYN_001 — 公司同步方向與審查

| 欄位 | 值 |
|---|---|
| Group / Feature / Priority / Status | PM / SYN / P1 / DONE |
| Planned Order / Parent | SYN01 / SYN-R0 |
| Owner / Next owner | PM（設計已核收） / DEV_SYN_001 |
| Development Branch / Worktree | dustool / C:/Users/DUS/Desktop/project/nettopo-studio（治理文件；非產品開工樹） |
| Base Commit | d3f2a64517523b8471ce17889f0db3de2e68238f + dirty，非受測版本 |
| Integration Target | codex/company-sync（提案，未建立或核准；產品 base、工作樹及確切路徑開工前另鎖） |
| Created / Updated | 2026-12-27 |
| Dependency | 使用者 A／A／A |
| Checkpoint / Authority | D47 已確認 [R2.1](../contracts/COMPANY-SYNC-R2.1.md)＋R2；僅設計結案，產品另驗 |

依 [工作包](../../開發計畫/2026-12-27-company-sync.md)。下列 D45／D46 是審查歷史，D47 僅放行獨立本機模組及其 QA，commit 前停。

## 目標與驗收（S01–S15）

[D46](../DECISION-LOG.md) 同票調整（限規格）：核對 R2 契約與新圖首傳、EAM 邊界，交使用者；不以方向決議放行工程。

登記方向與分工，核對 DSG 契約和未決項，交使用者逐項確認。

- [x] 2026-12-27 IN_PROGRESS → WAITING_APPROVAL；核對單號、依賴、停令與 [DSG 成果](../contracts/COMPANY-SYNC-R1.md)，見 [PM 日誌](../../dev開發紀錄/2026-12-27-pm-syn-001.md)，不代簽產品驗收。
- [x] D46 核准修訂方向 → 同票交 DSG → 已核對 [R2](../contracts/COMPANY-SYNC-R2.md) 及 S01–S15，回 WAITING_APPROVAL。
- [x] D47 使用者確認 A／B／A／A，空站、授權及保存期已寫入正式修訂；[派工紀錄](../../dev開發紀錄/2026-12-27-pm-syn-001-execution.md)。

允許範圍限上述文件；唯讀核對已指定來源，不改產品及既有契約。產品驗證 NOT RUN。保留阻擋與重驗歷史。
