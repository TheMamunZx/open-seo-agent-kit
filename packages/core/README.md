# @open-seo-agent-kit/core

Shared foundation for the Open SEO toolkit: the audit contracts, the measurement and finding models, and the pluggable audit engine. This package contains no SEO-specific crawl or rule logic.

## Responsibilities

- Define the shared audit types (`AuditTarget`, `AuditContext`, `Finding`, `AuditModuleResult`, `AuditResult`, `AuditModule`, …).
- Define the `MeasurementState` discriminated union (`measured` | `estimated` | `notMeasured` | `unavailable`), so findings carry honest evidence states.
- Provide `AuditEngine`, which registers modules in deterministic order, runs them against a target, isolates module failures, and supports cooperative cancellation via `AbortSignal`.

## Installation

```bash
npm install @open-seo-agent-kit/core
```

Requires Node.js >= 26.0.0.

## Usage

```ts
import { AuditEngine } from '@open-seo-agent-kit/core';
import type { AuditModule, AuditResult, AuditTarget, MeasurementState } from '@open-seo-agent-kit/core';

const engine = new AuditEngine();
// engine.register(myAuditModule); // implements AuditModule

const target: AuditTarget = { url: 'https://example.com', domain: 'example.com' };
const result: AuditResult = await engine.execute(target, { signal: new AbortController().signal });
```

`MeasurementState` is a discriminated union; switch on `state.kind` and never treat `notMeasured`/`unavailable` as confirmed defects.

## Repository

Part of [open-seo-agent-kit](https://github.com/TheMamunZx/open-seo-agent-kit). Licensed under MIT.
