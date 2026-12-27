# COMPANY-SYNC-R1｜公司內網同步審查稿

DSG_SYN_001 · 2026-12-27 · **WAITING_APPROVAL**。依 [D45](../DECISION-LOG.md)／[SYN-R0](../../開發計畫/2026-12-27-company-sync.md) EXTEND 本機交接。已選 A／A／A：公司中央正式版、本機選擇性離線工作、整張拓樸人工解衝突。下列細節是建議，未授權動工。

**例：兩人都帶著 V10 出門。** 小林先交回 V11；小陳的工作已存在自己電腦，不會蓋掉 V11。小陳能關閉視窗，次日重開比較，再決定怎麼交。畫面分列「本機已保存」「公司已確認到 V幾」「最後一次檢查時間」；任何一項都不代表現場已核實。

## 1. 部署與責任

```text
個人離線版 → 原 Dexie／JSON（不登入、不探測公司、不讀公司副本）
公司專用 HTTPS origin／受管瀏覽器
  畫布 → Zustand → Workspace.save → Dexie [工作稿 + 待傳] → 提交後顯示已存
  同步中心 → 選客戶／下載／手動送出／核對衝突
        ↕ 同源 HTTPS 443，內網或公司 VPN
  反向代理 → 私有 App（身分、授權、格式、條件寫入）→ 私網 PostgreSQL 5432
              ↑ 公司登入既有 Session                   ↑ 獨立 migration job
```

獨立 Company build＋server profile，兩側能力不符就停；不是現有 server 自動儲存加重試。local-beta 的 4317、匿名、CSP、capabilities-only 與離線 JSON 不變；不掃描或搬入個人庫。公司離線殼只快取同版靜態資產，清單與資料 no-store，不快取登入回應；首次登入、選取及下載須在線。瀏覽器不持 DB 連線，代理移除身分轉送頭；跨機 TLS，代理和 App 同機才准 loopback，App→DB 驗證 TLS。僅具名內網來源進代理，DB 僅應用與遷移／備援主機可達。

Workspace 的小介面是 checkout、save、syncSelected、resolve；網路在本機 transaction 外。中央共用 authorizeAndRead／commitRevision，不讓 UI 或 route 拼權限。root 的 app/api/topology/route.ts、db/topology-postgres.ts 與 DOC 的 app/lib/topology-{db,store,types}.ts、server/local-beta-request.ts 是不同 dirty 來源，未整合。DOC 三表 customers/topologies/meta 無待傳資料；root version_label 是顯示文字，updated_at 不作併發判定。

## 2. 同步單位與格式

只同步既有一張 Topology 的完整 Project；客戶、名稱、授權站、owner、建立人為中央唯讀 metadata。客戶不是站點，Group.kind=site 不授權。網路端一次一張，逐張回報，失敗不洗掉其他成功項。首次手動選客戶→列可讀拓樸與站→勾選下載，未勾選零內容；回網先重驗，再看變動摘要、逐張選取、確認上傳。無背景強推、個人自動上傳或全公司鏡像。

格式 syncSchema=1，雙側在 clone/strip 前嚴格驗原始鍵與型別。Project 僅 devices、links、groups，沿 root topology-validation 的上限 5000/20000/1000、既有字串與座標限制，另限單張 compact UTF-8 10 MiB。保留陣列順序；Device(id,name,type,ip?,mac?,model?,location?,url?,quantity?,x,y,groupId?)、Link(id,from,to,kind,fromPort?,toPort?,vlan?,speed?)、Group(id,name,kind,color,collapsed?) 沿既有型別與枚舉，同類 ID 唯一、引用存在、禁止自連；不依 IP／名稱重配端點。拒絕會被隱式 trim、補值或轉型而失真的輸入，顯示欄位位置供修正，不回原值。

[EAM R1](EQUIPMENT-GOVERNANCE-R1.md) 的 governance 即使空白也整張拒絕，不能 strip 後傳；不開 Company 治理編輯。未知鍵、未支援版本、DOC 原件、個資歷史、credential／masked rows、密碼／金鑰／含秘密 URL 一律拒絕，資料不入傳輸佇列；雙側 allowlist＋現有秘密檢查，文字不保證辨識所有秘密，預覽提醒。中央舊資料若不相容，隔離並阻止下載與覆寫，不拿空圖取代。device_credentials 仍走原加密與獨立授權，不傳遮罩、密文或帳密；禁止移除／改綁有憑證的 Device ID，既有 ID 視為同一設備，不接受重新編號或挪作他機；相關憑證操作同鎖拓樸、核設備存在，衝突不刪憑證。profiles、附件、人事名冊、原始文件與現場核實狀態不在 payload。

## 3. 欄位字典（提案，非 migration）

除 ? 皆必填。K=(companyId,subjectId,workspaceId,topologyId)；前三者分別為固定公司部署 UUID、已驗 users.id text、隨機裝置工作區 UUID，末者沿用中央 text PK。實體 ID 不重用。V=(epoch UUID, rev 正 bigint)，線上 rev 用十進位字串，不用 JS 浮點。時間中央 timestamptz／本機 UTC ISO；hash 為版本化、遞迴物件鍵排序且陣列保序的 UTF-8 JSON SHA-256，非授權依據。

### 本機：獨立公司 Dexie，依公司／帳號／工作區分庫，所有操作再核 K

| 表與鍵／索引 | 欄位、來源與規則 |
|---|---|
| scope，PK 前三鍵 | 伺服器授權清單 grants:[{topologyId,customerId,siteId:text,access:read或write,scopeVersion:UUID}]，僅已選；issuedAt、offlineUntil、lastServerAt:時間；本機 lastSeenAt:時間、locked:boolean。無 Session／人事資料 |
| copies，PK K，索引 customerId+siteId、state | customerId/siteId/name:text 中央給定；schema:int、baseV、baseHash、base:Project 為最後確認；draft:Project、editSeq:非負整數、savedAt:時間、state:下節枚舉、lastAckAt?:時間、lastError?:固定碼。畫布只寫 draft |
| outbox，PK K+opId(UUID)，唯一 K+seq | seq:本機 editSeq、baseV、scopeVersion、schema:int、payload:Project、digest:hash、phase:queued/sent/uncertain、attempts:int、nextRetryAt?:時間。只留一個已凍結請求及一個最新未送快照；索引 phase+nextRetryAt |
| conflicts，PK K+caseId(UUID)，索引 K | baseV/base、localSeq/local、remoteV/remote、candidate?:Project、createdAt、resolution?:acceptedRemote/manual、closedAt?；三份快照不可改，候選另存，中央再變新增案例。加密內容，鎖定後不可比較 |

受管專用設定檔＋磁碟保護；資料內容及名稱以使用者專屬金鑰加密，索引用不透明 ID，匿名使用者不得開庫。解鎖需公司核准的離線本機驗身／金鑰保護，跨帳號無共用解鎖；不存密碼、裸金鑰或 bearer。無可靠解鎖或可信時間則只准連線工作。換帳／登出先完成本機交易、關閉畫面、清快取與記憶體金鑰、通知其他分頁鎖定；未送不刪。失去裝置、清除瀏覽器或硬碟損壞無法由中央救回未送內容，須明示。

### 中央：每公司獨立部署／DB，不從請求推導公司

| 關係／鍵 | 欄位、來源與約束 |
|---|---|
| sync_instance 單列 PK company_id uuid | epoch uuid 唯一、schema int、changed_at 時間；受控遷移建立，復原換世代 |
| 既有 topologies.id text PK | 保留 customer_id、site_id、owner_user_id、created_by_user_id、name、project jsonb、updated_by_user_id、updated_at；增加 rev bigint ≥1、scope_version uuid、deleted_at? 時間；索引(customer_id,site_id,id)。舊有效列回填 V1，標籤不是 rev |
| sync_revisions PK(topology_id text,rev bigint) | snapshot jsonb、schema int、project_hash、actor_id text、at 時間、op_id? uuid、kind:baseline/save/scope/delete；中央產生，歷史不可更新。刪除標記無內容，snapshot 僅此時可空；不挪用既有唯一 version_label |
| sync_receipts PK(actor_id text,op_id uuid) | topology_id text、epoch、base_rev/result_rev bigint、request_hash、project_hash、committed_at 時間；索引(topology_id,result_rev)；與版本同交易，非客戶端聲明 |

topology_id 引用主列，actor_id 引用 users.id，禁止串聯刪歷史。以中央交易時間清理；既有 topology_versions 另盤保存與讀權，不經舊版本入口洩漏內容。建議保留：中央現版常駐，舊內容至少 90 天且留最近 20 版；刪除後內容 90 天受限保存再清，最小 tombstone（ID、scopeVersion、rev、時間，不含圖）、操作去重鍵與結果摘要在該世代永久保留，不能重用 ID；稽核最小欄位 180 天。離線副本預設 24 小時租期，只有在線逐張重驗才續；逾期、時鐘回撥、撤權或切帳立即鎖，未連線期間無法即時得知撤權。連線時明確撤權清可再下載的快取，未送／不確定／衝突連同基準加密隔離，禁止顯示、另存、重送或轉給別人。到期不自動刪草稿，30 天未解交管理者核定復權或具名清除，不能逾期自毀。已解衝突保留本機雙版 30 天後清；未解不清；已確認 outbox 同交易移除。乾淨副本可主動卸載；空間不足先報未保存，不逐出草稿。

## 4. 授權、舊入口與交易

沿 [DUS restart](DUS-AUTH-RESTART-CONTRACT.md) 的有效 Session、browser binding、當代 generation、已完成 attempt、active user；公司正式身分未核前只有隔離合成身分設計，禁止先開公開端點。拒絕 demo、pilot、任意身分 header／client role；同源 cookie 安全屬性、Origin/CSRF、no-store 及限流不得降低。客戶清單只從可讀拓樸去重得 id/name，不傳 customer.notes、全站、人員或不可見筆數。每次目錄、下載、比較、重試、查回執、送出及確認都重新檢查 Session、實際所屬客戶／站、角色、user_sites、owner/creator 與有效狀態；無站或不明角色拒絕。沿 root rbac-policy 再取交集：boss 全域讀寫，sales_procurement 全域唯讀，site_manager 只限已指派站，engineer 還要本人 owner 或 creator；讀權不給寫權，Group.site、保管人與選客戶不授權。站／客戶改派、資源停用及歸屬改變換 scopeVersion，舊副本鎖定，不自行換綁。

Company 專屬入口（提案）GET /sync/v1/catalog → 可見客戶；GET /sync/v1/customers/{id}/topologies → 授權摘要；GET /sync/v1/topologies/{id} → {customerId,siteId,name,V,scopeVersion,schema,project,projectHash,access,offlineUntil}；POST 同一路徑送 {opId,baseV,scopeVersion,schema,project}。回 200 {opId,topologyId,epoch,baseRev,resultRev,projectHash,committedAt}；只確認該次修訂，不代表仍最新。身份來自伺服器，請求不得指定 actor、站、owner、force 或 credential。讀回資料也須經相同 schema 及敏感檢查。

中央單一交易：鎖定世代及有效 session／使用者／授權依據與目標列（撤權和改站走相同鎖序或 serializable 重試），重驗權限及 scope → 核世代 → 依 actor+opId 序列化並查回執（digest 含公司、目標、基準、scope、schema、內容；同值回原回執，異值 409，不因最新 rev 改變而重寫）→ 核 baseRev 等於當前 rev → strict project、引用及憑證保護 → 條件更新一列、rev+1、插入不可變修訂、回執與最小 audit → commit 才回 200。唯一鍵競爭回滾後重讀；任一步失敗全退。不同 opId 同基準只可一勝。無權先拒，不以回執洩漏過往資料。稽核限 actor、目標、動作、版本、結果、時間及 correlation ID；不記 payload、秘密、cookie、原始例外或標頭。

Company 部署停用原 /api/topology 全量 GET 與所有舊 POST（含 saveProject、rename、duplicate、customer cascade、delete、import／restore、內部任務），回固定拒絕，不轉發舊 client。root saveTopologyProject 目前會按 ID 更新並清缺失設備憑證，不能沿用；不只藏按鈕。限制 runtime 無直接改主表、歷史或回執的權限，只經具名受限條件寫入程序；中央管理改站、停用、刪除亦須同鎖與版本／墓碑，未接通的操作停用，禁止 cascade 繞行。憑證維持獨立權限和資料表，原授權以外不開讀寫。無法盤全 writer 或舊版仍能直接寫則不切換。

錯誤只回 code、requestId；已授權版本衝突可附 currentV，另授權下載。401 重新登入；403 禁操作；404 不存在／無讀權同形；409 STALE_BASE、OP_REUSE、SCOPE_CHANGED、EPOCH_CHANGED 分別核對、停止、鎖定、復原核對；410 僅仍有可驗證原範圍讀權才告知已刪，否則 404。413 超量、422 不相容／憑證相依不重試；429/503、斷線或回應不明持久化 uncertain，原請求退避 2/4/8 秒後停等手動，重新驗權。不以錯誤清資料、刪憑證或改成新增。

## 5. 本機順序與雙人復原

1. 下載前重驗、核 hash/版本。沒有副本才建；clean 以交易核同一 editSeq/base 且無 pending 才換新；舊回應不倒退。dirty、uncertain 或 conflict 僅另存新版供比對。跨分頁交易重讀 K、授權及 editSeq，不合保留第二分頁輸入為獨立衝突草稿後再提示，禁止蓋第一頁；quota/abort 不宣稱已存，保持可重試的畫面草稿並警告離頁。
2. 本機編輯單次 Dexie 交易寫 draft、editSeq+1、queued 新 UUID 與內容；未送可合併成最新整張，不改已送 payload。跨頁同一 K 僅一個未確定請求，先持久化 sent 再送；重開 sent 視 uncertain，同 ID 原文重送。不靠是否連上 Wi-Fi 判成功。
3. sent(seq=7) 時又編到 8，8 只排隊。收到 7 的相符回執，核 K、當前身分、epoch、opId、digest 對應及版本，在交易裡以 7 的快照作新 base，8 的 draft 不動，為 8 以新基準重建未送操作，仍顯示待傳；若其間中央另改，下次自然衝突。無更新才 clean。重複／晚到／切帳回應不得清隊列。送出期間斷電先核同一回執，不以 GET 相似內容猜成功。
4. A、B 同取 V10；A 確認成功成 V11。B 送 V10 得 409，零中央更改；交易封存 V10、B **最新**草稿（含送出後修改）與另取的 V11，標 conflict，原稿仍在。未取得 V11 顯示「待取得公司版」，不開放確認。顯示新增／移除設備、欄位、接線端點、群組、位置差異；按穩定 ID，不猜同名。取消、關閉、重啟仍可回到比對。
5. B 可「稍後處理」、「採公司版，保留我的副本」或「以公司版為底手動重做」。第三項另存 candidate，要求逐項核對刪除與連線、驗 schema 和明確確認，不能一鍵強推。確認前核 localSeq、重讀中央與權限，僅以剛核的 V11 和新 opId 送出；若 A 已到 V12，再開一輪，保留 V10、B、V11 及候選，不自動改基準。採公司版也先重查版本並原子封存舊稿。失權則轉 locked，禁止比較內容。公司最新版在伺服器、核對材料在本機，不自動建立第二張公司拓樸。
6. 同步中心按張顯示 clean（上次確認 Vn）、queued、sent、uncertain、conflict、locked、invalid（需修正）；網路是獨立指示。連線恢復不自動送。權限改為唯讀保留本機草稿且禁止送；帳號停用／移站／刪除不自動重建。離線權限是先前授權的限時快照，不是永久權限。

## 6. 維運與回歸證據

先在隔離 DB 演練 migration 專用角色建立版本、回執、條件程序及基線；runtime 只驗 schema，不自補。先停舊 writer，再核舊資料與 baseline 對應，未知資料隔離；服務未就緒只回 503。建議每日加密備份＋連續日誌，保留 30 天；異機隔離還原驗圖、引用、權限、修訂與回執。復原或分叉前隔離舊主，恢復後先換全新 epoch、作廢舊工作許可與 session 才開流量，舊 op 不重放；同號 V10 也需重新下載並人工核對，保留未送內容。舊版回退只讀或暫停同步，保留新表與版本，禁止無條件舊 writer 重啟；無還原證據不放行。

| SYN-R0 | 未來獨立驗收預期（全部 NOT RUN） |
|---|---|
| S01 | 純離線全程零公司請求，既有個人庫前後不變；公司新庫空白，切人不見他人內容 |
| S02 | 同客戶兩站、不同 owner，清單與單筆重驗；未勾零下載、重拉不蓋待傳 |
| S03 | 真 DB 併發兩寫一勝；舊入口／直接 runtime 寫／撤權競爭拒絕，注入回執失敗全回滾 |
| S04 | 兩端 V10→V11→V12，取消重開、採公司或手動重做，能找回雙方並無盲寫 |
| S05 | Dexie quota、交易 abort、雙頁、送 7 改 8、重開及晚回執，無假成功 |
| S06 | 丟回執重送只增一版；同 ID 異文拒絕，長離線再授權、還原換世代不重建 |
| S07 | 刪除、調站、角色縮減、停用、切帳、離線過期鎖定；草稿可受控復原，憑證零誤刪 |
| S08 | 比較完整有序 Project 含端口／群組／位置／數量；治理、未知版本、秘密拒絕且各保存面與日誌無秘密 |
| S09 | HTTPS、直連阻擋、兩角色權限、備份還原後舊請求拒絕、舊版唯讀演練 |
| S10 | 固定新候選和工具 hash，兩獨立 Browser＋隔離真 PostgreSQL、合成帳號／資料，下載→斷網→重啟→編輯→回網→人工核對→第三次讀回；分記故障、清理、前後 hash 與離線回歸，mock 不替代 |

## 7. 請使用者確認（以下均為建議，不是既成決議）

1. **同步範圍**：首版手動下載／送出既有拓樸，新增、刪除、改站、改名與背景自動傳送不開放。代價是現場新圖不能直接建立公司正式版。
2. **離線與撤權**：公司受管設備、個人解鎖、24 小時後鎖定；離線期間不可能即時撤回已下載內容。若不能接受這段風險，該範圍只允許連線使用。未送稿不自動銷毀，30 天後由管理者裁定。
3. **人工復原**：保留雙版、手動重做，不強推；已解本機副本 30 天，中央舊版至少 90 天及最近 20 版、備份 30 天、稽核 180 天。R1 拒絕整張含 EAM 的資料，若要求同送治理須另核 EAM 擴充。

PM 另鎖乾淨產品來源、公司身分與離線解鎖可行性、精確路徑、環境與授權。任一未定不接正式系統。此稿未啟 SYN03–09；CVT-R3 PRE-COMMIT、A10 暫停與現用工具包不變。
