# DOC / EAM Commit Path Map

Base: `1e0b366e6d10209947f9bb82a8cf6f201485d670`. One atomic feature checkpoint. Each listed path includes its complete change relative to base; no unrelated hunks are included. Accepted product/package hashes are verified against candidate `1c572d1d294a43d47d59cb16ef21d212632b28ccd378527bc5406b70e81960fc`. Tool adaptation is described in README. This document itself is checkpoint metadata.

| Path | Ownership / reason |
|---|---|
| `app/components/EquipmentGovernanceInspector.tsx` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/components/import/DocumentImportEditor.tsx` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/components/import/FileDropZone.tsx` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/components/import/ImportPreviewModal.tsx` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/globals.css` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/document-converter.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/document-endpoint-resolver.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/document-import-controller.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/document-import-gate.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/document-import-types.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/document-mapping.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/document-reader-client.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/document-reader-vendor.d.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/document-reader.worker.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/document-redaction.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/document-text-reader.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/document-xlsx-preflight.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/document-xlsx-reader.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/equipment-governance.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/topology-store.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/topology-transfer.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/topology-types.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/lib/topology-validation.ts` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `app/page.tsx` | Accepted DOC/EAM product; whole diff belongs to the fixed candidate |
| `docs/使用說明/工程交接與還原.md` | Approved contracts, user guides, synthetic examples and checkpoint references |
| `docs/使用說明/離線文件匯入.md` | Approved contracts, user guides, synthetic examples and checkpoint references |
| `docs/checkpoints/doc-eam-r1/ACCEPTANCE-SUMMARY.md` | Approved contracts, user guides, synthetic examples and checkpoint references |
| `docs/checkpoints/doc-eam-r1/EQUIPMENT-GOVERNANCE-R1.snapshot.md` | Approved contracts, user guides, synthetic examples and checkpoint references |
| `docs/checkpoints/doc-eam-r1/README.md` | Approved contracts, user guides, synthetic examples and checkpoint references |
| `docs/engineerticket/contracts/DOC-OFFLINE-CONTRACT-R1.md` | Approved contracts, user guides, synthetic examples and checkpoint references |
| `docs/engineerticket/contracts/DOC-PACK-R1-WORKER-GATE-ADDENDUM.md` | Approved contracts, user guides, synthetic examples and checkpoint references |
| `examples/document-import/equipment-governance.md` | Approved contracts, user guides, synthetic examples and checkpoint references |
| `examples/document-import/synthetic-handover.md` | Approved contracts, user guides, synthetic examples and checkpoint references |
| `examples/document-import/synthetic-inventory.csv` | Approved contracts, user guides, synthetic examples and checkpoint references |
| `examples/document-import/synthetic-topology.md` | Approved contracts, user guides, synthetic examples and checkpoint references |
| `package-lock.json` | Accepted XLSX/XML dependency closure; no other package changes |
| `package.json` | Accepted XLSX/XML dependency closure; no other package changes |
| `packaging/portable/worker-gate.mjs` | Minimal engineering build/runtime/Worker-map closure, not distribution |
| `scripts/doc-eam/build.mjs` | Minimal engineering build/runtime/Worker-map closure, not distribution |
| `scripts/doc-eam/runtime.mjs` | Minimal engineering build/runtime/Worker-map closure, not distribution |
| `scripts/doc-eam/test.mjs` | Minimal engineering build/runtime/Worker-map closure, not distribution |
| `scripts/document-package/profile.mjs` | Minimal engineering build/runtime/Worker-map closure, not distribution |
| `scripts/document-package/vite.config.ts` | Minimal engineering build/runtime/Worker-map closure, not distribution |
| `tests/dev-doc-001-boundaries.test.mjs` | Current self-contained DEV regressions; historical reader explicitly optional |
| `tests/dev-doc-001-core.test.mjs` | Current self-contained DEV regressions; historical reader explicitly optional |
| `tests/dev-doc-001-handover.test.mjs` | Current self-contained DEV regressions; historical reader explicitly optional |
| `tests/dev-doc-001-xlsx.test.mjs` | Current self-contained DEV regressions; historical reader explicitly optional |
| `tests/dev-eam-001-core.test.mjs` | Current self-contained DEV regressions; historical reader explicitly optional |
| `tests/dev-eam-001-keyboard.mjs` | Current self-contained DEV regressions; historical reader explicitly optional |
| `tests/dev-eam-001-persistence.test.mjs` | Current self-contained DEV regressions; historical reader explicitly optional |
| `tests/dev-eam-002-browser.mjs` | Current self-contained DEV regressions; historical reader explicitly optional |
| `tests/dev-eam-002-document.test.mjs` | Current self-contained DEV regressions; historical reader explicitly optional |
| `tests/dev-eam-002-persistence.test.mjs` | Current self-contained DEV regressions; historical reader explicitly optional |
| `tests/dev-eam-002-transfer.test.mjs` | Current self-contained DEV regressions; historical reader explicitly optional |
| `tests/fixtures/dev-eam-001/store-db.mjs` | Current self-contained DEV regressions; historical reader explicitly optional |
| `tests/fixtures/dev-eam-002/http.mjs` | Current self-contained DEV regressions; historical reader explicitly optional |
| `tests/fixtures/dev-eam-002/store-db.mjs` | Current self-contained DEV regressions; historical reader explicitly optional |

Exclusions: existing distribution/launcher/archive/ZIP/A10 work, QA-owned tools and historical reports, registers, debug logs and all ignored/local/generated data. These remain dirty and are not rewritten. No root product/register is copied. The root contract snapshot is a named reference only.
