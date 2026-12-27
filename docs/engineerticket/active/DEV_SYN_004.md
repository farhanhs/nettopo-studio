# DEV_SYN_004 — 同步中心與衝突解決

| 欄位 | 值 |
|---|---|
| Group / Feature / Priority / Status | DEV / SYN / P1 / BLOCKED |
| Planned Order / Parent | SYN06 / PM_SYN_001 |
| Owner / Next owner | 既有 DEV 組（預排，未派工） / 待 PM 另行授權 |
| Development Branch / Worktree | dustool / C:/Users/DUS/Desktop/project/nettopo-studio（治理文件；非產品開工樹） |
| Base Commit | d3f2a64517523b8471ce17889f0db3de2e68238f + dirty，非受測版本 |
| Integration Target | codex/company-sync（提案，未建立或核准；產品 base、工作樹及確切路徑開工前另鎖） |
| Created / Updated | 2026-12-27 |
| Dependency | DEV_SYN_003 |
| Checkpoint / Authority | SYN-R2 設計審查；無工程、Git、環境、部署或 live 權限 |

依 [SYN-R0 工作包](../../開發計畫/2026-12-27-company-sync.md) 與 [R3](../contracts/DEVOPS-AGILE-WORKFLOW.md)。保留純離線及既有權限；A／A／A 僅核准方向及設計。產品、QA、OPS 目前均未授權。

## 目標與驗收（S04–S07、S12–S15）

[D46](../DECISION-LOG.md) 同票調整（限規格）：新增首傳目的地確認、到期鎖定、雙版拓樸和 EAM 差異；處理衝突不改寫舊事實。

顯示本機保存與中央確認的不同結果，列出衝突雙版本供核對。

- [ ] 以 V10→V11 雙人情境驗證取消、重開、再衝突與人工確認；不得暗中覆蓋或猜測端點。

Allowed files／systems：目前無。未取得使用者確認與 PM 精確 scope 不得啟動；禁止跨樹寫入、修改候選或用正式資料。產品驗證 NOT RUN。保留阻擋與重驗歷史。
