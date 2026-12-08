import assert from "node:assert/strict";
import test from "node:test";
import { DocumentImportController } from "../app/lib/document-import-controller.ts";
import { gateDocumentFiles } from "../app/lib/document-import-gate.ts";
import { DOCUMENT_LIMITS } from "../app/lib/document-import-types.ts";
import { readTextDocument } from "../app/lib/document-text-reader.ts";
import { createMappingProfile, exportMappingProfile, importMappingProfile } from "../app/lib/document-mapping.ts";
import { convertDocument, prepareConvertedDocument } from "../app/lib/document-converter.ts";
import { createProjectExport, buildImportPlan, projectToCsvFiles } from "../app/lib/topology-transfer.ts";

const bytes = (text) => new TextEncoder().encode(text);
const selection = (sheetOrTableId, entityKind, headerRow, fields) => ({ sheetOrTableId, entityKind, headerRow, firstDataRow: headerRow + 1, bindings: fields.map((target, index) => ({ target, sourceColumn: index + 1, transform: "preserve" })) });

test("DOC metadata gate bounds precede reading; standard members never become general CSV", () => {
  assert.equal(gateDocumentFiles([{ name: "inventory.csv", size: DOCUMENT_LIMITS.fileBytes - 1 }]), "document");
  assert.equal(gateDocumentFiles([{ name: "inventory.csv", size: DOCUMENT_LIMITS.fileBytes }]), "document");
  assert.throws(() => gateDocumentFiles([{ name: "inventory.csv", size: DOCUMENT_LIMITS.fileBytes + 1 }]), /上限/);
  assert.equal(gateDocumentFiles([{ name: "devices.csv", size: 20 }]), "standard");
  for (const name of ["../inventory.csv", "C:\\inventory.csv", "archive.zip", "inventory.xls"]) assert.throws(() => gateDocumentFiles([{ name, size: 10 }]));
  assert.throws(() => gateDocumentFiles([{ name: "a.csv", size: 1 }, { name: "b.csv", size: 1 }]));
  assert.throws(() => gateDocumentFiles([{ name: "devices.csv", size: 1 }, { name: "ＤＥＶＩＣＥＳ.csv", size: 1 }]));
});

test("DOC general CSV cannot recover v2 envelope and invalid encoding is not guessed", async () => {
  await assert.rejects(readTextDocument(bytes("schemaVersion,sharing,name\n2,safe,A"), "renamed.csv"));
  await assert.rejects(readTextDocument(new Uint8Array([0xff, 0xff]), "file.txt"), /編碼/);
  const result = await readTextDocument(new Uint8Array([0x6e,0x61,0x6d,0x65,0x0a,0xe9]), "file.txt", "windows-1252");
  assert.equal(result.tables[0].rows[1].cells[0].text, "é");
});

test("DOC source rows retain physical line numbers through blank and quoted multiline CSV", async () => {
  const input = await readTextDocument(bytes('\nname,type\n\n"first\nsecond",switch\n,,\nnext,client'), "inventory.csv");
  assert.deepEqual(input.tables[0].rows.map((row) => row.row), [2, 4, 7]);
});

test("DOC explicit device/link mapping preserves strings, stable IDs and actual endpoints", async () => {
  const input = await readTextDocument(bytes("|id|name|type|ip|\n|---|---|---|---|\n|001|SW|switch|10.0.0.1|\n|002|PC|client|10.0.0.2|\n\n|from|to|kind|fromPort|\n|---|---|---|---|\n|001|002|wired|01|"), "inventory.md");
  const mapping = await createMappingProfile(input, [selection("table-1", "device", 1, ["id","name","type","ip"]), selection("table-2", "link", 6, ["from","to","kind","fromPort"])]);
  const draft = await convertDocument(input, mapping, {}, 1);
  assert.equal(draft.devices.length, 2); assert.equal(draft.links.length, 1);
  assert.equal(draft.devices[0].sourceId, "001"); assert.equal(draft.links[0].value.fromPort, "01");
  assert.equal(draft.links[0].value.from, draft.devices[0].value.id);
  const plan = prepareConvertedDocument(draft);
  assert.equal(plan.canApply, true);
  const changed = await convertDocument(input, mapping, { corrections: { [draft.devices[0].draftId]: { name: "renamed" } } }, 2);
  assert.equal(changed.devices[0].value.id, draft.devices[0].value.id);
  const removed = await convertDocument(input, mapping, { excludedIds: [draft.devices[0].draftId] }, 3);
  assert.equal(removed.devices.length, 1); assert.equal(removed.links.length, 0);
  const full = createProjectExport(plan.project, { safe: false });
  const round = buildImportPlan(Object.entries(projectToCsvFiles(full.project, { safe: false })).map(([name,text]) => ({name,text})));
  assert.deepEqual(round.project, full.project);
});

test("DOC unknown types and kinds block; inventory never infers gateway/VM physical links", async () => {
  const input = await readTextDocument(bytes("name,type,gateway,host\nVM,unknown,10.0.0.1,hypervisor"), "inventory.csv");
  const profile = await createMappingProfile(input, [selection("table-1", "device", 1, ["name", "type"])]);
  const draft = await convertDocument(input, profile);
  assert.equal(draft.links.length, 0);
  assert.ok(draft.issues.some((issue) => issue.code === "DOC_DEVICE_TYPE_UNKNOWN"));
  assert.equal(prepareConvertedDocument(draft).canApply, false);
});

test("DOC mapping artifact contains no data and mismatched/hostile profile is rejected", async () => {
  const input = await readTextDocument(bytes("name,type\nSYNTHETIC-NAME,switch"), "inventory.csv");
  const profile = await createMappingProfile(input, [selection("table-1", "device", 1, ["name","type"])]);
  const text = exportMappingProfile(profile);
  assert.equal(text.includes("SYNTHETIC-NAME"), false);
  assert.deepEqual(await importMappingProfile(text, input), profile);
  const other = await readTextDocument(bytes("type,name\nswitch,A"), "inventory.csv");
  await assert.rejects(importMappingProfile(text, other));
  await assert.rejects(importMappingProfile(JSON.stringify({ ...JSON.parse(text), password: "not-allowed" }), input));
});

test("DOC credential header and repeated credential value are redacted before preview", async () => {
  const input = await readTextDocument(bytes("name,type,password,username,notes\nA,switch,SYNTHETIC-SECRET,synthetic.admin,SYNTHETIC-SECRET"), "inventory.csv");
  assert.doesNotMatch(JSON.stringify(input), /SYNTHETIC-SECRET|synthetic\.admin/);
  assert.equal(input.tables[0].rows[1].cells[2].kind, "redacted");
});

test("DOC controller invalidates late results, acknowledgements and plan identity", () => {
  const controller = new DocumentImportController();
  let terminated = 0;
  const old = controller.begin("reading", () => terminated++);
  const current = controller.begin("resolving", () => terminated++);
  assert.equal(terminated, 1); assert.equal(controller.finish(old), false);
  const plan = { canApply: true, summary: { missingBlocking: 0, missingWarnings: 1 }, issues: [] };
  assert.equal(controller.finish(current, plan), true);
  assert.equal(controller.canApply(plan, current.revision), false);
  controller.acknowledge(true); assert.equal(controller.canApply(plan, current.revision), true);
  assert.equal(controller.canApply({ ...plan }, current.revision), false);
  controller.cancel(); assert.equal(controller.canApply(plan, current.revision), false);
  assert.equal(controller.finish(current, plan), false);
});
