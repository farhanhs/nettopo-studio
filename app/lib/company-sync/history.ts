import { defaultRecord, GOVERNANCE_FIELDS } from "../equipment-governance.ts";
import type { Project } from "../topology-types.ts";
import type { Stored } from "./contract.ts";
import { canonical, check } from "./validation.ts";
import type { Removal } from "./validation.ts";

export function removalPreview(from: Project, to: Project, editSeq: number, baseV?: Stored["baseV"]): Removal | undefined {
  const keep = new Set(to.devices.map(d => d.id));
  const gone = new Set(from.devices.map(d => d.id).filter(id => !keep.has(id)));
  if (!gone.size) return;
  return {
    editSeq, ...(baseV && { baseV }), deviceIds: [...gone].sort(),
    links: from.links.filter(l => gone.has(l.from) || gone.has(l.to)).length,
    records: from.governance?.records.filter(r => gone.has(r.deviceId)).length ?? 0,
    events: from.governance?.events.filter(e => gone.has(e.deviceId)).length ?? 0,
  };
}

// Only source records on newly introduced devices may lack a reconstructable
// history. Every retained device starts from its exact prior current values.
export function transition(item: Stored, next: Project, confirmation?: Removal) {
  const draft = item.draft;
  const removal = removalPreview(draft, next, item.editSeq, item.baseV);
  check(canonical(removal) === canonical(confirmation));
  const gone = new Set(removal?.deviceIds);
  const retired = new Set(item.removedDevices);
  const retiredEvents = new Set(item.removedEvents);
  check(next.devices.every(d => !retired.has(d.id)));
  const source = new Set(draft.devices.map(d => d.id));
  const records = new Map(next.governance?.records.map(r => [r.deviceId, r]));
  const oldRecords = new Map(draft.governance?.records.map(r => [r.deviceId, r]));
  for (const id of oldRecords.keys()) check(gone.has(id) || records.has(id));
  if (draft.governance && !next.governance) check(oldRecords.size > 0 && removal?.records === oldRecords.size);

  const history = draft.governance?.events ?? [];
  const prefix = history.filter(e => !gone.has(e.deviceId));
  const events = next.governance?.events ?? [];
  check(canonical(prefix) === canonical(events.slice(0, prefix.length)));
  const used = new Set(history.map(e => e.eventId));
  const replay = new Map([...records.keys()].filter(id => source.has(id)).map(id =>
    [id, { ...(oldRecords.get(id) ?? defaultRecord(id)) } as Record<string, unknown>]));
  for (const event of events.slice(prefix.length)) {
    check(!used.has(event.eventId) && !retiredEvents.has(event.eventId));
    const values = replay.get(event.deviceId);
    if (!values) continue;
    for (const change of event.changes) {
      check((values[change.field] ?? null) === change.before);
      values[change.field] = change.after;
    }
  }
  for (const [id, values] of replay) {
    const record = records.get(id)!;
    for (const field of GOVERNANCE_FIELDS) check((values[field] ?? null) === (record[field] ?? null));
  }
  return { removal, removedEvents: history.filter(e => gone.has(e.deviceId)).map(e => e.eventId) };
}
