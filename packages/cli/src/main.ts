#!/usr/bin/env node
/**
 * Open SEO CLI (Phase CLI.1).
 *
 * A thin terminal front-end over the existing pipeline:
 *   WebsiteCrawler → TechnicalSeoAuditModule → AuditEngine
 *
 * It performs exactly one crawl per audit, reuses the crawler's safety
 * defaults (SSRF/DNS-rebinding protection, robots, rate limits), and never
 * duplicates crawl or audit logic. Findings do not by themselves fail the
 * process.
 *
 * Exit codes:
 *   0  Audit completed (findings may still be present)
 *   1  Crawl/audit execution failure, cancellation, or output write failure
 *   2  Invalid CLI arguments or unsupported command
 */

import { parseArgs } from 'node:util';
import { writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { AuditEngine } from '@open-seo-agent-kit/core';
import type { AuditResult, AuditTarget } from '@open-seo-agent-kit/core';
import { WebsiteCrawler } from '@open-seo-agent-kit/crawler';
import type { CrawlOptions } from '@open-seo-agent-kit/crawler';
import { TechnicalSeoAuditModule } from '@open-seo-agent-kit/audits';
import type { CrawlProvider } from '@open-seo-agent-kit/audits';
import { renderTextReport, serializeJsonReport } from './report.js';

/** Validated options for the `audit` command. */
export interface AuditCommandOptions {
  readonly command: 'audit';
  readonly url: string;
  readonly maxPages?: number;
  readonly maxDepth?: number;
  readonly json: boolean;
  readonly output?: string;
}

/** Result of parsing CLI arguments. */
export type ParseResult =
  | { readonly kind: 'help' }
  | { readonly kind: 'run'; readonly options: AuditCommandOptions }
  | { readonly kind: 'error'; readonly message: string };

/** Injectable dependencies for running an audit (used by tests). */
export interface RunDeps {
  readonly crawler?: CrawlProvider;
  readonly signal?: AbortSignal;
  readonly stdout?: (text: string) => void | Promise<void>;
  readonly stderr?: (text: string) => void | Promise<void>;
}

const HELP_TEXT = `Usage: open-seo <command> [options]

Commands:
  audit <url>          Audit a website and print a report.

Options:
  --max-pages <n>      Maximum pages to crawl (positive integer).
  --max-depth <n>      Maximum crawl depth (non-negative integer).
  --json               Output the raw AuditResult as JSON.
  --output, -o <file>  Write the report to a file instead of stdout.
  --help, -h           Show this help.

Examples:
  open-seo audit https://example.com
  open-seo audit https://example.com --max-pages 20 --max-depth 3
  open-seo audit https://example.com --json
  open-seo audit https://example.com --output report.txt
  open-seo audit https://example.com --json --output report.json

Exit codes:
  0  Audit completed (findings may still be present)
  1  Crawl or audit execution failure (including cancellation)
  2  Invalid arguments or unsupported command
`;

/** The full help text. */
export function renderHelp(): string {
  return HELP_TEXT;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Validate that a URL is absolute and uses http(s). Returns an error message or null. */
function validateCliUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return `Invalid URL "${raw}". Provide an absolute http(s) URL.`;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return `Unsupported protocol "${url.protocol}". Only http and https are supported.`;
  }
  return null;
}

type IntegerParse = { readonly ok: true; readonly value: number | undefined } | { readonly ok: false; readonly message: string };

/** Parse an optional integer option with a minimum bound. */
function parseIntegerOption(raw: string | undefined, name: string, min: number): IntegerParse {
  if (raw === undefined) return { ok: true, value: undefined };
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, message: `${name} must be an integer, received "${raw}".` };
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < min) {
    const requirement = min === 1 ? 'a positive integer' : `an integer >= ${min}`;
    return { ok: false, message: `${name} must be ${requirement}, received "${raw}".` };
  }
  return { ok: true, value };
}

/**
 * Parse CLI arguments into help, a validated audit command, or an error.
 * Pure and side-effect free so it can be tested in isolation.
 */
export function parseCliArgs(argv: readonly string[]): ParseResult {
  const parse = () =>
    parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        json: { type: 'boolean' },
        output: { type: 'string', short: 'o' },
        'max-pages': { type: 'string' },
        'max-depth': { type: 'string' },
      },
    });

  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse();
  } catch (error) {
    return { kind: 'error', message: `Invalid arguments: ${errorMessage(error)}` };
  }

  const { values, positionals } = parsed;
  if (values.help) return { kind: 'help' };

  if (positionals.length === 0) {
    return { kind: 'error', message: 'Missing command. Use "open-seo audit <url>" (see --help).' };
  }
  const [command, ...rest] = positionals;
  if (command !== 'audit') {
    return { kind: 'error', message: `Unknown command "${command ?? ''}". Only "audit" is supported (see --help).` };
  }
  if (rest.length === 0) {
    return { kind: 'error', message: 'Missing URL. Usage: open-seo audit <url>' };
  }
  if (rest.length > 1) {
    return { kind: 'error', message: `Unexpected extra arguments: ${rest.slice(1).join(' ')}` };
  }

  const url = rest[0]!;
  const urlError = validateCliUrl(url);
  if (urlError !== null) return { kind: 'error', message: urlError };

  const maxPages = parseIntegerOption(values['max-pages'], '--max-pages', 1);
  if (!maxPages.ok) return { kind: 'error', message: maxPages.message };
  const maxDepth = parseIntegerOption(values['max-depth'], '--max-depth', 0);
  if (!maxDepth.ok) return { kind: 'error', message: maxDepth.message };

  return {
    kind: 'run',
    options: {
      command: 'audit',
      url,
      ...(maxPages.value !== undefined ? { maxPages: maxPages.value } : {}),
      ...(maxDepth.value !== undefined ? { maxDepth: maxDepth.value } : {}),
      json: values.json === true,
      ...(values.output !== undefined ? { output: values.output } : {}),
    },
  };
}

/** Map an AuditResult to a documented process exit code. */
function computeExitCode(result: AuditResult): number {
  if (result.status === 'cancelled' || result.status === 'failed') return 1;
  if (result.modules.some((module) => module.status === 'failed')) return 1;
  return 0;
}

const STREAM_CHUNK_CHARS = 64 * 1024;

function isEpipeError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'EPIPE'
  );
}

function writeChunk(stream: NodeJS.WritableStream, chunk: string): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    let settled = false;
    let writeReturned = false;
    let writeDone = false;
    let needsDrain = false;
    let drained = false;

    const cleanup = (keepErrorListener = false): void => {
      if (!keepErrorListener) {
        stream.off('error', onError);
      }
      stream.off('drain', onDrain);
      stream.off('close', onClose);
    };

    const finish = (err?: unknown, fromCallback = false, closed = false): void => {
      if (settled) return;
      settled = true;
      // When write(cb) fails, Node may emit 'error' on the next tick; keep a
      // single one-shot listener so it cannot surface as an unhandled 'error'.
      cleanup(fromCallback && err !== undefined && err !== null);
      if (err !== undefined && err !== null) {
        if (isEpipeError(err)) {
          resolve(false);
        } else {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
        return;
      }
      resolve(!closed);
    };

    const maybeResolve = (): void => {
      if (writeReturned && writeDone && (!needsDrain || drained)) {
        finish();
      }
    };

    const onError = (err: Error): void => {
      finish(err, false);
    };

    const onDrain = (): void => {
      drained = true;
      maybeResolve();
    };

    const onClose = (): void => {
      stream.off('error', onError);
      finish(undefined, false, true);
    };

    stream.once('error', onError);
    stream.once('close', onClose);

    try {
      const ok = stream.write(chunk, 'utf8', (err) => {
        if (err !== undefined && err !== null) {
          finish(err, true);
          return;
        }
        writeDone = true;
        maybeResolve();
      });
      writeReturned = true;
      needsDrain = !ok;
      if (needsDrain && !settled) {
        stream.once('drain', onDrain);
      }
      maybeResolve();
    } catch (error) {
      finish(error, false);
    }
  });
}

/**
 * Write text to a Node writable stream, chunking large payloads safely and
 * awaiting write callbacks, backpressure (`drain`), and stream errors.
 */
export async function writeToStream(stream: NodeJS.WritableStream, text: string): Promise<void> {
  if (text.length === 0) return;

  let offset = 0;
  while (offset < text.length) {
    let end = Math.min(offset + STREAM_CHUNK_CHARS, text.length);
    if (end < text.length) {
      const lastCode = text.charCodeAt(end - 1);
      if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
        end -= 1;
      }
    }
    const chunk = text.slice(offset, end);
    offset = end;
    const continued = await writeChunk(stream, chunk);
    if (!continued) return;
  }
}

async function writeStdoutOrReportError(
  writeOut: (text: string) => void | Promise<void>,
  writeErr: (text: string) => void | Promise<void>,
  text: string,
  context: string
): Promise<boolean> {
  try {
    await writeOut(text);
    return true;
  } catch (error) {
    await Promise.resolve(writeErr(`Failed to write ${context} to stdout: ${errorMessage(error)}\n`)).catch(() => {});
    return false;
  }
}

/**
 * Run one audit and emit the report. Returns the process exit code.
 * Exactly one crawl is performed via the injected (or real) crawler.
 */
export async function runAudit(options: AuditCommandOptions, deps: RunDeps = {}): Promise<number> {
  const writeOut = deps.stdout ?? ((text: string) => writeToStream(process.stdout, text));
  const writeErr = deps.stderr ?? ((text: string) => writeToStream(process.stderr, text));
  const signal = deps.signal ?? new AbortController().signal;
  const baseCrawler: CrawlProvider = deps.crawler ?? new WebsiteCrawler();

  let target: AuditTarget;
  try {
    target = { url: options.url, domain: new URL(options.url).hostname };
  } catch {
    await writeErr(`Invalid URL "${options.url}".\n`);
    return 2;
  }

  // Observe the crawl result so the report can show a real page count.
  let pagesCrawled: number | null = null;
  const observingCrawler: CrawlProvider = {
    async crawl(crawlTarget, crawlOptions) {
      const result = await baseCrawler.crawl(crawlTarget, crawlOptions);
      pagesCrawled = result.pages.length;
      return result;
    },
  };

  const crawlOptions: CrawlOptions = {
    ...(options.maxPages !== undefined ? { maxPages: options.maxPages } : {}),
    ...(options.maxDepth !== undefined ? { maxDepth: options.maxDepth } : {}),
  };

  const engine = new AuditEngine();
  engine.register(new TechnicalSeoAuditModule(observingCrawler, { crawlOptions }));

  let result: AuditResult;
  try {
    result = await engine.execute(target, signal);
  } catch (error) {
    await writeErr(`Audit failed: ${errorMessage(error)}\n`);
    return 1;
  }

  // A failed module is isolated by the engine (overall status stays 'completed'),
  // so surface its concise error to stderr rather than exiting 1 silently.
  for (const moduleResult of result.modules) {
    if (moduleResult.status === 'failed' && moduleResult.error) {
      await writeErr(`Audit module "${moduleResult.module}" failed: ${moduleResult.error.message}\n`);
    }
  }

  let report: string;
  try {
    report = options.json
      ? serializeJsonReport(result)
      : renderTextReport(result, { pagesCrawled });
  } catch (error) {
    await writeErr(`Failed to render report: ${errorMessage(error)}\n`);
    return 1;
  }

  const withNewline = report.endsWith('\n') ? report : `${report}\n`;

  if (options.output !== undefined) {
    try {
      await writeFile(options.output, withNewline, 'utf8');
    } catch (error) {
      await writeErr(`Failed to write output file "${options.output}": ${errorMessage(error)}\n`);
      return 1;
    }
    await writeErr(`Report saved to ${options.output}\n`);
  } else {
    if (!(await writeStdoutOrReportError(writeOut, writeErr, withNewline, 'report'))) {
      return 1;
    }
  }

  if (result.status === 'cancelled') {
    await writeErr('Audit cancelled.\n');
  }

  return computeExitCode(result);
}

/** Parse arguments, handle help/errors, and run the audit. Returns the exit code. */
export async function main(argv: readonly string[], deps: RunDeps = {}): Promise<number> {
  const writeOut = deps.stdout ?? ((text: string) => writeToStream(process.stdout, text));
  const writeErr = deps.stderr ?? ((text: string) => writeToStream(process.stderr, text));

  const parsed = parseCliArgs(argv);
  if (parsed.kind === 'help') {
    return (await writeStdoutOrReportError(writeOut, writeErr, renderHelp(), 'help')) ? 0 : 1;
  }
  if (parsed.kind === 'error') {
    await writeErr(`${parsed.message}\n`);
    return 2;
  }
  return runAudit(parsed.options, deps);
}

/** True when this module is the process entry point (direct `node dist/main.js` or bin). */
function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

async function runEntry(): Promise<void> {
  const controller = new AbortController();
  const onSigint = (): void => {
    void writeToStream(process.stderr, '\nCancelling…\n').catch(() => {});
    controller.abort();
  };
  process.on('SIGINT', onSigint);
  try {
    process.exitCode = await main(process.argv.slice(2), { signal: controller.signal });
  } finally {
    process.off('SIGINT', onSigint);
  }
}

if (isEntryPoint()) {
  try {
    await runEntry();
  } catch (error: unknown) {
    await writeToStream(process.stderr, `Unexpected error: ${errorMessage(error)}\n`).catch(() => {});
    process.exitCode = 1;
  }
}
