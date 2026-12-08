import { conversionIssue } from "./document-import-types.ts";
import type { ConversionDraft, DraftDevice, DraftScope, EndpointDecisions } from "./document-import-types.ts";

const normalized = (value?: string) => value?.normalize("NFC").trim() ?? "";
const normalizedMac = (value?: string) => normalized(value).replace(/[:-]/g, "").toLowerCase();

function inScope(device: DraftDevice, scope: DraftScope) {
  return (!scope.site || normalized(device.scope.site) === normalized(scope.site))
    && (!scope.group || normalized(device.scope.group) === normalized(scope.group));
}

export function findDocumentEndpoint(devices: DraftDevice[], reference: string, scope: DraftScope) {
  const ref = normalized(reference);
  if (!ref) return [];
  const scoped = devices.filter((device) => inScope(device, scope));
  const predicates = [
    (device: DraftDevice) => device.draftId === ref || normalized(device.sourceId) === ref,
    (device: DraftDevice) => normalized(device.value.name) === ref,
    (device: DraftDevice) => Boolean(device.value.mac) && normalizedMac(device.value.mac) === normalizedMac(ref),
    (device: DraftDevice) => Boolean(device.value.ip) && normalized(device.value.ip) === ref,
  ];
  for (const predicate of predicates) {
    const matches = scoped.filter(predicate);
    if (matches.length) return matches;
  }
  return [];
}

export function resolveDocumentEndpoints(draft: ConversionDraft, decisions: EndpointDecisions = {}): ConversionDraft {
  const issues = draft.issues.filter((issue) => issue.code !== "DOC_ENDPOINT_NOT_FOUND" && issue.code !== "DOC_ENDPOINT_AMBIGUOUS");
  const links = draft.links.map((link) => {
    const value = { ...link.value, from: undefined as string | undefined, to: undefined as string | undefined };
    for (const side of ["from", "to"] as const) {
      const chosen = decisions[link.draftId]?.[side];
      const candidates = chosen
        ? draft.devices.filter((device) => device.draftId === chosen && inScope(device, link.scope))
        : findDocumentEndpoint(draft.devices, side === "from" ? link.fromRef : link.toRef, link.scope);
      if (candidates.length === 1) value[side] = candidates[0].value.id;
      else issues.push({
        ...conversionIssue(candidates.length ? "DOC_ENDPOINT_AMBIGUOUS" : "DOC_ENDPOINT_NOT_FOUND", "blocking", link.source, link.draftId),
        candidateIds: candidates.map((device) => device.draftId).sort(),
      });
    }
    return { ...link, value };
  });
  return { ...draft, links, issues };
}
