import { DOCUMENT_LIMITS, DocumentImportError } from "./document-import-types.ts";
import type { ConversionIssue, DocumentDescriptor, MappingProfile, MappingSelection, PreparedDocument, ConversionDecisions, SourceEncoding } from "./document-import-types.ts";
import type { DocumentJob } from "./document-import-controller.ts";

type Pending = { job: DocumentJob; resolve: (value: unknown) => void; reject: (error: unknown) => void; timer: ReturnType<typeof setTimeout> };
export class DocumentReaderClient {
  private worker: Worker;
  private pending?: Pending;
  private closed = false;
  constructor(createWorker: () => Worker = () => new Worker(new URL("./document-reader.worker.ts", import.meta.url), { type: "module" })) {
    this.worker = createWorker();
    this.worker.onmessage = (event: MessageEvent<{ jobId: number; revision: number; type: string; payload: unknown }>) => {
      const current = this.pending;
      if (!current || current.job.jobId !== event.data.jobId || current.job.revision !== event.data.revision) return;
      clearTimeout(current.timer); this.pending = undefined;
      if (event.data.type === "error") {
        const issue = event.data.payload as ConversionIssue;
        current.reject(new DocumentImportError(issue.code));
      } else current.resolve(event.data.payload);
    };
    this.worker.onerror = () => this.close(new DocumentImportError("DOC_INTERNAL_SAFE_FAILURE"));
    this.worker.onmessageerror = () => this.close(new DocumentImportError("DOC_INTERNAL_SAFE_FAILURE"));
  }
  request<T>(job: DocumentJob, type: string, payload: object, timeout: number): Promise<T> {
    if (this.closed || this.pending) return Promise.reject(new DocumentImportError("DOC_STALE_REVISION"));
    return new Promise<T>((resolve, reject) => {
      // Runs on the main thread, even when the reader's event loop is blocked.
      const timer = setTimeout(() => this.close(new DocumentImportError("DOC_LIMIT_EXCEEDED")), timeout);
      this.pending = { job, resolve: (value) => resolve(value as T), reject, timer };
      this.worker.postMessage({ ...job, type, payload });
    });
  }
  inspect(file: File, encoding: SourceEncoding, job: DocumentJob, previewRows?: Record<string, number>) { return this.request<DocumentDescriptor>(job, "inspect", { file, encoding, previewRows }, DOCUMENT_LIMITS.readMs); }
  convert(selections: MappingSelection[], decisions: ConversionDecisions, job: DocumentJob) { return this.request<PreparedDocument>(job, "convert", { selections, decisions }, DOCUMENT_LIMITS.convertMs); }
  importProfile(profileText: string, job: DocumentJob) { return this.request<MappingProfile>(job, "mapping-import", { profileText }, DOCUMENT_LIMITS.convertMs); }
  close(reason: unknown = new DocumentImportError("DOC_CANCELLED")) {
    this.closed = true;
    if (this.pending) {
      clearTimeout(this.pending.timer); this.pending.reject(reason); this.pending = undefined;
    }
    this.worker.postMessage({ jobId: 0, revision: 0, type: "cancel", payload: {} });
    this.worker.terminate();
  }
}
