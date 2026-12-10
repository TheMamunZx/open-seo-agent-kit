/**
 * Open SEO Core — Audit Engine
 *
 * Minimal, pluggable audit engine. Contains no SEO-specific crawling or
 * auditing logic. Registers audit modules, executes them against an
 * AuditTarget, collects findings, isolates module-level errors, and
 * supports cooperative cancellation via AbortSignal.
 *
 * Cancellation contract:
 * - If the signal is already aborted, no modules execute.
 * - Modules execute in deterministic registration order.
 * - Before each module, the engine checks signal.aborted.
 * - After each module resolves, the engine checks signal.aborted.
 * - If a module throws an AbortError while the signal is aborted, the
 *   module is classified as cancelled (not failed).
 * - If a module throws any other error, it is classified as failed and
 *   remaining modules continue to execute.
 * - JavaScript modules must cooperatively observe AbortSignal; the engine
 *   cannot forcibly stop arbitrary non-cooperative code.
 * - The engine's running state is always released, including on error
 *   and cancellation paths.
 */

import type {
  AuditContext,
  AuditModule,
  AuditModuleResult,
  AuditResult,
  AuditStatus,
  AuditTarget,
  Finding,
} from './types.js';

/**
 * Internal state of the audit engine during execution.
 */
type EngineStatus = 'idle' | 'running';

/**
 * Pluggable audit engine.
 *
 * Modules execute in deterministic registration order. Module-level
 * errors are isolated — one failing module does not prevent others
 * from executing. Cancellation is cooperative via AbortSignal.
 */
export class AuditEngine {
  private readonly modules: AuditModule[];
  private status: EngineStatus;

  constructor() {
    this.modules = [];
    this.status = 'idle';
  }

  /**
   * Register an audit module. Modules execute in registration order.
   * @param module - The audit module to register.
   */
  register(module: AuditModule): void {
    if (this.status === 'running') {
      throw new Error('Cannot register modules while an audit is running.');
    }
    this.modules.push(module);
  }

  /**
   * Returns the names of all registered modules in execution order.
   */
  getModuleNames(): readonly string[] {
    return this.modules.map((m) => m.name);
  }

  /**
   * Returns the number of registered modules.
   */
  getModuleCount(): number {
    return this.modules.length;
  }

  /**
   * Execute all registered modules against the target.
   *
   * @param target - The audit target.
   * @param signal - Optional AbortSignal for cooperative cancellation.
   * @returns A promise resolving to the typed AuditResult.
   */
  async execute(
    target: AuditTarget,
    signal?: AbortSignal
  ): Promise<AuditResult> {
    if (this.status === 'running') {
      throw new Error('An audit is already running.');
    }

    this.status = 'running';

    const startedAt = new Date();
    const effectiveSignal = signal ?? new AbortController().signal;

    const moduleResults: AuditModuleResult[] = [];
    let overallStatus: AuditStatus = 'running';

    try {
      // Cancellation before execution: signal already aborted.
      if (effectiveSignal.aborted) {
        overallStatus = 'cancelled';
      } else {
        for (const module of this.modules) {
          // Cancellation between modules.
          if (effectiveSignal.aborted) {
            overallStatus = 'cancelled';
            break;
          }

          const context: AuditContext = {
            target,
            signal: effectiveSignal,
            startedAt,
          };

          try {
            const result = await module.execute(target, context);
            moduleResults.push(result);

            // Cancellation after module resolves, before next starts.
            if (effectiveSignal.aborted) {
              overallStatus = 'cancelled';
              break;
            }
          } catch (error) {
            // Cancellation during active module: AbortError + signal aborted.
            if (
              effectiveSignal.aborted &&
              typeof error === 'object' &&
              error !== null &&
              'name' in error &&
              (error as { name: unknown }).name === 'AbortError'
            ) {
              moduleResults.push({
                module: module.name,
                findings: [],
                status: 'cancelled',
              });
              overallStatus = 'cancelled';
              break;
            }

            // Genuine module error → failed; continue with remaining modules.
            moduleResults.push({
              module: module.name,
              findings: [],
              status: 'failed',
              error:
                error instanceof Error
                  ? error
                  : new Error(String(error)),
            });
          }
        }

        if (overallStatus === 'running') {
          overallStatus = effectiveSignal.aborted ? 'cancelled' : 'completed';
        }
      }
    } finally {
      // Always release running state, including error and cancellation paths.
      this.status = 'idle';
    }

    const finishedAt = new Date();
    const findings: Finding[] = moduleResults.flatMap((r) => r.findings);

    return {
      target,
      status: overallStatus,
      modules: moduleResults,
      findings,
      startedAt,
      finishedAt,
      durationMs: finishedAt.getTime() - startedAt.getTime(),
    };
  }
}
