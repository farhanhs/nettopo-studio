# DOC-PACK-R1 Worker Gate 附錄

| 欄位 | 值 |
|---|---|
| Owner | DSG_DOC_001 |
| Change type | EXTEND（只補新 DOC local-beta package adapter） |
| Authority | `2026-11-19-pm-doc-001-approved.md` 的 DOC-PACK-R1 |
| Parent contract | `DOC-OFFLINE-CONTRACT-R1.md`，不覆寫、不降低其 gate |
| Applies to | 由固定 DOC source 另建的全新 local-beta build snapshot／manifest／server adapter |
| Does not apply to | 固定 c5 artifact、Beta r2、既有 Beta request gate、產品 app/API/Auth/RBAC |

## 1. 問題與不變條件

既有 Beta server 由副檔名把所有 `.js` 分類為 `script`；正式 DOC module Worker 的瀏覽器請求使用 `Sec-Fetch-Dest: worker`，因此在舊 gate 正確地 fail closed 為 404。新包不得把所有 `.js`、所有 Worker 或 client 提供的 URL 放行；只可讓新建置產物中、由 build adapter 證明來源且被 package manifest 精確綁定的 DOC reader Worker 通過。

下列條件不變：

- 只綁 `127.0.0.1:4317`，peer、Host、origin 都不放寬；`localhost`、LAN IP、IPv6、同站但不同 origin 均不是替代值。
- CSP、security headers、control token、identity header 禁止規則、capabilities-only API 與本機匿名／IndexedDB profile 不放寬。
- 不改固定 c5 bytes、Beta r2、舊 Beta request gate 或現用 4317；新 build 有自己的 manifest 與完整 QA。
- A10 clean no-Node／隔離 guest 仍為 `BLOCKED`，本附錄不是 A10 PASS、release PASS 或工具包更新授權。

## 2. Requirement traceability

| 項目 | 契約 |
|---|---|
| User intent | 跳過 VM 等待但不免驗；續做 DOC 獨立可攜包，commit 前停 |
| Historical sources | DOC-OFFLINE-R1、DOC-RESUME-R2、DEV package preflight、既有 local-beta request/runtime |
| Preserved invariants | fixed c5/r2、4317、CSP、host/origin、control token、strict secret boundary、單一 package writer |
| Affected layers | 新 build adapter、新 package manifest、新 request-gate adapter、DEV/QA package tests |
| Conflict check | 不修改產品、舊 gate、Auth/API；不沿用舊 Browser PASS |
| Rollback/no-path | 刪除新包候選即可；manifest/map/hash/Browser 任一不符停止製包，不回退到副檔名放行 |

## 3. 建置產物到 Worker URL 的權威鏈

### 3.1 Build map

新 DOC local-beta build adapter 必須在建置時產生一份不可由 client/runtime request 修改的 `doc-build-map.json`。權威來源是 bundler 的 `generateBundle`／等價 build hook 所觀察到的 module graph，不是：

- client 傳入 URL；
- `*.worker-*.js` glob；
- 檔名或 `.js` 副檔名猜測；
- 既有 c5/r2 manifest；
- 建置後人工填寫。

Build hook 的固定 source entry 為：

```text
app/lib/document-reader.worker.ts
```

它必須找出恰好一個由該 entry 產生的 output chunk；零個、多個、非 chunk、跨出 `dist/client/assets/`、含 query/fragment/percent/backslash/dot segment 或名稱 collision 都令 build 失敗。若目前 bundler hook 無法可靠提供 source-entry → output-file 關係，停止並回 DSG/PM；不得改用 glob 補猜。

```ts
type DocBuildMap = {
  schemaVersion: 1;
  profile: "doc-local-beta";
  sourceEntry: "app/lib/document-reader.worker.ts";
  sourceSha256: string;
  outputPath: `dist/client/assets/${string}.js`;
  publicUrl: `/assets/${string}.js`;
  sha256: string;
  size: number;
  mediaType: "text/javascript; charset=utf-8";
  bundleProfileSha256: string;
};
```

`publicUrl` 只能由 `outputPath` 去掉精確 `dist/client` prefix 後產生；禁止 URL decode/re-encode、大小寫修正或 basename 搜尋。

### 3.2 Package manifest binding

Package producer 先核 build map 本身的 hash，再重新讀取實際 Worker bytes 計 SHA-256/size，並要求：

1. `sourceEntry/sourceSha256` 符合固定 source manifest；
2. `outputPath` 是一般檔案、無 symlink/junction/hardlink，且落在新 build root；
3. `publicUrl` 與 output path 一對一；
4. Worker output 同時存在於 package `files` 完整逐檔 hash 清單；
5. 整個 package 只有一筆 `workerAssets`，且 build map、package manifest、實際 bytes 三方 hash/size 相等。

```ts
type DocWorkerAsset = {
  sourceEntry: "app/lib/document-reader.worker.ts";
  packagePath: `runtime/dist/client/assets/${string}.js`;
  publicUrl: `/assets/${string}.js`;
  sha256: string;
  size: number;
  mediaType: "text/javascript; charset=utf-8";
  allowedMethods: ["GET", "HEAD"];
  fetchDestination: "worker";
};

type DocPackageManifestExtension = {
  buildProfile: "doc-local-beta";
  bundleProfileSha256: string;
  buildMapSha256: string;
  workerAssets: [DocWorkerAsset];
};
```

Runtime 完整驗 manifest/files 後才可 listen。它由 `workerAssets` 建立獨立 Worker map；一般 script map 仍是另一類。缺檔、額外 Worker、hash/size/profile 漂移、重複 URL/path 或 manifest 不一致都在啟動前 fail closed，不得等請求時才降級尋檔。

## 4. Request gate

### 4.1 正規化前先比 raw target

Server adapter 必須把 Node `req.url` 的 raw request target 傳給 gate。Worker request 只有在 raw target **逐字等於** manifest 的 `publicUrl` 時才進後續檢查。先拒絕：

- `%` 或任何 percent-encoding（含 `%2e`、`%2f`、雙重編碼）；
- query、fragment marker、反斜線、NUL、`//`、`.`／`..` segment；
- NFC/NFD、Unicode confusable、大小寫或尾端點／空白變形；
- URL parser 正規化後才看似相同的 alias。

因此 `/assets/document-reader.worker-X.js` 與任何 encoded/case/query 變體都不是同一授權路徑。

### 4.2 Allow matrix

下列條件必須全部成立：

| 維度 | 唯一允許值 |
|---|---|
| peer | `127.0.0.1` |
| Host / URL origin | `127.0.0.1:4317` / `http://127.0.0.1:4317` |
| raw target | manifest 唯一 `workerAssets[0].publicUrl`，無 query |
| method | `GET` 或 `HEAD` |
| `Sec-Fetch-Site` | `same-origin` |
| `Sec-Fetch-Dest` | `worker` |
| `Sec-Fetch-Mode` | `same-origin` 或 `cors`；QA 必須記錄實際 module Worker 值 |
| `Origin` | 可缺；存在時必須精確為 canonical origin |
| identity headers | 不得存在 |
| control header/token | 不得由 Worker asset request 攜帶；control endpoint 規則完全不變 |

實際 Browser 建立 Worker 使用 `GET`；`HEAD` 只作同一契約的 package/server conformance probe，必須帶與 Worker 相同的完整 Fetch Metadata，回應不得有 body。不得因 HEAD 不是一般瀏覽器 Worker 行為而允許缺 header、control token fallback 或 `Sec-Fetch-Dest: empty`。

Fetch Metadata 任一缺失即 404 safe deny。若 QA 的正式 Chromium 實測缺少其中一項，視為 contract/browser compatibility failure，回 DSG 以實際封包重新設計；不得自動降級成「header 缺失也允許」。

允許回應固定：status 200、GET 為 manifest bytes、HEAD 無 body；兩者使用 manifest media type、`nosniff`、既有 no-store/CSP/security headers。不得 redirect、content negotiation 或 fallback 到 app worker。

### 4.3 Deny matrix

| Case | 結果 |
|---|---|
| cross-origin、`Sec-Fetch-Site: cross-site` | 403/421 safe deny，依既有 host/origin precedence |
| 同站但不同 origin／port／host、`same-site` | deny；內網或 loopback 不代表同源 |
| `localhost:4317`、LAN IP、IPv6 alias | 421 host deny |
| 缺 Fetch Metadata、`none`、`no-cors`、`navigate`、`empty`、`script` | 404 safe deny |
| POST/OPTIONS/其他 method | 404 safe deny |
| query、encoded path、traversal、case/Unicode alias | 404 safe deny |
| manifest 未列的 Worker、任意 `.js`、其他 package 的 Worker | 404 safe deny |
| 精確 Worker URL 以 `script` destination 請求 | deny；Worker asset 不兼作 script |
| 一般 script URL 以 `worker` destination 請求 | deny；不以副檔名轉類別 |
| 缺檔、額外檔、hash/size/build profile 漂移 | server 啟動失敗；不得回退 app route |
| identity header 或 Worker asset 攜 control token | 404 safe deny；不得記錄 header/token value |

錯誤 response 只回固定 code，不含 filesystem path、manifest、hash、token、stack 或 Worker 檔名；audit/log 只記 request class、safe reason、correlation id。

## 5. Build profile 與 server gate 一致性

新 package build 與 runtime 必須共同綁定同一 `bundleProfileSha256`。其 canonical profile 至少包含：

```text
profile=doc-local-beta
origin=http://127.0.0.1:4317
storage=indexeddb/local
auth=disabled
dev-identity=off
demo-seed=off
external-origins=[]
allowed-api=[/api/runtime-capabilities]
worker-source=app/lib/document-reader.worker.ts
```

- Build adapter 以此 profile 產生 local storage／匿名本機 bundle，排除正式 API；server manifest 以同 hash 驗證 request gate、capabilities 與 Worker map。
- build map profile、package manifest profile、runtime policy summary 任一不同即 build/package/start fail；不得混用一般 build server、舊 Beta manifest 或 c5 artifact。
- host、CSP、control token、4317 與 capabilities 規則只引用既有固定實作；新 adapter 只新增 manifest-backed `worker` asset class，不複製或改寫其他 route 語意。

## 6. DEV/QA 可執行交接

### DEV_DOC_001 allowed work

- 新 DOC package/build adapter、build map、manifest extension、request-gate adapter及其 DEV tests。
- 只能修改新 package 路徑與同票文件；不改 fixed c5、Beta r2、舊 Beta gate、產品 app/API/Auth。
- 測試必含 allow/deny matrix、raw request target、manifest/profile/hash drift、GET/HEAD response、server startup fail closed。
- 產生全新候選與逐檔 hash後 writer-stop；不啟停現用 4317、不安裝/替換工具包。

### QA_DOC_001 必要重驗

1. 固定新 manifest/build-map/adapter/source/package hashes，測前後無漂移。
2. 真 Browser 擷取同源 module Worker 的 method、Site/Mode/Dest/Origin，證明 Worker 實際載入；不得只用合成 headers。
3. 逐項獨立跑 allow/deny matrix，含 cross-origin、same-site、missing headers、query、encoding、traversal、case/Unicode、missing/drift/extra Worker。
4. 新 local-beta build 的 Browser 關鍵流程、CSS、Worker、secret sentinel、network=0、strict v2/文件匯入回歸。
5. CSP、host、4317、control token、capabilities-only API 沒有放寬；固定 c5、Beta r2 hash不變。
6. A10 clean no-Node／guest 維持 `BLOCKED`；可測項通過也不得寫成整體 PASS、發布或安裝核准。

## 7. Stop conditions

以下任一項發生即停止 package candidate，不以白名單或 fallback 繞過：build tool 無法產生 source-entry → output 的權威 mapping；Worker 不只一個；實際 Browser headers 不符合本契約；raw target 無法在 URL normalization 前驗證；manifest/hash/profile 漂移；需要放寬 CSP/host/origin/control token/4317；需要修改 fixed c5/Beta/產品/API/Auth；QA 無法重驗新 build。

本附錄完成只解除 DEV 對新 package adapter 的設計等待；不解除 QA、A10、Git、工具包替換、merge、deploy 停止點。
