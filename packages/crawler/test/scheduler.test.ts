/**
 * OriginScheduler tests: concurrency bound, start interval, and cancellation.
 */
import { describe, it, expect } from 'vitest';
import { OriginScheduler } from '../src/scheduler.js';
import { RequestCancelledError } from '../src/errors.js';

describe('OriginScheduler', () => {
  it('never exceeds max concurrency', async () => {
    let active = 0;
    let peak = 0;
    const scheduler = new OriginScheduler({ maxConcurrency: 2, minIntervalMs: 0 });

    const task = async (): Promise<void> => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 10));
      active -= 1;
    };

    await Promise.all(Array.from({ length: 8 }, () => scheduler.schedule(task)));
    expect(peak).toBe(2);
  });

  it('enforces the minimum start interval', async () => {
    const starts: number[] = [];
    const scheduler = new OriginScheduler({ maxConcurrency: 4, minIntervalMs: 30 });

    const task = async (): Promise<void> => {
      starts.push(Date.now());
    };

    await Promise.all(Array.from({ length: 4 }, () => scheduler.schedule(task)));

    for (let i = 1; i < starts.length; i++) {
      const gap = starts[i]! - starts[i - 1]!;
      // Some tolerance for timer resolution.
      expect(gap).toBeGreaterThanOrEqual(20);
    }
  });

  it('rejects queued tasks on cancellation', async () => {
    const controller = new AbortController();
    const scheduler = new OriginScheduler({
      maxConcurrency: 1,
      minIntervalMs: 100,
      signal: controller.signal,
    });

    const slow = (): Promise<string> => new Promise((r) => setTimeout(() => r('done'), 50));

    const first = scheduler.schedule(slow);
    const second = scheduler.schedule(slow); // queued behind interval
    const third = scheduler.schedule(slow);

    // Attach rejection handlers before aborting to avoid unhandled rejections.
    const secondExpect = expect(second).rejects.toBeInstanceOf(RequestCancelledError);
    const thirdExpect = expect(third).rejects.toBeInstanceOf(RequestCancelledError);

    controller.abort();

    await first.catch(() => {});
    await secondExpect;
    await thirdExpect;
  });

  it('rejects immediately when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const scheduler = new OriginScheduler({
      maxConcurrency: 1,
      minIntervalMs: 0,
      signal: controller.signal,
    });
    await expect(scheduler.schedule(async () => 1)).rejects.toBeInstanceOf(RequestCancelledError);
  });
});
