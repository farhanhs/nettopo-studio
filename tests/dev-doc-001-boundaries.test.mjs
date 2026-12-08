import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs-hardened";
import { DocumentReaderClient } from "../app/lib/document-reader-client.ts";
import { findDocumentEndpoint } from "../app/lib/document-endpoint-resolver.ts";
import { gateDocumentFiles } from "../app/lib/document-import-gate.ts";
import { readTextDocument, boundedDocumentTables } from "../app/lib/document-text-reader.ts";
import { readXlsxDocument } from "../app/lib/document-xlsx-reader.ts";
import { createMappingProfile } from "../app/lib/document-mapping.ts";
import { convertDocument, prepareConvertedDocument } from "../app/lib/document-converter.ts";
import { canonicalProjectForTransfer, createProjectExport, buildImportPlan, projectToCsvFiles, projectToCsvBundleZip } from "../app/lib/topology-transfer.ts";
import { unzipSync, strFromU8 } from "fflate";
import { DOCUMENT_LIMITS } from "../app/lib/document-import-types.ts";

const selection = (id, kind, headerRow, fields) => ({ sheetOrTableId:id,entityKind:kind,headerRow,firstDataRow:headerRow+1,bindings:fields.map((target,i)=>({target,sourceColumn:i+1,transform:"preserve"})) });
const device = (id, sourceId, site) => ({draftId:id,sourceId,scope:{site},value:{id,name:"same",ip:"192.0.2.1",mac:"AA:BB:CC:DD:EE:FF"},source:{fileId:"synthetic",fileName:"test.csv",row:1}});

test("DOC endpoint priority is strict; cross-site same-name/IP never picks first", () => {
  const devices = [device("a","id-a","north"),device("b","id-b","south")];
  assert.equal(findDocumentEndpoint(devices,"id-a",{}).length,1);
  assert.equal(findDocumentEndpoint(devices,"same",{}).length,2);
  assert.equal(findDocumentEndpoint(devices,"192.0.2.1",{}).length,2);
  assert.equal(findDocumentEndpoint(devices,"same",{site:"north"})[0].draftId,"a");
  assert.deepEqual(findDocumentEndpoint(devices,"id-a",{site:"south"}),[]);
  assert.deepEqual(findDocumentEndpoint(devices,"aabbccddeeff",{site:"south"}).map(d=>d.draftId),["b"]);
});

test("DOC size and batch boundaries are inclusive, unknown files and malformed size rejected", () => {
  for(const delta of [-1,0,1]) {
    const files=[{name:"devices.csv",size:10*1024*1024},{name:"links.csv",size:10*1024*1024},{name:"groups.csv",size:5*1024*1024+delta}];
    if(delta>0)assert.throws(()=>gateDocumentFiles(files));else assert.equal(gateDocumentFiles(files),"standard");
  }
  for(const size of [0,-1,NaN,Infinity,1.5])assert.throws(()=>gateDocumentFiles([{name:"file.csv",size}]));
});

test("DOC Worker watchdog and cancel terminate owned worker, reject late callbacks", async () => {
  const fake = { messages:[], terminated:false,postMessage(value){this.messages.push(value);},terminate(){this.terminated=true;} };
  const client = new DocumentReaderClient(()=>fake);
  await assert.rejects(client.request({jobId:1,revision:1},"inspect",{},10),error=>error.code==="DOC_LIMIT_EXCEEDED");
  assert.equal(fake.terminated,true);
  fake.onmessage({data:{jobId:1,revision:1,type:"result",payload:"stale"}});
  const second = { ...fake, messages:[], terminated:false };
  const cancelClient = new DocumentReaderClient(()=>second);
  const pending = cancelClient.request({jobId:2,revision:2},"convert",{},10000);
  cancelClient.close(); await assert.rejects(pending,error=>error.code==="DOC_CANCELLED");
  assert.equal(second.terminated,true);
});

test("DOC XLSX hidden rows/columns, merge, numeric format and cached formula remain explicit", async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Devices");
  sheet.addRow(["id","name","type","quantity","model"]);
  sheet.addRow([1,"Device","switch",{formula:"2+3",result:5},"hidden model"]);
  sheet.getCell("A2").numFmt="000"; sheet.getColumn(5).hidden=true;
  sheet.addRow(["002","Hidden","client"]); sheet.getRow(3).hidden=true;
  const hidden = workbook.addWorksheet("Hidden table",{state:"veryHidden"}); hidden.addRow(["name","type"]); hidden.addRow(["No auto-selection","client"]);
  const merged = workbook.addWorksheet("Merged"); merged.mergeCells("A1:B1"); merged.getCell("A1").value="Title";
  const input=await readXlsxDocument(new Uint8Array(await workbook.xlsx.writeBuffer()),"fixture.xlsx");
  assert.equal(input.tables[1].visibility,"veryHidden");
  assert.equal(input.tables[2].rows[0].cells[1].text,"");
  assert.equal(input.tables[0].rows[1].cells[0].issue,"DOC_NUMBER_FORMAT_UNSUPPORTED");
  assert.equal(input.tables[0].rows[1].cells[4].hidden,true);
  const mapping=await createMappingProfile(input,[selection("sheet-1","device",1,["id","name","type","quantity","model"])]);
  const draft=await convertDocument(input,mapping);
  assert.equal(draft.devices.length,1);assert.equal(draft.devices[0].value.model,undefined);
  assert.ok(draft.issues.some(issue=>issue.code==="DOC_FORMULA_CACHED"));
  assert.equal(prepareConvertedDocument(draft).canApply,false);
  const fixed=await convertDocument(input,mapping,{corrections:{[draft.devices[0].draftId]:{id:"001"}}});
  assert.equal(fixed.devices[0].sourceId,"001");assert.equal(prepareConvertedDocument(fixed).canApply,true);
});

test("DOC duplicate IDs block, group exclusion clears references, source-only metadata is not durable", async () => {
  const bytes=new TextEncoder().encode("|id|name|type|groupId|\n|---|---|---|---|\n|001|SW|switch|HQ|\n|001|PC|client|HQ|\n\n|id|name|kind|\n|---|---|---|\n|g|HQ|site|");
  const input=await readTextDocument(bytes,"groups.md");
  const mapping=await createMappingProfile(input,[selection("table-1","device",1,["id","name","type","groupId"]),selection("table-2","group",6,["id","name","kind"])]);
  const draft=await convertDocument(input,mapping);
  assert.ok(draft.issues.some(issue=>issue.code==="DOC_DUPLICATE_ID"));
  const fixed=await convertDocument(input,mapping,{corrections:{[draft.devices[1].draftId]:{id:"002"}},excludedIds:[draft.groups[0].draftId]});
  assert.equal(fixed.groups.length,0);assert.ok(fixed.devices.every(device=>device.value.groupId===undefined));
  const plan=prepareConvertedDocument(fixed);assert.equal(plan.canApply,true);
  assert.doesNotMatch(JSON.stringify(plan.project),/sourceId|recordIndex|sheetName|headerSignature/);
});

test("DOC masked credentials do not enter Project or JSON/CSV/ZIP; safe equality is not renormalized", async () => {
  const secret="DOC-private-92844";
  const input=await readTextDocument(new TextEncoder().encode(`name,type,ip,mac,location,url,username,password\nSW,switch,192.0.2.1,AA:BB:CC:DD:EE:FF,Rack1,https://example.invalid,synthetic-user,${secret}`),"inventory.csv");
  const mapping=await createMappingProfile(input,[selection("table-1","device",1,["name","type","ip","mac","location","url"])]);
  const draft=await convertDocument(input,mapping);
  const plan=prepareConvertedDocument(draft);
  assert.equal(plan.maskedCredentials.length,1);assert.equal(plan.maskedCredentials[0].usernameMasked,"s***r");
  assert.doesNotMatch(JSON.stringify(plan.project),/username|password|secretMasked|DOC-private/);
  for(const safe of [true,false]) {
    const exported=createProjectExport(plan.project,{safe});
    const bundle=projectToCsvFiles(plan.project,{safe,maskedCredentials:plan.maskedCredentials});
    const imported=buildImportPlan(Object.entries(bundle).map(([name,text])=>({name,text})));
    assert.deepEqual(canonicalProjectForTransfer(imported.project),canonicalProjectForTransfer(plan.project,{safe}));
    const archive=await projectToCsvBundleZip(plan.project,{safe,maskedCredentials:plan.maskedCredentials});
    const raw=archive instanceof Blob?new Uint8Array(await archive.arrayBuffer()):archive;
    const files=unzipSync(raw);
    assert.equal(Object.keys(files).length,5);
    for(const value of Object.values(files))assert.doesNotMatch(strFromU8(value),new RegExp(`${secret}|synthetic-user`));
    assert.doesNotMatch(JSON.stringify(exported),new RegExp(`${secret}|synthetic-user`));
  }
});

test("DOC display-text limits apply before redaction and oversized collections stop", () => {
  const table=(text)=>[{id:"t",name:"T",visibility:"visible",rows:[{row:1,hidden:false,cells:[{text,kind:"text"}]}]}];
  for(const delta of [-1,0])assert.doesNotThrow(()=>boundedDocumentTables(table("x".repeat(DOCUMENT_LIMITS.cellText+delta))));
  assert.throws(()=>boundedDocumentTables(table("x".repeat(DOCUMENT_LIMITS.cellText+1))));
  assert.throws(()=>boundedDocumentTables([{id:"t",name:"T",visibility:"visible",rows:[{row:1,hidden:false,cells:Array.from({length:257},()=>({text:"",kind:"empty"}))}]}]));
});

test("DOC total display UTF-8 bytes and column boundaries accept exact and reject plus one", () => {
  for (const delta of [-1, 0, 1]) {
    let remaining = DOCUMENT_LIMITS.textBytes + delta;
    const rows = [];
    while (remaining) {
      const length = Math.min(8192, remaining);
      rows.push({ row: rows.length + 1, hidden: false, cells: [{ text: "x".repeat(length), kind: "text" }] });
      remaining -= length;
    }
    const table = [{ id: "t", name: "T", visibility: "visible", rows }];
    if (delta > 0) assert.throws(() => boundedDocumentTables(table), e => e.code === "DOC_LIMIT_EXCEEDED");
    else assert.doesNotThrow(() => boundedDocumentTables(table));
    const columns = [{ id: "t", name: "T", visibility: "visible", rows: [{ row: 1, hidden: false, cells: Array.from({ length: DOCUMENT_LIMITS.columns + delta }, () => ({ text: "", kind: "empty" })) }] }];
    if (delta > 0) assert.throws(() => boundedDocumentTables(columns), e => e.code === "DOC_LIMIT_EXCEEDED");
    else assert.doesNotThrow(() => boundedDocumentTables(columns));
  }
});
