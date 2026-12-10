/**
 * Open SEO Core — Audit Engine Tests
 *
 * Tests the pluggable audit engine: module registration, execution,
 * deterministic ordering, error isolation, cancellation, and result
 * status. The engine contains no SEO-specific logic; these tests use
 * mock modules to verify behavior.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AuditEngine } from '../src/audit-engine.js';
import type {
  AuditModule,
  AuditModuleResult,
  AuditTarget,
  AuditContext,
  Finding,
  FindingEvidence,
  MeasurementState,
} from '../src/types.js';

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

function makeTarget(): AuditTarget {
  return { url: 'https://example.com/', domain: 'example.com' };
}

function makeEvidence(): FindingEvidence {
  return {
    selector: 'title',
    content: 'Example Domain',
    sourceUrl: 'https://example.com/',
    retrievedAt: new Date('2026-01-01T00:00:00Z'),
  };
}

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: 'f-001',
    module: 'test-module',
    rule: 'test-rule',
    title: 'Test finding',
    description: 'A test finding.',
    severity: 'medium',
    impact: 'low',
    url: 'https://example.com/',
    evidence: null,
    recommendation: 'Fix this.',
    measurementState: { kind: 'notMeasured', reason: 'Not executed.' },
    ...overrides,
  };
}

function createMockModule(
  name: string,
  resultOrError: AuditModuleResult | ((ctx: AuditContext) => Promise<AuditModuleResult>) | Error
): AuditModule {
  const execute = vi.fn(async (_target: AuditTarget, _ctx: AuditContext) => {
    if (resultOrError instanceof Error) {
      throw resultOrError;
    }
    if (typeof resultOrError === 'function') {
      return resultOrError(_ctx);
    }
    return resultOrError;
  });

  return {
    name,
    execute,
  } as unknown as AuditModule;
}

function successfulResult(
  moduleName: string,
  findings: Finding[] = []
): AuditModuleResult {
  return {
    module: moduleName,
    findings,
    status: 'completed',
  };
}

/* ------------------------------------------------------------------ */
/* Module registration                                                */
/* ------------------------------------------------------------------ */

describe('Audit engine — module registration', () => {
  it('starts with zero modules', () => {
    const engine = new AuditEngine();
    expect(engine.getModuleCount()).toBe(0);
    expect(engine.getModuleNames()).toEqual([]);
  });

  it('registers modules in order', () => {
    const engine = new AuditEngine();
    const mod1 = createMockModule('module-a', successfulResult('module-a'));
    const mod2 = createMockModule('module-b', successfulResult('module-b'));
    const mod3 = createMockModule('module-c', successfulResult('module-c'));

    engine.register(mod1);
    engine.register(mod2);
    engine.register(mod3);

    expect(engine.getModuleCount()).toBe(3);
    expect(engine.getModuleNames()).toEqual(['module-a', 'module-b', 'module-c']);
  });

  it('throws when registering during execution', async () => {
    const engine = new AuditEngine();

    let releaseFirst!: () => void;
    const firstReady = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const slowMod: AuditModule = {
      name: 'slow',
      execute: async () => {
        await firstReady;
        return successfulResult('slow');
      },
    };
    engine.register(slowMod);

    const auditPromise = engine.execute(makeTarget());

    // Wait for the audit to enter the running state and start executing.
    await new Promise((r) => setTimeout(r, 10));

    expect(() => engine.register(createMockModule('late', successfulResult('late')))).toThrow(
      'Cannot register modules while an audit is running.'
    );

    releaseFirst();
    await auditPromise;
  });
});

/* ------------------------------------------------------------------ */
/* Module execution                                                   */
/* ------------------------------------------------------------------ */

describe('Audit engine — module execution', () => {
  it('executes a single module and returns its result', async () => {
    const engine = new AuditEngine();
    const finding = makeFinding({ id: 'f-1' });
    const mod = createMockModule('mod-a', successfulResult('mod-a', [finding]));
    engine.register(mod);

    const result = await engine.execute(makeTarget());

    expect(result.status).toBe('completed');
    expect(result.modules.length).toBe(1);
    expect(result.modules[0].module).toBe('mod-a');
    expect(result.modules[0].status).toBe('completed');
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].id).toBe('f-1');
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('executes modules in deterministic registration order', async () => {
    const engine = new AuditEngine();
    const order: string[] = [];

    const mod1 = createMockModule('first', successfulResult('first'));
    const mod2 = createMockModule('second', successfulResult('second'));
    const mod3 = createMockModule('third', successfulResult('third'));

    // Wrap execute to record order
    const wrappedMod1: AuditModule = {
      name: 'first',
      execute: async () => { order.push('first'); return successfulResult('first'); },
    };
    const wrappedMod2: AuditModule = {
      name: 'second',
      execute: async () => { order.push('second'); return successfulResult('second'); },
    };
    const wrappedMod3: AuditModule = {
      name: 'third',
      execute: async () => { order.push('third'); return successfulResult('third'); },
    };

    engine.register(wrappedMod1);
    engine.register(wrappedMod2);
    engine.register(wrappedMod3);

    await engine.execute(makeTarget());

    expect(order).toEqual(['first', 'second', 'third']);
  });

  it('aggregates findings from all modules', async () => {
    const engine = new AuditEngine();

    const f1 = makeFinding({ id: 'f-1', module: 'mod-a' });
    const f2 = makeFinding({ id: 'f-2', module: 'mod-b' });
    const f3 = makeFinding({ id: 'f-3', module: 'mod-b' });

    engine.register(createMockModule('mod-a', successfulResult('mod-a', [f1])));
    engine.register(createMockModule('mod-b', successfulResult('mod-b', [f2, f3])));

    const result = await engine.execute(makeTarget());

    expect(result.findings).toHaveLength(3);
    expect(result.findings.map((f) => f.id)).toEqual(['f-1', 'f-2', 'f-3']);
  });
});

/* ------------------------------------------------------------------ */
/* Module error isolation                                             */
/* ------------------------------------------------------------------ */

describe('Audit engine — error isolation', () => {
  it('continues executing remaining modules when one fails', async () => {
    const engine = new AuditEngine();

    const failingMod = createMockModule('failing', new Error('boom'));
    const f = makeFinding({ id: 'f-ok' });
    const okMod = createMockModule('ok', successfulResult('ok', [f]));

    engine.register(failingMod);
    engine.register(okMod);

    const result = await engine.execute(makeTarget());

    expect(result.status).toBe('completed');
    expect(result.modules).toHaveLength(2);

    const failed = result.modules.find((m) => m.module === 'failing');
    expect(failed?.status).toBe('failed');
    expect(failed?.error).toBeInstanceOf(Error);
    expect(failed?.error?.message).toBe('boom');
    expect(failed?.findings).toHaveLength(0);

    const ok = result.modules.find((m) => m.module === 'ok');
    expect(ok?.status).toBe('completed');
    expect(ok?.findings).toHaveLength(1);
  });

  it('isolates thrown errors without crashing the engine', async () => {
    const engine = new AuditEngine();

    const mod1 = createMockModule('mod1', new Error('error one'));
    const mod2 = createMockModule('mod2', new Error('error two'));
    engine.register(mod1);
    engine.register(mod2);

    const result = await engine.execute(makeTarget());

    expect(result.status).toBe('completed');
    expect(result.modules).toHaveLength(2);
    expect(result.modules.every((m) => m.status === 'failed')).toBe(true);
    expect(result.findings).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ */
/* Empty audit                                                        */
/* ------------------------------------------------------------------ */

describe('Audit engine — empty audit', () => {
  it('returns completed result with no findings when no modules registered', async () => {
    const engine = new AuditEngine();

    const result = await engine.execute(makeTarget());

    expect(result.status).toBe('completed');
    expect(result.modules).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(result.startedAt instanceof Date).toBe(true);
    expect(result.finishedAt instanceof Date).toBe(true);
    expect(result.finishedAt.getTime()).toBeGreaterThanOrEqual(result.startedAt.getTime());
  });
});

/* ------------------------------------------------------------------ */
/* AbortSignal cancellation                                           */
/* ------------------------------------------------------------------ */

describe('Audit engine — AbortSignal cancellation', () => {
  it('cancels when signal is already aborted before execution', async () => {
    const engine = new AuditEngine();
    engine.register(createMockModule('mod-a', successfulResult('mod-a')));

    const controller = new AbortController();
    controller.abort();

    const result = await engine.execute(makeTarget(), controller.signal);

    expect(result.status).toBe('cancelled');
    expect(result.modules).toHaveLength(0);
    expect(result.findings).toHaveLength(0);
  });

  it('cancels between modules when signal is aborted after a module resolves', async () => {
    const engine = new AuditEngine();

    let releaseFirst!: () => void;
    const firstReady = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    let mod2Started = false;
    const mod1: AuditModule = {
      name: 'mod1',
      execute: async () => {
        await firstReady;
        return successfulResult('mod1');
      },
    };
    const mod2: AuditModule = {
      name: 'mod2',
      execute: async () => {
        mod2Started = true;
        return successfulResult('mod2');
      },
    };

    engine.register(mod1);
    engine.register(mod2);

    const controller = new AbortController();
    const auditPromise = engine.execute(makeTarget(), controller.signal);

    // Wait for mod1 to start executing.
    await new Promise((r) => setTimeout(r, 0));
    releaseFirst();

    // After mod1 resolves but before mod2 starts, abort.
    await firstReady;
    controller.abort();

    const result = await auditPromise;

    expect(result.status).toBe('cancelled');
    expect(mod2Started).toBe(false);
    expect(result.modules).toHaveLength(1);
    expect(result.modules[0]!.module).toBe('mod1');
    expect(result.modules[0]!.status).toBe('completed');
    // Preserve findings completed before cancellation.
    expect(result.findings).toHaveLength(0);
  });

  it('classifies a module as cancelled when it throws AbortError during execution', async () => {
    const engine = new AuditEngine();

    let releaseFirst!: () => void;
    const firstReady = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    let mod2Started = false;
    const mod1: AuditModule = {
      name: 'mod1',
      execute: async (target, ctx) => {
        await firstReady;
        ctx.signal.throwIfAborted();
        return successfulResult('mod1');
      },
    };
    const mod2: AuditModule = {
      name: 'mod2',
      execute: async () => {
        mod2Started = true;
        return successfulResult('mod2');
      },
    };

    engine.register(mod1);
    engine.register(mod2);

    const controller = new AbortController();
    const auditPromise = engine.execute(makeTarget(), controller.signal);

    // Wait for mod1 to start executing, then abort while it is active.
    await new Promise((r) => setTimeout(r, 0));
    controller.abort();
    releaseFirst();

    const result = await auditPromise;

    expect(result.status).toBe('cancelled');
    expect(mod2Started).toBe(false);
    expect(result.modules).toHaveLength(1);
    expect(result.modules[0]!.module).toBe('mod1');
    expect(result.modules[0]!.status).toBe('cancelled');
  });

  it('classifies a non-AbortError thrown during execution as failed, not cancelled', async () => {
    const engine = new AuditEngine();

    let releaseFirst!: () => void;
    const firstReady = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const mod1: AuditModule = {
      name: 'mod1',
      execute: async () => {
        await firstReady;
        throw new Error('genuine failure');
      },
    };
    const mod2 = createMockModule('mod2', successfulResult('mod2'));

    engine.register(mod1);
    engine.register(mod2);

    const controller = new AbortController();
    const auditPromise = engine.execute(makeTarget(), controller.signal);

    // Wait for mod1 to start executing, then abort while it is active.
    await new Promise((r) => setTimeout(r, 0));
    controller.abort();
    releaseFirst();

    const result = await auditPromise;

    // mod1 threw a non-AbortError → module is 'failed' (rule 7).
    // Signal is aborted, so mod2 does not execute (rule 5).
    // Overall status is 'cancelled' because cancellation was signalled.
    expect(result.status).toBe('cancelled');
    expect(result.modules).toHaveLength(1);
    expect(result.modules[0]!.module).toBe('mod1');
    expect(result.modules[0]!.status).toBe('failed');
    expect(result.modules[0]!.error?.message).toBe('genuine failure');
  });

  it('does not execute subsequent modules after cancellation', async () => {
    const engine = new AuditEngine();

    let releaseFirst!: () => void;
    const firstReady = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const executed: string[] = [];
    const mod1: AuditModule = {
      name: 'mod1',
      execute: async () => {
        await firstReady;
        executed.push('mod1');
        return successfulResult('mod1');
      },
    };
    const mod2: AuditModule = {
      name: 'mod2',
      execute: async () => {
        executed.push('mod2');
        return successfulResult('mod2');
      },
    };
    const mod3: AuditModule = {
      name: 'mod3',
      execute: async () => {
        executed.push('mod3');
        return successfulResult('mod3');
      },
    };

    engine.register(mod1);
    engine.register(mod2);
    engine.register(mod3);

    const controller = new AbortController();
    const auditPromise = engine.execute(makeTarget(), controller.signal);

    // Let mod1 start, then abort before mod2 runs.
    await new Promise((r) => setTimeout(r, 0));
    releaseFirst();
    await firstReady;
    controller.abort();

    const result = await auditPromise;

    expect(result.status).toBe('cancelled');
    expect(executed).toEqual(['mod1']);
  });

  it('preserves findings completed before cancellation', async () => {
    const engine = new AuditEngine();

    let releaseFirst!: () => void;
    const firstReady = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const f1 = makeFinding({ id: 'f-1', module: 'mod1' });
    const mod1: AuditModule = {
      name: 'mod1',
      execute: async () => {
        await firstReady;
        return successfulResult('mod1', [f1]);
      },
    };
    const mod2 = createMockModule('mod2', successfulResult('mod2'));

    engine.register(mod1);
    engine.register(mod2);

    const controller = new AbortController();
    const auditPromise = engine.execute(makeTarget(), controller.signal);

    await new Promise((r) => setTimeout(r, 0));
    releaseFirst();
    await firstReady;
    controller.abort();

    const result = await auditPromise;

    expect(result.status).toBe('cancelled');
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]!.id).toBe('f-1');
  });

  it('can be reused after cancellation', async () => {
    const engine = new AuditEngine();

    const mod = createMockModule('mod-a', successfulResult('mod-a'));
    engine.register(mod);

    const controller1 = new AbortController();
    controller1.abort();
    const result1 = await engine.execute(makeTarget(), controller1.signal);
    expect(result1.status).toBe('cancelled');

    // Engine should be idle and reusable.
    const result2 = await engine.execute(makeTarget());
    expect(result2.status).toBe('completed');
    expect(result2.modules).toHaveLength(1);
    expect(result2.modules[0]!.status).toBe('completed');
  });

  it('releases running state after a module error', async () => {
    const engine = new AuditEngine();

    const failingMod = createMockModule('failing', new Error('boom'));
    const okMod = createMockModule('ok', successfulResult('ok'));
    engine.register(failingMod);
    engine.register(okMod);

    const result = await engine.execute(makeTarget());
    expect(result.status).toBe('completed');

    // Engine should be idle and reusable after errors.
    const result2 = await engine.execute(makeTarget());
    expect(result2.status).toBe('completed');
    expect(result2.modules).toHaveLength(2);
  });
});

/* ------------------------------------------------------------------ */
/* Audit result status                                                */
/* ------------------------------------------------------------------ */

describe('Audit engine — result status', () => {
  it('returns completed status on successful execution', async () => {
    const engine = new AuditEngine();
    engine.register(createMockModule('mod-a', successfulResult('mod-a')));

    const result = await engine.execute(makeTarget());
    expect(result.status).toBe('completed');
  });

  it('includes startedAt and finishedAt timestamps', async () => {
    const engine = new AuditEngine();
    engine.register(createMockModule('mod-a', successfulResult('mod-a')));

    const result = await engine.execute(makeTarget());

    expect(result.startedAt).toBeInstanceOf(Date);
    expect(result.finishedAt).toBeInstanceOf(Date);
    expect(result.finishedAt.getTime()).toBeGreaterThanOrEqual(result.startedAt.getTime());
  });

  it('includes target in result', async () => {
    const engine = new AuditEngine();
    const target = makeTarget();
    engine.register(createMockModule('mod-a', successfulResult('mod-a')));

    const result = await engine.execute(target);
    expect(result.target).toBe(target);
    expect(result.target.url).toBe('https://example.com/');
    expect(result.target.domain).toBe('example.com');
  });

  it('throws when execute is called while already running', async () => {
    const engine = new AuditEngine();

    let resolveFirst!: () => void;
    const firstPromise = new Promise<void>((resolve) => {
      resolveFirst = resolve;
    });

    const mod: AuditModule = {
      name: 'slow',
      execute: async () => {
        await firstPromise;
        return successfulResult('slow');
      },
    };
    engine.register(mod);

    const auditPromise = engine.execute(makeTarget());

    // Wait a tick for the audit to start running
    await new Promise((r) => setTimeout(r, 10));

    await expect(engine.execute(makeTarget())).rejects.toThrow(
      'An audit is already running.'
    );

    resolveFirst();
    await auditPromise;
  });
});
