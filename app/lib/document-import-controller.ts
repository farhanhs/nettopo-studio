import type { ImportBundlePlan } from "./topology-transfer.ts";

export type DocumentJob = Readonly<{ jobId: number; revision: number }>;
export type DocumentImportPhase = "idle" | "reading" | "mapping" | "resolving" | "preview-ready" | "applying" | "applied" | "cancelled" | "failed";

// Owns validity, not React state or persistence. A late worker response cannot revive a plan.
export class DocumentImportController {
  private revision = 0;
  private jobId = 0;
  private stop?: () => void;
  private plan?: ImportBundlePlan;
  private acknowledged = false;
  phase: DocumentImportPhase = "idle";

  invalidate(phase: DocumentImportPhase = "mapping"): DocumentJob {
    this.stop?.();
    this.stop = undefined;
    this.plan = undefined;
    this.acknowledged = false;
    this.revision += 1;
    this.jobId += 1;
    this.phase = phase;
    return { jobId: this.jobId, revision: this.revision };
  }

  begin(phase: "reading" | "resolving", stop: () => void): DocumentJob {
    const job = this.invalidate(phase);
    this.stop = stop;
    return job;
  }

  isCurrent(job: DocumentJob) {
    return job.jobId === this.jobId && job.revision === this.revision
      && this.phase !== "cancelled" && this.phase !== "failed";
  }

  finish(job: DocumentJob, plan?: ImportBundlePlan) {
    if (!this.isCurrent(job)) return false;
    this.stop = undefined;
    this.plan = plan;
    this.phase = plan ? "preview-ready" : "mapping";
    return true;
  }

  acknowledge(value: boolean) { this.acknowledged = value; }
  cancel() { this.invalidate("cancelled"); }
  fail(job: DocumentJob) { if (this.isCurrent(job)) this.invalidate("failed"); }

  canApply(plan: ImportBundlePlan, revision: number) {
    return this.phase === "preview-ready" && this.revision === revision && this.plan === plan
      && plan.canApply && plan.summary.missingBlocking === 0
      && !plan.issues.some((issue) => issue.blocking || issue.severity === "error")
      && (!(plan.summary.missingWarnings || plan.issues.some((issue) => issue.severity === "warning")) || this.acknowledged);
  }
}
