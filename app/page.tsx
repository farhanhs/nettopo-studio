"use client";

import ELK from "elkjs/lib/elk.bundled.js";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
  type NodeChange,
  type EdgeChange,
  type OnNodeDrag,
  type ReactFlowInstance,
  applyNodeChanges,
  applyEdgeChanges,
  Position,
  ViewportPortal,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Group as PanelGroup, Panel, Separator as PanelResizeHandle } from "react-resizable-panels";
import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { FileDropZone } from "./components/import/FileDropZone";
import { ImportPreviewModal } from "./components/import/ImportPreviewModal";
import { DocumentImportEditor, type DocumentImportBridge } from "./components/import/DocumentImportEditor";
import { TrustedNetworkReader } from "./components/topology/TrustedNetworkReader";
import { ConnectedPorts, LinkEndpointFields } from "./components/topology/LinkEndpointFields";
import { sameConnection, validateLink } from "./lib/link-endpoints";
import { EquipmentGovernanceInspector, LIFECYCLE_LABELS } from "./components/EquipmentGovernanceInspector";
import { GovernanceError, hasGovernance, LIFECYCLE_STATUSES, projectSnapshot } from "./lib/equipment-governance";
import { upcastProject } from "./lib/trusted-network-model";
import {
  LAYOUT_DESCRIPTIONS,
  orderLayersByConnectivity,
  resolveLayoutMode,
} from "./lib/topology-layout";
import {
  linkVisualClass,
  routePath,
  routeTopologyLinks,
  TOPOLOGY_NODE_HEIGHT as NODE_HEIGHT,
  TOPOLOGY_NODE_WIDTH as NODE_WIDTH,
} from "./lib/topology-routing";
import { useTopologyStore, type GovernanceConfirmation } from "./lib/topology-store";
import { deleteTopologyGroupKeepMembers, editTopologyGroup, type GroupOperationResult } from "./lib/topology-group-operations";
import { validateProject } from "./lib/topology-validation";
import { measureTopologyPrint, prepareTopologyPrint, type PrintOrientation } from "./lib/topology-print";
import {
  buildImportPlan,
  ProjectSchema,
  buildImportPlanFromFileDescriptors,
  applyImportPlanExclusions,
  prepareImportOperation,
  governanceOmission,
  projectExportToJson,
  projectToCsvBundleZip,
  type ImportPlan,
  type ImportStrategy,
  type MaskedCredentialRow,
} from "./lib/topology-transfer";
import {
  buildCanvasProject,
  deviceQuantity,
  type CanvasDevice,
  type CanvasLink,
} from "./lib/topology-visibility";
import type { Device, DeviceCredentialRecord, DeviceType, Group, Link, Project, SiteRecord, TopologyRecord, UserRecord } from "./lib/topology-types";
type Selection = { kind: "device"; id: string } | { kind: "link"; id: string };
type LayoutMode = "auto-detect" | "three-tier" | "spine-leaf" | "layered";
type DeviceGraph = {
  degree: Map<string, number>;
  switchDegree: Map<string, number>;
  endpointDegree: Map<string, number>;
};

const TYPES: { value: DeviceType; label: string; glyph: string }[] = [
  { value: "router", label: "Router", glyph: "R" },
  { value: "modem", label: "電信商數據機", glyph: "M" },
  { value: "firewall", label: "Firewall", glyph: "F" },
  { value: "switch", label: "Switch", glyph: "S" },
  { value: "server", label: "Server", glyph: "SV" },
  { value: "nas", label: "NAS", glyph: "N" },
  { value: "erp", label: "ERP", glyph: "E" },
  { value: "access-point", label: "無線 AP", glyph: "AP" },
  { value: "client", label: "終端設備", glyph: "C" },
  { value: "ssid", label: "SSID", glyph: "Wi" },
  { value: "mesh-node", label: "Mesh 節點", glyph: "MN" },
  { value: "printer", label: "印表機", glyph: "P" },
  { value: "camera", label: "監視器", glyph: "CAM" },
  { value: "pos", label: "POS", glyph: "POS" },
  { value: "iot", label: "IoT 設備", glyph: "IoT" },
];

const TYPE_MAP = Object.fromEntries(TYPES.map((item) => [item.value, item])) as Record<DeviceType, (typeof TYPES)[number]>;
const DEVICE_ORDER: DeviceType[] = ["modem", "router", "firewall", "switch", "access-point", "mesh-node", "ssid", "server", "nas", "erp", "pos", "printer", "camera", "iot", "client"];
const LAYOUT_LABELS: Record<LayoutMode, string> = {
  "auto-detect": "自動偵測",
  "three-tier": "三層式",
  "spine-leaf": "Spine-Leaf",
  layered: "一般分層",
};
const ROLE_LABELS: Record<UserRecord["role"], string> = {
  boss: "老闆",
  site_manager: "站長",
  engineer: "工程師",
  sales_procurement: "採購與業務",
};
const PANEL_LAYOUT_KEY = "nettopo-panel-layout-v1";
const MAX_DEVICE_QUANTITY = 10_000;

const DEFAULT_PANEL_LAYOUT = { sidebar: 24, canvas: 52, inspector: 24 };
const PANEL_LIMITS = {
  sidebar: { minPercent: 14, maxPercent: 34, minSize: "280px", maxSize: "440px" },
  canvas: { minPercent: 36, minSize: "520px" },
  inspector: { minPercent: 16, maxPercent: 36, minSize: "300px", maxSize: "520px" },
};

const elk = new ELK();
const LOGIN_SESSION_KEY = "nettopo-login-session";
const USE_SERVER_STORAGE = process.env.NEXT_PUBLIC_TOPOLOGY_STORAGE === "server";
const LOCAL_BETA_BUILD = process.env.NEXT_PUBLIC_LOCAL_BETA === "1";

type RuntimeCapabilities = {
  profile: "development" | "test" | "production" | "pilot" | "local-beta";
  storageMode?: "indexeddb" | "server";
  authMode: "demo" | "oidc" | "disabled" | "pilot";
  capabilities: {
    demoAuth: boolean;
    devIdentityOverride: boolean;
    demoSeed: boolean;
    pilotAuth: boolean;
    pilotFullExport: boolean;
    localBeta?: boolean;
  };
};
type FlowViewportSize = { width: number; height: number };

type DevIdentity = { email: string; label: string };

function hasLocalBetaAccess(payload: RuntimeCapabilities) {
  return LOCAL_BETA_BUILD && !USE_SERVER_STORAGE && payload.profile === "local-beta"
    && payload.authMode === "disabled" && payload.storageMode === "indexeddb"
    && payload.capabilities.localBeta === true;
}

function uid(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function clean(value: FormDataEntryValue | null) {
  return String(value ?? "").trim();
}

function downloadText(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function downloadBinary(filename: string, content: Uint8Array, type: string) {
  const bytes = content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength) as ArrayBuffer;
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function safePanelLayout(value: string | null) {
  if (!value) return DEFAULT_PANEL_LAYOUT;
  try {
    const parsed = JSON.parse(value) as Partial<typeof DEFAULT_PANEL_LAYOUT>;
    const sidebar = Number(parsed.sidebar);
    const canvas = Number(parsed.canvas);
    const inspector = Number(parsed.inspector);
    const total = sidebar + canvas + inspector;
    if (
      Number.isFinite(sidebar) &&
      Number.isFinite(canvas) &&
      Number.isFinite(inspector) &&
      Math.abs(total - 100) < 0.5 &&
      sidebar >= PANEL_LIMITS.sidebar.minPercent &&
      sidebar <= PANEL_LIMITS.sidebar.maxPercent &&
      canvas >= PANEL_LIMITS.canvas.minPercent &&
      inspector >= PANEL_LIMITS.inspector.minPercent &&
      inspector <= PANEL_LIMITS.inspector.maxPercent
    ) return { sidebar, canvas, inspector };
  } catch {
    return DEFAULT_PANEL_LAYOUT;
  }
  return DEFAULT_PANEL_LAYOUT;
}

function isSafePanelLayout(layout: Record<string, number>) {
  return safePanelLayout(JSON.stringify(layout)) !== DEFAULT_PANEL_LAYOUT;
}

function deviceToNode(device: CanvasDevice, selected: boolean): Node {
  if (device.collapsedGroup) {
    return {
      id: device.id,
      type: "default",
      position: { x: device.x, y: device.y },
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      selected: false,
      draggable: false,
      data: {
        label: (
          <div className="flow-device flow-group-summary">
            <span className="flow-group-mark" style={{ background: device.collapsedGroup.color }} />
            <strong>{device.collapsedGroup.name}</strong>
            <small>{device.memberCount} 個節點 · {device.totalQuantity} 台設備</small>
            <span className="flow-group-action">點擊展開</span>
          </div>
        ),
      },
      className: "flow-node flow-group-node",
      style: { borderColor: device.collapsedGroup.color },
    };
  }

  const quantity = deviceQuantity(device);
  return {
    id: device.id,
    type: "default",
    position: { x: device.x, y: device.y },
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
    width: NODE_WIDTH,
    height: NODE_HEIGHT,
    selected,
    data: {
      label: (
        <div className="flow-device">
          <span className={`flow-glyph type-${device.type}`}>{TYPE_MAP[device.type].glyph}</span>
          <strong>{device.name}</strong>
          <small>{device.ip || TYPE_MAP[device.type].label}</small>
          {quantity > 1 && <span className="flow-quantity">x{quantity}</span>}
        </div>
      ),
    },
    className: `flow-node type-${device.type}`,
  };
}

function linkToEdge(link: CanvasLink, selected: boolean, project: Project): Edge {
  const fromDevice = project.devices.find((device) => device.id === link.from);
  const toDevice = project.devices.find((device) => device.id === link.to);
  const labelParts = [link.aggregateCount && link.aggregateCount > 1 ? `${link.aggregateCount} 條連線` : undefined, link.speed, link.vlan && `VLAN ${link.vlan}`].filter(Boolean);

  return {
    id: link.id,
    source: link.from,
    target: link.to,
    sourceHandle: null,
    targetHandle: null,
    type: "smoothstep",
    label: labelParts.join(" · "),
    selected,
    animated: link.kind === "wireless",
    data: {
      fromName: fromDevice?.name,
      toName: toDevice?.name,
    },
    className: `${link.kind === "wireless" ? "flow-edge-wireless" : "flow-edge-wired"} ${linkVisualClass(link)}`,
  };
}

function deviceName(device: Device) {
  return `${device.name} ${device.model ?? ""} ${device.location ?? ""}`.toLowerCase();
}

function hasAnyKeyword(device: Device, keywords: string[]) {
  const text = deviceName(device);
  return keywords.some((keyword) => text.includes(keyword.toLowerCase()));
}

function buildDeviceGraph(project: Project): DeviceGraph {
  const byId = new Map(project.devices.map((device) => [device.id, device]));
  const degree = new Map(project.devices.map((device) => [device.id, 0]));
  const switchDegree = new Map(project.devices.map((device) => [device.id, 0]));
  const endpointDegree = new Map(project.devices.map((device) => [device.id, 0]));

  for (const link of project.links) {
    const from = byId.get(link.from);
    const to = byId.get(link.to);
    if (!from || !to) continue;
    degree.set(from.id, (degree.get(from.id) ?? 0) + 1);
    degree.set(to.id, (degree.get(to.id) ?? 0) + 1);
    if (to.type === "switch") switchDegree.set(from.id, (switchDegree.get(from.id) ?? 0) + 1);
    if (from.type === "switch") switchDegree.set(to.id, (switchDegree.get(to.id) ?? 0) + 1);
    if (isEndpointDevice(to)) endpointDegree.set(from.id, (endpointDegree.get(from.id) ?? 0) + 1);
    if (isEndpointDevice(from)) endpointDegree.set(to.id, (endpointDegree.get(to.id) ?? 0) + 1);
  }

  return { degree, switchDegree, endpointDegree };
}

function isEndpointDevice(device: Device) {
  return ["server", "nas", "erp", "client", "access-point", "mesh-node", "ssid", "printer", "camera", "pos", "iot"].includes(device.type);
}

function canWriteTopology(user: UserRecord | undefined, topology: TopologyRecord | undefined) {
  if (!user) return false;
  if (user.role === "boss") return true;
  if (user.role === "sales_procurement") return false;
  if (!topology) return true;
  if (user.role === "site_manager") return Boolean(topology.siteId && user.siteIds.includes(topology.siteId));
  return topology.ownerUserId === user.id || topology.createdByUserId === user.id;
}

function editableSites(user: UserRecord | undefined, sites: SiteRecord[]) {
  if (!user || user.role === "boss" || user.role === "sales_procurement") return sites;
  return sites.filter((site) => user.siteIds.includes(site.id));
}

function sortDevices(devices: Device[], graph: DeviceGraph) {
  return [...devices].sort((a, b) => {
    const degreeDiff = (graph.degree.get(b.id) ?? 0) - (graph.degree.get(a.id) ?? 0);
    if (degreeDiff) return degreeDiff;
    const typeDiff = DEVICE_ORDER.indexOf(a.type) - DEVICE_ORDER.indexOf(b.type);
    if (typeDiff) return typeDiff;
    return a.name.localeCompare(b.name);
  });
}

function applyColumnLayout(project: Project, layers: Device[][]) {
  const left = 80;
  const top = 90;
  const columnGap = 260;
  const rowGap = 150;
  const devices = project.devices.map((device) => ({ ...device }));
  const byId = new Map(devices.map((device) => [device.id, device]));

  orderLayersByConnectivity(layers, project).forEach((layer, layerIndex) => {
    const layerHeight = Math.max(0, (layer.length - 1) * rowGap);
    layer.forEach((device, rowIndex) => {
      const target = byId.get(device.id);
      if (!target) return;
      target.x = left + layerIndex * columnGap;
      target.y = top + rowIndex * rowGap - layerHeight / 2 + 220;
    });
  });

  return { ...project, devices };
}

function applyRowLayout(project: Project, rows: Device[][]) {
  const left = 120;
  const top = 90;
  const columnGap = 240;
  const rowGap = 170;
  const devices = project.devices.map((device) => ({ ...device }));
  const byId = new Map(devices.map((device) => [device.id, device]));

  orderLayersByConnectivity(rows, project).forEach((row, rowIndex) => {
    const rowWidth = Math.max(0, (row.length - 1) * columnGap);
    row.forEach((device, columnIndex) => {
      const target = byId.get(device.id);
      if (!target) return;
      target.x = left + columnIndex * columnGap - rowWidth / 2 + 360;
      target.y = top + rowIndex * rowGap;
    });
  });

  return { ...project, devices };
}

function classifyThreeTier(project: Project) {
  const graph = buildDeviceGraph(project);
  const devices = project.devices;
  const source = sortDevices(devices.filter((device) => device.type === "modem" || hasAnyKeyword(device, ["wan", "internet", "isp", "電信", "數據機"])), graph);
  const edge = sortDevices(devices.filter((device) => device.type === "firewall" || device.type === "router"), graph);
  const switches = devices.filter((device) => device.type === "switch");
  const namedCore = switches.filter((device) => hasAnyKeyword(device, ["core", "backbone", "核心", "主幹"]));
  const core = namedCore.length > 0
    ? sortDevices(namedCore, graph)
    : sortDevices([...switches], graph).slice(0, Math.max(1, Math.min(2, Math.ceil(switches.length / 4))));
  const coreIds = new Set(core.map((device) => device.id));
  const distribution = sortDevices(
    switches.filter((device) =>
      !coreIds.has(device.id) &&
      (hasAnyKeyword(device, ["distribution", "dist", "aggregation", "匯聚", "彙聚"]) || (graph.degree.get(device.id) ?? 0) >= 3),
    ),
    graph,
  );
  const distributionIds = new Set(distribution.map((device) => device.id));
  const access = sortDevices(
    devices.filter((device) =>
      (device.type === "switch" && !coreIds.has(device.id) && !distributionIds.has(device.id)) ||
      ["access-point", "mesh-node", "ssid"].includes(device.type),
    ),
    graph,
  );
  const endpoint = sortDevices(devices.filter((device) => ["server", "nas", "erp", "client", "printer", "camera", "pos", "iot"].includes(device.type)), graph);
  const used = new Set([...source, ...edge, ...core, ...distribution, ...access, ...endpoint].map((device) => device.id));
  const other = sortDevices(devices.filter((device) => !used.has(device.id)), graph);

  return [source, edge, core, distribution, access, endpoint, other].filter((layer) => layer.length > 0);
}

function classifySpineLeaf(project: Project) {
  const graph = buildDeviceGraph(project);
  const switches = project.devices.filter((device) => device.type === "switch");
  const namedSpines = switches.filter((device) => hasAnyKeyword(device, ["spine", "core", "backbone", "核心", "主幹"]));
  const spines = namedSpines.length > 0
    ? sortDevices(namedSpines, graph)
    : sortDevices(switches.filter((device) => (graph.switchDegree.get(device.id) ?? 0) >= 2 && (graph.endpointDegree.get(device.id) ?? 0) === 0), graph);
  const spineIds = new Set(spines.map((device) => device.id));
  const leaves = sortDevices(
    switches.filter((device) =>
      !spineIds.has(device.id) &&
      (hasAnyKeyword(device, ["leaf", "access", "tor", "接入"]) || (graph.endpointDegree.get(device.id) ?? 0) > 0 || (graph.switchDegree.get(device.id) ?? 0) > 0),
    ),
    graph,
  );
  const leafIds = new Set(leaves.map((device) => device.id));
  const edge = sortDevices(project.devices.filter((device) => device.type === "modem" || device.type === "router" || device.type === "firewall"), graph);
  const endpoints = sortDevices(project.devices.filter((device) => isEndpointDevice(device)), graph);
  const endpointRows = Array.from({ length: Math.ceil(endpoints.length / 6) }, (_, index) =>
    endpoints.slice(index * 6, index * 6 + 6),
  );
  const other = sortDevices(project.devices.filter((device) => !spineIds.has(device.id) && !leafIds.has(device.id) && !edge.includes(device) && !endpoints.includes(device)), graph);

  return [edge, spines, leaves, ...endpointRows, other].filter((row) => row.length > 0);
}

async function layoutByMode(project: Project, mode: LayoutMode) {
  const resolved = resolveLayoutMode(project, mode);
  if (resolved === "three-tier") return applyColumnLayout(project, classifyThreeTier(project));
  if (resolved === "spine-leaf") return applyRowLayout(project, classifySpineLeaf(project));
  return layoutWithElk(project);
}

async function layoutWithElk(project: Project) {
  const graph = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.spacing.nodeNode": "70",
      "elk.layered.spacing.nodeNodeBetweenLayers": "90",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
    },
    children: [...project.devices]
      .sort((a, b) => DEVICE_ORDER.indexOf(a.type) - DEVICE_ORDER.indexOf(b.type))
      .map((device) => ({ id: device.id, width: NODE_WIDTH, height: NODE_HEIGHT })),
    edges: project.links.map((link) => ({ id: link.id, sources: [link.from], targets: [link.to] })),
  };

  const result = await elk.layout(graph);
  const positions = new Map((result.children ?? []).map((child) => [child.id, { x: child.x ?? 0, y: child.y ?? 0 }]));

  return {
    ...project,
    devices: project.devices.map((device) => {
      const next = positions.get(device.id);
      return next ? { ...device, x: next.x + 80, y: next.y + 90 } : device;
    }),
  };
}

async function restoreSession() {
  const sessionResponse = await fetch("/api/session", { cache: "no-store" }).catch(() => undefined);
  if (sessionResponse?.ok) return true;
  const devResponse = await fetch("/api/dev/session", { cache: "no-store" }).catch(() => undefined);
  return Boolean(devResponse?.ok);
}

function LoginGate({ children }: { children: ReactNode }) {
  const [authenticated, setAuthenticated] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [capabilities, setCapabilities] = useState<RuntimeCapabilities>();
  const [error, setError] = useState("");
  const [pilotEmail, setPilotEmail] = useState("");

  useEffect(() => {
    void fetch("/api/runtime-capabilities", { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("Capability unavailable");
        return response.json();
      })
      .then(async (payload: RuntimeCapabilities) => {
        setCapabilities(payload);
        if (LOCAL_BETA_BUILD) {
          if (!hasLocalBetaAccess(payload)) throw new Error("BTA_PROFILE_INVALID");
          setAuthenticated(true);
          return;
        }
        if (sessionStorage.getItem(LOGIN_SESSION_KEY) !== "authenticated") return;
        const valid = await restoreSession();
        if (valid) setAuthenticated(true);
        else {
          sessionStorage.removeItem(LOGIN_SESSION_KEY);
          setAuthenticated(false);
        }
      })
      .catch(() => {
        if (!LOCAL_BETA_BUILD) sessionStorage.removeItem(LOGIN_SESSION_KEY);
        setAuthenticated(false);
        setError(LOCAL_BETA_BUILD ? "本機試用模式檢查失敗，請重新執行 start.cmd。" : "無法確認登入狀態。");
      })
      .finally(() => setAuthChecked(true));
  }, []);

  async function enterDemo() {
    setError("");
    const response = await fetch("/api/dev/session", { method: "POST" });
    if (!response.ok) {
      setError("本機 Demo 尚未啟用。請確認 RuntimePolicy development/test gate。");
      return;
    }
    sessionStorage.setItem(LOGIN_SESSION_KEY, "authenticated");
    setAuthenticated(true);
    setAuthChecked(true);
  }

  async function enterPilot(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const response = await fetch("/api/pilot/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: pilotEmail }),
    });
    if (!response.ok) {
      setError("Internal Pilot 登入失敗，請確認 email 已在 Pilot allowlist 且未被撤銷。");
      return;
    }
    sessionStorage.setItem(LOGIN_SESSION_KEY, "authenticated");
    setAuthenticated(true);
    setAuthChecked(true);
  }

  if (!authChecked) {
    return (
      <main className="login-shell">
        <section className="login-panel">
          <div className="login-card">
            <header>
              <p>歡迎使用</p>
              <h2>{LOCAL_BETA_BUILD ? "啟動本機工作區" : "檢查登入狀態"}</h2>
              <span>正在確認執行模式...</span>
            </header>
          </div>
        </section>
      </main>
    );
  }

  if (!authenticated) {
    if (LOCAL_BETA_BUILD) return <main className="login-shell"><section className="login-panel"><h1>NetTopo Studio</h1><p role="alert">{error || "本機試用模式尚未就緒，請執行 start.cmd。"}</p></section></main>;
    const demoEnabled = Boolean(capabilities?.capabilities.demoAuth);
    const pilotEnabled = Boolean(capabilities?.capabilities.pilotAuth);
    return (
      <main className="login-shell">
        <section className="login-intro" aria-label="系統介紹">
          <div className="login-brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
            <i />
            <i />
          </div>
          <p className="login-eyebrow">NetTopo Studio</p>
          <h1>網路設備拓樸工具</h1>
          <p className="login-description">
            集中管理網路設備、連線關係與站點拓樸，讓維運資訊更清楚、更容易追蹤。
          </p>
          <ul className="login-features" aria-label="系統功能">
            <li><span>01</span>視覺化設備與連線關係</li>
            <li><span>02</span>集中管理客戶與站點資料</li>
            <li><span>03</span>快速掌握拓樸異動狀態</li>
          </ul>
        </section>

        <section className="login-panel">
          <div
            className="login-card"
            aria-label="登入工作平台"
          >
            <header>
              <p>歡迎使用</p>
              <h2>登入工作平台</h2>
              <span>{pilotEnabled ? "Internal Pilot 僅允許 allowlist 工程師登入" : demoEnabled ? "本機開發模式可使用 Demo 工作階段" : "正式登入尚未接上，請由管理員設定 OIDC"}</span>
            </header>

            {demoEnabled && <button className="login-submit" type="button" onClick={() => void enterDemo()}>進入本機 Demo</button>}
            {pilotEnabled && <form className="pilot-login-form" onSubmit={(event) => void enterPilot(event)}>
              <label>
                <span>Pilot Email</span>
                <input value={pilotEmail} onChange={(event) => setPilotEmail(event.target.value)} placeholder="engineer@example.invalid" type="email" required />
              </label>
              <button className="login-submit" type="submit">進入 Internal Pilot</button>
              <p className="login-security-note">INTERNAL PILOT：僅限假資料與測試客戶，不得輸入正式設備帳密。</p>
            </form>}
            {!demoEnabled && !pilotEnabled && <p className="login-security-note">Demo 登入預設關閉；production 不會顯示測試登入或測試身分切換。</p>}

            {error && <p className="login-error" role="alert">{error}</p>}

            {capabilities && ["development", "test"].includes(capabilities.profile) && <small className="login-security-note">DEVELOPMENT MODE：Demo session 使用 HttpOnly cookie，不含密碼。</small>}
          </div>
        </section>
      </main>
    );
  }

  return <>{children}</>;
}

export default function Home() {
  return (
    <LoginGate>
      <TopologyApp />
    </LoginGate>
  );
}

function TopologyApp() {
  const {
    customers,
    topologies,
    sites,
    currentUser,
    permissions,
    activeCustomerId,
    activeTopologyId,
    project,
    ready,
    saving,
    localEditing,
    writeError,
    unavailableTopologies,
    commitGovernance,
    removeGovernedDevice,
    devUserEmail,
    initialize,
    setDevUserEmail,
    setProject,
    saveDeviceCredential,
    selectCustomer,
    selectTopology,
    createCustomer,
    createTopology,
    importProject,
    renameCustomer,
    renameTopology,
    duplicateCustomer,
    duplicateTopology,
    deleteCustomer,
    deleteTopology,
  } = useTopologyStore();
  const [panelLayout, setPanelLayout] = useState<Record<string, number>>(DEFAULT_PANEL_LAYOUT);
  const [panelLayoutReady, setPanelLayoutReady] = useState(false);
  const [tab, setTab] = useState<"devices" | "links" | "groups">("devices");
  const [selection, setSelectionState] = useState<Selection>();
  const governanceGuard = useRef<() => boolean>(() => true);
  const registerGovernanceGuard = useCallback((guard: () => boolean) => {
    governanceGuard.current = guard;
    return () => { if (governanceGuard.current === guard) governanceGuard.current = () => true; };
  }, []);
  const setSelection = useCallback((next: Selection | undefined) => {
    if (governanceGuard.current()) setSelectionState(next);
  }, []);
  const [lifecycleFilter, setLifecycleFilter] = useState("all");
  const readerScopeKey = JSON.stringify([activeCustomerId, activeTopologyId, currentUser?.id, currentUser?.role, currentUser?.siteIds, devUserEmail]);
  const [readerScope, setReaderScope] = useState<string>();
  const readerActive = ready && readerScope === readerScopeKey;
  const [readerPermit, setReaderPermit] = useState<string>();
  const [readerDenied, setReaderDenied] = useState(false);
  const readerProject = useMemo(() => {
    if (!readerActive || readerPermit !== readerScopeKey) return null;
    try { return upcastProject(structuredClone({ devices: project.devices, links: project.links, groups: project.groups })); } catch { return null; }
  }, [readerActive, readerPermit, readerScopeKey, project]);
  const [showDeviceForm, setShowDeviceForm] = useState(false);
  const [showLinkForm, setShowLinkForm] = useState(false);
  const [showGroupForm, setShowGroupForm] = useState(false);
  const [groupAction, setGroupAction] = useState<{ type: "edit" | "delete"; id: string; topologyId: string }>();
  const [groupBusy, setGroupBusy] = useState(false);
  const groupBusyRef = useRef(false);
  const [groupError, setGroupError] = useState("");
  const [showCustomerForm, setShowCustomerForm] = useState(false);
  const [showTopologyForm, setShowTopologyForm] = useState(false);
  const [showTransfer, setShowTransfer] = useState<"import" | "export">();
  const [showPrint, setShowPrint] = useState(false);
  const [printOrientation, setPrintOrientation] = useState<PrintOrientation>("landscape");
  const [printScale, setPrintScale] = useState(1);
  const [importPlan, updateImportPlan] = useState<ImportPlan>();
  const [importTarget, setImportTarget] = useState<{ project: Project; topologyId: string; customerId: string; name: string }>();
  const setImportPlan = useCallback((plan: ImportPlan | undefined) => {
    if (!plan) setImportTarget(undefined);
    else setImportTarget(previous => {
      if (previous) return previous;
      const state = useTopologyStore.getState();
      const row = state.topologies.find(item => item.id === state.activeTopologyId);
      return row && state.activeCustomerId ? { project: structuredClone(state.project), topologyId: row.id, customerId: state.activeCustomerId, name: row.name } : undefined;
    });
    updateImportPlan(plan);
  }, []);
  const [importMode, setImportMode] = useState<"standard" | "document">("standard");
  const documentImportBridge = useRef<DocumentImportBridge | undefined>(undefined);
  const importGeneration = useRef(0);
  const importApplying = useRef(false);
  const [importStrategy, setImportStrategy] = useState<ImportStrategy>("new");
  const [importName, setImportName] = useState("匯入拓樸");
  const importPreview = useMemo(() => {
    if (!importTarget || !importPlan?.canApply) return undefined;
    try { return prepareImportOperation(importTarget.project, importPlan, importStrategy, { ...importTarget, name: importStrategy === "new" ? importName.trim() : importTarget.name }); }
    catch { return undefined; }
  }, [importTarget, importPlan, importStrategy, importName]);
  const [importBusy, setImportBusy] = useState(false);
  const [warningAcknowledged, setWarningAcknowledged] = useState(false);
  const [credentialExportNotice, setCredentialExportNotice] = useState("");
  const [customerAction, setCustomerAction] = useState<"rename" | "duplicate" | "delete">();
  const [topologyAction, setTopologyAction] = useState<"rename" | "duplicate" | "delete">();
  const [runtimeCapabilities, setRuntimeCapabilities] = useState<RuntimeCapabilities>();
  const [devIdentities, setDevIdentities] = useState<DevIdentity[]>([]);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("auto-detect");
  const [groupCollapseOverrides, setGroupCollapseOverrides] = useState<Record<string, Record<string, boolean>>>({});
  const [notice, setNotice] = useState("資料儲存在這台裝置的 IndexedDB");
  const loadedRef = useRef(false);
  const flowShellRef = useRef<HTMLDivElement>(null);
  const [flowViewportSize, setFlowViewportSize] = useState<FlowViewportSize>({ width: 0, height: 0 });
  const [flowInstance, setFlowInstance] = useState<ReactFlowInstance<Node, Edge>>();
  const fittedTopologyRef = useRef<string | undefined>(undefined);
  const printSnapshotRef = useRef<ReturnType<typeof prepareTopologyPrint> | undefined>(undefined);

  useEffect(() => {
    const beforePrint = () => {
      if (!flowShellRef.current || printSnapshotRef.current) return;
      printSnapshotRef.current = prepareTopologyPrint(flowShellRef.current, printOrientation);
    };
    const afterPrint = () => {
      printSnapshotRef.current?.dispose();
      printSnapshotRef.current = undefined;
    };
    window.addEventListener("beforeprint", beforePrint);
    window.addEventListener("afterprint", afterPrint);
    return () => {
      window.removeEventListener("beforeprint", beforePrint);
      window.removeEventListener("afterprint", afterPrint);
      afterPrint();
    };
  }, [printOrientation]);

  function openPrint() {
    if (!flowShellRef.current) return;
    setPrintScale(measureTopologyPrint(flowShellRef.current, printOrientation).scale);
    setShowPrint(true);
  }

  async function printTopology() {
    await document.fonts.ready;
    if (!flowShellRef.current) return;
    printSnapshotRef.current?.dispose();
    printSnapshotRef.current = prepareTopologyPrint(flowShellRef.current, printOrientation);
    setShowPrint(false);
    window.print();
  }

  function leaveReader() {
    setReaderScope(undefined);
    setReaderPermit(undefined);
    // Editor scope changes keep the mounted canvas and its one-time onInit instance.
    if (readerActive) {
      setFlowInstance(undefined);
      fittedTopologyRef.current = undefined;
    }
  }

  useEffect(() => {
    if (!readerActive) return;
    const controller = new AbortController();
    let generation = 0;
    const check = async () => {
      const current = ++generation;
      setReaderPermit(undefined);
      try {
        const response = await fetch(LOCAL_BETA_BUILD ? "/api/runtime-capabilities" : USE_SERVER_STORAGE ? "/api/session" : "/api/dev/session", {
          cache: "no-store", signal: controller.signal,
          headers: USE_SERVER_STORAGE && devUserEmail ? { "x-nettopo-dev-user-email": devUserEmail } : {},
        });
        let allowed = response.ok;
        if (allowed && LOCAL_BETA_BUILD) allowed = hasLocalBetaAccess(await response.json());
        if (allowed && USE_SERVER_STORAGE) {
          const payload = await response.json();
          allowed = payload.currentUser?.id === currentUser?.id && payload.currentUser?.role === currentUser?.role
            && JSON.stringify(payload.currentUser?.siteIds) === JSON.stringify(currentUser?.siteIds);
        }
        if (!controller.signal.aborted && current === generation) {
          setReaderPermit(allowed ? readerScopeKey : undefined);
          setReaderDenied(!allowed);
        }
      } catch {
        if (!controller.signal.aborted && current === generation) setReaderDenied(true);
      }
    };
    void check();
    const onFocus = () => { void check(); };
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(onFocus, 60_000);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener("focus", onFocus); };
  }, [readerActive, readerScopeKey, devUserEmail, currentUser]);

  useEffect(() => {
    queueMicrotask(() => {
      const storedPanelLayout = localStorage.getItem(PANEL_LAYOUT_KEY);
      const nextPanelLayout = safePanelLayout(storedPanelLayout);
      if (storedPanelLayout && nextPanelLayout === DEFAULT_PANEL_LAYOUT) localStorage.removeItem(PANEL_LAYOUT_KEY);
      setPanelLayout(nextPanelLayout);
      setPanelLayoutReady(true);
      loadedRef.current = true;
    });
  }, []);

  useEffect(() => {
    void initialize().catch(() => setNotice("工作區載入失敗，資料尚未變更。請確認本機模式與瀏覽器儲存空間。"));
  }, [initialize]);

  useEffect(() => {
    void fetch("/api/runtime-capabilities", { cache: "no-store" })
      .then((response) => response.json())
      .then((payload: RuntimeCapabilities) => {
        setRuntimeCapabilities(payload);
        if (!payload.capabilities.devIdentityOverride) {
          setDevIdentities([]);
          return undefined;
        }
        return fetch("/api/dev/identities", { cache: "no-store" })
          .then((response) => response.ok ? response.json() : { identities: [] })
          .then((data: { identities?: DevIdentity[] }) => setDevIdentities(data.identities ?? []));
      })
      .catch(() => setDevIdentities([]));
  }, []);

  useEffect(() => {
    if (!loadedRef.current || !panelLayoutReady) return;
    if (isSafePanelLayout(panelLayout)) localStorage.setItem(PANEL_LAYOUT_KEY, JSON.stringify(panelLayout));
    else localStorage.removeItem(PANEL_LAYOUT_KEY);
  }, [panelLayout, panelLayoutReady]);

  useEffect(() => {
    if (!panelLayoutReady || !ready) return;
    const shell = flowShellRef.current;
    if (!shell) return;

    const syncFlowViewportSize = () => {
      const rect = shell.getBoundingClientRect();
      const width = Math.max(0, Math.round(rect.width));
      const height = Math.max(0, Math.round(rect.height));
      if (width === 0 || height === 0) return;
      setFlowViewportSize((current) => current.width === width && current.height === height
        ? current
        : { width, height });
    };

    syncFlowViewportSize();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", syncFlowViewportSize);
      return () => window.removeEventListener("resize", syncFlowViewportSize);
    }

    const observer = new ResizeObserver(syncFlowViewportSize);
    observer.observe(shell);
    return () => observer.disconnect();
  }, [panelLayoutReady, ready, readerActive]);

  const activeCustomer = customers.find((customer) => customer.id === activeCustomerId);
  const activeTopology = topologies.find((topology) => topology.id === activeTopologyId);
  const currentTopologies = topologies.filter((topology) => topology.customerId === activeCustomerId);
  const activeSite = sites.find((site) => site.id === activeTopology?.siteId);
  const availableSites = editableSites(currentUser, sites);
  const canUseUnspecifiedSite = !USE_SERVER_STORAGE && ready && availableSites.length === 0;
  const canCreateWithSelectedSite = availableSites.length > 0;
  const canSubmitSiteScopedCreate = canCreateWithSelectedSite || canUseUnspecifiedSite;
  const canCreateRecords = permissions.canCreate;
  const canWriteActiveTopology = Boolean(activeTopologyId) && ((localEditing && !USE_SERVER_STORAGE) || canWriteTopology(currentUser, activeTopology));
  const canManageGroups = LOCAL_BETA_BUILD && canWriteActiveTopology;
  const actionGroup = groupAction && groupAction.topologyId === activeTopologyId
    ? project.groups.find(group => group.id === groupAction.id) : undefined;
  const canManageActiveCustomer = currentUser?.role === "boss" || canWriteActiveTopology;
  const canDeleteActiveCustomer = (localEditing && !USE_SERVER_STORAGE) || currentUser?.role === "boss";
  const isPilotProfile = runtimeCapabilities?.profile === "pilot";
  const canUseFullExport = !isPilotProfile || (Boolean(runtimeCapabilities?.capabilities.pilotFullExport) && currentUser?.role === "boss");

  const selectedDevice = selection?.kind === "device" ? project.devices.find((device) => device.id === selection.id) : undefined;
  const selectedLink = selection?.kind === "link" ? project.links.find((link) => link.id === selection.id) : undefined;
  const topologyCollapseOverrides = useMemo(
    () => groupCollapseOverrides[activeTopologyId ?? ""] ?? {},
    [activeTopologyId, groupCollapseOverrides],
  );
  const effectiveProject = useMemo<Project>(() => ({
    ...project,
    groups: project.groups.map((group) => topologyCollapseOverrides[group.id] === undefined
      ? group
      : { ...group, collapsed: topologyCollapseOverrides[group.id] }),
  }), [project, topologyCollapseOverrides]);
  const canvasProject = useMemo(() => buildCanvasProject(effectiveProject), [effectiveProject]);
  const totalDeviceQuantity = useMemo(
    () => project.devices.reduce((sum, device) => sum + deviceQuantity(device), 0),
    [project.devices],
  );

  const derivedNodes = useMemo(
    () => canvasProject.devices.map((device) => deviceToNode(device, selection?.kind === "device" && selection.id === device.id)),
    [canvasProject.devices, selection],
  );
  const [flowNodes, setFlowNodes] = useState<Node[]>(derivedNodes);
  const draggingNodeRef = useRef(false);
  const latestNodePositionsRef = useRef(new Map<string, { x: number; y: number }>());

  useEffect(() => {
    latestNodePositionsRef.current = new Map(derivedNodes.map((node) => [node.id, node.position]));
    if (!draggingNodeRef.current) setFlowNodes(derivedNodes);
  }, [derivedNodes]);

  const initialFitKey = activeTopologyId ?? "unscoped-topology";
  const topologyNodeSetKey = useMemo(
    () => JSON.stringify(canvasProject.devices.map((device) => device.id).sort()),
    [canvasProject.devices],
  );
  const flowNodeSetKey = useMemo(
    () => JSON.stringify(flowNodes.map((node) => node.id).sort()),
    [flowNodes],
  );
  useEffect(() => {
    if (!panelLayoutReady || !ready || !flowInstance || flowViewportSize.width === 0 || flowViewportSize.height === 0) return;
    if (canvasProject.devices.length === 0) {
      if (fittedTopologyRef.current === initialFitKey) fittedTopologyRef.current = undefined;
      return;
    }
    if (fittedTopologyRef.current === initialFitKey || flowNodeSetKey !== topologyNodeSetKey) return;

    let frame = 0;
    let attempts = 0;
    let cancelled = false;
    const fitWhenMeasured = () => {
      const measuredNodes = flowInstance.getNodes();
      const measuredNodeSetKey = JSON.stringify(measuredNodes.map((node) => node.id).sort());
      const nodesReady = measuredNodeSetKey === topologyNodeSetKey
        && measuredNodes.every((node) => Boolean(node.measured?.width && node.measured?.height));
      if ((!flowInstance.viewportInitialized || !nodesReady) && attempts < 12) {
        attempts += 1;
        frame = window.requestAnimationFrame(fitWhenMeasured);
        return;
      }
      if (cancelled || !flowInstance.viewportInitialized || !nodesReady) return;
      void flowInstance.fitView({ padding: 0.12, minZoom: 0.25, maxZoom: 1.2, duration: 0 }).then((fitted) => {
        if (fitted && !cancelled) fittedTopologyRef.current = initialFitKey;
      });
    };

    frame = window.requestAnimationFrame(fitWhenMeasured);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [canvasProject.devices.length, flowInstance, flowNodeSetKey, flowViewportSize.height, flowViewportSize.width, initialFitKey, panelLayoutReady, ready, topologyNodeSetKey]);

  const edges = useMemo(
    () => canvasProject.links.map((link) => linkToEdge(link, selection?.kind === "link" && selection.id === link.id, canvasProject)),
    [canvasProject, selection],
  );
  const renderedCanvasLinks = useMemo(
    () => [...canvasProject.links].sort((left, right) =>
      Number(selection?.kind === "link" && selection.id === left.id)
      - Number(selection?.kind === "link" && selection.id === right.id)),
    [canvasProject.links, selection],
  );
  const routeMap = useMemo(
    () => routeTopologyLinks(canvasProject, renderedCanvasLinks),
    [canvasProject, renderedCanvasLinks],
  );

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    if (!canWriteActiveTopology) return;
    setFlowNodes((currentNodes) => {
      const updatedNodes = applyNodeChanges(changes, currentNodes);
      latestNodePositionsRef.current = new Map(updatedNodes.map((node) => [node.id, node.position]));
      return updatedNodes;
    });
  }, [canWriteActiveTopology]);

  const onNodeDrag: OnNodeDrag = useCallback((_, node) => {
    if (!canWriteActiveTopology) return;
    latestNodePositionsRef.current.set(node.id, node.position);
    setFlowNodes((currentNodes) =>
      currentNodes.map((currentNode) =>
        currentNode.id === node.id ? { ...currentNode, position: node.position } : currentNode,
      ),
    );
  }, [canWriteActiveTopology]);

  const onNodeDragStop: OnNodeDrag = useCallback((_, node) => {
    draggingNodeRef.current = false;
    if (!canWriteActiveTopology) return;
    const nextPosition = latestNodePositionsRef.current.get(node.id) ?? node.position;
    setFlowNodes((currentNodes) =>
      currentNodes.map((currentNode) =>
        currentNode.id === node.id ? { ...currentNode, position: nextPosition } : currentNode,
      ),
    );
    setProject((current) => ({
      ...current,
      devices: current.devices.map((device) => {
        if (device.id !== node.id) return device;
        if (device.x === nextPosition.x && device.y === nextPosition.y) return device;
        return { ...device, x: nextPosition.x, y: nextPosition.y };
      }),
    }));
  }, [canWriteActiveTopology, setProject]);

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    applyEdgeChanges(changes, edges);
  }, [edges]);

  async function addDevice(data: FormData) {
    if (!canWriteActiveTopology) {
      setNotice("目前身分沒有編輯此拓樸的權限");
      return;
    }
    const quantity = Math.max(1, Math.min(MAX_DEVICE_QUANTITY, Math.trunc(Number(data.get("quantity")) || 1)));
    const name = clean(data.get("name")) || "新設備";
    const type = (clean(data.get("type")) || "client") as DeviceType;
    const username = USE_SERVER_STORAGE ? clean(data.get("username")) : "";
    const password = USE_SERVER_STORAGE ? clean(data.get("password")) : "";
    const addition: Device = {
      id: uid("dev"),
      name,
      type,
      ip: clean(data.get("ip")),
      mac: clean(data.get("mac")),
      model: clean(data.get("model")),
      location: clean(data.get("location")),
      url: clean(data.get("url")),
      quantity,
      groupId: clean(data.get("groupId")) || undefined,
      x: 80 + (project.devices.length % 4) * 240,
      y: 100 + Math.floor(project.devices.length / 4) * 170,
    };
    await setProject((current) => ({ ...current, devices: [...current.devices, addition] }));
    if (useTopologyStore.getState().writeError) return;
    setSelection({ kind: "device", id: addition.id });
    setShowDeviceForm(false);
    try {
      if (username || password) await saveDeviceCredential(addition.id, username, password);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "帳密儲存失敗。");
      return;
    }
    setNotice(`已新增數量型節點：${name} x${quantity}`);
  }

  async function addLink(data: FormData) {
    if (!canWriteActiveTopology) {
      setNotice("目前身分沒有編輯此拓樸的權限");
      return;
    }
    const link: Link = {
      id: uid("link"),
      from: clean(data.get("from")),
      to: clean(data.get("to")),
      kind: (clean(data.get("kind")) || "wired") as Link["kind"],
      fromPort: clean(data.get("fromPort")),
      toPort: clean(data.get("toPort")),
      vlan: clean(data.get("vlan")),
      speed: clean(data.get("speed")),
    };
    const error = validateLink(project, link);
    if (error) {
      setNotice(error);
      return;
    }
    await setProject((current) => {
      if (validateLink(current, link)) throw new Error("Link endpoints changed");
      return { ...current, links: [...current.links, link] };
    });
    if (useTopologyStore.getState().writeError) return;
    setSelection({ kind: "link", id: link.id });
    setShowLinkForm(false);
    setNotice("連線已建立");
  }

  async function addGroup(data: FormData) {
    if (!canWriteActiveTopology) {
      setNotice("目前身分沒有編輯此拓樸的權限");
      return;
    }
    const group: Group = {
      id: uid("group"),
      name: clean(data.get("name")) || "新容器",
      kind: (clean(data.get("kind")) || "site") as Group["kind"],
      color: clean(data.get("color")) || "#526cf5",
      collapsed: false,
    };
    await setProject((current) => ({ ...current, groups: [...current.groups, group] }));
    if (useTopologyStore.getState().writeError) return;
    setShowGroupForm(false);
    setNotice("容器已建立，可在設備資料中指定");
  }

  function openGroupAction(id: string, type: "edit" | "delete") {
    if (!canManageGroups || saving || groupBusyRef.current || !activeTopologyId) return;
    if (!project.groups.some(group => group.id === id)) return;
    setGroupError("");
    setGroupAction({ type, id, topologyId: activeTopologyId });
  }

  function closeGroupAction() {
    if (groupBusyRef.current) return;
    setGroupAction(undefined);
    setGroupError("");
  }

  async function commitGroupChange(transform: (current: Project) => GroupOperationResult, success: string) {
    if (!canManageGroups || !groupAction || groupAction.topologyId !== activeTopologyId ||
      saving || groupBusyRef.current || !actionGroup) return;
    const { topologyId, id } = groupAction;
    try {
      const preview = transform(project);
      if (preview.status !== "changed") { setGroupError("容器已不存在，資料未變更。"); return; }
      validateProject(preview.project, { allowGovernance: LOCAL_BETA_BUILD && !USE_SERVER_STORAGE });
    } catch { setGroupError("請確認容器名稱、分類與識別色。"); return; }
    groupBusyRef.current = true;
    setGroupBusy(true);
    setGroupError("");
    // Observe the committed snapshot, not the form draft or an optimistic UI update.
    const committed = await new Promise<boolean>(resolve => {
      let expected: Project | undefined;
      const unsubscribe = useTopologyStore.subscribe(state => {
        if (state.saving) return;
        unsubscribe();
        const saved = state.topologies.find(topology => topology.id === topologyId)?.project;
        resolve(!state.writeError && expected !== undefined && JSON.stringify(saved) === JSON.stringify(expected));
      });
      try {
        void setProject(current => {
          const state = useTopologyStore.getState();
          const topology = state.topologies.find(candidate => candidate.id === topologyId);
          const writable = (state.localEditing && !USE_SERVER_STORAGE) || canWriteTopology(state.currentUser, topology);
          if (!LOCAL_BETA_BUILD || !writable || state.activeTopologyId !== topologyId) throw new Error("Group write unavailable");
          const result = transform(current);
          if (result.status !== "changed") throw new Error("Group no longer exists");
          expected = validateProject(result.project, { allowGovernance: LOCAL_BETA_BUILD && !USE_SERVER_STORAGE });
          return expected;
        }).catch(() => { unsubscribe(); resolve(false); });
        if (!useTopologyStore.getState().saving) { unsubscribe(); resolve(false); }
      } catch { unsubscribe(); resolve(false); }
    });
    groupBusyRef.current = false;
    setGroupBusy(false);
    if (!committed) {
      setGroupError(useTopologyStore.getState().writeError || "容器變更未儲存，請重新確認後再試。");
      return;
    }
    if (groupAction.type === "delete") {
      setGroupCollapseOverrides(current => {
        const overrides = { ...(current[topologyId] ?? {}) };
        delete overrides[id];
        return { ...current, [topologyId]: overrides };
      });
    }
    setGroupAction(undefined);
    if (useTopologyStore.getState().activeTopologyId === topologyId) setNotice(success);
  }

  async function editGroup(data: FormData) {
    if (!groupAction || !canManageGroups) return;
    const id = groupAction.id;
    const patch = { name: clean(data.get("name")), kind: clean(data.get("kind")) as Group["kind"], color: clean(data.get("color")).toLowerCase() };
    await commitGroupChange(current => editTopologyGroup(current, id, patch), "容器已更新");
  }

  async function deleteGroup() {
    if (!groupAction || !canManageGroups) return;
    const id = groupAction.id;
    await commitGroupChange(current => deleteTopologyGroupKeepMembers(current, id), "容器已刪除，設備與連線已保留");
  }

  async function autoLayout() {
    if (!canWriteActiveTopology) {
      setNotice("目前身分沒有編輯此拓樸的權限");
      return;
    }
    setNotice("正在整理拓樸...");
    const resolvedMode = resolveLayoutMode(project, layoutMode);
    const modeLabel = LAYOUT_LABELS[resolvedMode];
    const before = projectSnapshot(project);
    const laidOut = await layoutByMode(project, layoutMode);
    await setProject(current => {
      if (projectSnapshot(current) !== before) throw new GovernanceError("EAM_STALE_PREVIEW");
      return laidOut;
    });
    if (useTopologyStore.getState().writeError) return;
    setNotice(`${modeLabel} 整理完成。${LAYOUT_DESCRIPTIONS[resolvedMode]} 已分散共用端點與平行連線位置。`);
  }

  async function addCustomer(data: FormData) {
    if (!governanceGuard.current()) return;
    const name = clean(data.get("name"));
    if (!name) {
      setNotice("請輸入客戶名稱");
      return;
    }
    await createCustomer(name, clean(data.get("siteId")) || undefined);
    setSelection(undefined);
    setShowCustomerForm(false);
    setNotice(`已建立客戶：${name}`);
  }

  async function addTopology(data: FormData) {
    if (!governanceGuard.current()) return;
    const name = clean(data.get("name")) || "新拓樸";
    const copyCurrent = clean(data.get("copyCurrent")) === "on";
    const selectedSiteId = clean(data.get("siteId")) || undefined;
    if (!selectedSiteId && !canUseUnspecifiedSite) {
      setNotice(USE_SERVER_STORAGE ? "目前帳號沒有可建立拓樸的站點。" : "站點資料尚未載入完成，請稍後再試。");
      return;
    }
    const confirmation = copyCurrent && activeTopology ? confirmGovernanceLoss([activeTopology], "copy") : undefined;
    if (confirmation === false) return;
    await createTopology(name, copyCurrent, selectedSiteId, confirmation);
    setSelection(undefined);
    setShowTopologyForm(false);
    setNotice(`已建立拓樸：${name}`);
  }

  async function prepareImport(files: FileList | File[] | null) {
    if (!files?.length) return;
    const generation = ++importGeneration.current;
    setImportPlan(undefined);
    setImportBusy(true);
    setWarningAcknowledged(false);
    try {
      const fileList = [...files];
      const metadataPlan = buildImportPlanFromFileDescriptors(fileList.map((file) => ({
        name: file.name,
        size: file.size,
        type: file.type,
        lastModified: file.lastModified,
      })));
      if (metadataPlan) {
        setImportPlan(metadataPlan);
        setImportName(metadataPlan.suggestedName);
        setNotice("Import preview is blocked before file contents are read. Fix the selected files and try again.");
        return;
      }
      const sources = await Promise.all(fileList.map(async (file) => ({
        name: file.name,
        size: file.size,
        type: file.type,
        lastModified: file.lastModified,
        text: await file.text(),
      })));
      const plan = buildImportPlan(sources);
      if (generation !== importGeneration.current) return;
      setImportPlan(plan);
      setImportName(plan.suggestedName);
      setNotice(plan.canApply ? "Import preview is ready. Nothing is written until confirmation." : "Import preview is blocked. Fix or exclude blocking items before writing.");
    } finally {
      if (generation === importGeneration.current) setImportBusy(false);
    }
  }

  async function confirmImport() {
    if (!governanceGuard.current()) return;
    if (importApplying.current) return;
    if (importMode === "document" && (!importPlan || !documentImportBridge.current?.canApply(importPlan, warningAcknowledged))) {
      setNotice("來源或欄位對照已變更，請重新產生預覽並確認警告。");
      return;
    }
    const blockingIssues = importPlan?.issues.some((issue) => issue.blocking === true || issue.severity === "error") ?? false;
    if (!importPlan || !importPlan.canApply || blockingIssues || importPlan.summary.missingBlocking > 0) {
      setNotice("Import plan is blocked. Re-open preview and resolve blocking items before writing.");
      return;
    }
    if ((importPlan.summary.missingWarnings > 0 || importPlan.issues.some((issue) => issue.severity === "warning")) && !warningAcknowledged) {
      setNotice("Warning items require acknowledgement before import.");
      return;
    }
    if (importStrategy === "new" && !canCreateRecords) {
      setNotice("目前角色沒有建立新拓樸的權限。");
      return;
    }
    if (importStrategy !== "new" && !canWriteActiveTopology) {
      setNotice("目前角色沒有修改此拓樸的權限。");
      return;
    }
    if (!["new", "merge", "replace"].includes(importStrategy) || (importStrategy === "new" && !importName.trim())) {
      setNotice("請確認匯入策略與拓樸名稱。");
      return;
    }
    if (!importPreview || !importTarget) { setNotice("匯入結果不合規或超過容量，請修正後重新預覽。"); return; }
    if (importStrategy === "replace" && !window.confirm(`將取代「${importTarget.name}」的全部設備、連線與群組，並移除 ${governanceOmission(importTarget.project).records} 筆治理與 ${governanceOmission(importTarget.project).events} 筆歷史。來源將成為完整新快照。確認取代？`)) return;

    importApplying.current = true;
    setImportBusy(true);
    try {
      ProjectSchema.parse(importPlan.project);
      await importProject(importPreview.project, importStrategy, importPreview.name, activeTopology?.siteId, {
        operation: importPreview, warningAcknowledged,
        replaceSnapshot: importStrategy === "replace" ? importPreview.before : undefined,
      });
      setSelection(undefined);
      setShowTransfer(undefined);
      setImportPlan(undefined);
      setImportStrategy("new");
      setWarningAcknowledged(false);
      documentImportBridge.current = undefined;
      setNotice(`匯入完成：${importPlan.summary.devices} 個設備、${importPlan.summary.links} 條連線、${importPlan.summary.groups} 個群組。`);
    } catch {
      setNotice("匯入尚未完成。儲存失敗可重試；若目標已變更，請重新選檔預覽。原資料不會被過期預覽覆蓋。");
    } finally {
      importApplying.current = false;
      setImportBusy(false);
    }
  }

  function excludeImportDevice(deviceId: string) {
    if (importMode === "document") { documentImportBridge.current?.exclude(deviceId); return; }
    if (!importPlan) return;
    const affectedLinks = importPlan.project.links.filter((link) => link.from === deviceId || link.to === deviceId).length;
    const affectedCredentials = importPlan.maskedCredentials.filter((credential) => credential.projectDeviceId === deviceId).length;
    const device = importPlan.project.devices.find((item) => item.id === deviceId);
    const ok = window.confirm(`Exclude ${device?.name ?? deviceId}? This also excludes ${affectedLinks} links and ${affectedCredentials} masked credential rows.`);
    if (!ok) return;
    const nextPlan = applyImportPlanExclusions(importPlan, { deviceIds: [deviceId] });
    setImportPlan(nextPlan);
    setWarningAcknowledged(false);
    setNotice(nextPlan.canApply ? "Incomplete device excluded and import plan revalidated." : "Plan revalidated; blocking items remain.");
  }

  function excludeMissingInfo(id: string) {
    if (!importPlan) return;
    if (importMode === "document") {
      const item = importPlan.missingInfo.find((item) => item.id === id);
      if (item?.entityId) documentImportBridge.current?.exclude(item.entityId);
      return;
    }
    const ok = window.confirm("Exclude this blocking item and re-run validation?");
    if (!ok) return;
    const nextPlan = applyImportPlanExclusions(importPlan, { missingInfoIds: [id] });
    setImportPlan(nextPlan);
    setWarningAcknowledged(false);
    setNotice(nextPlan.canApply ? "Incomplete item excluded and import plan revalidated." : "Plan revalidated; blocking items remain.");
  }

  function exportJson(safe: boolean) {
    if (!safe && !canUseFullExport) {
      setNotice("Internal Pilot 預設禁用完整匯出，請使用安全分享版。");
      return;
    }
    if (!safe && !window.confirm("下載目前拓樸的完整 JSON？\n\n包含設備、連線、群組、座標、IP、MAC、管理網址、實體位置，以及設備治理、個資與歷史（如有）。有治理的 JSON v2 需支援 EAM 的版本還原。\n不含帳密、其他客戶或拓樸、瀏覽器設定。請只交給可信任的接收者。")) return;
    const name = (activeTopology?.name || "topology").replace(/[\\/:*?"<>|]+/g, "-");
    downloadText(
      `${name}${safe ? "-safe" : hasGovernance(project) ? "-eam-v2" : ""}.json`,
      projectExportToJson(project, { safe, topologyName: activeTopology?.name }),
      "application/json;charset=utf-8",
    );
  }

  async function readMaskedCredentialsForExport(): Promise<{ credentials: MaskedCredentialRow[]; denied: boolean }> {
    if (!activeTopologyId) return { credentials: [], denied: false };
    try {
      const response = await fetch(`/api/credentials?topologyId=${encodeURIComponent(activeTopologyId)}`, {
        cache: "no-store",
        headers: devUserEmail ? { "x-nettopo-dev-user-email": devUserEmail } : undefined,
      });
      if (response.status === 403) return { credentials: [], denied: true };
      if (!response.ok) return { credentials: [], denied: false };
      const payload = await response.json() as { credentials?: DeviceCredentialRecord[] };
      return {
        denied: false,
        credentials: (payload.credentials ?? []).map((credential) => ({
          projectDeviceId: credential.projectDeviceId,
          deviceName: project.devices.find((device) => device.id === credential.projectDeviceId)?.name,
          kind: credential.kind,
          usernameMasked: credential.usernameMasked,
          secretMasked: "********" as const,
          keyVersion: credential.keyVersion,
          lastRotatedAt: credential.lastRotatedAt,
        })),
      };
    } catch {
      return { credentials: [], denied: false };
    }
  }

  async function exportCsvBundle(safe: boolean) {
    const omitted = governanceOmission(project);
    if (hasGovernance(project) && !window.confirm(`CSV 五檔不含設備治理／歷史：將省略 ${omitted.records} 筆治理與 ${omitted.events} 筆歷史。完整備份請選完整 JSON。仍要匯出？`)) return;
    if (!safe && !canUseFullExport) {
      setNotice("Internal Pilot 預設禁用完整 CSV，請使用安全 CSV。");
      return;
    }
    if (!safe && !window.confirm("下載目前拓樸的完整 CSV 組合？\n\n會保留 IP、MAC、管理網址與實體位置，但不包含明文帳密，也不是所有客戶與拓樸的整庫備份。請確認接收對象可查看這些資料。")) return;
    setImportBusy(true);
    try {
      const credentialResult = await readMaskedCredentialsForExport();
      setCredentialExportNotice(credentialResult.denied
      ? "目前身分沒有讀取遮蔽帳密的權限，ZIP 不會包含 credentials.masked.csv 資料列。"
        : credentialResult.credentials.length === 0
          ? "沒有可匯出的遮蔽帳密資料列。"
          : `已加入 ${credentialResult.credentials.length} 筆遮蔽帳密資料列。`);
      const name = (activeTopology?.name || "topology").replace(/[\/:*?"<>|]+/g, "-");
      const zip = await projectToCsvBundleZip(project, {
        safe,
        governanceOmissionSnapshot: hasGovernance(project) ? projectSnapshot(project) : undefined,
        maskedCredentials: credentialResult.denied ? [] : credentialResult.credentials,
      });
      downloadBinary(`${name}-topology-csv-bundle.zip`, zip, "application/zip");
      setNotice("CSV bundle ZIP exported.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "CSV bundle export failed.");
    } finally {
      setImportBusy(false);
    }
  }

  async function renameActiveCustomer(data: FormData) {
    if (!activeCustomerId) return;
    const name = clean(data.get("name"));
    if (!name) {
      setNotice("請輸入客戶名稱");
      return;
    }
    await renameCustomer(activeCustomerId, name);
    setCustomerAction(undefined);
    setNotice(`客戶已改名為：${name}`);
  }

  async function renameActiveTopology(data: FormData) {
    if (!activeTopologyId) return;
    const name = clean(data.get("name"));
    if (!name) {
      setNotice("請輸入拓樸名稱");
      return;
    }
    await renameTopology(activeTopologyId, name);
    setTopologyAction(undefined);
    setNotice(`拓樸已改名為：${name}`);
  }

  function confirmGovernanceLoss(rows: TopologyRecord[], mode: "copy" | "delete"): GovernanceConfirmation | false | undefined {
    if (!rows.some(row => hasGovernance(row.project))) return undefined;
    const records = rows.reduce((sum, row) => sum + (row.project.governance?.records.length ?? 0), 0);
    const events = rows.reduce((sum, row) => sum + (row.project.governance?.events.length ?? 0), 0);
    if (!window.confirm(mode === "copy"
      ? `只複製拓樸，不複製治理與歷史。\n省略 ${records} 筆治理及 ${events} 筆異動，原件保留。\n此工程候選尚未開放完整 JSON 交接。繼續？`
      : `永久移除 ${rows.reduce((sum, row) => sum + row.project.devices.length, 0)} 個設備、${rows.reduce((sum, row) => sum + row.project.links.length, 0)} 條連線、${records} 筆治理及 ${events} 筆異動。\n此工程候選尚未開放完整 JSON 備份。確定刪除？`)) return false;
    return { snapshots: Object.fromEntries(rows.map(row => [row.id, projectSnapshot(row.project)])) };
  }
  async function duplicateActiveCustomer() {
    if (!activeCustomerId || !activeCustomer) return;
    if (!governanceGuard.current()) return;
    const confirmation = confirmGovernanceLoss(topologies.filter(row => row.customerId === activeCustomerId), "copy");
    if (confirmation === false) return;
    try { await duplicateCustomer(activeCustomerId, confirmation); } catch { setNotice("複製未完成，請重新確認；原資料保留。"); return; }
    setSelection(undefined);
    setCustomerAction(undefined);
    setNotice(`已複製客戶：${activeCustomer.name}`);
  }

  async function duplicateActiveTopology() {
    if (!activeTopologyId || !activeTopology) return;
    if (!governanceGuard.current()) return;
    const confirmation = confirmGovernanceLoss([activeTopology], "copy");
    if (confirmation === false) return;
    try { await duplicateTopology(activeTopologyId, confirmation); } catch { setNotice("複製未完成，請重新確認；原資料保留。"); return; }
    setSelection(undefined);
    setTopologyAction(undefined);
    setNotice(`已複製拓樸：${activeTopology.name}`);
  }

  async function deleteActiveCustomer() {
    if (!activeCustomerId || !activeCustomer) return;
    const name = activeCustomer.name;
    if (!governanceGuard.current()) return;
    const confirmation = confirmGovernanceLoss(topologies.filter(row => row.customerId === activeCustomerId), "delete");
    if (confirmation === false) return;
    try { await deleteCustomer(activeCustomerId, confirmation); } catch { setNotice("刪除未完成，請重新確認；原資料保留。"); return; }
    setSelection(undefined);
    setCustomerAction(undefined);
    setNotice(`已刪除客戶：${name}`);
  }

  async function deleteActiveTopology() {
    if (!activeTopologyId || !activeTopology) return;
    const name = activeTopology.name;
    if (!governanceGuard.current()) return;
    const confirmation = confirmGovernanceLoss([activeTopology], "delete");
    if (confirmation === false) return;
    try { await deleteTopology(activeTopologyId, confirmation); } catch { setNotice("刪除未完成，請重新確認；原資料保留。"); return; }
    setSelection(undefined);
    setTopologyAction(undefined);
    setNotice(`已刪除拓樸：${name}`);
  }

  async function updateDevice(id: string, data: FormData) {
    if (!canWriteActiveTopology) {
      setNotice("目前身分沒有編輯此拓樸的權限");
      return;
    }
    const nextType = (clean(data.get("type")) || "client") as DeviceType;
    const username = USE_SERVER_STORAGE ? clean(data.get("username")) : "";
    const password = USE_SERVER_STORAGE ? clean(data.get("password")) : "";
    await setProject((current) => ({
      ...current,
      devices: current.devices.map((device) => device.id === id ? {
        ...device,
        name: clean(data.get("name")) || device.name,
        type: TYPE_MAP[nextType] ? nextType : device.type,
        ip: clean(data.get("ip")),
        mac: clean(data.get("mac")),
        model: clean(data.get("model")),
        location: clean(data.get("location")),
        url: clean(data.get("url")),
        quantity: Math.max(1, Math.min(MAX_DEVICE_QUANTITY, Math.trunc(Number(data.get("quantity")) || 1))),
        groupId: clean(data.get("groupId")) || undefined,
      } : device),
    }));
    if (useTopologyStore.getState().writeError) { setNotice("設備未保存；分類與數量需相容，請在設備治理預覽中一併修改。"); return; }
    try {
      if (username || password) await saveDeviceCredential(id, username, password);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "帳密儲存失敗。");
      return;
    }
    setNotice("設備資料已更新");
  }

  async function toggleGroupCollapsed(groupId: string) {
    const group = effectiveProject.groups.find((candidate) => candidate.id === groupId);
    if (!group) return;
    const collapsed = !group.collapsed;
    if (collapsed && selectedDevice?.groupId === groupId && !governanceGuard.current()) return;
    const topologyId = activeTopologyId ?? "";
    if (canWriteActiveTopology) {
      await setProject((current) => ({
        ...current,
        groups: current.groups.map((candidate) => candidate.id === groupId ? { ...candidate, collapsed } : candidate),
      }));
      if (useTopologyStore.getState().writeError) return;
    }
    setGroupCollapseOverrides((current) => ({
      ...current,
      [topologyId]: { ...(current[topologyId] ?? {}), [groupId]: collapsed },
    }));
    if (collapsed && selectedDevice?.groupId === groupId) setSelection(undefined);
    setNotice(`${group.name} 已${collapsed ? "折疊" : "展開"}${canWriteActiveTopology ? "並儲存狀態" : "（僅套用於目前檢視）"}`);
  }

  async function updateLink(id: string, data: FormData) {
    if (!canWriteActiveTopology) {
      setNotice("目前身分沒有編輯此拓樸的權限");
      return;
    }
    const next: Link = {
      id,
      from: clean(data.get("from")),
      to: clean(data.get("to")),
      kind: (clean(data.get("kind")) || "wired") as Link["kind"],
      fromPort: clean(data.get("fromPort")),
      toPort: clean(data.get("toPort")),
      vlan: clean(data.get("vlan")),
      speed: clean(data.get("speed")),
    };
    const error = validateLink(project, next, id);
    if (error) {
      setNotice(error);
      return;
    }
    const original = project.links.find(link => link.id === id);
    await setProject((current) => {
      const latest = current.links.find(link => link.id === id);
      if (!latest || !original || !sameConnection(latest, original) || validateLink(current, next, id)) {
        throw new Error("Link endpoints changed");
      }
      return { ...current, links: current.links.map(link => link.id === id ? next : link) };
    });
    if (useTopologyStore.getState().writeError) return;
    setNotice("連線資料已更新");
  }

  async function removeSelected() {
    if (!canWriteActiveTopology) {
      setNotice("目前身分沒有編輯此拓樸的權限");
      return;
    }
    if (!selection) return;
    if (!governanceGuard.current()) return;
    if (selection.kind === "device") {
      if (LOCAL_BETA_BUILD && activeTopologyId) {
        const records = project.governance?.records.filter(record => record.deviceId === selection.id).length ?? 0;
        const events = project.governance?.events.filter(event => event.deviceId === selection.id).length ?? 0;
        const links = project.links.filter(link => link.from === selection.id || link.to === selection.id).length;
        if (!window.confirm(`永久移除此設備、${links} 條連線、${records} 筆治理及 ${events} 筆異動？\n退役不需要刪除設備。此工程候選尚未開放完整備份。`)) return;
        try { await removeGovernedDevice(activeTopologyId, selection.id, { snapshots: { [activeTopologyId]: projectSnapshot(project) } }); }
        catch { setNotice("設備未刪除，資料已變更或無法保存，請重新確認。"); return; }
      } else await setProject((current) => ({
        ...current,
        devices: current.devices.filter((device) => device.id !== selection.id),
        links: current.links.filter((link) => link.from !== selection.id && link.to !== selection.id),
      }));
      if (useTopologyStore.getState().writeError) return;
      setNotice("設備與相關連線已移除");
    } else {
      await setProject((current) => ({ ...current, links: current.links.filter((link) => link.id !== selection.id) }));
      if (useTopologyStore.getState().writeError) return;
      setNotice("連線已移除");
    }
    setSelection(undefined);
  }

  async function logoutFromWorkspace() {
    leaveReader();
    const isPilotRuntime = runtimeCapabilities?.profile === "pilot";
    const logoutEndpoint = isPilotRuntime ? "/api/pilot/session" : "/api/dev/session";
    await fetch(logoutEndpoint, {
      method: "DELETE",
      headers: isPilotRuntime ? { "Content-Type": "application/json" } : undefined,
    }).catch(() => undefined);
    sessionStorage.removeItem(LOGIN_SESSION_KEY);
    window.location.reload();
  }

  return (
    <main className="app-shell" data-workspace-mode={readerActive ? "reader" : "editor"}>
      <header className="topbar">
        {localEditing && <div className="development-banner" role="status" data-local-beta="true">本機試用模式｜資料只保存在此瀏覽器設定檔</div>}
        {unavailableTopologies.length > 0 && <div className="eam-unavailable" role="alert">{unavailableTopologies.length} 份拓樸含此版本無法開啟的治理資料，已隔離，原資料保留。</div>}
        {runtimeCapabilities && runtimeCapabilities.profile === "pilot" && (
          <div className="development-banner pilot-banner">
            INTERNAL PILOT · synthetic test data only · do not enter production credentials
          </div>
        )}
        {runtimeCapabilities && ["development", "test"].includes(runtimeCapabilities.profile) && (
          <div className="development-banner">
            DEVELOPMENT MODE · demoAuth={String(runtimeCapabilities.capabilities.demoAuth)} · devIdentityOverride={String(runtimeCapabilities.capabilities.devIdentityOverride)} · demoSeed={String(runtimeCapabilities.capabilities.demoSeed)}
          </div>
        )}
        <div className="brand">
          <span className="brand-mark">N</span>
          <div><strong>NetTopo Studio</strong><small>網路架構拓樸編輯器</small></div>
        </div>
        <div className="project-switcher" aria-label="客戶與拓樸切換">
          <div className="switcher-field">
            <label htmlFor="customer-select">客戶</label>
            <div className="switcher-row">
              <select
                id="customer-select"
                value={activeCustomerId ?? ""}
                onChange={(event) => {
                  if (!governanceGuard.current()) return;
                  leaveReader();
                  void selectCustomer(event.target.value);
                  setSelectionState(undefined);
                  setNotice("已切換客戶");
                }}
                disabled={!ready || customers.length === 0}
              >
                {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
              </select>
              <button className="mini-action" onClick={() => setShowCustomerForm(true)} disabled={readerActive || !canCreateRecords}>新增</button>
            </div>
            {!readerActive && <div className="switch-actions">
              <button onClick={() => setCustomerAction("rename")} disabled={!activeCustomerId || !canManageActiveCustomer}>改名</button>
              <button onClick={() => setCustomerAction("duplicate")} disabled={!activeCustomerId || !canCreateRecords}>複製</button>
              <button className="danger-link" onClick={() => setCustomerAction("delete")} disabled={!activeCustomerId || !canDeleteActiveCustomer}>刪除</button>
            </div>}
          </div>
          <div className="switcher-field">
            <label htmlFor="topology-select">拓樸</label>
            <div className="switcher-row">
              <select
                id="topology-select"
                value={activeTopologyId ?? ""}
                onChange={(event) => {
                  if (!governanceGuard.current()) return;
                  leaveReader();
                  void selectTopology(event.target.value);
                  setSelectionState(undefined);
                  setNotice("已切換拓樸");
                }}
                disabled={!ready || currentTopologies.length === 0}
              >
                {currentTopologies.map((topology) => <option key={topology.id} value={topology.id}>{topology.name}</option>)}
              </select>
              <button className="mini-action" onClick={() => setShowTopologyForm(true)} disabled={readerActive || !activeCustomerId || !canCreateRecords}>新增</button>
            </div>
            {!readerActive && <div className="switch-actions">
              <button onClick={() => setTopologyAction("rename")} disabled={!activeTopologyId || !canWriteActiveTopology}>改名</button>
              <button onClick={() => setTopologyAction("duplicate")} disabled={!activeTopologyId || !canCreateRecords}>複製</button>
              <button className="danger-link" onClick={() => setTopologyAction("delete")} disabled={!activeTopologyId || !canWriteActiveTopology}>刪除</button>
            </div>}
          </div>
          <div className="save-state">
            <div className="save-indicator" aria-label="儲存狀態">
              <span className={`saved-dot ${saving ? "saving" : ""}`} />
              <small role={writeError ? "alert" : undefined}>{writeError || (saving ? "儲存中" : "已自動儲存")}</small>
            </div>
            {ready && currentUser && (
              <aside className="session-profile" aria-label="登入者資料">
                <span className="session-avatar" aria-hidden="true">{currentUser.name.slice(0, 1)}</span>
                <span>
                  <small>登入者</small>
                  <strong title={currentUser.name}>{currentUser.name}</strong>
                  <em title={`${ROLE_LABELS[currentUser.role]} · ${currentUser.email}`}>{ROLE_LABELS[currentUser.role]} · {currentUser.email}</em>
                </span>
                <button onClick={() => void logoutFromWorkspace()} type="button" aria-label={`登出 ${currentUser.name}`}>登出</button>
              </aside>
            )}
          </div>
        </div>
        <div className="top-actions" aria-label="主要操作">
          {devIdentities.length > 0 && <label className="identity-picker">
            <span>測試身分</span>
            <select
              value={devUserEmail}
              onChange={(event) => {
                leaveReader();
                void setDevUserEmail(event.target.value);
                setSelection(undefined);
                setNotice("正在切換測試身分...");
              }}
            >
              <option value="">使用 Demo session 身分</option>
              {devIdentities.map((identity) => <option key={identity.email} value={identity.email}>{identity.label}</option>)}
            </select>
          </label>}
          <button className="mini-action" disabled={!ready || !activeTopologyId} onClick={() => {
            if (readerActive) leaveReader();
            else { setReaderDenied(false); setReaderPermit(undefined); setReaderScope(readerScopeKey); }
          }}>{readerActive ? "返回編輯器" : "唯讀檢視"}</button>
          {!readerActive && <><label className="layout-picker">
            <span>排版模式</span>
            <select value={layoutMode} onChange={(event) => setLayoutMode(event.target.value as LayoutMode)}>
              <option value="auto-detect">自動偵測</option>
              <option value="three-tier">三層式</option>
              <option value="spine-leaf">Spine-Leaf</option>
              <option value="layered">一般分層</option>
            </select>
          </label>
          <button className="mini-action" onClick={() => setShowTransfer("import")}>匯入</button>
          <button className="mini-action" onClick={() => setShowTransfer("export")}>匯出</button>
          <button className="secondary" onClick={autoLayout} disabled={!canWriteActiveTopology}>自動整理</button>
          <button className="primary" onClick={openPrint}>匯出 PDF</button></>}
        </div>
      </header>

      {!panelLayoutReady || !ready ? (
        <div className="workspace workspace-loading">
          <span>正在載入拓樸工作區...</span>
        </div>
      ) : readerActive ? (readerPermit === readerScopeKey
        ? <TrustedNetworkReader key={readerScopeKey} project={readerProject} scopeKey={readerScopeKey} onExit={leaveReader} />
        : <section className="workspace workspace-loading" role="status"><p>{readerDenied ? "無法確認目前的閱讀權限。" : "正在確認閱讀權限..."}</p><button type="button" onClick={leaveReader}>返回編輯器</button></section>
      ) : <PanelGroup
        className="workspace"
        defaultLayout={panelLayout}
        orientation="horizontal"
        resizeTargetMinimumSize={{ fine: 16, coarse: 28 }}
        onLayoutChanged={(layout) => {
          if (isSafePanelLayout(layout)) setPanelLayout(layout);
        }}
      >
        <Panel id="sidebar" className="workspace-panel sidebar-panel" minSize={PANEL_LIMITS.sidebar.minSize} maxSize={PANEL_LIMITS.sidebar.maxSize}>
          <aside className="sidebar">
            <nav className="tabs">
              <button className={tab === "devices" ? "active" : ""} onClick={() => setTab("devices")}>設備</button>
              <button className={tab === "links" ? "active" : ""} onClick={() => setTab("links")}>連線</button>
              <button className={tab === "groups" ? "active" : ""} onClick={() => setTab("groups")}>容器</button>
            </nav>

            {tab === "devices" && (
              <>
                <div className="panel-heading"><div><h2>設備清單</h2><p>{project.devices.length} 個節點 · {totalDeviceQuantity} 台設備</p></div>{canWriteActiveTopology && <button className="icon-button" onClick={() => setShowDeviceForm(true)}>+</button>}</div>
                {LOCAL_BETA_BUILD && <label className="eam-filter">生命週期篩選<select value={lifecycleFilter} onChange={event => setLifecycleFilter(event.target.value)}><option value="all">全部</option>{LIFECYCLE_STATUSES.map(status => <option key={status} value={status}>{LIFECYCLE_LABELS[status]}</option>)}</select></label>}
                <div className="device-list">
                  {project.devices.filter(device => lifecycleFilter === "all" || (project.governance?.records.find(record => record.deviceId === device.id)?.lifecycleStatus ?? "unknown") === lifecycleFilter).map((device) => (
                    <button key={device.id} className={`device-row ${selection?.kind === "device" && selection.id === device.id ? "selected" : ""}`} onClick={() => setSelection({ kind: "device", id: device.id })}>
                      <span className={`device-icon type-${device.type}`}>{TYPE_MAP[device.type].glyph}</span>
                      <span><strong>{device.name}{deviceQuantity(device) > 1 && ` x${deviceQuantity(device)}`}</strong><small>{TYPE_MAP[device.type].label} · {device.ip || "未設定 IP"}</small></span>
                    </button>
                  ))}
                </div>
                {canWriteActiveTopology && <button className="wide-button" onClick={() => setShowDeviceForm(true)}>+ 新增設備</button>}
              </>
            )}

            {tab === "links" && (
              <>
                <div className="panel-heading"><div><h2>實體與無線連線</h2><p>{project.links.length} 條連線</p></div>{canWriteActiveTopology && <button className="icon-button" onClick={() => setShowLinkForm(true)}>+</button>}</div>
                <div className="link-list">
                  {project.links.map((link) => {
                    const a = project.devices.find((device) => device.id === link.from);
                    const b = project.devices.find((device) => device.id === link.to);
                    return (
                      <button className={`link-row ${linkVisualClass(link)} ${selection?.kind === "link" && selection.id === link.id ? "selected" : ""}`} key={link.id} onClick={() => setSelection({ kind: "link", id: link.id })}>
                        <span>{link.kind === "wired" ? "--" : "~"}</span>
                        <div><strong>{a?.name} → {b?.name}</strong>
                          <small>來源：{link.from} ／ {link.fromPort || "未提供"}</small>
                          <small>目的：{link.to} ／ {link.toPort || "未提供"}</small>
                          <small>{link.speed || "未標示速率"} {link.vlan && `· VLAN ${link.vlan}`}</small>
                        </div>
                      </button>
                    );
                  })}
                </div>
                {canWriteActiveTopology && <button className="wide-button" onClick={() => setShowLinkForm(true)}>+ 建立連線</button>}
              </>
            )}

            {tab === "groups" && (
              <>
                <div className="panel-heading"><div><h2>架構容器</h2><p>分點、網域、VLAN</p></div>{canWriteActiveTopology && <button className="icon-button" onClick={() => setShowGroupForm(true)}>+</button>}</div>
                <div className="group-list">
                  {effectiveProject.groups.map((group) => {
                    const members = project.devices.filter((device) => device.groupId === group.id);
                    const quantity = members.reduce((sum, device) => sum + deviceQuantity(device), 0);
                    return (
                      <div className="group-row" key={group.id} data-group-id={group.id}>
                        <span style={{ background: group.color }} />
                        <div>
                          <strong>{group.name}</strong>
                          <small>{group.kind === "site" ? "分點" : group.kind === "domain" ? "網域" : "VLAN"} · {members.length} 節點 / {quantity} 台</small>
                        </div>
                        <div className="group-actions"><button
                          type="button"
                          className="group-toggle"
                          title={group.collapsed ? "展開群組" : "折疊群組"}
                          aria-label={group.collapsed ? `展開 ${group.name}` : `折疊 ${group.name}`}
                          aria-pressed={Boolean(group.collapsed)}
                          onClick={() => toggleGroupCollapsed(group.id)}
                          disabled={members.length === 0}
                        >
                          {group.collapsed ? "+" : "−"}
                        </button>
                        {canManageGroups && <>
                          <button type="button" className="group-action" title={`編輯容器 ${group.name}`} aria-label={`編輯容器 ${group.name}`} disabled={saving || groupBusy} onClick={() => openGroupAction(group.id, "edit")}>編輯</button>
                          <button type="button" className="group-action group-delete" title={`刪除容器 ${group.name}`} aria-label={`刪除容器 ${group.name}`} disabled={saving || groupBusy} onClick={() => openGroupAction(group.id, "delete")}>刪除</button>
                        </>}</div>
                      </div>
                    );
                  })}
                </div>
                {canWriteActiveTopology && <button className="wide-button" onClick={() => setShowGroupForm(true)}>+ 新增容器</button>}
            </>
            )}
            <div className="local-note">{localEditing ? "本機工作副本" : "權限模式"}<br /><span>{activeCustomer?.name ?? "未選客戶"} / {activeTopology?.name ?? "未選拓樸"}。{localEditing ? "儲存範圍：目前瀏覽器設定檔。程式更新不包含資料備份。" : `${activeSite?.name ?? "未指定站點"}。${canWriteActiveTopology ? "目前身分可編輯此拓樸。" : "目前身分僅可讀取此拓樸。"}`}</span></div>
          </aside>
        </Panel>

        <PanelResizeHandle className="resize-handle" />

        <Panel id="canvas" className="workspace-panel canvas-panel" minSize={PANEL_LIMITS.canvas.minSize}>
          <section className="canvas-wrap">
            <div className="canvas-toolbar">
              <span className="status">{notice}</span>
              <span className="toolbar-hint">滑鼠滾輪縮放 · 拖曳空白處平移 · 拖曳設備調整位置</span>
            </div>
            <div className="flow-shell" ref={flowShellRef}>
              <ReactFlow
                width={flowViewportSize.width || undefined}
                height={flowViewportSize.height || undefined}
                nodes={flowNodes}
                edges={[]}
                onInit={(instance) => setFlowInstance(instance)}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onNodeDragStart={() => {
                  draggingNodeRef.current = true;
                }}
                onNodeDrag={onNodeDrag}
                onNodeDragStop={onNodeDragStop}
                onNodeClick={(_, node) => {
                  const collapsedGroup = canvasProject.devices.find((device) => device.id === node.id)?.collapsedGroup;
                  if (collapsedGroup) toggleGroupCollapsed(collapsedGroup.id);
                  else setSelection({ kind: "device", id: node.id });
                }}
                onEdgeClick={(_, edge) => setSelection({ kind: "link", id: edge.id })}
                nodesDraggable={canWriteActiveTopology}
                minZoom={0.25}
                maxZoom={2}
              >
                <ViewportPortal>
                  <svg className="flow-link-overlay" width="4000" height="2400">
                    {renderedCanvasLinks.map((link) => {
                      const route = routeMap.get(link.id);
                      if (!route) return null;
                      const routeWarning = route.status === "unresolved-no-path" ? "路徑受阻，請調整設備位置" : undefined;
                      const label = [routeWarning, link.aggregateCount && link.aggregateCount > 1 ? `${link.aggregateCount} 條連線` : undefined, link.speed, link.vlan && `VLAN ${link.vlan}`].filter(Boolean).join(" · ");
                      const selected = selection?.kind === "link" && selection.id === link.id;
                      const labelWidth = Math.max(42, label.length * 6.5 + 16);
                      const path = routePath(route.points);
                      return (
                        <g key={link.id} data-link-id={link.id} data-route-kind={route.kind} data-route-status={route.status} className={`flow-link ${linkVisualClass(link)} ${route.kind} ${route.status} ${selected ? "selected" : ""}`}>
                          <path className="hit-line" d={path} onClick={() => setSelection({ kind: "link", id: link.id })} />
                          {selected && <path className="selection-line" d={path} />}
                          <path className="visible-line" d={path} onClick={() => setSelection({ kind: "link", id: link.id })} />
                          {label && (
                            <g className="flow-link-label" transform={`translate(${route.labelPoint.x} ${route.labelPoint.y})`}>
                              <rect x={-labelWidth / 2} y={-12} width={labelWidth} height="18" rx="5" />
                              <text y="1">{label}</text>
                            </g>
                          )}
                        </g>
                      );
                    })}
                  </svg>
                </ViewportPortal>
                <Background variant={BackgroundVariant.Dots} gap={22} size={1} />
                <Controls showInteractive={false} />
                <MiniMap pannable zoomable nodeStrokeWidth={3} />
              </ReactFlow>
            </div>
          </section>
        </Panel>

        <PanelResizeHandle className="resize-handle" />

        <Panel id="inspector" className="workspace-panel inspector-panel" minSize={PANEL_LIMITS.inspector.minSize} maxSize={PANEL_LIMITS.inspector.maxSize}>
          <aside className="inspector">
            <h2>資訊欄位</h2>
            {selectedDevice && <DeviceInspector key={`device-${selectedDevice.id}`} device={selectedDevice} groups={project.groups} canEdit={canWriteActiveTopology} onSave={(data) => updateDevice(selectedDevice.id, data)} onDelete={removeSelected} />}
            {LOCAL_BETA_BUILD && selectedDevice && activeTopologyId && <EquipmentGovernanceInspector key={`eam-${activeTopologyId}-${selectedDevice.id}`} project={project} deviceId={selectedDevice.id} topologyId={activeTopologyId} canEdit={canWriteActiveTopology} onCommit={commitGovernance} registerGuard={registerGovernanceGuard} />}
            {LOCAL_BETA_BUILD && selectedDevice && <ConnectedPorts deviceId={selectedDevice.id} devices={project.devices} links={project.links} onSelect={id => setSelection({ kind: "link", id })} />}
            {selectedLink && <LinkInspector key={`link-${selectedLink.id}`} link={selectedLink} devices={project.devices} links={project.links} scope={readerScopeKey} canEdit={canWriteActiveTopology} onSave={(data) => updateLink(selectedLink.id, data)} onDelete={removeSelected} onClose={() => setSelection(undefined)} />}
            {!selectedDevice && !selectedLink && <div className="inspect-empty">點選畫布、設備清單或連線清單，即可在這裡編輯資料。</div>}
          </aside>
        </Panel>
      </PanelGroup>}

      {showPrint && <Modal title="匯出 PDF" onClose={() => setShowPrint(false)}>
        <div className="form-grid">
          <label>紙張方向<select aria-label="紙張方向" value={printOrientation} onChange={event => {
            const orientation = event.target.value as PrintOrientation;
            setPrintOrientation(orientation);
            if (flowShellRef.current) setPrintScale(measureTopologyPrint(flowShellRef.current, orientation).scale);
          }}><option value="landscape">A4 橫向</option><option value="portrait">A4 直向</option></select></label>
          <div className="print-summary">完整拓樸 · 單頁<br />縮放 {Math.round(printScale * 100)}%</div>
          <p className="secret-warning full">PDF 為閱讀圖面，非可還原的拓樸資料；圖面可能包含管理資訊。</p>
          {printScale < 0.75 && <p className="secret-warning full" role="status">圖面較大，單頁文字可能偏小。</p>}
          <div className="form-actions full"><button type="button" className="secondary" onClick={() => setShowPrint(false)}>取消</button><button type="button" className="primary" onClick={() => void printTopology()}>列印 / 儲存 PDF</button></div>
        </div>
      </Modal>}

      {showDeviceForm && <Modal title="新增設備" onClose={() => setShowDeviceForm(false)}>
        <form action={addDevice} className="form-grid">
          <DeviceFields groups={project.groups} canStoreCredentials={USE_SERVER_STORAGE} />
          <FormActions onCancel={() => setShowDeviceForm(false)} />
        </form>
      </Modal>}

      {showLinkForm && <Modal title="建立設備連線" onClose={() => setShowLinkForm(false)}>
        <form action={addLink} className="form-grid">
          {LOCAL_BETA_BUILD
            ? <LinkEndpointFields key={readerScopeKey} devices={project.devices} links={project.links} canEdit={canWriteActiveTopology} />
            : <LinkFields devices={project.devices} />}
          <FormActions onCancel={() => setShowLinkForm(false)} />
        </form>
      </Modal>}

      {showGroupForm && <Modal title="新增架構容器" onClose={() => setShowGroupForm(false)}>
        <form action={addGroup} className="form-grid">
          <label className="full">容器名稱<input name="name" required placeholder="例如：台中分點、CORP.LOCAL、VLAN 20" /></label>
          <label>分類<select name="kind"><option value="site">分點</option><option value="domain">網域</option><option value="vlan">VLAN</option></select></label>
          <label>識別色<input name="color" type="color" defaultValue="#526cf5" /></label>
          <FormActions onCancel={() => setShowGroupForm(false)} />
        </form>
      </Modal>}

      {groupAction?.type === "edit" && actionGroup && <Modal title="編輯架構容器" onClose={closeGroupAction}>
        <form className="form-grid" onSubmit={event => { event.preventDefault(); void editGroup(new FormData(event.currentTarget)); }}>
          <label className="full">容器名稱<input name="name" required maxLength={2000} defaultValue={actionGroup.name} disabled={groupBusy} /></label>
          <label>分類<select name="kind" defaultValue={actionGroup.kind} disabled={groupBusy}><option value="site">分點</option><option value="domain">網域</option><option value="vlan">VLAN</option></select></label>
          <label>識別色<input name="color" type="color" defaultValue={actionGroup.color} disabled={groupBusy} /></label>
          {groupError && <p className="group-error full" role="alert">{groupError}</p>}
          <div className="form-actions full"><button type="button" className="secondary" disabled={groupBusy} onClick={closeGroupAction}>取消</button><button type="submit" className="primary" disabled={groupBusy || saving || !canManageGroups}>儲存變更</button></div>
        </form>
      </Modal>}

      {groupAction?.type === "delete" && actionGroup && <Modal title="刪除容器" onClose={closeGroupAction}>
        <div className="confirm-panel">
          <p>確定刪除「<strong>{actionGroup.name}</strong>」？</p>
          <p>成員設備：{project.devices.filter(device => device.groupId === actionGroup.id).length} 個節點</p>
          <p>刪除容器後，設備與連線會保留；此容器內的設備將改為未分類。</p>
          {groupError && <p className="group-error" role="alert">{groupError}</p>}
          <div className="form-actions"><button type="button" className="secondary" disabled={groupBusy} onClick={closeGroupAction}>取消</button><button type="button" className="danger" disabled={groupBusy || saving || !canManageGroups} onClick={() => void deleteGroup()}>刪除容器</button></div>
        </div>
      </Modal>}

      {showCustomerForm && <Modal title="新增客戶" onClose={() => setShowCustomerForm(false)}>
        <form action={addCustomer} className="form-grid">
          <label className="full">客戶名稱<input name="name" required placeholder="例如：測試客戶 A" /></label>
          <SiteField
            sites={availableSites}
            defaultSiteId={activeTopology?.siteId}
            allowUnspecified={canUseUnspecifiedSite}
            disabled={!canSubmitSiteScopedCreate}
            emptyMessage={canUseUnspecifiedSite ? "本機資料尚未設定站點，將以未指定站點建立。" : "目前帳號沒有可建立客戶的站點。"}
          />
          <div className="secret-warning full">新增客戶會建立一張空白的「現況拓樸」，方便與其他客戶資料分開保存。</div>
          <FormActions onCancel={() => setShowCustomerForm(false)} submitLabel="建立客戶" submitDisabled={!canSubmitSiteScopedCreate} />
        </form>
      </Modal>}

      {showTopologyForm && <Modal title="新增拓樸" onClose={() => setShowTopologyForm(false)}>
        <form action={addTopology} className="form-grid">
          <label className="full">拓樸名稱<input name="name" required placeholder="例如：更新後拓樸、B 分店現況" /></label>
          <SiteField
            sites={availableSites}
            defaultSiteId={activeTopology?.siteId}
            allowUnspecified={canUseUnspecifiedSite}
            disabled={!canSubmitSiteScopedCreate}
            emptyMessage={canUseUnspecifiedSite ? "本機資料尚未設定站點，將以未指定站點建立。" : "目前帳號沒有可建立拓樸的站點。"}
          />
          <label className="check-row full"><input name="copyCurrent" type="checkbox" defaultChecked /> 複製目前拓樸作為新版草稿</label>
          <FormActions onCancel={() => setShowTopologyForm(false)} submitLabel="建立拓樸" submitDisabled={!canSubmitSiteScopedCreate} />
        </form>
      </Modal>}

      {showTransfer === "import" && <Modal title="匯入拓樸資料" onClose={() => {
        importGeneration.current++;
        documentImportBridge.current = undefined;
        setImportBusy(false);
        setShowTransfer(undefined);
        setImportPlan(undefined);
        setImportStrategy("new");
      }}>
        <div className="transfer-panel">
          <div className="document-import-modes" role="group" aria-label="匯入來源模式">
            <button type="button" aria-pressed={importMode === "standard"} onClick={() => { importGeneration.current++; documentImportBridge.current = undefined; setImportMode("standard"); setImportPlan(undefined); setWarningAcknowledged(false); setImportBusy(false); }}>標準 JSON / CSV 組合</button>
            <button type="button" aria-pressed={importMode === "document"} onClick={() => { importGeneration.current++; documentImportBridge.current = undefined; setImportMode("document"); setImportPlan(undefined); setWarningAcknowledged(false); setImportBusy(false); }}>Excel / 來源文件</button>
          </div>
          {importMode === "standard" ? <FileDropZone busy={importBusy} onFiles={(files) => void prepareImport(files)} /> : <DocumentImportEditor
            onInvalidate={() => { documentImportBridge.current = undefined; setImportPlan(undefined); setWarningAcknowledged(false); }}
            onPrepared={(plan, bridge) => { documentImportBridge.current = bridge; setImportPlan(plan); setImportName(plan.suggestedName); setWarningAcknowledged(false); }}
          />}
          <div className="new-import-preview">
            {importPlan && <ImportPreviewModal
              plan={importPreview?.plan ?? importPlan}
              replacementLoss={importTarget ? governanceOmission(importTarget.project) : undefined}
              resultBlocked={!importPreview}
              strategy={importStrategy}
              importName={importName}
              busy={importBusy}
              warningAcknowledged={warningAcknowledged}
              onStrategyChange={strategy => { setImportStrategy(strategy); setWarningAcknowledged(false); }}
              onNameChange={setImportName}
              onWarningAcknowledgedChange={setWarningAcknowledged}
              onExcludeDevice={excludeImportDevice}
              onExcludeMissing={excludeMissingInfo}
              onCancel={() => {
                importGeneration.current++;
                documentImportBridge.current = undefined;
                setImportBusy(false);
                setShowTransfer(undefined);
                setImportPlan(undefined);
                setImportStrategy("new");
                setWarningAcknowledged(false);
              }}
              onConfirm={() => void confirmImport()}
            />}
          </div>
          {importBusy && <p className="transfer-loading">正在解析與驗證檔案…</p>}
        </div>
      </Modal>}

      {showTransfer === "export" && <Modal title="匯出拓樸資料" onClose={() => setShowTransfer(undefined)}>
        <div className="transfer-panel export-options">
          <div>
            <h3>目前拓樸 JSON 備份</h3>
            <p>範圍：目前拓樸的設備、連線、群組、畫布座標與已支援欄位。不含帳密、其他客戶或拓樸、瀏覽器設定；未支援欄位不保證還原。</p>
            <button className="primary" type="button" onClick={() => exportJson(false)} disabled={!canUseFullExport}>下載完整 JSON</button>
            {!canUseFullExport && <p className="credential-export-notice">Internal Pilot 預設禁用完整匯出。</p>}
          </div>
          <div>
            <h3>JSON 安全分享版</h3>
            <p>分享用，非完整備份。IP、MAC、管理網址與設備實體位置已排除，畫布座標仍保留；不含帳密欄位。</p>
            <button className="secondary" type="button" onClick={() => exportJson(true)}>下載安全 JSON</button>
          </div>
          <div>
            <h3>CSV Bundle v2 五檔</h3>
            <p>輸出 devices.csv、links.csv、groups.csv、credentials.masked.csv、missing-info.csv，適合試算表檢查與安全交接。</p>
            <p>安全 CSV 排除 IP、MAC、管理網址與實體位置；完整 CSV 保留這四欄並需再次確認。兩者皆非整庫備份，不含明文帳密。</p>
            <div className="export-buttons">
              <button className="secondary" type="button" onClick={() => void exportCsvBundle(false)} disabled={!canUseFullExport}>完整 CSV</button>
              <button className="secondary" type="button" onClick={() => void exportCsvBundle(true)}>安全 CSV</button>
            </div>
            {credentialExportNotice && <p className="credential-export-notice">{credentialExportNotice}</p>}
          </div>
        </div>
      </Modal>}

      {customerAction === "rename" && <Modal title="重新命名客戶" onClose={() => setCustomerAction(undefined)}>
        <form action={renameActiveCustomer} className="form-grid">
          <label className="full">客戶名稱<input name="name" required defaultValue={activeCustomer?.name} /></label>
          <FormActions onCancel={() => setCustomerAction(undefined)} submitLabel="儲存名稱" />
        </form>
      </Modal>}

      {topologyAction === "rename" && <Modal title="重新命名拓樸" onClose={() => setTopologyAction(undefined)}>
        <form action={renameActiveTopology} className="form-grid">
          <label className="full">拓樸名稱<input name="name" required defaultValue={activeTopology?.name} /></label>
          <FormActions onCancel={() => setTopologyAction(undefined)} submitLabel="儲存名稱" />
        </form>
      </Modal>}

      {customerAction === "duplicate" && <Modal title="複製客戶" onClose={() => setCustomerAction(undefined)}>
        <div className="confirm-panel">
          <p>將複製「{activeCustomer?.name}」以及底下所有拓樸，並切換到新的客戶複本。</p>
          <div className="form-actions">
            <button type="button" className="secondary" onClick={() => setCustomerAction(undefined)}>取消</button>
            <button type="button" className="primary" onClick={duplicateActiveCustomer}>複製客戶</button>
          </div>
        </div>
      </Modal>}

      {topologyAction === "duplicate" && <Modal title="複製拓樸" onClose={() => setTopologyAction(undefined)}>
        <div className="confirm-panel">
          <p>將在目前客戶底下複製「{activeTopology?.name}」，並切換到新的拓樸複本。</p>
          <div className="form-actions">
            <button type="button" className="secondary" onClick={() => setTopologyAction(undefined)}>取消</button>
            <button type="button" className="primary" onClick={duplicateActiveTopology}>複製拓樸</button>
          </div>
        </div>
      </Modal>}

      {customerAction === "delete" && <Modal title="刪除客戶" onClose={() => setCustomerAction(undefined)}>
        <div className="confirm-panel danger-confirm">
          <p>確定要刪除「{activeCustomer?.name}」嗎？此客戶底下所有拓樸都會一併刪除。</p>
          <div className="form-actions">
            <button type="button" className="secondary" onClick={() => setCustomerAction(undefined)}>取消</button>
            <button type="button" className="danger" onClick={deleteActiveCustomer}>刪除客戶</button>
          </div>
        </div>
      </Modal>}

      {topologyAction === "delete" && <Modal title="刪除拓樸" onClose={() => setTopologyAction(undefined)}>
        <div className="confirm-panel danger-confirm">
          <p>確定要刪除「{activeTopology?.name}」嗎？如果這是該客戶最後一張拓樸，系統會自動補一張空白現況拓樸。</p>
          <div className="form-actions">
            <button type="button" className="secondary" onClick={() => setTopologyAction(undefined)}>取消</button>
            <button type="button" className="danger" onClick={deleteActiveTopology}>刪除拓樸</button>
          </div>
        </div>
      </Modal>}
    </main>
  );
}

function DeviceFields({ device, groups, canStoreCredentials }: { device?: Device; groups: Group[]; canStoreCredentials: boolean }) {
  return (
    <>
      <label>設備名稱<input name="name" required defaultValue={device?.name} placeholder="例如：核心交換器" /></label>
      <label>設備類型<select name="type" defaultValue={device?.type}>{TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}</select></label>
      <label>代表數量<input name="quantity" type="number" min="1" max={MAX_DEVICE_QUANTITY} defaultValue={device?.quantity ?? 1} /></label>
      <label>所屬容器<select name="groupId" defaultValue={device?.groupId ?? ""}><option value="">未分類</option>{groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
      <label>IP 位址<input name="ip" defaultValue={device?.ip} placeholder="192.168.1.1" /></label>
      <label>MAC 位址<input name="mac" defaultValue={device?.mac} placeholder="00:00:00:00:00:00" /></label>
      <label>品牌／型號<input name="model" defaultValue={device?.model} placeholder="FortiGate 90G" /></label>
      <label>實體位置<input name="location" defaultValue={device?.location} placeholder="機房 A 櫃" /></label>
      <label className="full">管理網址<input name="url" defaultValue={device?.url} placeholder="https://192.168.1.1" /></label>
      <div className="secret-warning full">
        {canStoreCredentials
          ? "帳密會送到 PostgreSQL credentials API，以遮蔽值回讀；Project、IndexedDB 與匯出檔不保存明文。"
          : "本機模式尚未提供安全帳密保存。帳密欄位已停用，避免寫入 Project、IndexedDB 或匯出檔。"}
      </div>
      <label>管理帳號<input name="username" autoComplete="off" disabled={!canStoreCredentials} /></label>
      <label>管理密碼<input name="password" type="password" autoComplete="new-password" disabled={!canStoreCredentials} /></label>
    </>
  );
}

function LinkFields({ link, devices }: { link?: Link; devices: Device[] }) {
  return (
    <>
      <label>來源設備<select name="from" required defaultValue={link?.from ?? ""}><option value="">請選擇</option>{devices.map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}</select></label>
      <label>目的設備<select name="to" required defaultValue={link?.to ?? ""}><option value="">請選擇</option>{devices.map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}</select></label>
      <label>連線方式<select name="kind" defaultValue={link?.kind ?? "wired"}><option value="wired">實體有線</option><option value="wireless">無線連線</option></select></label>
      <label>連線速率<select name="speed" defaultValue={link?.speed ?? ""}><option value="">未標示</option><option>100 Mbps</option><option>1 Gbps</option><option>2.5 Gbps</option><option>5 Gbps</option><option>10 Gbps</option><option>25 Gbps</option><option>40 Gbps</option><option>100 Gbps</option></select></label>
      <label>來源介面／Port<input name="fromPort" defaultValue={link?.fromPort} placeholder="WAN1 / Port 1" /></label>
      <label>目的介面／Port<input name="toPort" defaultValue={link?.toPort} placeholder="LAN1 / Port 24" /></label>
      <label className="full">VLAN<input name="vlan" defaultValue={link?.vlan} placeholder="例如：10、20 或 Trunk" /></label>
    </>
  );
}

function SiteField({
  sites,
  defaultSiteId,
  allowUnspecified = false,
  disabled = false,
  emptyMessage,
}: {
  sites: SiteRecord[];
  defaultSiteId?: string;
  allowUnspecified?: boolean;
  disabled?: boolean;
  emptyMessage?: string;
}) {
  const hasSites = sites.length > 0;
  const selectedSiteId = sites.some((site) => site.id === defaultSiteId) ? defaultSiteId : sites[0]?.id ?? "";
  const showUnspecified = !hasSites && allowUnspecified;
  return (
    <label className="site-field full">
      所屬站點
      <select name="siteId" defaultValue={hasSites ? selectedSiteId : ""} required={hasSites && !allowUnspecified} disabled={disabled || (!hasSites && !allowUnspecified)}>
        {hasSites
          ? sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)
          : <option value="">{showUnspecified ? "未指定" : "無可用站點"}</option>}
      </select>
      {!hasSites && emptyMessage && <span className="field-note">{emptyMessage}</span>}
    </label>
  );
}

function DeviceInspector({ device, groups, canEdit, onSave, onDelete }: { device: Device; groups: Group[]; canEdit: boolean; onSave: (data: FormData) => void; onDelete: () => void }) {
  return (
    <form action={onSave} className="inspector-form">
      <div className={`inspect-icon type-${device.type}`}>{TYPE_MAP[device.type].glyph}</div>
      <DeviceFields device={device} groups={groups} canStoreCredentials={USE_SERVER_STORAGE} />
      {canEdit ? (
        <div className="inspector-actions">
          <button type="button" className="danger" onClick={onDelete}>刪除設備</button>
          <button type="submit" className="primary">儲存設備</button>
        </div>
      ) : <div className="inspect-empty">目前身分只有讀取權限。</div>}
    </form>
  );
}

function LinkInspector({ link, devices, links, scope, canEdit, onSave, onDelete, onClose }: { link: Link; devices: Device[]; links: Link[]; scope: string; canEdit: boolean; onSave: (data: FormData) => void; onDelete: () => void; onClose: () => void }) {
  const [revision, setRevision] = useState(0);
  const saveError = useTopologyStore(state => state.writeError);
  return (
    <form action={onSave} className="inspector-form">
      {LOCAL_BETA_BUILD && <button type="button" className="secondary link-close" onClick={onClose}>關閉連線編輯</button>}
      <div className="inspect-link-icon">{link.kind === "wired" ? "--" : "~"}</div>
      {LOCAL_BETA_BUILD
        ? <LinkEndpointFields key={JSON.stringify([scope, link, revision, canEdit])} link={link} devices={devices} links={links} canEdit={canEdit} />
        : <LinkFields link={link} devices={devices} />}
      {canEdit && LOCAL_BETA_BUILD && <button type="button" className="secondary" onClick={() => setRevision(n => n + 1)}>放棄連線修改</button>}
      {canEdit && LOCAL_BETA_BUILD && saveError && <small role="alert">{saveError}</small>}
      {canEdit ? (
        <div className="inspector-actions">
          <button type="button" className="danger" onClick={onDelete}>刪除連線</button>
          <button type="submit" className="primary">儲存連線</button>
        </div>
      ) : <div className="inspect-empty">目前身分只有讀取權限。</div>}
    </form>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const titleId = useId();
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <header><h2 id={titleId}>{title}</h2><button type="button" aria-label="關閉" onClick={onClose}>×</button></header>{children}
    </section>
  </div>;
}

function FormActions({ onCancel, submitLabel = "確認新增", submitDisabled = false }: { onCancel: () => void; submitLabel?: string; submitDisabled?: boolean }) {
  return <div className="form-actions full"><button type="button" className="secondary" onClick={onCancel}>取消</button><button type="submit" className="primary" disabled={submitDisabled}>{submitLabel}</button></div>;
}
