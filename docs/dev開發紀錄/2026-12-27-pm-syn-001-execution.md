# 公司離線同步｜D47 本機模組派工與部署評估

2026-12-27，PM。核准文字見 [D47](../engineerticket/DECISION-LOG.md)，[R2.1](../engineerticket/contracts/COMPANY-SYNC-R2.1.md)＋R2 是本次依據。原設計「尚待核定」保留為歷史。方向 A／B／A／A：出發時簽發的剩餘期限、空站一次授權、具名治理與圖權交集、已解／備份／稽核 30／30／180 天。未送和未解不自動清。

## 交接與停止點

- PM_SYN_001／DSG_SYN_001 只結束設計。root dustool d3f2a64 + dirty 管理票與日誌；DOC codex/doc-offline-import 4efc477 + dirty 管新模組。兩者不是整合版；未建立提案分支。DOC 既有 CVT-R3、舊工具與 4317 不在候選。新增模組沒有自動載入，停用不需清資料。
- [DEV_SYN_001](../engineerticket/active/DEV_SYN_001.md) 既有開發組已開始，唯一 writer；[公開介面與紀錄](2026-12-27-dev-syn-001.md)。[QA_SYN_001](../engineerticket/active/QA_SYN_001.md) 既有測試組獨立準備；正式執行必須等同一候選封版。只驗 L1–L5 本機，不改全案 S01–S15 門檻。
- 每輪先固定來源、相依、測具及證據，QA 清場交還才許同票修復。最後交使用者查核，不 stage／commit／push；不啟動 002、部署、製包、安裝、真人或客戶資料測試。

### 首次送驗｜僅本機

DEV 已停寫。PM 核對 DOC 下 .local/dev-syn-001/candidate-r1.json（SHA256 c38ed4d7dd556c29b6799c3152e04f37aa646ae1888ad07df27b3267188e48af），19 份直接來源／測具相符，before.json、after.json 同為 7da180487a3b1c76ba1f3e7485acfafb87ff8ee46044468954830f5bb320778f；33,599 檔含 33,580 相依。DEV 自測 Node 2/2、Chromium 12/12、定向 tsc／ESLint 通過。完整應用、中央與 Windows 整合未驗。QA 已接封版通知，結果另列[測試日誌](../dev測試紀錄/qa-syn-001-2026-12-27.md)與[使用者查核表](../開發計畫/2026-12-27-syn-001-checklist.md)。

### PM 核收｜PRE-COMMIT

QA_SYN_001 本機 L1–L5 獨立 20/20。PM 核讀正式 QA 日誌及三份 QA 測具 SHA，與候選、測前後 33,599 檔零差異紀錄一致；外部請求 0，隔離瀏覽器已關。13/13、17/17 為中間輪，未與最終輪相加。無本輪產品退修。DEV_SYN_001 → QA_PASSED，QA_SYN_001 雙端全案仍 BLOCKED。DOC 新增 8 份產品、2 份 DEV、3 份 QA 原始檔；root 的治理與 QA 文件另列，.local 證據不入產品。與 PM 派工後盤點相比，DOC 149、root 338 份票外 dirty 清單與內容未漂移，兩樹 index 仍空。待使用者審查，未開下一票。

## 距公司正式部署

目標是公司 Windows 可攜版、出勤可離線編輯、回公司手動比對同步、中央為正式版本。現有 DOC／EAM／LNK 有本機功能，CVT-R3 的 [C11](../../.local/worktrees/doc-offline-import/docs/engineerticket/active/QA_CVT_001.md) 是個人版工程包證據；不是 Company ZIP、乾淨 Windows 或多人同步證據。既有 Auth 有隔離驗證，[OPS_AUTH_001](../engineerticket/active/OPS_AUTH_001.md) 與 [QA_AUTH_002](../engineerticket/active/QA_AUTH_002.md) 仍缺公司實測。不能把既有 PM／DSG 票數當開發百分比。

| 從現在起的工作（有重疊） | 估算 | 可以放行的證據 |
|---|---:|---|
| 001 本機切片及 QA | 本批，預留 2–4 工作日退修 | 新稿／既有圖、鎖定、斷線與雙頁不丟稿，保留候選雜湊 |
| 002 中央收件與歷史 | 1–2 週 | 真隔離 PostgreSQL 並發比版、回執去重、空站一次資格消耗、跨站拒絕與存取分權 |
| 003／004 人工送收、整圖衝突與公司包串接 | 2–3 週 | 同一工程師兩台電腦或站長與擁有者同圖離線，回網差異與雙版人工裁定；送出後再改可繼續交接 |
| 005 公司身分及離線能力 | 1–2 週，外部準備可提前 | 公司 HTTPS 登入交接、具名授權及停權，受管 Windows 解鎖與可信計時跨冷啟，無個人版回退 |
| OPS_SYN_001／QA_SYN_001 全案 | 2–4 週，含小組回饋、修復與重驗 | 隔離雙端 S01–15、乾淨 Windows 斷網冷啟與雙包共存、備份異機還原換世代、回滾與未送資料對帳；再另核正式上線 |

排程假設：2 名開發按模組分工，QA、OPS 能並行備測，仍遵守相依順序與單一 writer。從本階段算起約 4–6 週可望小組隔離試用（合成資料，需先具備該範圍身分與安全條件），約 7–11 週正式部署評估；非承諾日期。兩者不是相加，等待公司資源與重大返工另計。若真人登入、受管 Windows 或還原缺證，不能用日曆放行。

公司可先備妥：HTTPS 測試網域及信任鏈、公司登入測試 Client／scope 及交接核准、兩站測試角色（含空站及撤權）、獨立測試 DB 與異機還原位置、兩部受管 Windows 測試端與離線時間方案。金鑰由公司安全管道配置，不入對話或票。先試單站少數工程師，保留個人版獨立檔案交接，禁止舊 writer 回寫同步正式圖。上述為規劃，不是環境操作授權。
