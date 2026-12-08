import { Unzip, UnzipInflate } from "fflate";
import { SaxesParser } from "saxes";
import { DOCUMENT_LIMITS, DocumentImportError } from "./document-import-types.ts";

type ZipEntry = { name: string; size: number; originalSize: number; method: number; offset: number };
const fail = (): never => { throw new DocumentImportError("DOC_XLSX_INVALID"); };
const active = () => { throw new DocumentImportError("DOC_XLSX_ACTIVE_CONTENT"); };
const limit = () => { throw new DocumentImportError("DOC_LIMIT_EXCEEDED"); };

export function canonicalXlsxEntry(name: string) {
  const normalized = name.normalize("NFKC");
  if (!normalized || normalized.length > 512 || /[\\:\u0000-\u001f]/.test(normalized) || normalized.startsWith("/")
    || normalized.split("/").some((part) => part === "." || part === "..")) fail();
  return normalized.toLowerCase();
}

// fflate owns inflation. This bounded metadata ledger rejects attributes and split-view
// archives that its streaming API intentionally does not expose.
function zipLedger(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  if (bytes.length < 22 || u32(0) !== 0x04034b50) fail();
  let end = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (u32(offset) === 0x06054b50 && offset + 22 + u16(offset + 20) === bytes.length) { end = offset; break; }
  }
  if (end < 0 || u16(end + 4) || u16(end + 6) || u16(end + 8) !== u16(end + 10)) fail();
  const count = u16(end + 10), size = u32(end + 12), start = u32(end + 16);
  if (count > DOCUMENT_LIMITS.entries) limit();
  if (start + size !== end || !count) fail();
  const entries = new Map<string, ZipEntry>();
  const ranges: Array<[number, number]> = [];
  let offset = start;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || u32(offset) !== 0x02014b50) fail();
    const flags = u16(offset + 8), method = u16(offset + 10), compressed = u32(offset + 20), original = u32(offset + 24);
    const nameLength = u16(offset + 28), extraLength = u16(offset + 30), commentLength = u16(offset + 32), local = u32(offset + 42);
    if (flags & 0x41) throw new DocumentImportError("DOC_XLSX_ENCRYPTED");
    if (u16(offset + 34) || ![0, 8].includes(method) || compressed === 0xffffffff || original === 0xffffffff || local === 0xffffffff) fail();
    if (offset + 46 + nameLength + extraLength + commentLength > end || local + 30 > start) fail();
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    const key = canonicalXlsxEntry(name);
    const unixType = (u32(offset + 38) >>> 16) & 0xf000;
    if (unixType && unixType !== 0x8000 && unixType !== 0x4000) fail();
    if (u32(offset + 38) & 0x400) fail();
    if (entries.has(key) || u32(local) !== 0x04034b50 || u16(local + 6) !== flags || u16(local + 8) !== method) fail();
    const localNameLength = u16(local + 26), localExtraLength = u16(local + 28);
    const dataStart = local + 30 + localNameLength + localExtraLength;
    if (dataStart + compressed > start || decoder.decode(bytes.subarray(local + 30, local + 30 + localNameLength)) !== name) fail();
    if (!(flags & 8) && (u32(local + 18) !== compressed || u32(local + 22) !== original)) fail();
    ranges.push([local, dataStart + compressed]);
    entries.set(key, { name, size: compressed, originalSize: original, method, offset: local });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  if (offset !== end) fail();
  ranges.sort((a, b) => a[0] - b[0]);
  if (ranges[0][0] !== 0 || ranges.some((range, index) => index > 0 && range[0] < ranges[index - 1][1])) fail();
  if (!["[content_types].xml", "xl/workbook.xml", "_rels/.rels", "xl/_rels/workbook.xml.rels"].every((name) => entries.has(name))) fail();
  return entries;
}

function coordinate(value: string) {
  const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(value);
  if (!match) return fail();
  let column = 0;
  for (const char of match[1]) column = column * 26 + char.charCodeAt(0) - 64;
  const row = Number(match[2]);
  if (column > DOCUMENT_LIMITS.columns || row > DOCUMENT_LIMITS.rows) limit();
  return { column, row };
}

export function preflightXlsx(bytes: Uint8Array, now: () => number = () => performance.now()) {
  const started = now();
  const checkTime = () => { if (now() - started >= DOCUMENT_LIMITS.readMs) limit(); };
  if (bytes.length > DOCUMENT_LIMITS.fileBytes) limit();
  let ledger: Map<string, ZipEntry>;
  try { ledger = zipLedger(bytes); }
  catch (error) { if (error instanceof DocumentImportError) throw error; return fail(); }
  let expandedBytes = 0, rows = 0, cells = 0, completed = 0;
  const seen = new Set<string>();
  const unzip = new Unzip((file) => {
    checkTime();
    const key = canonicalXlsxEntry(file.name);
    const expected = ledger.get(key);
    if (!expected || expected.name !== file.name || expected.method !== file.compression || seen.has(key)) fail();
    const expectedSize = expected!.originalSize;
    seen.add(key);
    if (/(?:^|\/)(?:vbaproject|activex|embeddings|externallinks)(?:[/.]|$)/.test(key) || /\.(?:bin|vba)$/.test(key)) active();
    let entryBytes = 0, nesting = 0, pending = 0;
    const xml = key.endsWith(".xml") || key.endsWith(".rels");
    const worksheet = /^xl\/worksheets\/[^/]+\.xml$/.test(key);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const parser = xml ? new SaxesParser({ xmlns: true }) : undefined;
    const ranges: Array<{ from: ReturnType<typeof coordinate>; to: ReturnType<typeof coordinate> }> = [];
    const relationshipIds = new Set<string>();
    let tail = "";
    if (parser) {
      parser.on("error", (error) => { if (/entity/i.test(error.message)) active(); fail(); });
      parser.on("doctype", active);
      parser.on("opentag", (tag) => {
        checkTime(); pending = 0; nesting++;
        if (nesting > 64 || tag.name.length > 256 || Object.keys(tag.attributes).length > 128) limit();
        const attrs: Record<string, string> = Object.create(null);
        for (const attribute of Object.values(tag.attributes)) {
          if (attribute.value.length > DOCUMENT_LIMITS.cellText) limit();
          attrs[attribute.local] = attribute.value;
        }
        if (tag.local === "Relationship") {
          if (attrs.TargetMode?.toLowerCase() === "external" || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(attrs.Target ?? "")) active();
          if (!attrs.Id || !attrs.Target || !attrs.Type || /(?:externalLink|oleObject|vbaProject|activeX|attachedTemplate)/i.test(attrs.Type)) active();
          if (["__proto__", "constructor", "prototype"].includes(attrs.Id) || relationshipIds.has(attrs.Id)) fail();
          relationshipIds.add(attrs.Id);
          let target: string;
          try { target = decodeURIComponent(attrs.Target.split("#")[0]); } catch { return fail(); }
          if (/[\\\u0000-\u001f]/.test(target)) fail();
          const base = key === "_rels/.rels" ? [] : key.split("/").slice(0, -2);
          const resolved = target.startsWith("/") ? [] : [...base];
          for (const part of target.split("/")) {
            if (!part || part === ".") continue;
            if (part === "..") { if (!resolved.length) fail(); resolved.pop(); }
            else resolved.push(part);
          }
          if (!ledger.has(canonicalXlsxEntry(resolved.join("/")))) fail();
        }
        if (["ddeLink", "oleLink", "externalBook", "oleObject", "controls"].includes(tag.local)) active();
        if (tag.local === "Override" && /macroEnabled|vbaProject|activeX|oleObject/i.test(attrs.ContentType ?? "")) active();
        if (worksheet && tag.local === "row") {
          rows++;
          if (rows > DOCUMENT_LIMITS.rows) limit();
          if (attrs.r && (!/^[1-9]\d*$/.test(attrs.r) || Number(attrs.r) > DOCUMENT_LIMITS.rows)) limit();
        }
        if (worksheet && tag.local === "c") { cells++; coordinate(attrs.r ?? ""); if (cells > DOCUMENT_LIMITS.cells) limit(); }
        if (worksheet && tag.local === "col" && (!/^\d+$/.test(attrs.max ?? "") || Number(attrs.max) > DOCUMENT_LIMITS.columns)) limit();
        if (worksheet && tag.local === "mergeCell") {
          const parts = (attrs.ref ?? "").split(":");
          if (parts.length !== 2) fail();
          const from = coordinate(parts[0]), to = coordinate(parts[1]);
          if (from.row > to.row || from.column > to.column) fail();
          const area = (to.row - from.row + 1) * (to.column - from.column + 1);
          if (area > 10000 || cells + area > DOCUMENT_LIMITS.cells) limit();
          if (ranges.some((range) => from.row <= range.to.row && to.row >= range.from.row && from.column <= range.to.column && to.column >= range.from.column)) fail();
          ranges.push({ from, to }); cells += area;
        }
      });
      parser.on("closetag", () => { checkTime(); pending = 0; nesting--; });
      parser.on("text", (text) => { checkTime(); pending = 0; if (text.length > DOCUMENT_LIMITS.cellText) limit(); });
      parser.on("cdata", (text) => { pending = 0; if (text.length > DOCUMENT_LIMITS.cellText) limit(); });
      parser.on("comment", () => { pending = 0; });
    }
    file.ondata = (error, data, final) => {
      if (error instanceof DocumentImportError) throw error;
      if (error) fail();
      checkTime(); entryBytes += data.byteLength; expandedBytes += data.byteLength;
      if (entryBytes > DOCUMENT_LIMITS.entryBytes || expandedBytes > DOCUMENT_LIMITS.expandedBytes) { file.terminate(); limit(); }
      if (parser) {
        for (let index = 0; index < data.length; index += 512) {
          const text = decoder.decode(data.subarray(index, index + 512), { stream: true });
          const scan = tail + text;
          if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(scan)) active();
          tail = scan.slice(-32);
          pending += text.length;
          if (pending > 16384) limit();
          parser.write(text);
        }
      }
      if (final) {
        if (entryBytes !== expectedSize) fail();
        if (parser) parser.write(decoder.decode()).close();
        completed++;
      }
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  try {
    for (let offset = 0; offset < bytes.length; offset += 1024) unzip.push(bytes.subarray(offset, offset + 1024), offset + 1024 >= bytes.length);
    if (completed !== ledger.size || seen.size !== ledger.size) fail();
    checkTime();
    return { entries: completed, expandedBytes, rows, cells };
  } catch (error) { if (error instanceof DocumentImportError) throw error; return fail(); }
}
