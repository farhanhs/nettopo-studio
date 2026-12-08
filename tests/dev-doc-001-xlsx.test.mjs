import assert from "node:assert/strict";
import test from "node:test";
import { zipSync, strToU8 } from "fflate";
import { preflightXlsx } from "../app/lib/document-xlsx-preflight.ts";
import { readXlsxDocument } from "../app/lib/document-xlsx-reader.ts";
import { DOCUMENT_LIMITS } from "../app/lib/document-import-types.ts";

const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const minimal = (worksheet = `<worksheet xmlns="${ns}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>name</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>001</t></is></c></row></sheetData></worksheet>`) => ({
  "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
  "_rels/.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  "xl/workbook.xml": `<workbook xmlns="${ns}" xmlns:r="${rel.slice(0,-1)}"><sheets><sheet name="Inventory" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  "xl/worksheets/sheet1.xml": worksheet,
});
const zip = (files) => zipSync(Object.fromEntries(Object.entries(files).map(([name,value])=>[name,typeof value === "string" ? strToU8(value) : value])), { level: 6 });

test("DOC XLSX actual preflight and browser reader preserve textual leading zero", async () => {
  const bytes = zip(minimal());
  assert.equal(preflightXlsx(bytes).rows, 2);
  const result = await readXlsxDocument(bytes, "inventory.xlsx");
  assert.equal(result.tables[0].rows[1].cells[0].text, "001");
});

test("DOC XLSX rejects external relationships, DTD, macro, path spoof and collisions", () => {
  const external = minimal(); external["xl/_rels/workbook.xml.rels"] = external["xl/_rels/workbook.xml.rels"].replace('Target="worksheets/sheet1.xml"', 'Target="https://example.invalid/evil" TargetMode="External"');
  for (const files of [external, minimal('<!DOCTYPE worksheet [<!ENTITY stolen SYSTEM "file:///private">]><worksheet/>'), { ...minimal(), "xl/vbaProject.bin": "x" }, { ...minimal(), "../stolen.xml": "x" }, { ...minimal(), "XL/WORKBOOK.XML": "x" }]) {
    assert.throws(() => preflightXlsx(zip(files)), (error) => /^DOC_XLSX_/.test(error.code));
  }
});

test("DOC XLSX limits actual expanded bytes and bounded merge area before reader", () => {
  assert.equal(preflightXlsx(zip({ ...minimal(), "padding.dat": new Uint8Array(DOCUMENT_LIMITS.entryBytes - 1) })).entries, 6);
  const exact = { ...minimal(), "padding.dat": new Uint8Array(DOCUMENT_LIMITS.entryBytes) };
  assert.equal(preflightXlsx(zip(exact)).entries, 6);
  const oversized = { ...minimal(), "padding.dat": new Uint8Array(DOCUMENT_LIMITS.entryBytes + 1) };
  assert.throws(() => preflightXlsx(zip(oversized)), (error) => error.code === "DOC_LIMIT_EXCEEDED");
  const merged = `<worksheet xmlns="${ns}"><sheetData/><mergeCells><mergeCell ref="A1:B5001"/></mergeCells></worksheet>`;
  assert.throws(() => preflightXlsx(zip(minimal(merged))), (error) => error.code === "DOC_LIMIT_EXCEEDED");
  const outside = `<worksheet xmlns="${ns}"><sheetData><row r="1"><c r="IW1"/></row></sheetData></worksheet>`;
  assert.throws(() => preflightXlsx(zip(minimal(outside))), (error) => error.code === "DOC_LIMIT_EXCEEDED");
});

test("DOC preflight deadline expires at exact budget and above, not one millisecond before", () => {
  const data = zip(minimal());
  for (const delta of [-1, 0, 1]) {
    let first = true;
    const clock = () => { if (first) { first = false; return 0; } return DOCUMENT_LIMITS.readMs + delta; };
    if (delta < 0) assert.equal(preflightXlsx(data, clock).rows, 2);
    else assert.throws(() => preflightXlsx(data, clock), e => e.code === "DOC_LIMIT_EXCEEDED");
  }
});

test("DOC XLSX counters do not trust declared original size; injected clock expires", () => {
  const bytes = zip({ ...minimal(), "padding.dat": new Uint8Array(DOCUMENT_LIMITS.entryBytes + 1) });
  const view = new DataView(bytes.buffer);
  // Lie consistently in both headers. Actual streaming bytes still exceed the cap.
  for (let offset = 0; offset + 46 < bytes.length; offset++) {
    const signature = view.getUint32(offset, true);
    if (signature === 0x04034b50 && view.getUint32(offset + 22, true) > DOCUMENT_LIMITS.entryBytes) view.setUint32(offset + 22, 1, true);
    if (signature === 0x02014b50 && view.getUint32(offset + 24, true) > DOCUMENT_LIMITS.entryBytes) view.setUint32(offset + 24, 1, true);
  }
  assert.throws(() => preflightXlsx(bytes), (error) => error.code === "DOC_LIMIT_EXCEEDED");
  let elapsed = 0;
  assert.throws(() => preflightXlsx(zip(minimal()), () => { elapsed += 15000; return elapsed; }), (error) => error.code === "DOC_LIMIT_EXCEEDED");
});

test("DOC XLSX entry and row counts accept limit-1/limit and reject limit+1", () => {
  for (const delta of [-1,0,1]) {
    const files=minimal();
    for(let i=Object.keys(files).length;i<DOCUMENT_LIMITS.entries+delta;i++)files[`extra-${i}.dat`]="";
    if(delta>0)assert.throws(()=>preflightXlsx(zip(files)),e=>e.code==="DOC_LIMIT_EXCEEDED");
    else assert.equal(preflightXlsx(zip(files)).entries,DOCUMENT_LIMITS.entries+delta);
    const rows=Array.from({length:DOCUMENT_LIMITS.rows+delta},(_,i)=>`<row r="${i+1}"/>`).join("");
    const data=zip(minimal(`<worksheet xmlns="${ns}"><sheetData>${rows}</sheetData></worksheet>`));
    if(delta>0)assert.throws(()=>preflightXlsx(data),e=>e.code==="DOC_LIMIT_EXCEEDED");
    else assert.equal(preflightXlsx(data).rows,DOCUMENT_LIMITS.rows+delta);
  }
});

test("DOC XLSX actual cell count and cumulative expansion have inclusive boundaries", () => {
  const column=(index)=>index<26?String.fromCharCode(65+index):String.fromCharCode(64+Math.floor(index/26))+String.fromCharCode(65+index%26);
  for(const delta of [-1,0,1]) {
    const count=DOCUMENT_LIMITS.cells+delta;
    const rows=[];
    for(let start=0;start<count;start+=256) {
      const row=Math.floor(start/256)+1;
      rows.push(`<row r="${row}">${Array.from({length:Math.min(256,count-start)},(_,i)=>`<c r="${column(i)}${row}"/>`).join("")}</row>`);
    }
    const data=zip(minimal(`<worksheet xmlns="${ns}"><sheetData>${rows.join("")}</sheetData></worksheet>`));
    if(delta>0)assert.throws(()=>preflightXlsx(data),e=>e.code==="DOC_LIMIT_EXCEEDED");
    else assert.equal(preflightXlsx(data).cells,count);
  }
  const base=minimal(), baseBytes=Object.values(base).reduce((sum,value)=>sum+strToU8(value).length,0);
  for(const delta of [-1,0,1]) {
    const files={...base};
    for(let i=0;i<3;i++)files[`pad-${i}.dat`]=new Uint8Array(DOCUMENT_LIMITS.entryBytes);
    files["pad-3.dat"]=new Uint8Array(DOCUMENT_LIMITS.entryBytes-baseBytes+delta);
    const data=zip(files);
    if(delta>0)assert.throws(()=>preflightXlsx(data),e=>e.code==="DOC_LIMIT_EXCEEDED");
    else assert.equal(preflightXlsx(data).expandedBytes,DOCUMENT_LIMITS.expandedBytes+delta);
  }
});

test("DOC XLSX encrypted attributes, symlinks, deep XML and oversized merge are rejected before load", () => {
  for(const attr of ["encrypted","symlink"]) {
    const data=zip(minimal()), view=new DataView(data.buffer);
    for(let i=0;i+46<data.length;i++) {
      const magic=view.getUint32(i,true);
      if(attr==="encrypted" && magic===0x04034b50)view.setUint16(i+6,view.getUint16(i+6,true)|1,true);
      if(magic===0x02014b50) {
        if(attr==="encrypted")view.setUint16(i+8,view.getUint16(i+8,true)|1,true);
        else view.setUint32(i+38,0xa1ff0000,true);
      }
    }
    assert.throws(()=>preflightXlsx(data));
  }
  assert.throws(()=>preflightXlsx(zip(minimal("<x>".repeat(65)+"</x>".repeat(65)))),e=>e.code==="DOC_LIMIT_EXCEEDED");
  for(const count of [9999,10000,10001]) {
    const data=zip(minimal(`<worksheet xmlns="${ns}"><sheetData/><mergeCells><mergeCell ref="A1:A${count}"/></mergeCells></worksheet>`));
    if(count>10000)assert.throws(()=>preflightXlsx(data),e=>e.code==="DOC_LIMIT_EXCEEDED");else assert.equal(preflightXlsx(data).cells,count);
  }
});
