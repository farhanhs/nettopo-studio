# DEV_SYN_002 — 中央版本與條件寫入

| 欄位 | 值 |
|---|---|
| Group / Feature / Priority / Status | DEV / SYN / P1 / BLOCKED |
| Planned Order / Parent | SYN04 / PM_SYN_001 |
| Owner / Next owner | 既有 DEV 組（預排，未派工） / 待 PM 另行授權 |
| Development Branch / Worktree | dustool / C:/Users/DUS/Desktop/project/nettopo-studio（治理文件；非產品開工樹） |
| Base Commit | d3f2a64517523b8471ce17889f0db3de2e68238f + dirty，非受測版本 |
| Integration Target | codex/company-sync（提案，未建立或核准；產品 base、工作樹及確切路徑開工前另鎖） |
| Created / Updated | 2026-12-27 |
| Dependency | DEV_SYN_001 + 核准 schema、權限契約 |
| Checkpoint / Authority | SYN-R2 設計審查；無工程、Git、環境、部署或 live 權限 |

依 [SYN-R0 工作包](../../開發計畫/2026-12-27-company-sync.md) 與 [R3](../contracts/DEVOPS-AGILE-WORKFLOW.md)。保留純離線及既有權限；A／A／A 僅核准方向及設計。產品、QA、OPS 目前均未授權。

## 目標與驗收（S03–S08、S12、S14、S15）

[D46](../DECISION-LOG.md) 同票調整（限規格）：首傳去重、版本保存及清理條件，治理與拓樸條件寫入同一交易，封鎖舊寫入旁路。

建立中央快照、修訂及回執；同一交易先驗權限再比版本，封住舊寫入旁路。

- [ ] 兩端同基準僅一方成功，重送只產一次版本，過期或無權時拓樸、憑證與歷史零誤改。

Allowed files／systems：目前無。未取得使用者確認與 PM 精確 scope 不得啟動；禁止跨樹寫入、修改候選或用正式資料。產品驗證 NOT RUN。保留阻擋與重驗歷史。
