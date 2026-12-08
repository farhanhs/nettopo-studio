# DOC / EAM Engineering Checkpoint

This is a source checkpoint, not a portable release. A10, the real port 4317 launcher, clean Windows/no-Node use, installation, and deployment are not certified here.

## Authority and Product

- Engineering commit authorization: root `docs/dev開發紀錄/2026-12-08-pm-doc-eam-commit-approval.md`, SHA-256 `9a5333761a7f3c540f146970693d4822a5060829d80860c59d356f79e3141991`.
- Accepted feature candidate: `1c572d1d294a43d47d59cb16ef21d212632b28ccd378527bc5406b70e81960fc`, QA_EAM_001 E01-E09 and 25 Browser flows passed. Application and package/lock bytes are unchanged from this candidate before Git text normalization.
- DOC offline import and Handover H01-H06 precede EAM. This checkpoint includes the combined source, not an unbuildable split between their shared modules.
- `EQUIPMENT-GOVERNANCE-R1.snapshot.md` is a reference copy, not a new authority. Original: root `docs/engineerticket/contracts/EQUIPMENT-GOVERNANCE-R1.md`, SHA-256 `67db8bcf803ec0827e2b9741f66d697df1ee390bd0e2635d5f5af88fca888d60`. The root R3/HARNESS, tickets and decisions remain authoritative; the root product and register are not copied.

## Reproduce

Use Node with native TypeScript support (verified on 24.22.2), dependencies restored from `package-lock.json`, and an existing Playwright Chromium installation. This verification does not download/install dependencies or browsers. It is not a clean no-Node guest test.

```powershell
node scripts/doc-eam/test.mjs
node scripts/doc-eam/build.mjs
# Use the source path printed by build.mjs, not a historical personal snapshot:
node tests/dev-eam-002-browser.mjs <new-build-source>
node tests/dev-eam-001-keyboard.mjs <new-build-source>
```

The scripts create fresh ignored `.local/doc-eam-checkpoint` runs. Build copies only application/db/public inputs and named configs to a new source directory, excludes protected API routes except runtime capabilities, and uses installed dependencies in the checkout. No current `.env` file is copied or loaded. The OS-only environment projection clears auth, DSN and caller runtime flags. Browser helpers bind a random loopback port, reject external requests, use synthetic data and close their owned processes. They do not open 4317; the constant profile origin is used only inside the existing request gate.

Two historical-reader assertions remain explicit optional tests. Without `NETTOPO_HISTORICAL_READER_ROOT` they report SKIP/NOT RUN, never PASS. Current core, transfer, DOC, persistence, build and Browser checks do not require an old snapshot. To replay the historical assertions, run the individual `tests/dev-eam-002-transfer.test.mjs` and `tests/dev-eam-002-document.test.mjs` with that variable pointing to the exact 001 reader source. Historical manifest: `6c614d644f26072938c98ebf791bea8311ceb2f9c4525a31ea3000279cca6f21`. Its rejection evidence remains in the independent QA record; it is not falsely reconstructed as a new checkout test.

Historical reader SHA-256: `app/lib/topology-transfer.ts` = `4d7ffeba01c7b85698c4c437ef16d334c821edf8bdabb1da92f02f53891b3c40`; `app/lib/document-mapping.ts` = `9b4838ebd09d1a0e3a3fda72af33f4c691c03ce51f972f754fc82b1293080ef8`. These hashes identify the retained 001 evidence, not current source. The exact committed path/diff ownership is listed in `PATH-MAP.md`.

## Necessary Helper Boundary

| Path | Reason |
|---|---|
| `scripts/document-package/profile.mjs` | Fixed local-beta profile and hash used by the tested Worker map/gate; no launcher or producer. |
| `scripts/document-package/vite.config.ts` | Exact previously tested build defines, Worker source-to-chunk map and closure evidence. Copied as a config alias by the engineering build. |
| `packaging/portable/worker-gate.mjs` | Exact same-origin Worker request validation for Browser verification; reuses the tracked local-beta request policy. No package creation or startup. |
| `scripts/doc-eam/runtime.mjs` | Isolated child environment and bounded subprocess execution, without importing historical package preparation code. |
| `scripts/doc-eam/build.mjs` | Fresh source build without an old manifest, archives, launcher or Node executable download. |
| `scripts/doc-eam/test.mjs` | Serial targeted tests and TypeScript with explicit logs and historical-reader skips. |
| `tests/fixtures/dev-eam-002/http.mjs` | Synthetic Browser server for the new build; only approved test output roots and random non-4317 loopback. |

DEV test changes are limited to the runtime import/output location, optional historical input, and separating the old-reader assertion from current profile checks. Existing assertions and frozen old runner copies are retained; independent QA assertions are not edited by DEV.

The first isolated build exposed a missing existing import: `app/lib/demo-topologies.ts` references the base-tracked `examples/sean-sie-spine-leaf-demo.json`. The engineering build now copies that exact input; no Demo behavior or product source changes. The failed build is retained in the local handoff evidence, and the corrected staged tree is rebuilt before QA.

Excluded from this commit: package producer/archive/ZIP/payload/server-adapter/launcher tools, portable launchers, A10/VM work, `.local` evidence, generated builds, node_modules, debug logs, QA personal-snapshot runners, all root product changes and full ticket registers. Existing dirty files and failed evidence remain in their original workspace.

## Data and Dependencies

Only the already accepted dependency additions are recorded: `exceljs-hardened@5.1.1` for XLSX and `saxes@5.0.1` for bounded XML parsing, plus their lockfile closure. No package upgrade or new download is part of this commit.

Full JSON v2 preserves governance and history; safe sharing removes the whole governance branch. CSV remains five files with explicit omission confirmation, not a complete governance backup. Recognizable secrets are blocked/masked; arbitrary free text or split-across-cell secrets are not universally identifiable. See the Traditional Chinese user guides and synthetic examples.
