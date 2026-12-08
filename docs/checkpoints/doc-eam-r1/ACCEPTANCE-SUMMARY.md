# Accepted Functionality Reference

Non-authoritative checkpoint summary, 2026-12-08. Root tickets/decisions remain authoritative.

Source: root `docs/dev測試紀錄/qa-eam-001-2026-12-08.md`, SHA-256 `95772ed2d7fef1c15b8261de5a751d69f7b9756ce1372cfa24a4e7f7bf9c2f0e` at capture.

QA_EAM_001 accepted E01-E09 for candidate `1c572d1d294a43d47d59cb16ef21d212632b28ccd378527bc5406b70e81960fc`. Independent Browser 25/25, frozen-source TypeScript, before/after hashes and owned cleanup passed. Coverage includes legacy import, governance classification and lifecycle, cancellation/stale/readonly guards, atomic persistence, actual full JSON download/clean-context restore/edit/reload, CSV omission, explicit DOC mapping, secret boundaries, merge/copy/delete, keyboard focus and print projection.

EAM-QA-01 originally failed on candidate `1820596d…91d313`: successful save tried to focus a still-disabled select. One Inspector correction moved focus after the enabled DOM commit. QA reran affected Browser flows and confirmed save/retry focus; the failed history remains preserved, not rewritten as PASS. Unaffected independent module/transaction-model tests were carried forward only where dependencies were unchanged. Injection/model evidence is not a real server/API or lost-network-response claim.

DOC Handover H01-H06 was independently accepted before EAM: synthetic import/edit/reload, actual JSON restoration, one-sided safe comparison, ZIP secret scan, cancel/rejection, source/dependency locks. User-reported manual 5/5 applied only to the previous candidate and was not used as PASS for the repaired one.

Not accepted by this source checkpoint: portable distribution, real 4317 launcher, A10 clean Windows/no-Node guest, native Windows print dialog, real company API/DB, deployment or arbitrary-secret recognition. Git-tree/export equivalence and necessary checkpoint regressions are recorded separately by the current DEV/QA commit pass; prior feature PASS alone does not certify a staged tree.
