/**
 * Open SEO Crawler — bounded per-origin request scheduler.
 *
 * Enforces maximum concurrency and a minimum interval between request
 * starts. Uses a bounded FIFO queue (no unbounded Promise arrays) and
 * releases timers/listeners on cancellation.
 */

import { RequestCancelledError } from './errors.js';

export interface SchedulerOptions {
  readonly maxConcurrency: number;
  readonly minIntervalMs: number;
  readonly signal?: AbortSignal;
}

interface QueueEntry<T> {
  readonly task: () => Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
}

export class OriginScheduler {
  private readonly queue: Array<QueueEntry<unknown>> = [];
  private active = 0;
  private nextAllowedStart = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly opts: SchedulerOptions;

  constructor(opts: SchedulerOptions) {
    this.opts = opts;
    if (opts.signal) {
      if (opts.signal.aborted) {
        // Nothing queued yet; future schedule() calls will reject.
      } else {
        opts.signal.addEventListener('abort', () => this.cancelAll(), { once: true });
      }
    }
  }

  /** Adjust the minimum interval (e.g. to honor robots crawl-delay). */
  setMinInterval(ms: number): void {
    (this.opts as { minIntervalMs: number }).minIntervalMs = ms;
  }

  /** Number of queued (not yet started) tasks. */
  get pending(): number {
    return this.queue.length;
  }

  /** Number of active tasks. */
  get running(): number {
    return this.active;
  }

  /** Schedule a task. Resolves with the task result. */
  schedule<T>(task: () => Promise<T>): Promise<T> {
    if (this.opts.signal?.aborted) {
      return Promise.reject(new RequestCancelledError('Scheduler cancelled.'));
    }
    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        task,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      this.pump();
    });
  }

  private cancelAll(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const pending = this.queue.splice(0, this.queue.length);
    for (const entry of pending) {
      entry.reject(new RequestCancelledError('Scheduler cancelled.'));
    }
  }

  private pump(): void {
    if (this.opts.signal?.aborted) {
      this.cancelAll();
      return;
    }

    while (this.active < this.opts.maxConcurrency && this.queue.length > 0) {
      const now = Date.now();
      if (now < this.nextAllowedStart) {
        const wait = this.nextAllowedStart - now;
        if (this.timer === null) {
          this.timer = setTimeout(() => {
            this.timer = null;
            this.pump();
          }, wait);
          if (typeof this.timer.unref === 'function') this.timer.unref();
        }
        return;
      }

      const entry = this.queue.shift()!;
      this.active += 1;
      this.nextAllowedStart = now + this.opts.minIntervalMs;

      entry
        .task()
        .then(entry.resolve, entry.reject)
        .finally(() => {
          this.active -= 1;
          this.pump();
        });
    }
  }

  /** Resolves when all queued and active tasks settle. */
  async drain(): Promise<void> {
    while (this.active > 0 || this.queue.length > 0) {
      await new Promise((r) => setTimeout(r, 5));
    }
  }
}
