import type { Device, Link, Project } from "./topology-types.ts";
import { generateInterfaceCandidates, INTERFACE_CANDIDATE_LIMITS } from "./trusted-network-interface-candidates.ts";
import { upcastProject } from "./trusted-network-model.ts";

export type End = { deviceId: string; port: string };

export function sameConnection(a: Link, b: Link) {
  return a.id === b.id && a.from === b.from && a.to === b.to && a.kind === b.kind
    && a.fromPort === b.fromPort && a.toPort === b.toPort && a.vlan === b.vlan && a.speed === b.speed;
}

export function endpoints(link: Link): [End, End] {
  return [
    { deviceId: link.from, port: link.fromPort ?? "" },
    { deviceId: link.to, port: link.toPort ?? "" },
  ];
}

export function portKey(port: string) {
  return port.trim().normalize("NFC").toLowerCase();
}

export function occupiedPorts(links: Link[], deviceId: string, ignoreId?: string) {
  const used = new Set<string>();
  for (const link of links) {
    if (link.id === ignoreId || link.kind !== "wired") continue;
    for (const end of endpoints(link)) {
      const key = portKey(end.port);
      if (end.deviceId === deviceId && key) used.add(key);
    }
  }
  return used;
}

function matches(a: End, b: End) {
  return a.deviceId === b.deviceId && portKey(a.port) === portKey(b.port);
}

export function validateLink(project: Project, link: Link, ignoreId?: string) {
  if (!link.from || !link.to || link.from === link.to) return "請選擇兩台不同設備。";
  if (![link.from, link.to].every(id => project.devices.some(device => device.id === id))) return "設備不存在，請重新選擇。";
  if (link.kind === "wireless") return "";
  if (link.kind !== "wired") return "請選擇連線方式。";
  const [from, to] = endpoints(link);
  if (!portKey(from.port) || !portKey(to.port)) return "實體有線連線需要填寫來源與目的介面。";
  for (const existing of project.links) {
    if (existing.id === ignoreId || existing.kind !== "wired") continue;
    const [a, b] = endpoints(existing);
    if ((matches(from, a) && matches(to, b)) || (matches(from, b) && matches(to, a))) {
      return "已有相同兩端設備與介面的連線；連線視為雙向，不需要建立反向重複連線。";
    }
    if (matches(from, a) || matches(from, b)) return "來源介面已被其他實體連線使用，請改選其他介面。";
    if (matches(to, a) || matches(to, b)) return "目的介面已被其他實體連線使用，請改選其他介面。";
  }
  return "";
}

// Only project this device into the existing candidate engine. Occupancy is
// evaluated separately against both ends of the live links, excluding self.
export async function numberedPorts(device: Device, prefix: string, start: string, quantity: string, digits: number) {
  if (!/^\d+$/.test(start) || !/^\d+$/.test(quantity) || !Number.isInteger(digits) || digits < 1 || digits > 6 ||
      Number(quantity) < 1 || Number(quantity) > INTERFACE_CANDIDATE_LIMITS.quantity ||
      Number(start) + Number(quantity) - 1 > INTERFACE_CANDIDATE_LIMITS.maxIndex) {
    throw new Error("Invalid numbering range");
  }
  const graph = upcastProject({
    devices: [{ id: device.id, name: device.name, type: device.type, x: 0, y: 0 }], links: [], groups: [],
  });
  const plan = await generateInterfaceCandidates(graph, {
    deviceId: device.id,
    manual: { prefix: prefix.trimStart(), start: Number(start), quantity: Number(quantity),
      pattern: digits === 1 ? "{n}" : "{n:0" + digits + "}", kind: "physical" },
  });
  if (plan.conflicts.length || plan.candidates.length !== Number(quantity)) throw new Error("Invalid interface names");
  return plan.candidates.map(row => row.interface.name).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}
