import { DeviceSchema, GroupSchema, LinkSchema, prepareDraftImport } from "./topology-transfer.ts";
import { conversionIssue, DOCUMENT_LIMITS, DocumentImportError } from "./document-import-types.ts";
import type { ConversionDecisions, ConversionDraft, DraftDevice, MappingProfile, RedactedReadResult, SourceRef } from "./document-import-types.ts";
import { DOCUMENT_FIELDS, validateMappingForSource } from "./document-mapping.ts";
import { resolveDocumentEndpoints } from "./document-endpoint-resolver.ts";
import { redactDocumentText } from "./document-redaction.ts";
import { MASKED_SECRET } from "./credential-masking.ts";
import { GOVERNANCE_FIELDS, GovernanceRecordSchema, validate as validateGovernance } from "./equipment-governance.ts";

const TYPE_ALIASES: Record<string, string> = { 路由器: "router", 數據機: "modem", 防火牆: "firewall", 交換器: "switch", 伺服器: "server", 印表機: "printer", 攝影機: "camera", 監視器: "camera", ap: "access-point", 電腦: "client" };
const normalize = (text?: string) => text?.normalize("NFC").trim() ?? "";
export async function convertDocument(input: RedactedReadResult, rawMapping: MappingProfile, decisions: ConversionDecisions = {}, revision = 0): Promise<ConversionDraft> {
  const started = performance.now();
  const mapping = await validateMappingForSource(input, rawMapping);
  const draft: ConversionDraft = { revision, sourceIds: [input.fileId], mapping, devices: [], links: [], groups: [], maskedCredentials: [], issues: [], exclusions: [], lossReport: [] };
  const excluded = new Set(decisions.excludedIds ?? []);
  for (const selection of mapping.selections) {
    const table = input.tables.find((table) => table.id === selection.sheetOrTableId)!;
    const header = table.rows.find((row) => row.row === selection.headerRow)!;
    for (const [recordIndex, row] of table.rows.entries()) {
      if (performance.now() - started >= DOCUMENT_LIMITS.convertMs) throw new DocumentImportError("DOC_LIMIT_EXCEEDED");
      if (row.row < selection.firstDataRow || (row.hidden && !selection.includeHiddenRows) || row.cells.every((cell) => !cell.text)) continue;
      const draftId = `doc:${input.fileId}:${table.id}:${selection.entityKind}:${row.row}`;
      const source: SourceRef = { fileId: input.fileId, fileName: input.fileName, tableId: table.id, sheetName: table.name, row: row.row, line: input.kind === "xlsx" ? undefined : row.row, recordIndex };
      const fields: Record<string, string> = Object.create(null);
      const governanceTargets = new Set(selection.entityKind === "device" ? selection.bindings.filter(binding => (GOVERNANCE_FIELDS as readonly string[]).includes(binding.target)).map(binding => binding.target) : []);
      for (const binding of selection.bindings) {
        const cell = row.cells[binding.sourceColumn - 1];
        const correction = decisions.corrections?.[draftId]?.[binding.target];
        const corrected = typeof correction === "string";
        if (cell?.hidden && !selection.includeHiddenRows && !corrected) continue;
        const isGovernance = governanceTargets.has(binding.target);
        if (cell?.kind === "redacted" && !corrected) { draft.issues.push(conversionIssue("DOC_SECRET_REDACTED", isGovernance ? "blocking" : "warning", { ...source, column: binding.sourceColumn }, draftId)); continue; }
        if (isGovernance && !corrected && (cell?.issue || cell?.kind === "number" && ["assetNumber", "serialNumber"].includes(binding.target))) {
          draft.issues.push(conversionIssue("DOC_NUMBER_FORMAT_UNSUPPORTED", "blocking", { ...source, column: binding.sourceColumn }, draftId)); continue;
        }
        fields[binding.target] = redactDocumentText(corrected ? correction : cell?.text ?? "");
        if (isGovernance && (fields[binding.target] === MASKED_SECRET || fields[binding.target] !== (corrected ? correction : cell?.text ?? ""))) {
          delete fields[binding.target];
          draft.issues.push(conversionIssue("DOC_SECRET_REDACTED", "blocking", { ...source, column: binding.sourceColumn }, draftId)); continue;
        }
        if (binding.transform !== "preserve") fields[binding.target] = fields[binding.target].trim();
        if (!corrected && cell?.issue) draft.issues.push(conversionIssue(cell.issue, cell.issue === "DOC_CELL_ERROR" ? "warning" : "blocking", { ...source, column: binding.sourceColumn }, draftId));
        if (!corrected && cell?.formula) draft.issues.push(conversionIssue(cell.formula === "cached" ? "DOC_FORMULA_CACHED" : "DOC_FORMULA_NO_RESULT", "warning", { ...source, column: binding.sourceColumn }, draftId));
      }
      for (const target of DOCUMENT_FIELDS[selection.entityKind]) {
        if ((GOVERNANCE_FIELDS as readonly string[]).includes(target)) continue;
        const correction = decisions.corrections?.[draftId]?.[target];
        if (typeof correction === "string") fields[target] = redactDocumentText(correction);
      }
      for (const [index, cell] of header.cells.entries()) {
        if (cell.text && cell.kind !== "redacted" && !selection.bindings.some((binding) => binding.sourceColumn === index + 1)) {
          if (!draft.lossReport.some((loss) => loss.source.tableId === table.id && loss.source.column === index + 1)) draft.lossReport.push({ source: { ...source, row: header.row, column: index + 1 }, sourceHeader: cell.text, reason: "未對應至拓樸欄位" });
        }
      }
      const scope = { site: normalize(fields.site) || undefined, group: normalize(fields.groupId) || undefined };
      if (selection.entityKind === "device") {
        const rawType = normalize(fields.type).toLowerCase();
        const parsedType = DeviceSchema.shape.type.safeParse(TYPE_ALIASES[rawType] ?? rawType);
        if (!parsedType.success) draft.issues.push(conversionIssue("DOC_DEVICE_TYPE_UNKNOWN", "blocking", source, draftId));
        const device: DraftDevice = { draftId, source, sourceId: normalize(fields.id) || undefined, scope, value: {
          id: draftId, name: normalize(fields.name), type: parsedType.success ? parsedType.data : undefined,
          x: (draft.devices.length % 5) * 260, y: Math.floor(draft.devices.length / 5) * 160,
          ip: normalize(fields.ip) || undefined, mac: normalize(fields.mac) || undefined, model: normalize(fields.model) || undefined,
          location: normalize(fields.location) || undefined, url: normalize(fields.url) || undefined,
          quantity: fields.quantity ? (/^\d+$/.test(fields.quantity) ? Number(fields.quantity) : NaN) : undefined,
          groupId: scope.group,
        } };
        if (governanceTargets.size) {
          const parsed = GovernanceRecordSchema.safeParse({ deviceId: draftId, ...Object.fromEntries([...governanceTargets].filter(field => fields[field]?.trim()).map(field => [field, fields[field]])) });
          const valid = parsed.success && validateGovernance({ devices: [{ id: draftId, name: device.value.name, type: "client", x: 0, y: 0, quantity: device.value.quantity }], links: [], groups: [], governance: { governanceVersion: 1, records: [parsed.data], events: [] } });
          if (valid && valid.ok && parsed.success) device.governance = parsed.data;
          else {
            const field = !parsed.success ? parsed.error.issues[0]?.path[0] : undefined;
            draft.issues.push(conversionIssue("DOC_GOVERNANCE_INVALID", "blocking", { ...source, column: selection.bindings.find(binding => binding.target === field)?.sourceColumn }, draftId));
          }
        }
        draft.devices.push(device);
        if (row.credential) draft.maskedCredentials.push({ projectDeviceId: draftId, deviceName: device.value.name, kind: "device_admin", ...row.credential });
      } else if (selection.entityKind === "link") {
        const rawKind = normalize(fields.kind).toLowerCase();
        const kind = LinkSchema.shape.kind.safeParse(({ 有線: "wired", 無線: "wireless" } as Record<string, string>)[rawKind] ?? rawKind);
        if (!kind.success) draft.issues.push(conversionIssue("DOC_LINK_KIND_UNKNOWN", "blocking", source, draftId));
        draft.links.push({ draftId, source, sourceId: normalize(fields.id) || undefined, scope, fromRef: normalize(fields.from), toRef: normalize(fields.to), value: { id: draftId, kind: kind.success ? kind.data : undefined, fromPort: fields.fromPort || undefined, toPort: fields.toPort || undefined, speed: fields.speed || undefined, vlan: fields.vlan || undefined } });
      } else {
        const kind = GroupSchema.shape.kind.safeParse(fields.kind);
        if (fields.collapsed && !["true", "false", "1", "0"].includes(fields.collapsed)) draft.issues.push(conversionIssue("DOC_MAPPING_CONFLICT", "blocking", source, draftId));
        draft.groups.push({ draftId, source, sourceId: normalize(fields.id) || undefined, value: { id: draftId, name: normalize(fields.name), kind: kind.success ? kind.data : undefined, color: fields.color || "#526cf5", collapsed: fields.collapsed ? ["true", "1"].includes(fields.collapsed) : undefined } });
      }
      if (row.credential && selection.entityKind !== "device") draft.issues.push(conversionIssue("DOC_SECRET_ORPHANED", "warning", source, draftId));
    }
  }
  for (const entities of [draft.devices, draft.links, draft.groups]) {
    const counts = new Map<string, number>();
    for (const entity of entities) if (entity.sourceId && !excluded.has(entity.draftId)) counts.set(entity.sourceId, (counts.get(entity.sourceId) ?? 0) + 1);
    for (const entity of entities) if (entity.sourceId && (counts.get(entity.sourceId) ?? 0) > 1) draft.issues.push(conversionIssue("DOC_DUPLICATE_ID", "blocking", entity.source, entity.draftId));
  }
  for (const device of draft.devices) {
    if (!device.value.groupId) continue;
    const matches = draft.groups.filter((group) => group.value.id === device.value.groupId || group.sourceId === device.value.groupId);
    const groups = matches.length ? matches : draft.groups.filter((group) => group.value.name === device.value.groupId);
    if (groups.length !== 1) draft.issues.push(conversionIssue(groups.length ? "DOC_GROUP_AMBIGUOUS" : "DOC_GROUP_NOT_FOUND", "blocking", device.source, device.draftId));
    else if (excluded.has(groups[0].draftId)) { device.value.groupId = undefined; draft.issues.push(conversionIssue("DOC_FIELD_DROPPED", "warning", device.source, device.draftId)); }
    else device.value.groupId = groups[0].value.id;
  }
  const resolved = resolveDocumentEndpoints(draft, decisions.endpoints);
  // Resolve against the original set first: never retarget a removed device's links to another same-name device.
  for (const link of resolved.links) if (excluded.has(link.value.from ?? "") || excluded.has(link.value.to ?? "")) excluded.add(link.draftId);
  for (const entity of [...resolved.devices, ...resolved.links, ...resolved.groups]) if (excluded.has(entity.draftId)) resolved.exclusions.push({ draftId: entity.draftId, source: entity.source, reason: "使用者排除或相依設備已排除" });
  return { ...resolved, devices: resolved.devices.filter((device) => !excluded.has(device.draftId)), links: resolved.links.filter((link) => !excluded.has(link.draftId)), groups: resolved.groups.filter((group) => !excluded.has(group.draftId)), maskedCredentials: resolved.maskedCredentials.filter((credential) => !excluded.has(credential.projectDeviceId)), issues: resolved.issues.filter((issue) => !issue.draftId || !excluded.has(issue.draftId)) };
}

export function prepareConvertedDocument(draft: ConversionDraft) {
  const records = draft.devices.flatMap(item => item.governance ? [item.governance] : []);
  return prepareDraftImport({
    project: { devices: draft.devices.map((item) => item.value), links: draft.links.map((item) => item.value), groups: draft.groups.map((item) => item.value), ...(records.length ? { governance: { governanceVersion: 1, records, events: [] } } : {}) },
    maskedCredentials: draft.maskedCredentials,
    issues: draft.issues.map((issue) => ({ code: issue.code, severity: issue.severity === "blocking" ? "error" : issue.severity, blocking: issue.severity === "blocking", phase: "preview", message: issue.safeMessage, path: issue.source ? `${issue.source.tableId ?? "table"}:${issue.source.row ?? 0}` : undefined })),
  }, { sourceNames: draft.devices[0] ? [draft.devices[0].source.fileName] : ["document"], suggestedName: "文件匯入" });
}
