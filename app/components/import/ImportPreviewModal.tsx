import { useState } from "react";

import type { MissingInfoItem } from "@/app/lib/topology-missing-info";
import type { ImportPlan, ImportStrategy } from "@/app/lib/topology-transfer";
import { ImportIssueList } from "./ImportIssueList";
import { ImportSummary } from "./ImportSummary";
import { MaskedCredentialPreview } from "./MaskedCredentialPreview";
import { MissingInfoChecklist } from "./MissingInfoChecklist";

type ImportPreviewModalProps = {
  plan: ImportPlan;
  strategy: ImportStrategy;
  importName: string;
  busy: boolean;
  warningAcknowledged: boolean;
  onStrategyChange: (strategy: ImportStrategy) => void;
  onNameChange: (name: string) => void;
  onWarningAcknowledgedChange: (acknowledged: boolean) => void;
  onExcludeDevice: (deviceId: string) => void;
  onExcludeMissing: (id: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
  replacementLoss?: { records: number; events: number };
  resultBlocked?: boolean;
};

type ImportTab = "summary" | "devices" | "links" | "missing" | "credentials";

function severityRank(item: MissingInfoItem) {
  if (item.severity === "blocking") return 0;
  if (item.severity === "warning") return 1;
  return 2;
}

export function ImportPreviewModal({
  plan,
  strategy,
  importName,
  busy,
  warningAcknowledged,
  onStrategyChange,
  onNameChange,
  onWarningAcknowledgedChange,
  onExcludeDevice,
  onExcludeMissing,
  onCancel,
  onConfirm,
  replacementLoss,
  resultBlocked,
}: ImportPreviewModalProps) {
  const [tab, setTab] = useState<ImportTab>("summary");
  const previewDevices = new Map(plan.project.devices.map((device) => [device.id, device]));
  const needsWarningAck = plan.summary.missingWarnings > 0 || plan.issues.some((issue) => issue.severity === "warning");
  const canConfirm = plan.canApply && !resultBlocked && (!needsWarningAck || warningAcknowledged) && !busy;
  const sortedMissing = [...plan.missingInfo].sort((left, right) => severityRank(left) - severityRank(right) || left.id.localeCompare(right.id));

  return (
    <>
      <ImportSummary plan={plan} />
      {plan.project.governance && <p>來源包含 {plan.project.governance.records.length} 筆治理、{plan.project.governance.events.length} 筆本機歷史（未認證）。</p>}
      {resultBlocked && plan.canApply && <p role="alert">合併結果或目標不合規／超過容量，請重新預覽。</p>}

      <div className="import-preview-tabs">
        <button className={tab === "summary" ? "active" : ""} type="button" onClick={() => setTab("summary")}>摘要</button>
        <button className={tab === "devices" ? "active" : ""} type="button" onClick={() => setTab("devices")}>設備</button>
        <button className={tab === "links" ? "active" : ""} type="button" onClick={() => setTab("links")}>連線</button>
        <button className={tab === "missing" ? "active" : ""} type="button" onClick={() => setTab("missing")}>缺失資料</button>
        <button className={tab === "credentials" ? "active" : ""} type="button" onClick={() => setTab("credentials")}>遮蔽帳密</button>
      </div>

      <div className="import-preview-body">
        {tab === "summary" && (
          <div className="import-summary-page">
            <p>來源：{plan.sourceNames.join("、")}</p>
            <ImportIssueList issues={plan.issues} />
          </div>
        )}
        {tab === "devices" && (
          <div className="import-table">
            {plan.project.devices.map((device) => (
              <div className="device-import-row" key={device.id}>
                <strong>{device.name}</strong>
                <span>{device.type}</span>
                <span>{device.ip ?? "IP 未提供"}</span>
                <span>{device.groupId ?? "未分組"}</span>
              </div>
            ))}
          </div>
        )}
        {tab === "links" && (
          <div className="import-table">
            {plan.project.links.map((link) => (
              <div className="link-import-row" key={link.id}>
                <div className="link-import-endpoint">
                  <span className="link-import-label">來源設備</span>
                  <strong>{previewDevices.get(link.from)?.name ?? "未解析設備"}</strong>
                  <span className="link-import-id">預覽 ID：{link.from}</span>
                  <dl><dt>來源埠</dt><dd>{link.fromPort || "未提供"}</dd></dl>
                </div>
                <div className="link-import-endpoint">
                  <span className="link-import-label">目的設備</span>
                  <strong>{previewDevices.get(link.to)?.name ?? "未解析設備"}</strong>
                  <span className="link-import-id">預覽 ID：{link.to}</span>
                  <dl><dt>目的埠</dt><dd>{link.toPort || "未提供"}</dd></dl>
                </div>
                <dl className="link-import-details">
                  <div><dt>種類</dt><dd>{link.kind}</dd></div>
                  <div><dt>VLAN</dt><dd>{link.vlan || "未提供"}</dd></div>
                  <div><dt>速率</dt><dd>{link.speed || "未提供"}</dd></div>
                </dl>
              </div>
            ))}
          </div>
        )}
        {tab === "missing" && <MissingInfoChecklist items={sortedMissing} onExcludeDevice={onExcludeDevice} onExcludeMissing={onExcludeMissing} />}
        {tab === "credentials" && <MaskedCredentialPreview credentials={plan.maskedCredentials} />}
      </div>

      <div className="import-options">
        <label>
          匯入策略
          <select aria-label="匯入策略" value={strategy} onChange={(event) => onStrategyChange(event.target.value as ImportStrategy)}>
            <option value="new">建立新拓樸</option>
            <option value="merge">合併到目前拓樸</option>
            <option value="replace">取代目前拓樸</option>
          </select>
        </label>
        {strategy === "new" && <label>
          新拓樸名稱
          <input aria-label="新拓樸名稱" value={importName} onChange={(event) => onNameChange(event.target.value)} />
        </label>}
      </div>

      {strategy === "replace" && <p className="replace-warning">取代會覆蓋目前拓樸的設備、連線與群組，移除 {replacementLoss?.records ?? 0} 筆治理與 {replacementLoss?.events ?? 0} 筆歷史。可先下載完整 JSON 備份；確認前不會寫入。</p>}

      {needsWarningAck && (
        <label className="check-row import-warning-ack">
          <input type="checkbox" checked={warningAcknowledged} onChange={(event) => onWarningAcknowledgedChange(event.target.checked)} />
          我已檢視缺失資料，了解未確認項目可能影響拓樸完整性，仍要匯入。
        </label>
      )}

      <div className="form-actions">
        <button type="button" className="secondary" onClick={onCancel}>取消</button>
        <button type="button" className="primary" disabled={!canConfirm} onClick={onConfirm}>
          {busy ? "匯入中..." : "確認寫入"}
        </button>
      </div>
    </>
  );
}
