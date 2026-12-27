# OPS_SYN_001 — 內網隔離部署與回復演練

| 欄位 | 值 |
|---|---|
| Group / Feature / Priority / Status | OPS / SYN / P1 / BLOCKED |
| Planned Order / Parent | SYN08 / PM_SYN_001 |
| Owner / Next owner | 既有 OPS 組（預排，未派工） / 待 PM 另行授權 |
| Development Branch / Worktree | dustool / C:/Users/DUS/Desktop/project/nettopo-studio（治理文件；非產品開工樹） |
| Base Commit | d3f2a64517523b8471ce17889f0db3de2e68238f + dirty，非受測版本 |
| Integration Target | codex/company-sync（提案，未建立或核准；產品 base、工作樹及確切路徑開工前另鎖） |
| Created / Updated | 2026-12-27 |
| Dependency | DEV_SYN_005 + 獨立環境授權 |
| Checkpoint / Authority | SYN-R2 設計審查；無工程、Git、環境、部署或 live 權限 |

依 [SYN-R0 工作包](../../開發計畫/2026-12-27-company-sync.md) 與 [R3](../contracts/DEVOPS-AGILE-WORKFLOW.md)。保留純離線及既有權限；A／A／A 僅核准方向及設計。產品、QA、OPS 目前均未授權。

## 目標與驗收（S09、S11、S13、S14）

[D46](../DECISION-LOG.md) 同票調整（限規格）：公司可攜包與個人包隔離、中央備份還原及 90 天／最近 20 版聯集保存演練。

準備受限 HTTPS 入口、獨立測試 DB、migration/runtime 分權與備份還原。

- [ ] 在隔離環境驗兩端連線與復原後舊副本不能誤寫；記錄版本、清理、復原證據。非正式部署。

Allowed files／systems：目前無。未取得使用者確認與 PM 精確 scope 不得啟動；禁止跨樹寫入、修改候選或用正式資料。產品驗證 NOT RUN。保留阻擋與重驗歷史。
