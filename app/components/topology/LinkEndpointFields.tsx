"use client";

import { useRef, useState } from "react";
import type { Device, Link } from "../../lib/topology-types";
import { endpoints, numberedPorts, occupiedPorts, portKey, validateLink, type End } from "../../lib/link-endpoints";

function NumberPicker({ device, direction, selected, used, choose }: {
  device: Device; direction: string; selected: string; used: Set<string>; choose: (port: string) => void;
}) {
  const [options, setOptions] = useState({ prefix: "", start: "1", quantity: "24", digits: "2" });
  const [ports, setPorts] = useState<string[]>([]);
  const [status, setStatus] = useState<"idle" | "busy" | "invalid">("idle");
  const revision = useRef(0);
  function revise(key: keyof typeof options, value: string) {
    revision.current++;
    setOptions({ ...options, [key]: value });
    setPorts([]);
    setStatus("idle");
  }
  async function generate() {
    const request = ++revision.current;
    setStatus("busy");
    setPorts([]);
    try {
      const labels = await numberedPorts(device, options.prefix, options.start, options.quantity, Number(options.digits));
      if (revision.current !== request) return;
      setPorts(labels);
      setStatus("idle");
    } catch {
      if (revision.current === request) setStatus("invalid");
    }
  }
  return <details className="port-picker">
    <summary>{direction}介面編號</summary>
    <p>手動預覽，僅儲存選用的埠。占用狀態依目前拓樸判斷。</p>
    <div className="port-numbering" onKeyDown={event => {
      if (event.key === "Enter" && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing) {
        event.preventDefault();
        void generate();
      }
    }}>
      <label>前綴<input value={options.prefix} placeholder="Gi1/0/" maxLength={128} onChange={e => revise("prefix", e.target.value)} /></label>
      <label>起號<input inputMode="numeric" value={options.start} onChange={e => revise("start", e.target.value)} /></label>
      <label>數量<input inputMode="numeric" value={options.quantity} onChange={e => revise("quantity", e.target.value)} /></label>
      <label>位數<select value={options.digits} onChange={e => revise("digits", e.target.value)}>
        {[1,2,3,4,5,6].map(n => <option key={n} value={n}>{n === 1 ? "不補零" : String(1).padStart(n, "0")}</option>)}
      </select></label>
    </div>
    <button type="button" className="secondary" onClick={generate} disabled={status === "busy"}>產生編號</button>
    {status === "invalid" && <p role="alert">無法產生，請檢查前綴、起訖編號（0–999999）與數量（1–512）。</p>}
    {ports.length > 0 && <label>選用{direction}介面<select value={ports.includes(selected) ? selected : ""} onChange={e => choose(e.target.value)}>
      <option disabled value="">選擇介面（{ports.length} 個候選）</option>
      {ports.map(port => {
        const taken = used.has(portKey(port));
        return <option key={port} value={port} disabled={taken}>{port}{taken ? "（已占用）" : ""}</option>;
      })}
    </select></label>}
  </details>;
}

const speeds = ["100 Mbps", "1 Gbps", "2.5 Gbps", "5 Gbps", "10 Gbps", "25 Gbps", "40 Gbps", "100 Gbps"];

export function LinkEndpointFields({ devices, links, link, canEdit }: {
  devices: Device[]; links: Link[]; link?: Link; canEdit: boolean;
}) {
  const [pair, setPair] = useState<[End, End]>(() => link ? endpoints(link) : [{deviceId: "", port: ""}, {deviceId: "", port: ""}]);
  const [kind, setKind] = useState(link?.kind ?? "wired");
  const [speed, setSpeed] = useState(link?.speed ?? "");
  const [vlan, setVlan] = useState(link?.vlan ?? "");
  const rates = link?.speed && !speeds.includes(link.speed) ? [link.speed, ...speeds] : speeds;
  const error = canEdit && pair[0].deviceId && pair[1].deviceId && validateLink({ devices, links, groups: [] }, {
    id: link?.id ?? "", kind, from: pair[0].deviceId, to: pair[1].deviceId,
    fromPort: pair[0].port, toPort: pair[1].port,
  }, link?.id);
  function change(i: number, end: End) {
    setPair(current => i === 0 ? [end, current[1]] : [current[0], end]);
  }
  return <fieldset className="endpoint-fields full" disabled={!canEdit}>
    {pair.map((end, i) => {
      const direction = i === 0 ? "來源" : "目的";
      const key = i === 0 ? "from" : "to";
      const device = devices.find(d => d.id === end.deviceId);
      const used = occupiedPorts(links, end.deviceId, link?.id);
      function choose(port: string) { change(i, { ...end, port }); }
      return <div className="endpoint-side" key={key}>
        <label>{direction}設備<select required name={key} value={end.deviceId} onChange={e => change(i, {deviceId: e.target.value, port: ""})}>
          <option value="">請選擇</option>
          {devices.map(d => <option key={d.id} value={d.id}>{d.name} · {d.id}</option>)}
        </select></label>
        {device && <small>{device.name} · ID：{device.id}</small>}
        <label>{direction}介面／Port<input name={key + "Port"} value={end.port} onChange={e => choose(e.target.value)} placeholder="01 / Gi1/0/01" /></label>
        {canEdit && device && kind === "wired" && <>
          {used.has(portKey(end.port)) && <small role="alert">該介面已占用</small>}
          <NumberPicker key={device.id} device={device} direction={direction} selected={end.port} used={used} choose={choose} />
        </>}
      </div>;
    })}
    {canEdit && <button type="button" className="secondary full" onClick={() => setPair([pair[1], pair[0]])}>交換兩端設備與介面</button>}
    <label>連線方式<select name="kind" value={kind} onChange={e => setKind(e.target.value === "wired" ? "wired" : "wireless")}><option value="wired">實體有線</option><option value="wireless">無線連線</option></select></label>
    <label>連線速率<select name="speed" value={speed} onChange={e => setSpeed(e.target.value)}><option value="">未標示</option>{rates.map(rate => <option key={rate}>{rate}</option>)}</select></label>
    <label className="full">VLAN<input name="vlan" value={vlan} onChange={e => setVlan(e.target.value)} placeholder="例如：10、20 或 Trunk" /></label>
    {error && <small role="alert" className="full">{error}</small>}
  </fieldset>;
}

export function ConnectedPorts({ deviceId, devices, links, onSelect }: {
  deviceId: string; devices: Device[]; links: Link[]; onSelect: (id: string) => void;
}) {
  const connected = links.filter(l => l.from === deviceId || l.to === deviceId);
  const names = new Map(devices.map(d => [d.id, d.name]));
  return <section className="connected-ports">
    <h3>已連接介面</h3>
    {connected.length === 0 && <p>沒有接線紀錄</p>}
    {connected.map(link => {
      const [a, b] = endpoints(link);
      const [local, peer] = a.deviceId === deviceId ? [a, b] : [b, a];
      return <button key={link.id} type="button" onClick={() => onSelect(link.id)}>
        <strong>{local.port || "未提供"}</strong> ↔ {names.get(peer.deviceId)} · {peer.deviceId} ／ {peer.port || "未提供"}
      </button>;
    })}
  </section>;
}
