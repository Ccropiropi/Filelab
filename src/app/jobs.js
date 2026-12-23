/**
 * FILELAB Job Queue & Cancellable Worker Coordinator
 */

export class JobManager {
    constructor() {
        this._jobs = new Map();
        this._listeners = new Set();
        this._workers = new Map();
    }

    subscribe(listener) {
        this._listeners.add(listener);
        return () => this._listeners.delete(listener);
    }

    _emit() {
        const snapshot = this.list();
        for (const fn of this._listeners) {
            try { fn(snapshot); } catch {}
        }
    }

    list() {
        return Array.from(this._jobs.values()).sort((a, b) => b.createdAt - a.createdAt);
    }

    _getOrCreateWorker(workerUrl) {
        let entry = this._workers.get(workerUrl);
        if (!entry) {
            entry = {
                worker: new Worker(workerUrl, { type: "module" }),
                pending: new Map()
            };
            entry.worker.addEventListener("message", (ev) => {
                const { jobId, type, progress, result, error } = ev.data || {};
                const p = entry.pending.get(jobId);
                if (!p) return;
                const job = this._jobs.get(jobId);
                if (type === "progress") {
                    if (job) {
                        job.progress = progress;
                        this._emit();
                    }
                    p.onProgress?.(progress);
                } else if (type === "done") {
                    entry.pending.delete(jobId);
                    if (job) {
                        job.status = "completed";
                        job.progress = 100;
                        job.finishedAt = Date.now();
                        this._emit();
                    }
                    p.resolve(result);
                } else if (type === "cancelled") {
                    entry.pending.delete(jobId);
                    if (job) {
                        job.status = "cancelled";
                        job.finishedAt = Date.now();
                        this._emit();
                    }
                    p.reject(new DOMException("Job cancelled by user", "AbortError"));
                } else if (type === "error") {
                    entry.pending.delete(jobId);
                    if (job) {
                        job.status = "failed";
                        job.error = error?.message || "Worker error";
                        job.finishedAt = Date.now();
                        this._emit();
                    }
                    const e = new Error(error?.message || "Worker error");
                    if (error?.name) e.name = error.name;
                    if (error?.code) e.code = error.code;
                    p.reject(e);
                }
            });
            entry.worker.addEventListener("error", (ev) => {
                const errMsg = ev.message || "Worker crashed";
                for (const [jid, p] of entry.pending.entries()) {
                    const job = this._jobs.get(jid);
                    if (job) {
                        job.status = "failed";
                        job.error = errMsg;
                        job.finishedAt = Date.now();
                    }
                    p.reject(new Error(errMsg));
                }
                entry.pending.clear();
                this._workers.delete(workerUrl);
                this._emit();
            });
            this._workers.set(workerUrl, entry);
        }
        return entry;
    }

    /**
     * Run an in-process async task under tracked job state (used for main-thread tasks like Web Crypto / UI jobs).
     */
    async runLocal(label, fn, onProgress = null) {
        const jobId = `job_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
        const controller = new AbortController();
        const job = {
            id: jobId,
            label,
            status: "running",
            progress: 0,
            createdAt: Date.now(),
            finishedAt: null,
            error: null,
            cancel: () => {
                controller.abort();
                job.status = "cancelled";
                job.finishedAt = Date.now();
                this._emit();
            }
        };
        this._jobs.set(jobId, job);
        this._emit();

        try {
            const res = await fn({
                signal: controller.signal,
                reportProgress: (pct) => {
                    job.progress = Math.max(0, Math.min(100, Math.round(pct)));
                    this._emit();
                    onProgress?.(job.progress);
                }
            });
            if (controller.signal.aborted) {
                throw new DOMException("Job cancelled by user", "AbortError");
            }
            job.status = "completed";
            job.progress = 100;
            job.finishedAt = Date.now();
            this._emit();
            return res;
        } catch (err) {
            if (controller.signal.aborted || err?.name === "AbortError") {
                job.status = "cancelled";
                job.finishedAt = Date.now();
            } else {
                job.status = "failed";
                job.error = err?.message || String(err);
                job.finishedAt = Date.now();
            }
            this._emit();
            throw err;
        }
    }

    /**
     * Offload work to a dedicated module Worker with hard termination cancellation support.
     */
    runWorker(workerUrl, action, payload, label, onProgress = null) {
        const jobId = `wjob_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
        const entry = this._getOrCreateWorker(workerUrl);

        let rejectFn;
        const promise = new Promise((resolve, reject) => {
            rejectFn = reject;
            entry.pending.set(jobId, { resolve, reject, onProgress });
        });

        const job = {
            id: jobId,
            label: label || action,
            status: "running",
            progress: 0,
            createdAt: Date.now(),
            finishedAt: null,
            error: null,
            cancel: () => {
                if (!entry.pending.has(jobId)) return;
                try {
                    entry.worker.postMessage({ jobId, action: "cancel" });
                } catch {}
                // If worker is busy in synchronous CPU work, terminate and discard cleanly
                setTimeout(() => {
                    if (entry.pending.has(jobId)) {
                        entry.pending.delete(jobId);
                        try { entry.worker.terminate(); } catch {}
                        this._workers.delete(workerUrl);
                        job.status = "cancelled";
                        job.finishedAt = Date.now();
                        this._emit();
                        rejectFn(new DOMException("Job cancelled (worker terminated)", "AbortError"));
                    }
                }, 150);
            }
        };

        this._jobs.set(jobId, job);
        this._emit();
        entry.worker.postMessage({ jobId, action, payload });
        return { jobId, promise, cancel: job.cancel };
    }

    clearFinished() {
        for (const [id, job] of this._jobs.entries()) {
            if (job.status !== "running" && job.status !== "queued") {
                this._jobs.delete(id);
            }
        }
        this._emit();
    }
}

export const jobManager = new JobManager();
