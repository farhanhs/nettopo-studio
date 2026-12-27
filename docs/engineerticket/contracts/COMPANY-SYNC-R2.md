# COMPANY-SYNC-R2｜公司 Windows 可攜版同步正式契約（待確認）

DSG_SYN_001 · 2026-12-27 · **WAITING_APPROVAL**。審查以本文為完整提案，毋須拼接 R1。依 [D45／D46](../DECISION-LOG.md)、[SYN-R0](../../開發計畫/2026-12-27-company-sync.md)。EXTEND 公司模式，不改個人版。R1 原稿留存；與舊建議相反處依 D46，不繼承「僅網頁、不能新建、含治理整張擋」三項。

**已核方向**：中央 PostgreSQL 是公司正式版；按本人可讀站點選客戶、選圖；整張衝突雙版人工確認。B／B／A／A／B＝獨立 Windows Company ZIP、可離線建圖回公司首傳、逐圖離線 24 小時鎖定不刪未送、中央歷史至少 90 天且最近 20 版及人工核對、同步資產／保管／生命週期／異動。**以下機制均待確認，未授權工程。**

**工程師看到的結果**：出發前下載甲站圖並取得工作期限；斷網仍能重開，或新畫一張未歸戶草稿。回公司本人登入，先看可交給哪個既有客戶／站及差異，再逐張按送出。畫面分列「本機已保存」「公司已確認至 Vn」「最後檢查」「離線可用至」；未送新稿沒有 V1。公司收到不等於現場已核實，也不代表其他人的版本沒有再變。

## 1｜部署、模組與隔離

~~~text
個人 ZIP → 原 127.0.0.1:4317 → 原 Dexie／JSON；零公司請求
公司 Windows ZIP（獨立目錄、固定版本 UI＋Node，ZIP 不含工作資料）
  受管專用 Browser → http://127.0.0.1:4318（建議新固定 origin）
     畫布 → Zustand → Workspace.save → 公司 Dexie：工作稿＋待傳同交易
     同步中心 → 同源 Node 橋 → 僅公司固定 HTTPS 443（內網／VPN）
                             → 代理 → 公司 App → 私網 PostgreSQL（驗證 TLS）
  Windows 本人解鎖／可信時間 ─┘             ↑ 身分、站點、比版、回執
                                      遷移 job／備援角色另行隔離
~~~

- 4318 是提案，非現用 4317。Company 使用獨立簽核 manifest、Node、設定檔、資料目錄、啟停控制權與嚴格 profile；開啟前核自身與靜態檔完整性、版本、埠占用及實例歸屬。失敗就停，不換埠、不接既有服務、不下載遠端程式。離線冷啟動由包內殼提供，不依賴網頁曾快取。個人版不新增網路能力、登入或公司探測，互不掃描、遷移或接管資料。
- DOC 的 local-beta request gate 不開洞。新橋只聽 IPv4 loopback；精確 peer/Host/origin、路徑、方法、Fetch Metadata、每次啟動的頁面綁定與防偽檢查，拒絕其他 origin、身分頭、別名／轉址、跨源讀寫與任意 proxy。靜態資產／Worker 依固定清單，CSP 只連自己，資料 no-store；狀態／關閉權杖與同步分離。橋只接受下列具名操作與固定公司目標，驗 TLS 主機及信任鏈，無自選 URL、跳轉、通用 HTTP、檔案／命令、DB 或人事入口。公司登入由正式 HTTPS 瀏覽器完成，以一次性、短效、綁當次裝置與操作的交接碼換受限工作階段；不搬 cookie、不讓橋代填 OTP，憑證只在受控記憶體。未核准此身分銜接前阻擋公司連線，不能以 email header 代替。
- Workspace.checkout/save/syncSelected/resolve 共用同一保存順序；網路在 Dexie 交易外；中央 authorizeAndRead／commitRevision 共用授權與交易。root 的 app/api/topology/route.ts、db/topology-postgres.ts、app/lib/server/runtime-policy.ts 與 DOC 的 app/lib/topology-{db,store,types,validation}.ts、equipment-governance.ts、server/local-beta-request.ts 是兩份不同 dirty 盤點，不是整合版。DOC 三表未含 outbox，server 自動整圖保存不是同步。Company 須新建獨立 profile 與能力協商；兩側不符停用，不切 demo 或退回舊 server。

## 2｜Company 專屬格式與設備治理

**一張圖是一個版本。** syncSchema=2（數字，僅 /sync/v2），不是 JSON 交接 schemaVersion 或 CSV 版本。Project 為 devices、links、groups、governance?；先檢原始鍵再 clone，嚴格拒絕未知鍵、錯型、被 strip 的欄位或未支援版本。沿 DOC topology-validation：5,000／20,000／1,000，另建議整張 compact UTF-8 ≤10 MiB。ID 非空字串 ≤128、同類唯一；文字 ≤2,000，座標有限且絕對值 ≤1,000,000。? 可省略，其他必填，既有 enum 不轉型；陣列保序、引用存在、不自連，不用 IP／名稱重配。

| 物件 | 欄位 |
|---|---|
| Device | id/name/type:text，ip?/mac?/model?/location?/url?/groupId?:text，quantity?:int 1–10000，x/y:number |
| Link | id/from/to/kind:text，fromPort?/toPort?/vlan?/speed?:text；kind=wired/wireless |
| Group | id/name/kind/color:text，kind=site/domain/vlan，color=#rrggbb，collapsed?:boolean |
| governance | governanceVersion:1、records:Record[]、events:Event[]；舊圖無此鍵合法，不補造紀錄 |
| Record | deviceId:text 精確引用同圖 Device，每機最多一筆；recordKind=unspecified/individual/aggregate/nonPhysical，lifecycleStatus=unknown/inUse/spare/maintenance/retired；assetNumber?、serialNumber? 各64、custodianName? 80、custodianUnit? 120、purpose? 240，均文字 |
| Event | eventId:UUID 同圖唯一，deviceId:text 引用 record，at:UTC ISO 毫秒，actorLabel?:文字80、reason?:文字160、changes:1–7 項 {field,before,after}，值為對應型別或 null、前後不同；依 recordKind→lifecycleStatus→assetNumber→serialNumber→custodianName→custodianUnit→purpose 排序不重複 |

沿 [EAM R1](EQUIPMENT-GOVERNANCE-R1.md) 及 DOC 實際 schema：trim/NFC、以 code point 計限額、無控制字元；保留前導零。未分類／狀態不明預設 unspecified／unknown，quantity 缺省 1；individual、nonPhysical 只限 1，aggregate >1；僅 individual 可有資產號／序號，重複警告不合併。最多 5,000 records、每機 50／全圖 1,000 events、治理 compact UTF-8 ≤1 MiB，等值可，超限拒絕不截斷；顯示限制，仍可做不超限的畫布操作。現值以 record 為準，歷史依陣列順序，actorLabel 與 at 是本機聲明，不授權、不等同中央操作人，不能用它們判勝。狀態變更須理由；不變不生事件，退役不刪設備。

**僅 Company 擴充**：在授權公司拓樸內明示交換完整治理（含歷史個資），不修改 EAM R1 的 local-beta-only 寫入與普通 server 禁送規則。不得以 safe、CSV、NTM 投影或舊 schema 作同步稿；不自動匯入個人檔。個人版 safe 仍移除整段治理，full 主動確認，五檔 CSV 仍不帶治理。Company 首版不提供繞過授權的本機另存、分享或跨客戶複製。

- 本機依 EAM validate/preview/apply 一次確認，治理差異固定 UUID、時間、理由，與畫布和待送同存。中央校驗整份現值及歷史，再比對鎖定基準：既有保留設備的舊 events 必須為原樣前綴，逐設備驗新增 changes.before 接前一值、after 結果等於 record，缺鍵為 null；新建 record 從預設值起算。新圖或新增設備可帶已驗結構的來源歷史，標為來源聲明，不宣稱可重建全史；中央另記提交者。相同事件 ID 異內容、刪改／重排歷史、清空仍在圖上設備的治理、無事件改值、孤兒引用皆拒絕；未知治理保留原稿隔離，絕不降版。
- 移除設備須預覽設備、線路、record 與事件數，確認綁 baseV＋editSeq＋移除 ID/數量，中央重算並核對，與相連線及附屬治理同交易從**現版**移除，舊修訂不變。退役與移除不同。不許重用已移除 ID（中央保留已用 ID 集合），也不以同資產號自動復活。device_credentials 原表、原權限；有憑證的設備不得移除、重編或改綁，憑證寫入同鎖驗設備；即使沒有權限看憑證也只回固定相依錯誤。禁止帳密、遮罩、密文、token、來源檔、名冊或 API 秘密進圖；Worker／輸入端在 durable state 前及中央再驗所有文字含歷史舊值、actor、理由與 URL。已知秘密拒絕不入佇列，自由文字無法保證全辨識，預覽提醒。診斷不回值。

**來源與變更的分界**：首傳用初始快照標示來源聲明（無歷史的合法 record 不補造事件）；後續新增設備亦須明列為新增。既有設備第一次建檔由 unspecified／unknown 及空選填值起算，所有變更須有對應事件。新事件用中央修訂 actor_id 追溯提交者，actorLabel 只作未驗文字，冒充中央 actor 的鍵直接拒絕。移除後不可拿舊 eventId 再追加；上限已滿時不得為騰空直接清歷史。整張重新驗證後才能寫，原本沒治理才可省略；明確移除最後一台受管設備後可省略空段。

## 3｜本機、中央與保留字典

除 ? 外必填。P=(companyId UUID 固定公司部署、subjectId text 登入 users.id、workspaceId UUID 本機隨機工作區)，K=P+localId（本機建稿／初次下載生成的永久 UUID，不因首傳換鍵）。中央 topologyId 沿用 text PK，新圖由中央配發。V=(epoch UUID,rev 正 bigint)，rev 線上十進位字串；V10 是同世代第十版，不比 updatedAt/versionLabel。時間中央 timestamptz／本機 UTC ISO；H 為版本化物件鍵排序、陣列保序、UTF-8 compact JSON SHA-256。可選欄只省略；hash 不授權。

### 公司本機分庫（鍵與索引只留不透明識別，敏感欄與快照加密）

| 表／鍵與索引 | 值、型別及來源 |
|---|---|
| workspace PK P | deviceKeyRef:text 本人受管金鑰代號、lastServerAt/lastSeenAt:時間、locked:bool；無 cookie／密碼 |
| grants PK K | 中央簽發 grantId/epoch:UUID、resource:topology或draft、resourceId:text、access:read/write/create、issuedAt/offlineUntil:時間、scopeVersion?:UUID（既有必填）、signedProof:bytes；綁 P 與單圖，不是上傳 bearer |
| copies PK K，唯一 P+topologyId（有值時）、索引 P+state | clientDraftId?:UUID（新建固定等於 localId，成功仍保留）、topologyId?:text、customerId/siteId?:text、name:text、baseV/baseHash/base?:V/H/Project（三者隨正式綁定一起有）、draft:Project、editSeq:int≥0、savedAt:時間、state:§6、lastAckAt?:時間、error?:固定碼。新稿歸戶前無中央欄，暫選不當正式綁定 |
| outbox PK K+opId UUID，唯一 K+seq，索引 phase+nextRetryAt | kind:create/save、seq:int、schema:int、payload:Project、digest:H、phase:queued/sent/uncertain、attempts:int、nextRetryAt?:時間；create 綁 clientDraftId、epoch、確認後 target(customerId/siteId/name/targetVersion UUID)，save 綁 topologyId/baseV/scopeVersion/移除確認。未選目標僅本機 queued 草案，禁止送 |
| conflicts PK K+caseId UUID，索引 K | localSeq:int、local:Project、baseV/base?、remoteV/remote?（取得後成對）、candidate?:Project、createdAt、resolution?:acceptedRemote/manual、closedAt?；基準、雙版不可改，候選另存；新圖撞名無權時不存他圖 |

保存以 Zustand action → 同一 Dexie 交易檢查本人、工作區、授權、editSeq，寫 draft、事件、editSeq+1 及最新 queued；commit 後才顯示已存。取消／noop 零追加，IO abort 或 quota 保持畫面、警告未保存、可重試不清稿。第二分頁遇 stale 另存衝突草稿，不能覆蓋。畫布、拖曳、表單與治理共用此順序。已凍結與最新未送各最多一份；已送不改，後續編輯只換未送項，不複製事件。畫面不以空間不足或自動清理為由逐出待傳。

### 中央：每公司獨立部署／DB，實體 ID 不重用

| 關係／鍵 | 欄位、來源與約束 |
|---|---|
| sync_instance 單列 PK company_id uuid | epoch uuid 唯一、schema int=2、changed_at 時間；受控遷移建立，復原換世代 |
| topologies.id text PK | 既有 customer_id/site_id/owner_user_id/created_by_user_id/updated_by_user_id/name/version_label:text、project jsonb、created_at/updated_at:時間；增加 rev bigint ≥1、scope_version uuid、deleted_at? 時間。既有 nullable 人員／站不補猜；無站不開同步。索引(customer_id,site_id,id)；有效基線 V1 |
| sync_revisions PK(topology_id text,rev bigint) | snapshot? jsonb（整張含治理，僅墓碑可空）、schema int、project_hash:H、actor_id?:text（遷移可空）、at:時間、op_id?:uuid、kind:baseline/create/save/scope/delete；中央生、不可改；不挪用 topology_versions 的 version_label |
| sync_receipts PK(actor_id text,op_id uuid) | topology_id text、epoch uuid、base_rev?（create 無）/result_rev bigint、request_hash/project_hash:H、committed_at 時間；索引(topology_id,result_rev)；同交易回執 |
| sync_creates PK(company_id uuid,client_draft_id uuid)，唯一 topology_id | actor_id text、op_id uuid FK 回執、request_hash:H、created_at 時間；跨裝置及改 op 防重，不因刪圖／清歷史而解綁 |
| sync_ids PK(topology_id text,kind:device或event,entity_id text) | first_rev bigint、removed_rev? bigint；防已刪設備或事件復用，不保存治理內容 |
| sync_targets PK(customer_id text,site_id text) | eligible:boolean、target_version uuid 唯一、changed_at 時間，中央管理授權對照；只承認有效既有關聯，變動即換版，不由客戶端建關聯 |

資源與 actor 參照 topologies、customers、sites、users，禁止 cascade 刪除證據。現版與歷史用同一張嚴格 Project，不維護平行可寫治理表；修訂保存當次完整 bytes 的語意（jsonb 物件順序無關），含圖、治理、事件與當時範圍 customer_id/site_id:text、name:text、scope_version:uuid。中央稽核只記 actor、目標、動作、版本、結果、時間、correlation ID。錯誤／稽核／稽核匯出無帳密、保管人、actorLabel、理由、前後值、內容或例外全文。

**核准保存**：每張已被取代的正式修訂，從被取代起算滿 90×24h **且**已非最近 20 個內容版才可清；中央交易時間，兩條件任一未滿保留。刪圖不重置或規避下限，墓碑不算內容版，刪後最近 20 版仍留受限歷史；舊 topology_versions 同盤點，不許舊入口讀寫。歷史查閱須仍可讀現圖且有原站與治理讀權；刪後一般人不可查。歷史復原只產新修訂，不能回寫舊版或回退帳密。

**建議保存**：最小墓碑、去重摘要／草稿映射及 ID 禁重用資料長存，稽核 180 天，備份 30 天。已解衝突本機雙版 30 天後清，乾淨副本可卸載；未解與未送不自動清，30 天未解交管理者核對復權或由本人及公司另行確認處置。帳號鎖定不轉移歸屬；刪除、隱私與法定清理政策若與雙門檻衝突，停清理交 PM，不自行縮短。

## 4｜誰能看、誰能交

沿 [DUS restart](DUS-AUTH-RESTART-CONTRACT.md) 的有效 Session、browser binding、當代 generation、已完成 attempt、active user；公司正式身分未核前只有隔離合成身分設計，禁止先開公開端點。拒絕 demo、pilot、任意身分 header／client role；同源 cookie 安全屬性、Origin/CSRF、no-store 及限流不得降低。客戶清單只從可讀拓樸去重得 id/name，不傳 customer.notes、全站、人員或不可見筆數。每次目錄、下載、比較、重試、查回執、送出及確認都重新檢查 Session、實際所屬客戶／站、角色、user_sites、owner/creator 與有效狀態；無站或不明角色拒絕。沿 root rbac-policy 再取交集：boss 全域讀寫，sales_procurement 全域唯讀，site_manager 只限已指派站，engineer 還要本人 owner 或 creator；讀權不給寫權，Group.site、保管人與選客戶不授權。站／客戶改派、資源停用及歸屬改變換 scopeVersion，舊副本鎖定，不自行換綁。

**新增驗權不靠新圖自稱歸屬**：既有客戶目錄只列可讀圖的客戶；首傳另列具建立權的「既有客戶＋授權站」組合，不傳其他站名、圖數或隱藏圖。root customers 無單一 site_id；建議 sync_targets 僅從經管理確認的既有客戶／站組合產生，還要該站有本人可讀的有效參考圖（boss 仍須真實有效配對）。沿 canCreateTopology：sales_procurement 禁建；site_manager／engineer 須本人已指派該站；建立者、owner 由伺服器設為當前 actor，不收外部歸屬。無可見既有圖的空站不自行開通；目錄外目標一律不准，不能憑已知 customerId 建圖。站／客戶移轉需重驗新範圍與治理流向，首版不開跨站搬移。

**治理權限提案**：拓樸讀寫與公司具名治理讀／寫資格取交集，寫需兼讀；不新增人事對接，不由保管姓名授權。含治理但無治理讀權只給安全的不相容提示，不傳內容或歷史；不足以完整處理的副本不給寫。建議首版所有可寫 Company 圖皆要求治理讀寫，避免無權使用者刪欄。無治理圖可沿原讀權讀取；內容出現治理、歷史比對或授權變動均重驗，不用 safe 副本覆回。正式角色對應未定前不預設全員可讀保管資訊。

**舊入口**：Company 只准下節明列操作。原 /api/topology 全量讀與全部寫、import／duplicate／rename／delete／restore、原歷史與全量資料集回傳、會返回資料集的其他 mutation、內部工作、customer cascade 皆停用或走同一授權與條件交易；不只藏 UI。舊 saveTopologyProject 可能按 ID 覆寫及清除缺席設備的憑證，絕不能轉接。普通 server、Beta、舊 JSON reader 不新增治理落庫；舊 schema 收 Company payload 明拒，回退只讀或停機。runtime 不得直接改表／歷史／回執，只能用受限具名程序。中央改派、停用、刪除也必須驗權、核版本、同鎖、留修訂及墓碑；沒接好就關閉。無法證明全部 writer 收口即禁止切換。

## 5｜選取、首傳與條件交易

以下為公司 App 的 HTTPS 介面，不是 Node 任意轉送。GET /sync/v2/catalog → 授權客戶摘要；GET /customers/{id}/topologies → 已選客戶可讀圖摘要；GET /topologies/{id} → {topologyId,customerId,siteId,name,V,scopeVersion,syncSchema,project,projectHash,grant}；GET /targets → 允許首傳的既有配對及 targetVersion；以下路徑皆同前綴。首次選客戶再勾圖，未勾零內容；重拉只替換同 editSeq、同 base、無待傳的 clean，其他另存 remote 待核對。支援手動逐圖刷新、送出、回報；無背景上傳、正式圖改名、刪圖、改站或新建客戶。

1. **出發與離線**：首次在線完成公司登入、裝置解鎖註冊及取公司時鐘。既有圖下載或 POST /grants/revalidate 逐圖重新核准 issuedAt + 24h；新稿需本人事先取得可建稿資格（至少一個合法目標）的簽署 draft permit，含 P、epoch、permitId UUID、issuedAt、until，從中央核准起算 24h。離線新建當下固定 clientDraftId，每稿綁該 permit，期限不得晚於原 permit；晚 23 小時建稿只剩 1 小時。無有效 permit 不允許在陌生電腦離線首登／開新稿；新稿不下載客戶主檔、不預填站點。到期鎖定後草稿 ID、內容與首傳請求保留。回公司只能本人在線逐稿重驗 create 資格後解鎖，再選目標；已轉正式圖只按該圖授權。下載 A、切頁、單機改時、重開、編輯、送出或收到回執都不延長 B。
2. **首次上傳**：線上本人重登→只以 draftId 查有無既存綁定→尚無綁定才重列 targets→明選既有客戶／站、輸入名稱（trim 後 1–120 code points）、預覽設備／線／治理／歷史計數與敏感提醒→確認後凍結 POST /topologies {syncSchema:2,epoch,clientDraftId,opId,target:{customerId,siteId,targetVersion,name},project}，無 topologyId/baseV。回 201 新 ID、V1、scopeVersion 與回執。相同範圍同名建議要求改名，中央同鎖比對；只回固定 NAME_UNAVAILABLE，不透露他人資料。首次未送可改選，不確定已送時鎖定目標，先查明，不可換 ID 再送。
3. **後續更新**：POST /topologies/{id} {syncSchema:2,opId,baseV,scopeVersion,project,confirmedRemoval?}，不收 owner、force、帳密或客戶端 actor。GET /receipts/{opId}、GET /drafts/{clientDraftId}/binding 只給原 actor 及有當下權限的結果。回執 {opId,clientDraftId?（首傳必填）,topologyId,epoch,baseRev?（更新必填）,resultRev,scopeVersion,requestHash,projectHash,committedAt}，200 重播只表示那次成功，不代表今天仍最新。權限、相依或世代失效時先拒，不能用查 ID 探測他人。
4. **中央一次交易**：先驗登入與大小；交易一致鎖序鎖世代、Session／人員／站點授權、actor+opId、首傳穩定鍵及目標列（撤權、憑證變更同序或可序列化重試）。先驗真實資源與當前權限，再核 epoch、scope；先查已授權回執再判基準。requestHash 包含公司、kind、版本、目標、首傳鍵、schema、完整圖及移除確認。相同 ID 同文回原結果，不因已有新版而增版；同 ID 異文 409。首傳已有映射即使換 opId 也不得再建：同人同文取原回執，異文 DRAFT_BOUND 先核原圖，跨人／無權同形拒絕。若目標已刪不復活。首次成功後重試走既有圖即時授權，不用「仍能新增」取代實際圖權。
5. 無回執才核 create 配對／名稱或 save 的 baseV，驗整圖、治理前綴／差異、憑證與容量。首傳原子新增圖與映射 V1；更新 WHERE id、epoch、scope、rev 相符且有效，恰一列 rev+1；同交易寫現版含治理、ID 集、不可變整張修訂、回執及安全 audit，commit 才成功。唯一鍵競爭 rollback 重讀，任一步失敗全退；不同 op 同基準只一勝。讀也須 strict 驗證，既有不相容列隔離，不補空圖。

錯誤只回 code、requestId；已授權版本衝突可附 currentV，另授權下載。401 重新登入；403 禁操作；404 不存在／無讀權同形；409 STALE_BASE、OP_REUSE、SCOPE_CHANGED、EPOCH_CHANGED 分別核對、停止、鎖定、復原核對；410 僅仍有可驗證原範圍讀權才告知已刪，否則 404。413 超量、422 不相容／憑證相依不重試；429/503、斷線或回應不明持久化 uncertain，原請求退避 2/4/8 秒後停等手動，重新驗權。不以錯誤清資料、刪憑證或改成新增。

**介面一致性**：本機 schema 對應線上的 syncSchema，digest 對應 requestHash，baseHash 核 projectHash。預檢 GET /targets 與版本摘要不收圖；POST /grants/draft 只發本人新稿許可。每張新稿的 grants 保存 permitId、原 permit 證明、resourceId=clientDraftId、offlineUntil=permit.until，重驗只換具名該稿的授權。首次上傳需檢查 draftId 與已凍結綁定；回執對帳先於新選站，結果未知不能改歸戶。已綁定而回應延遲時先以中央授權重新判讀，不因 grant 類別轉換繼續開放離線。

## 6｜逐圖期限、狀態與人工核對

**24 小時逐張計算**。以公司時間及綁裝置的簽署授權驗期，now ≥ offlineUntil 即鎖；重驗以新核准時間起算，不疊加。唯讀不能離線改。Session 過期停傳，離線只有有效工作許可內本人解鎖才可作業。啟動、喚醒、各操作、提交與回應發佈前及到期計時均核；時間回撥、睡眠無法計時、金鑰不符、停用、撤權、登出或換帳立即遮畫面、清記憶體金鑰、通知其他頁鎖。到期前提醒並持續保存；到期未提交輸入只許加密封存為待核稿，不能續編。斷網不能即時撤權，風險最長至原期限。

建議受管 Windows 本人驗身＋磁碟保護，資料不隨 ZIP；無可靠解鎖／可信跨重開時間僅限在線，離線必要案例仍 BLOCKED。只靠本機時鐘或複製 profile 不算；不存裸鑰、密碼或 session。連線先核本人及逐項權限，拒絕時清可重取快取，未送／未確定／衝突與基準加密隔離，禁止顯示、另存、重傳或跨人領取。磁碟損毀、清 profile、遺失裝置仍可能失去沒送出的稿，中央備份沒有這些內容。

按圖顯示 newDraft（待歸戶）、clean、queued、sent、uncertain、conflict、locked（保留前態）、invalid（需修正）；網路及「另有新稿」分列。恢復網路只提示；先以不含圖的操作重驗授權，不准把稿當探權請求；已在途內容無法撤回。交易凍結 sent 才傳，同 K 跨頁最多一筆在途；重開 sent 視 uncertain。失權不自動新建，唯讀保留草稿禁止送。

**首傳例**：送 D 的 seq7/opX，公司已建 T、V1 但回執遺失，工程師已存 seq8。重開先驗本人、核 D 綁定及回執；未知仍 uncertain，只能同世代同目標同 opX 原文重試，不能另發 create。成功後交易核 P、D、epoch、權限、opX、seq、requestHash 及 projectHash，以原 K 綁 T，seq7 凍結快照作基準，只清 X。若已另下載同一 T，保留雙稿進衝突，不硬塞唯一鍵。綁定後須取 T 正式逐圖許可，不能拿建稿許可代替；已刪、改站、還原或失權時鎖定。確定未寫的 422 才能修正換 op，保留 D。

3. sent(seq=7) 時又編到 8，8 只排隊。收到 7 的相符回執，核 K、當前身分、epoch、opId、digest 對應及版本，在交易裡以 7 的快照作新 base，8 的 draft 不動，為 8 以新基準重建未送操作，仍顯示待傳；若其間中央另改，下次自然衝突。無更新才 clean。重複／晚到／切帳回應不得清隊列。送出期間斷電先核同一回執，不以 GET 相似內容猜成功。 若有較新稿先展示差異，重建項目僅 queued，須手動確認。回執不自動延長離線期限。

4. A、B 同取 V10；A 確認成功成 V11。B 送 V10 得 409，零中央更改；交易封存 V10、B **最新**草稿（含送出後修改）與另取的 V11，標 conflict，原稿仍在。未取得 V11 顯示「待取得公司版」，不開放確認。顯示新增／移除設備、欄位、接線端點、群組、位置差異；按穩定 ID，不猜同名。取消、關閉、重啟仍可回到比對。 再列設備資產、保管、狀態、事件與移除差異，只有有權的比較畫面可顯示。

5. B 可「稍後處理」、「採公司版，保留我的副本」或「以公司版為底手動重做」。第三項另存 candidate，要求逐項核對刪除與連線、驗 schema 和明確確認，不能一鍵強推。確認前核 localSeq、重讀中央與權限，僅以剛核的 V11 和新 opId 送出；若 A 已到 V12，再開一輪，保留 V10、B、V11 及候選，不自動改基準。採公司版也先重查版本並原子封存舊稿。失權則轉 locked，禁止比較內容。公司最新版在伺服器、核對材料在本機，不自動建立第二張公司拓樸。 人工重做以最新中央事件作前綴，確認新差異另產事件，不能把另一分支失配的 before 當正式紀錄。未採事件仍留雙版材料，明列未採數與原因。中央刪設備、本機改保管不能自動復活或移植；本機刪設備、中央新增歷史須再確認移除。僅有讀權不可寫回。

## 7｜維運與驗收

先在隔離 DB 演練 migration 專用角色建立版本、回執、條件程序及基線；runtime 只驗 schema，不自補。先停舊 writer，再核舊資料與 baseline 對應，未知資料隔離；服務未就緒只回 503。建議每日加密備份＋連續日誌，保留 30 天；異機隔離還原驗圖、引用、權限、修訂與回執。復原或分叉前隔離舊主，恢復後先換全新 epoch、作廢舊工作許可與 session 才開流量，舊 op 不重放；同號 V10 也需重新下載並人工核對，保留未送內容。舊版回退只讀或暫停同步，保留新表與版本，禁止無條件舊 writer 重啟；無還原證據不放行。

加驗恢復點前後的首傳映射、治理修訂、去重與 ID 集。復原點後已收到但備份缺失的資料需用回執、工作稿與稽核具名對帳；舊稿映射不明即隔離，不改 ID 當新稿。備份含個資限受控復原，不能承諾零資料損失。ZIP 不相容保留工作庫不重設；舊 parser 不可覆寫治理。

| ID | 後續必要證據，全部 NOT RUN |
|---|---|
| S01 | 純離線全程零公司請求，既有個人庫前後不變；公司新庫空白，切人不見他人內容 |
| S02 | 同客戶兩站、不同 owner，清單與單筆重驗；未勾零下載、重拉不蓋待傳 |
| S03 | 真 DB 併發兩寫一勝；舊入口／直接 runtime 寫／撤權競爭拒絕，注入回執失敗全回滾 |
| S04 | 兩端 V10→V11→V12，取消重開、採公司或手動重做，能找回雙方並無盲寫 |
| S05 | Dexie quota、交易 abort、雙頁、送 7 改 8、重開及晚回執，無假成功 |
| S06 | 丟回執重送只增一版；同 ID 異文拒絕，長離線再授權、還原換世代不重建 |
| S07 | 刪除、調站、角色縮減、停用、切帳、離線過期鎖定；草稿可受控復原，憑證零誤刪 |
| S08 | 有序 Project 含端口、群組、位置、數量及合法治理完整相等，拒絕不相容版本、秘密和無效治理，不得以拒絕合法 EAM 換 PASS |
| S09 | HTTPS、直連阻擋、兩角色權限、備份還原後舊請求拒絕、舊版唯讀演練 |
| S10 | 固定新候選和工具 hash，兩獨立 Browser＋隔離真 PostgreSQL、合成帳號／資料，下載→斷網→重啟→編輯→回網→人工核對→第三次讀回；分記故障、清理、前後 hash 與離線回歸，mock 不替代 |
| S11 | Windows 雙 ZIP 同機、埠占用、偽 Host、跨源、代理濫用、換包與斷網冷啟；個人 4317 不變、公司資料不隨 ZIP 搬移 |
| S12 | 斷網建 D→重啟→在線選目標；並發雙送、換 op、丟回執再編、同名、假站、撤權、復原，最多一 T／V1，新稿仍待傳 |
| S13 | A/B 分時重驗、23h 建稿、到期前一毫秒／剛到期、睡眠、回撥及重啟；續 A 不續 B，鎖定未刪未送稿 |
| S14 | 第 21 舊版未滿 90 天保留、超 90 天仍最近 20 留、兩者均過才可清；刪圖不跳過；人工處理再衝突可重開 |
| S15 | 首傳與更新 records/events/changes 逐值比對；超限、前綴竄改、舊值秘密、偽 actor、跨站讀史、有憑證移除、未確認及交易故障零誤改；核原版 safe/full 及治理不得走舊 server |

兩人須原本就能寫（本站主管＋擁有者或同人兩機），另測同站無歸屬拒絕。未來固定新候選／工具前後 hash，兩個隔離 Windows Browser、合成身分與真隔離 DB，DEV、QA、OPS 分列失敗、重驗與清理；不沿用舊 PASS。

## 8｜請使用者確認的細節（不是重問五項方向）

1. **出發前準備**：建議先在線取得建稿資格，所有新稿各自受原許可剩餘時間約束。若每張晚建稿須從建立起享完整 24h，須另定可信離線發證，不讓複製與調時無限續期。
2. **首傳目標**：建議限已確認客戶／站配對且本人有可讀參考圖，同客戶同站撞名要求改名；無參考圖的空站要另定授權來源。
3. **治理可見性**：建議拓樸權限再交集治理資格，不足就擋整張含治理的圖。請指定哪些職務可看／改保管資料及歷史，不由設計代授權。
4. **清理與復原**：建議本機已解雙版 30 天、未送不自動刪、備份 30 天、稽核 180 天，刪圖仍受最近 20 版保護；需確認受限歷史負責人和清理方式。中央 90 天及最近 20 版下限不降。

PM 另核登入銜接、Windows 本人解鎖與可信時間、固定埠、乾淨產品 base 和精確 scope；不可安全落地即停。PM 核對 → 使用者確認，未啟 SYN03–09。CVT-R3 PRE-COMMIT、A10 暫停、4317 和現用工具包不變。
