# Product Decision Log

## D47 — 公司同步正式契約與 DEV_SYN_001（2026-12-27）

- PM_GOV_001-D47 APPROVED。使用者「同意 A／B／A／A，請按照這個方向更新正式契約，並開始派單執行 DEV_SYN_001，完成 QA 驗收後在 commit 前停下給我確認。」
- [R2.1](contracts/COMPANY-SYNC-R2.1.md) 補正 R2：沿用剩餘許可；Boss 預授空站首次上傳；治理讀寫取交集；本機已解／備份／稽核 30／30／180 天。依 D45、D46 及 R2.1，僅開 DEV_SYN_001 本機切片及 QA_SYN_001 對應獨立重驗、同票退修。其餘工作不得自動接續。PRE-COMMIT，無 stage／commit／push／部署權限。

## D46 — 公司同步 B／B／A／A／B（2026-12-27）

- PM_GOV_001-D46｜APPROVED：使用者「同意 B／B／A／A／B，請按照這個方向讓設計組修訂正式契約，完成後給我確認再開始開發」。保留 D45 三原則，修訂 R1 提案；**只放行 DSG_SYN_001 同票修訂及 PM 文件核對**。
- ① 公司 Windows 可攜 ZIP 加同步，個人版仍純離線。② 允許現場離線新建拓樸、回公司首次上傳；不是新建客戶或跨站授權。③ 離線授權 24 小時，到期鎖定、不刪未送稿。④ 整圖衝突留雙版人工處理；中央歷史至少 90 天且保留最近 20 版。⑤ 公司版同步設備資產編號、保管人、生命週期與異動歷史，不能略過治理或傳帳密。
- 只擬訂 Company 專屬新版本契約，現行 EAM R1、local-beta、RBAC 不變。其他保留期限與機制屬設計提案。完成交使用者確認前不啟動 DEV／OPS／QA、產品或 Git 作業。

## D45 — 公司內網同步方向與先設計後確認（2026-12-27）

- ID：PM_GOV_001-D45；Status：APPROVED（**方向、開單與設計**）；Change：EXTEND。來源：使用者「同意 A／A／A……完成後給我確認再動工」。
- 公司中央正式版、本機離線工作副本；只取站點與權限允許且使用者選定客戶之可讀內容；同一拓樸衝突保留雙方，工程師確認，不靜默覆蓋或自動合併。同步成功不代表現場已核實。
- [PM_SYN_001 工作包](../開發計畫/2026-12-27-company-sync.md) → DSG_SYN_001 → PM → 使用者。未核准設計細節、實作、QA、建環境、Git 或部署。純離線、EAM、權限及憑證契約不變；不得把舊 local-beta 變成可連外版。

此表用來防止「推薦」在跨組轉述後被誤認為「已批准」。只有 `APPROVED` 可以成為 `READY` 工單的產品依據。

| Decision ID | Status | 決策 | 影響 Tickets | 備註 |
|---|---|---|---|---|
| `PM_GOV_001-D01` | `APPROVED` | NetTopo Studio 專注拓樸文件／資料交換；監控與 Agent 屬於 netNNassist | 全部 | 產品邊界 |
| `PM_GOV_001-D02` | `APPROVED` | Migration 修改者與 Application Runtime 使用者分離 | DEV_DBM_001 | Runtime 不讀 SQL、不 migrate |
| `PM_GOV_001-D03` | `APPROVED` | 先建立內網 Internal Pilot，完整正式 RBAC 延後 | DEV_PIL_001, DSG_RBAC_001 | Pilot 不是 production |
| `PM_GOV_001-D04` | `APPROVED` | Pilot 只用 synthetic data，不放正式 credential | DEV_PIL_001, DEV_SEC_001 | 安全硬邊界 |
| `PM_GOV_001-D05` | `APPROVED` | Pilot Engineer 可建立 synthetic Customer；不得擴張為正式 Customer mutation 權限 | DEV_PIL_001 | 回填先前使用者對 Pilot 唯一例外的明確指示 |
| `PM_GOV_001-D06` | `APPROVED` | Internal Pilot 先採 Temporary Pilot Session；正式 Entra OIDC 延後 | DEV_PIL_001, DSG_OIDC_001 | 符合輕量快速內網 Pilot 路線 |
| `PM_GOV_001-D07` | `APPROVED` | Pilot full export 預設禁用 | DEV_EXP_001 | 如需測試必須另有受控 gate 與權限 |
| `PM_GOV_001-D08` | `APPROVED` | 正式採用本 Engineer Ticket 治理規則 | PM_GOV_002 | 2026-08-19 使用者明確核准 |
| `PM_GOV_001-D09` | `APPROVED` | 設備連結預設採直角路由，線段不得與非端點設備疊合 | DSG_UIX_002, DEV_UIX_002 | 若無可行路徑不得退化為穿越設備的 fallback |
| `PM_GOV_001-D10` | `APPROVED` | 連接點預設位於朝向對端的最近設備邊；只有實際重疊／同 corridor 才配置 offset | DSG_UIX_002, DEV_UIX_002 | Offset 必須 deterministic 且拖曳後穩定 |
| `PM_GOV_001-D11` | `APPROVED` | 新工作建立或啟動前，必須回溯既有指令、Decision、開發計畫與測試紀錄，完成 Requirement Traceability Gate | 全部 | 避免反覆改寫底層架構與局部補洞 |
| `PM_GOV_001-D12` | `APPROVED` | 程式現況與歷史文件只能作證據；產品語意以最新 Approved Decision、憲章與 Active Ticket 為準 | 全部 | 衝突需顯式 SUPERSEDE，不得靜默覆寫 |
| `PM_GOV_001-D13` | `APPROVED` | 核准 NetTopo Studio 架構分層、資料流、Ticket ownership 與 release dependency map | DSG_ARC_001, 全部 | 2026-08-19 使用者明確推進確認 |
| `PM_GOV_001-D14` | `APPROVED` | Audit API 採 Strict `limit`：缺失預設 100；僅整數 1–200 合法；空值、小數、0、負數、超過 200、非數字或多值回 `400 INVALID_LIMIT` | DSG_API_002, DEV_API_001, QA_API_001 | 2026-08-20 PM 依使用者授權繼續推進 Ticket，採設計組推薦方案 |
| `PM_GOV_001-D15` | `APPROVED` | 啟動 OPS_DBM_001 非破壞性本機 PostgreSQL 修復；先做 process／port／data／log／DSN 診斷，禁止 reset、刪除或重新初始化既有 cluster | OPS_DBM_001 | 2026-08-20 PM 依使用者授權繼續推進 Ticket |
| `PM_GOV_001-D16` | `APPROVED` | Internal Pilot 沿用既有 `nettopo` 作為 Migration owner，新增最低權限 `nettopo_runtime` 作為 Application Runtime role；本階段不搬移資料庫物件 ownership | OPS_DBM_002, QA_DBM_001 | 2026-08-20 PM 依輕量 Pilot 與 Migration／Runtime 分離原則推進 |
| `PM_GOV_001-D17` | `APPROVED` | Active local DB credential 不得等於任何 tracked example/default；輪替 Migration owner credential，tracked config 改為明確 placeholder／required env，local secret 只存 ignored `.env.local` | OPS_SEC_001, QA_DBM_001 | QA_DBM_001 secret leakage gate 的 P0 corrective action |
| `PM_GOV_001-D18` | `APPROVED` | Current Internal Pilot 採 native Windows PostgreSQL；本機無 Docker CLI 時，Compose 在 OPS_SEC_001 只需靜態 fail-closed／zero-secret 驗證，實際 `docker compose config` 移到採用 Docker 路線前的 OPS_PIL_001 gate | OPS_SEC_001, OPS_PIL_001 | 不以未使用的部署替代路徑阻擋目前 native Pilot，但不得宣稱 Docker 已驗證 |
| `PM_GOV_001-D19` | `APPROVED` | Local log hygiene 採 value-based gate：role-password statement 只可保留操作骨架，password operand 必須是精確 `[REDACTED_TOKEN]`；active/inactive credential、完整 DSN、未核准 token 任一命中即失敗，不能只因出現 CREATE/ALTER ROLE 或 PASSWORD 關鍵字而失敗 | PM_GOV_003, QA_DBM_001 | 第二次 QA_FAILED root-cause review；目前 3 個命中 operand 均為核准 marker，active/full DSN 零命中 |
| `PM_GOV_001-D20` | `APPROVED` | Pilot 身分不得提升正式 DB RBAC：allowlist `admin` 必須綁定 active DB `boss`，`engineer` 必須綁定 active DB `engineer`；兩者都必須指派至明確 Pilot site，有效權限為 Pilot role、DB RBAC、Pilot site 三者交集 | DSG_PIL_001, DEV_PIL_001, QA_PIL_001 | 修正 email-only allowlist 與 DB user/role/site 未綁定的候選缺口 |
| `PM_GOV_001-D21` | `APPROVED` | Temporary Pilot Session 是內網測試 bootstrap，不是 production authentication；只允許 synthetic data、受信任內網/VPN 與 HTTPS，禁止 Internet／production data／production credential；正式 OIDC、MFA、rate limit 於 Pilot 後或部署 gate 處理 | DSG_PIL_001, DEV_PIL_001, OPS_PIL_001 | 延續使用者的輕量快速內網 Pilot 路線，明確記錄剩餘風險與部署硬邊界 |
| `PM_GOV_001-D22` | `APPROVED` | CSV Bundle v2 Browser 驗收採固定五檔；Full round-trip 比較完整 canonical Project，Safe round-trip 比較 `safeCanonical(original)`；masked credential 只供預覽且不得寫回；輸入上限為五個 CSV／一份文件、單檔 10 MiB、批次 25 MiB | DEV_SEC_001, DEV_IMP_001, DEV_EXP_001, QA_IMP_001 | 2026-08-25 使用者核准執行 QA_IMP_001 規劃；ZIP 匯入仍不在本階段，需先解壓後選取 CSV |
| `PM_GOV_001-D23` | `APPROVED` | CSV Bundle v2 是 strict exchange protocol：固定五個 canonical members、canonical filename 唯一、bundle schema／sharing 一致，且須依 `File Gate → Manifest Gate → Envelope／Row Validation → Relation／Missing Info → Preview → Apply` 執行；v1 三檔只保留隔離的 legacy compatibility，不得降低 v2 gate | PM_GOV_004, DSG_IMP_002, DEV_IMP_002, DEV_EXP_002, DEV_SEC_002, QA_IMP_001 | 2026-08-26 QA_IMP_001 root-cause review；Release 維持 blocked，先完成設計合約再依序修正與同票重驗 |
| `PM_GOV_001-D24` | `APPROVED` | Internal Pilot 功能範圍 freeze；以 `cbce10bba027d246ef78e92a1e2f01660da55e1f` 為 checkpoint base，原 dirty workspace 保持不動，先建立可驗證 recovery snapshot，再於獨立 worktree依 Ticket／hunk拆分 commit，最後由 QA_REL_001 驗證逐 commit 與 frozen-tree equivalence；正式設計以 `RELEASE-CHECKPOINT-CONTRACT.md` 為準 | DSG_REL_001, PM_REL_001, DEV_REL_001, QA_REL_001 | 2026-08-30 使用者核准 DSG_REL_001 設計並要求移交執行；後續 DEV_REL_001 因 raw patch secret boundary stop evidence 停止。2026-08-31 使用者核准 DSG_REL_001-R1，DEV_REL_001 改用 sanitized overlay recovery 重啟 |
| `PM_GOV_001-D25` | `APPROVED` | 優先驗證產品功能在工程師實務工作流的正確性；`DEV_REL_001` Release checkpoint 暫緩，先執行 QA-only `QA_PIL_003` Browser UAT。此驗證不改產品語意，因此不新增 DSG 前置；若發現缺陷，再由 PM 建立最小 DEV 修復票 | QA_PIL_003, DEV_REL_001, QA_REL_001 | 2026-08-31 使用者明確要求先往功能性 Ticket 執行，避免繼續耗時於 Release／DSG 細節 |
| `PM_GOV_001-D26` | `APPROVED` | 較大功能區塊須先完成獨立 QA，再由開發組建立可辨識 checkpoint；`QA_REL_001` 通過 recovery／逐 commit／frozen-tree equivalence 後，開發組可將 checkpoint branch push 至既有 origin。此授權不包含 merge、deploy 或改寫既有遠端歷史 | DEV_REL_001, QA_REL_001 | 2026-09-01 使用者要求完成較大區塊後責請開發組 git push；`QA_PIL_003` 已完成獨立完整 UAT，故解除 D25 暫緩並啟動 checkpoint 流程 |
| `PM_GOV_001-D27` | `APPROVED` | Checkpoint commit 以「最小可建置／可測的 dependency closure」為拆分單位；單票 commit 因 runtime、DB、Pilot、workspace shell 的跨票依賴無法獨立通過時，可建立明列多 Ticket 的 composite checkpoint。每個 composite 仍須保留 PATH/HUNK ownership、Ticket IDs、closure targeted gates，且 final frozen-tree equivalence／full QA 不得放寬 | DEV_REL_001, QA_REL_001 | 2026-09-02 使用者明確要求從已 staged Governance checkpoint 繼續並完成整條 commit chain；DEV_AUTH 單票 gate 證明原 DAG 無法產生可測中間狀態。此決策只校正 Git checkpoint granularity，不改產品語意或 frozen content |
| `PM_GOV_001-D28` | `APPROVED` | 當最小 executable closure 等同幾乎全部產品路徑時，禁止 product monolith；改採可辨識的 Ticket structural commits。Structural commit 須驗 PATH/HUNK/hash 與當下可執行子測試，並明列因後續 dependency 尚未到位的 unavailable gates；所有產品 structural commits 完成後，第一個 executable integration checkpoint 必須跑完整 targeted 聯集、TypeScript、build、DB、Browser、安全與 final equivalence | DEV_REL_001, QA_REL_001 | D27 實測 closure 涵蓋 AUTH/DBM/PIL/API/SEC/UIX/IMP/EXP/workspace shell；2026-09-02 使用者要求繼續完成整條 chain。D28 保留可辨識歷史且不虛構中間 commit 可執行性，不改 frozen product content |

## D29 — 修正可執行，Commit 前人工批准（2026-09-04）

- ID：`PM_GOV_001-D29`；Status：`APPROVED`；來源：使用者要求各組繼續，但在 commit point 前停下等 approve。
- 授權本輪 migration checksum 退件的設計、最小修正、獨立 pre-commit 測試及文件回報。
- 從本決策起，暫停 D24/D26/D27/D28 中自動建立後續 commit／push 的執行授權；保留既有技術及安全要求。既有 17 commits 不重寫。
- 所有組別禁止新增 staging、commit、amend、cherry-pick、rebase、merge、push、tag 或 deploy；不以 Git 權限批准代替使用者對變更內容的批准。
- 修正保留為 unstaged diff。完成設計／DEV／QA 後，由 PM 提交變更摘要、完整測試結果、diff 與預定 commit 清單，停止等待使用者明確批准。
- 即使 pre-commit QA 通過，也不自動標記已提交 checkpoint release 通過；批准後仍需驗證實際 commit/tree。

## D30 — DEV_PIL_002 PM 審查後 Commit／Push 授權（2026-09-08）

- ID：`PM_GOV_001-D30`；Status：`APPROVED`；來源：使用者要求 PM 範圍審查與狀態校正，若無問題即執行 commit／push。
- 授權僅涵蓋 `DSG_PIL_002 → DEV_PIL_002 → QA_PIL_004` 的具名設計、產品修正、DEV 測試及 QA 證據；不得提交原工作區其他歷史變更。
- PM 審查發現 accessible close selector 與 responsive Browser matrix 證據缺口，須由 QA 同票補強並通過後，才可建立具 Ticket ID 的 checkpoint commits。
- 通過後可 push `codex/dev-rel-001-checkpoint` 至既有 `origin`；不包含 merge、deploy、tag、force-push 或遠端歷史改寫。
- commit 後須重驗實際 committed tree，push 前確認 checkpoint 工作樹乾淨、HEAD 與預期 commit chain 相符。
- 執行結果：三段 commits 已建立並通過 committed-tree regression；2026-09-08 非 force push 至 `origin/codex/dev-rel-001-checkpoint`，HEAD `1b0b084518886cda347f175bfc959401fd1d18ed`；未 merge、未 deploy。

## D31 — 2026-09-08 UI／Canvas Bug 分流與發單

- ID：`PM_GOV_001-D31`；Status：`APPROVED`；來源：使用者要求 PM 先檢查四項 UI／拓樸問題，再建立工單交相應組別，不直接跳過 PM gate 修復。
- Inspector 切換資料殘留、topbar 中等寬度重疊與登入後 canvas 初始尺寸錯位，均屬已核准 UI/controlled-view/響應式語意的 `CORRECT`；分別建立 `DEV_UIX_006/007/008` 及獨立 QA 票。
- 不重用已完成的 `DEV_UIX_004/005`：004 是 session profile 遮擋 Inspector actions；005 是 drag persistence。新票須回歸這兩張已通過能力。
- 線路交叉／重疊最小化超出既有 obstacle-safe contract，屬 `EXTEND`；先執行 `DSG_UIX_003`，不得直接 coding 或承諾全域最佳解。後續為 `DEV_UIX_009`，fallback 文案沿用並收斂既有 `DEV_UIX_003`，共同交 `QA_UIX_005`。
- 本決策只批准建立、排序與派發 Ticket；不授權本輪直接修改產品、commit、push、merge 或 deploy。各票仍依狀態與 dependency gate 推進。

## 更新規則

- Decision ID 不重用。
- 推薦只能是 `PROPOSED` 或 `WAITING_APPROVAL`。
- 只有使用者／PM 明確確認才能改為 `APPROVED`。
- 被新決策取代時改為 `SUPERSEDED`，並填入新 Decision ID。
- 工單不得引用 `WAITING_APPROVAL` 作為開始實作的依據。
