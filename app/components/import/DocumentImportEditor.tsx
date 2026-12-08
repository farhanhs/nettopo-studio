"use client";

import { useEffect, useRef, useState } from "react";
import { DocumentImportController } from "@/app/lib/document-import-controller";
import { DocumentReaderClient } from "@/app/lib/document-reader-client";
import { DOCUMENT_FIELDS, exportMappingProfile, suggestBindings } from "@/app/lib/document-mapping";
import { gateDocumentFiles } from "@/app/lib/document-import-gate";
import { DocumentImportError, safeDocumentError } from "@/app/lib/document-import-types";
import type { ConversionDecisions, ConversionDraft, ConversionIssue, DocumentDescriptor, EntityKind, MappingSelection, SourceEncoding } from "@/app/lib/document-import-types";
import { DeviceSchema } from "@/app/lib/topology-transfer";
import type { ImportPlan } from "@/app/lib/topology-transfer";
import { GOVERNANCE_FIELDS, RECORD_KINDS, LIFECYCLE_STATUSES } from "@/app/lib/equipment-governance";
const GOVERNANCE_LABELS: Record<string, string> = { recordKind: "治理分類", lifecycleStatus: "生命週期", assetNumber: "資產號", serialNumber: "序號", custodianName: "保管人", custodianUnit: "保管單位", purpose: "用途" };

export type DocumentImportBridge = {
  canApply: (plan: ImportPlan, acknowledged: boolean) => boolean;
  exclude: (id: string) => void;
};
type Props = {
  onInvalidate: () => void;
  onPrepared: (plan: ImportPlan, bridge: DocumentImportBridge) => void;
};

export function DocumentImportEditor({ onInvalidate, onPrepared }: Props) {
  const controller = useRef(new DocumentImportController());
  const reader = useRef<DocumentReaderClient | undefined>(undefined);
  const fileRef = useRef<File | undefined>(undefined);
  const [descriptor, setDescriptor] = useState<DocumentDescriptor>();
  const [selections, setSelections] = useState<MappingSelection[]>([]);
  const [encoding, setEncoding] = useState<SourceEncoding>("utf-8");
  const [decisions, setDecisionState] = useState<ConversionDecisions>({});
  const decisionsRef = useRef<ConversionDecisions>({});
  const [draft, setDraft] = useState<ConversionDraft>();
  const [activeRecord, setActiveRecord] = useState("");
  const [issue, setIssue] = useState<ConversionIssue>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const active = controller.current;
    return () => { active.cancel(); reader.current?.close(); };
  }, []);

  function setDecisions(value: ConversionDecisions) { decisionsRef.current = value; setDecisionState(value); }
  function invalidate() { controller.current.invalidate(); onInvalidate(); setIssue(undefined); }
  function cancel() {
    controller.current.cancel(); reader.current?.close(); reader.current = undefined;
    fileRef.current = undefined; setDescriptor(undefined); setDraft(undefined); setDecisions({}); setSelections([]); setIssue(undefined); setBusy(false); onInvalidate();
  }
  async function load(files: FileList | File[], nextEncoding = encoding, preserve?: MappingSelection[]) {
    reader.current?.close();
    const client = new DocumentReaderClient(); reader.current = client;
    const job = controller.current.begin("reading", () => client.close());
    onInvalidate(); setBusy(true); setIssue(undefined); setDraft(undefined);
    try {
      const list = [...files];
      if (gateDocumentFiles(list) !== "document") throw new DocumentImportError("DOC_FILE_UNSUPPORTED");
      fileRef.current = list[0];
      const result = await client.inspect(list[0], nextEncoding, job, preserve ? Object.fromEntries(preserve.map((selection) => [selection.sheetOrTableId, selection.headerRow])) : undefined);
      if (!controller.current.finish(job)) return;
      setDescriptor(result); setDecisions({});
      const first = result.sheets.find((sheet) => sheet.visibility === "visible" && sheet.rowCount > 0);
      setSelections(preserve ?? (first ? [{ sheetOrTableId: first.id, entityKind: "device", headerRow: first.candidateHeaderRows[0] ?? 1, firstDataRow: (first.candidateHeaderRows[0] ?? 1) + 1, bindings: suggestBindings(first.boundedPreview[0]?.cells.map((cell) => cell.text) ?? [], "device") }] : []));
    } catch (error) {
      if (controller.current.isCurrent(job)) { controller.current.fail(job); setIssue(safeDocumentError(error)); }
    } finally { if (reader.current === client) setBusy(false); }
  }
  function changeSelection(id: string, update: Partial<MappingSelection>) {
    invalidate();
    setSelections((current) => current.map((selection) => selection.sheetOrTableId === id ? { ...selection, ...update } : selection));
  }
  function changeDecision(next: ConversionDecisions) { invalidate(); setDecisions(next); }
  function exclude(id: string) {
    if (!draft) return;
    const links = draft.links.filter((link) => link.value.from === id || link.value.to === id).length;
    const credentials = draft.maskedCredentials.filter((credential) => credential.projectDeviceId === id).length;
    const devices = draft.devices.filter((device) => device.value.groupId === id).length;
    const governance = draft.devices.filter(device => device.draftId === id && device.governance).length;
    if (!window.confirm(`排除此記錄？同時排除 ${links} 條相依連線、${credentials} 筆遮罩憑證、${governance} 筆治理，並清除 ${devices} 個設備的群組參照。`)) return;
    changeDecision({ ...decisionsRef.current, excludedIds: [...(decisionsRef.current.excludedIds ?? []), id] });
  }
  async function convert() {
    const client = reader.current;
    if (!client) return;
    const job = controller.current.begin("resolving", () => client.close());
    onInvalidate(); setBusy(true); setIssue(undefined);
    try {
      const result = await client.convert(selections, decisionsRef.current, job);
      if (!controller.current.finish(job, result.plan)) return;
      setDraft(result.draft);
      setActiveRecord(result.draft.issues.find((item) => item.draftId)?.draftId ?? result.draft.devices[0]?.draftId ?? result.draft.links[0]?.draftId ?? result.draft.groups[0]?.draftId ?? "");
      // Bridge validity is tied to this exact plan and revision, not a disabled button.
      onPrepared(result.plan, {
        canApply: (plan, acknowledged) => { controller.current.acknowledge(acknowledged); return controller.current.canApply(plan, job.revision); },
        exclude: (id) => {
          const affected = result.draft.links.filter((link) => link.value.from === id || link.value.to === id).length;
          if (window.confirm(`排除此記錄及 ${affected} 條相依連線？`)) changeDecision({ ...decisionsRef.current, excludedIds: [...(decisionsRef.current.excludedIds ?? []), id] });
        },
      });
    } catch (error) {
      if (controller.current.isCurrent(job)) { controller.current.fail(job); setIssue(safeDocumentError(error)); }
    } finally { if (reader.current === client) setBusy(false); }
  }
  async function importProfile(file?: File) {
    const client = reader.current;
    if (!file || !client) return;
    const job = controller.current.begin("resolving", () => client.close());
    onInvalidate(); setBusy(true);
    try {
      if (file.size > 65536 || !file.name.toLowerCase().endsWith(".json")) throw new DocumentImportError("DOC_MAPPING_CONFLICT");
      const profile = await client.importProfile(await file.text(), job);
      if (!controller.current.finish(job)) return;
      setSelections(profile.selections); setDecisions({}); setDraft(undefined); setIssue(undefined);
    } catch (error) { if (controller.current.isCurrent(job)) { controller.current.fail(job); setIssue(safeDocumentError(error)); } }
    finally { if (reader.current === client) setBusy(false); }
  }
  function downloadProfile() {
    if (!draft) return;
    const url = URL.createObjectURL(new Blob([exportMappingProfile(draft.mapping)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = draft.mapping.version === 2 ? "document-mapping-eam-v2.json" : "document-mapping.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const records = draft ? [...draft.devices, ...draft.links, ...draft.groups] : [];
  const record = records.find((item) => item.draftId === activeRecord);
  const recordKind: EntityKind = draft?.links.some((item) => item.draftId === activeRecord) ? "link" : draft?.groups.some((item) => item.draftId === activeRecord) ? "group" : "device";
  const link = draft?.links.find((item) => item.draftId === activeRecord);

  return <section className="document-import-editor" aria-label="文件轉換">
    <div className="document-source-controls" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); if (event.dataTransfer.files.length) void load(event.dataTransfer.files); }}>
      <label>來源文件<input aria-label="來源文件" type="file" accept=".xlsx,.csv,.txt,.md" disabled={busy} onChange={(event) => { if (event.target.files?.length) void load(event.target.files); event.currentTarget.value = ""; }} /></label>
      <label>文字編碼<select value={encoding} disabled={busy || descriptor?.kind === "xlsx"} onChange={(event) => { const value = event.target.value as SourceEncoding; setEncoding(value); invalidate(); if (fileRef.current) void load([fileRef.current], value); }}><option value="utf-8">UTF-8</option><option value="big5">Big5 / CP950</option><option value="windows-1252">Windows-1252 (ANSI Western)</option></select></label>
      <button type="button" onClick={cancel}>取消文件</button>
    </div>
    {busy && <p role="status">正在處理文件…</p>}
    {issue && <p role="alert" className="document-import-error">{issue.safeMessage}</p>}
    {descriptor && <>
      <p>{descriptor.fileName}</p>
      <p>治理欄位僅按明確對照匯入，不產生歷史。保管人不是登入身分；禁止填入帳密、token 或真實連線秘密。</p>
      <fieldset disabled={busy} className="document-sheet-list"><legend>工作表與欄位對照</legend>
        {descriptor.sheets.map((sheet) => {
          const selection = selections.find((item) => item.sheetOrTableId === sheet.id);
          const header = sheet.boundedPreview.find((row) => row.row === selection?.headerRow);
          return <section key={sheet.id} className="document-sheet">
            <label className="check-row"><input type="checkbox" checked={Boolean(selection)} onChange={(event) => { invalidate(); setSelections((current) => event.target.checked ? [...current, { sheetOrTableId: sheet.id, entityKind: "device", headerRow: sheet.candidateHeaderRows[0] ?? 1, firstDataRow: (sheet.candidateHeaderRows[0] ?? 1) + 1, bindings: suggestBindings(sheet.boundedPreview[0]?.cells.map((cell) => cell.text) ?? [], "device") }] : current.filter((item) => item.sheetOrTableId !== sheet.id)); }} />{sheet.name} ({sheet.rowCount} 列){sheet.visibility !== "visible" ? " · 隱藏工作表" : ""}</label>
            {selection && <>
              <div className="document-source-controls">
                <label>資料種類<select value={selection.entityKind} onChange={(event) => { const kind = event.target.value as EntityKind; changeSelection(sheet.id, { entityKind: kind, bindings: suggestBindings(header?.cells.map((cell) => cell.text) ?? [], kind) }); }}><option value="device">設備</option><option value="link">連線</option><option value="group">群組</option></select></label>
                <label>標題列<input type="number" min={1} max={30000} value={selection.headerRow} onChange={(event) => changeSelection(sheet.id, { headerRow: Number(event.target.value), firstDataRow: Number(event.target.value) + 1, bindings: [] })} /></label>
                <button type="button" onClick={() => fileRef.current && void load([fileRef.current], encoding, selections)}>更新來源預覽</button>
                <label className="check-row"><input type="checkbox" checked={Boolean(selection.includeHiddenRows)} onChange={(event) => changeSelection(sheet.id, { includeHiddenRows: event.target.checked })} />包含隱藏資料</label>
              </div>
              <div className="document-mapping-grid">{DOCUMENT_FIELDS[selection.entityKind].map((field) => <label key={field}>{field}<select aria-label={`${sheet.id} ${field}`} value={selection.bindings.find((binding) => binding.target === field)?.sourceColumn ?? ""} onChange={(event) => changeSelection(sheet.id, { bindings: [...selection.bindings.filter((binding) => binding.target !== field), ...(event.target.value ? [{ target: field, sourceColumn: Number(event.target.value), transform: "preserve" as const }] : [])] })}><option value="">未對照</option>{header?.cells.map((cell, index) => <option key={index} value={index + 1} disabled={cell.kind === "redacted" || (cell.hidden && !selection.includeHiddenRows)}>{index + 1}: {cell.text || "空白"}</option>)}</select></label>)}</div>
              <div className="document-table-scroll"><table><caption>來源預覽</caption><tbody>{sheet.boundedPreview.slice(0, 8).map((row) => <tr key={row.row}><th scope="row">{row.row}{row.hidden ? " 隱藏" : ""}</th>{row.cells.map((cell, index) => <td key={index}>{cell.hidden && !selection.includeHiddenRows || row.hidden && !selection.includeHiddenRows ? "隱藏" : cell.text}{cell.kind === "number" && <small> (數值)</small>}</td>)}</tr>)}</tbody></table></div>
            </>}
          </section>;
        })}
      </fieldset>
      <div className="document-source-controls"><button type="button" disabled={busy || !selections.length} onClick={() => void convert()}>產生預覽</button><label>匯入欄位設定<input type="file" accept=".json" disabled={busy} onChange={(event) => { void importProfile(event.target.files?.[0]); event.currentTarget.value = ""; }} /></label><button type="button" disabled={!draft || busy} onClick={downloadProfile}>下載欄位設定</button></div>
    </>}
    {draft && <fieldset disabled={busy} className="document-corrections"><legend>記錄修正</legend>
      <label>記錄<select value={activeRecord} onChange={(event) => setActiveRecord(event.target.value)}><option value="">選擇記錄</option>{records.map((item) => <option key={item.draftId} value={item.draftId}>{item.source.sheetName} / {item.source.row} / {"name" in item.value ? item.value.name : "連線"}</option>)}</select></label>
      {record && <><div className="document-mapping-grid">{DOCUMENT_FIELDS[recordKind].filter((field) => !["from", "to"].includes(field)
        && (!(GOVERNANCE_FIELDS as readonly string[]).includes(field) || selections.find(selection => selection.sheetOrTableId === record.source.tableId)?.bindings.some(binding => binding.target === field))).map((field) => {
        const governance = draft.devices.find(device => device.draftId === record.draftId)?.governance;
        const original = field === "id" ? record.sourceId : (GOVERNANCE_FIELDS as readonly string[]).includes(field) ? governance?.[field as keyof typeof governance] : (record.value as Record<string, unknown>)[field];
        const value = decisions.corrections?.[record.draftId]?.[field] ?? String(original ?? "");
        const change = (text: string) => changeDecision({ ...decisions, corrections: { ...decisions.corrections, [record.draftId]: { ...decisions.corrections?.[record.draftId], [field]: text } } });
        return <label key={field}>{GOVERNANCE_LABELS[field] ?? field}{field === "recordKind" || field === "lifecycleStatus" ? <select value={value} onChange={event => change(event.target.value)}><option value="">未指定</option>{(field === "recordKind" ? RECORD_KINDS : LIFECYCLE_STATUSES).map(item => <option key={item}>{item}</option>)}</select> : field === "type" ? <select value={value} onChange={(event) => change(event.target.value)}><option value="">待確認</option>{DeviceSchema.shape.type.options.map((type) => <option key={type}>{type}</option>)}</select> : field === "kind" ? <select value={value} onChange={(event) => change(event.target.value)}><option value="">待確認</option>{(recordKind === "group" ? ["site", "domain", "vlan"] : ["wired", "wireless"]).map((kind) => <option key={kind}>{kind}</option>)}</select> : <input value={value} maxLength={2000} onChange={(event) => change(event.target.value)} />}</label>;
      })}</div>
      {link && <div className="document-mapping-grid">{(["from", "to"] as const).map((side) => <label key={side}>{side === "from" ? "來源端點" : "目標端點"}<select value={decisions.endpoints?.[link.draftId]?.[side] ?? ""} onChange={(event) => changeDecision({ ...decisions, endpoints: { ...decisions.endpoints, [link.draftId]: { ...decisions.endpoints?.[link.draftId], [side]: event.target.value || undefined } } })}><option value="">待確認：{side === "from" ? link.fromRef : link.toRef}</option>{draft.devices.map((device) => <option key={device.draftId} value={device.draftId}>{device.value.name} / {device.scope.site ?? "未指定區域"} / {device.source.row}</option>)}</select></label>)}</div>}
      <button type="button" onClick={() => exclude(record.draftId)}>排除此記錄</button></>}
      {draft.lossReport.length > 0 && <details><summary>未納入欄位 ({draft.lossReport.length})</summary><ul>{draft.lossReport.map((loss, index) => <li key={index}>{loss.source.sheetName} / {loss.source.column}：{loss.sourceHeader} · {loss.reason}</li>)}</ul></details>}
    </fieldset>}
  </section>;
}
