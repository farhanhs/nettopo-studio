"use client";

import { useEffect, useRef, useState } from "react";
import { defaultRecord, GOVERNANCE_FIELDS, LIFECYCLE_STATUSES, RECORD_KINDS, preview, projectSnapshot, type GovernanceIntent, type GovernanceOperation, type GovernanceResult } from "../lib/equipment-governance";
import type { Project } from "../lib/topology-types";

export const LIFECYCLE_LABELS = { unknown: "未知", inUse: "使用中", spare: "備用", maintenance: "維修", retired: "退役" };
const kindLabels = { unspecified: "未分類", individual: "單台個體", aggregate: "數量集合", nonPhysical: "非實體" };
const labels = { recordKind: "記錄分類", lifecycleStatus: "生命週期", assetNumber: "資產編號", serialNumber: "序號", custodianName: "保管人", custodianUnit: "保管單位", purpose: "用途" };
const errorText = (code: string) => ({
  EAM_REASON_REQUIRED: "狀態變更必須填寫理由。", EAM_QUANTITY_KIND: "分類與數量不相容，請一起修正。", EAM_IDENTITY_KIND: "只有單台個體可填寫資產編號或序號。",
  EAM_INPUT_INVALID: "欄位格式不符、超過長度或含禁止內容。", EAM_STALE_PREVIEW: "資料已變更，請重新載入並預覽。", EAM_READ_ONLY: "目前不允許本機治理寫入。",
  EAM_EVENT_LIMIT: "異動紀錄已達上限，這次變更未保存。", EAM_SIZE_LIMIT: "治理資料超過容量，這次變更未保存。", EAM_BACKUP_LIMIT: "完整備份將超過匯入上限，這次變更未保存。",
  EAM_SAVE_FAILED: "本機儲存失敗，原資料已保留，可重試同一次確認。",
}[code] || "變更未保存，請檢查內容或重新預覽。");

type Props = {
  project: Project; deviceId: string; topologyId: string; canEdit: boolean;
  onCommit: (topologyId: string, intent: GovernanceIntent, operation: GovernanceOperation) => Promise<GovernanceResult>;
  registerGuard: (guard: () => boolean) => () => void;
};

export function EquipmentGovernanceInspector({ project, deviceId, topologyId, canEdit, onCommit, registerGuard }: Props) {
  const form = useRef<HTMLFormElement>(null);
  const focusAfterSave = useRef(false);
  const snapshot = projectSnapshot(project);
  const initial = (source: Project) => ({ ...source.governance?.records.find(record => record.deviceId === deviceId) ?? defaultRecord(deviceId) });
  const [draft, setDraft] = useState(() => initial(project));
  const [quantity, setQuantity] = useState(String(project.devices.find(device => device.id === deviceId)?.quantity ?? 1));
  const [base, setBase] = useState(snapshot);
  const [actor, setActor] = useState("");
  const [reason, setReason] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [page, setPage] = useState(0);
  const [plan, setPlan] = useState<{ intent: GovernanceIntent; operation: GovernanceOperation; next: Project; warning: boolean }>();
  const stale = base !== snapshot;
  useEffect(() => {
    if (busy || !focusAfterSave.current) return;
    focusAfterSave.current = false;
    // Wait for the committed fieldset to be enabled before restoring keyboard focus.
    if (canEdit) form.current?.querySelector<HTMLElement>("[data-eam-field=recordKind]")?.focus();
  }, [busy, canEdit]);
  useEffect(() => registerGuard(() => {
    if (busy) return false;
    if (!dirty) return true;
    if (!window.confirm("捨棄尚未保存的設備治理草稿？")) return false;
    setDraft({ ...project.governance?.records.find(record => record.deviceId === deviceId) ?? defaultRecord(deviceId) });
    setQuantity(String(project.devices.find(device => device.id === deviceId)?.quantity ?? 1));
    setBase(snapshot); setActor(""); setReason(""); setDirty(false); setPlan(undefined); setMessage("");
    return true;
  }), [busy, dirty, registerGuard, project, deviceId, snapshot]);
  const events = project.governance?.events.filter(event => event.deviceId === deviceId).toReversed() ?? [];
  const currentPage = Math.min(page, Math.max(0, Math.ceil(events.length / 20) - 1));
  function reset(source = project) {
    setDraft(initial(source)); setQuantity(String(source.devices.find(device => device.id === deviceId)?.quantity ?? 1));
    setBase(projectSnapshot(source)); setActor(""); setReason(""); setDirty(false); setPlan(undefined); setMessage("");
  }
  function changed() { setDirty(true); setPlan(undefined); setMessage(""); }
  function prepare() {
    if (!canEdit || stale) { setMessage(errorText(stale ? "EAM_STALE_PREVIEW" : "EAM_READ_ONLY")); return; }
    const { deviceId: _deviceId, ...record } = draft; void _deviceId;
    const intent = { deviceId, record, quantity: /^\d+$/.test(quantity) ? Number(quantity) : NaN, actorLabel: actor, reason };
    const result = preview(project, intent);
    if (!result.ok) {
      setMessage(errorText(result.issues[0].code));
      form.current?.querySelector<HTMLElement>(`[data-eam-field="${result.issues[0].field ?? "recordKind"}"]`)?.focus();
      return;
    }
    if (result.outcome === "noop") { setMessage("沒有變更，不新增紀錄。"); return; }
    setPlan({ intent, operation: { eventId: crypto.randomUUID(), at: new Date().toISOString(), expectedSnapshot: snapshot }, next: result.project, warning: result.issues.length > 0 });
  }
  async function confirm() {
    if (!plan || busy || !canEdit) return;
    setBusy(true);
    try {
      const result = await onCommit(topologyId, plan.intent, plan.operation);
      if (!result.ok) { setMessage(errorText(result.issues[0].code)); return; }
      reset(result.project); setMessage(result.outcome === "noop" ? "沒有變更。" : "已保存（本機紀錄，未認證）。");
      focusAfterSave.current = true;
    } finally { setBusy(false); }
  }
  return <details className="equipment-governance">
    <summary>設備治理<span className="eam-mobile-close">收合</span></summary>
    <p className="eam-notice">本機填寫，未認證。禁止填入帳密、token 或連線憑證。</p>
    {(project.devices.find(device => device.id === deviceId)?.quantity ?? 1) > 1 && draft.recordKind === "unspecified" && <p>數量集合（未分類）</p>}
    <form ref={form} onSubmit={event => { event.preventDefault(); prepare(); }}>
      <fieldset disabled={!canEdit || busy}>
        <label>記錄分類<select data-eam-field="recordKind" value={draft.recordKind} onChange={event => { changed(); setDraft({ ...draft, recordKind: event.target.value as typeof draft.recordKind }); }}>{RECORD_KINDS.map(kind => <option key={kind} value={kind}>{kindLabels[kind]}</option>)}</select></label>
        <label>治理設備數量<input data-eam-field="quantity" inputMode="numeric" value={quantity} onChange={event => { changed(); setQuantity(event.target.value); }} /></label>
        {(["assetNumber", "serialNumber", "custodianName", "custodianUnit", "purpose"] as const).map(field => <label key={field}>{labels[field]}<input data-eam-field={field} value={draft[field] ?? ""} onChange={event => { changed(); setDraft({ ...draft, [field]: event.target.value }); }} /></label>)}
        <label>生命週期<select data-eam-field="lifecycleStatus" value={draft.lifecycleStatus} onChange={event => { changed(); setDraft({ ...draft, lifecycleStatus: event.target.value as typeof draft.lifecycleStatus }); }}>{LIFECYCLE_STATUSES.map(status => <option key={status} value={status}>{LIFECYCLE_LABELS[status]}</option>)}</select></label>
        <label>填寫者（本機聲明）<input data-eam-field="actorLabel" value={actor} onChange={event => { changed(); setActor(event.target.value); }} /></label>
        <label>變更理由<input data-eam-field="reason" value={reason} onChange={event => { changed(); setReason(event.target.value); }} /></label>
      </fieldset>
      {stale && <p role="alert">已保存資料已變更，舊草稿不能直接套用。</p>}
      {canEdit && <div className="eam-actions"><button type="button" disabled={busy} onClick={() => { if (!dirty || window.confirm("捨棄草稿並重新載入？")) reset(); }}>重新載入</button><button type="submit" disabled={busy || stale}>預覽變更</button></div>}
    </form>
    {plan && <section className="eam-preview" aria-label="治理變更預覽">
      <h3>變更預覽</h3>
      <dl>{GOVERNANCE_FIELDS.flatMap(field => {
        const before = initial(project)[field] ?? null, after = plan.next.governance?.records.find(record => record.deviceId === deviceId)?.[field] ?? null;
        return before === after ? [] : [<div key={field}><dt>{labels[field]}</dt><dd>{before ?? "未填寫"} → {after ?? "未填寫"}</dd></div>];
      })}</dl>
      {plan.intent.quantity !== (project.devices.find(device => device.id === deviceId)?.quantity ?? 1) && <p>數量：{project.devices.find(device => device.id === deviceId)?.quantity ?? 1} → {plan.intent.quantity}</p>}
      {plan.warning && <p role="status">此拓樸有重複資產編號或序號，不會合併設備。</p>}
      <div className="eam-actions"><button type="button" disabled={busy} onClick={() => setPlan(undefined)}>取消變更</button><button type="button" disabled={busy || !canEdit} onClick={() => void confirm()}>{busy ? "儲存中" : "確認保存治理"}</button></div>
    </section>}
    {message && <p role="status">{message}</p>}
    <section aria-label="治理異動紀錄"><h3>最近異動（{events.length}）</h3>
      {events.slice(currentPage * 20, (currentPage + 1) * 20).map(event => <article key={event.eventId} className="eam-event">
        <time>{event.at}</time><p>{event.actorLabel || "未填寫（本機紀錄）"} · 本機填寫，未認證</p>
        {event.reason && <p>{event.reason}</p>}
        <dl>{event.changes.map(change => <div key={change.field}><dt>{labels[change.field]}</dt><dd>{change.before ?? "未填寫"} → {change.after ?? "未填寫"}</dd></div>)}</dl>
      </article>)}
      {events.length > 20 && <div className="eam-actions"><button aria-label="上一頁異動" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>上一頁</button><span>{currentPage + 1} / {Math.ceil(events.length / 20)}</span><button aria-label="下一頁異動" disabled={(currentPage + 1) * 20 >= events.length} onClick={() => setPage(currentPage + 1)}>下一頁</button></div>}
    </section>
  </details>;
}
