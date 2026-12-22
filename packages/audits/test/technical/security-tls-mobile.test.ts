/**
 * Security header, TLS and mobile signal rule tests.
 */
import { describe, it, expect } from 'vitest';
import type { CrawlPageResult } from '@open-seo-agent-kit/crawler';
import type { SecurityHeaders, TlsInfo } from '@open-seo-agent-kit/crawler';
import { securityHeadersRule } from '../../src/technical/rules/security-headers.js';
import { tlsRule } from '../../src/technical/rules/tls.js';
import { mobileSignalsRule } from '../../src/technical/rules/mobile.js';
import { page, signals, crawl, ctx, run, byRule } from './helpers.js';

const sh = (values: Record<string, string[]>, complete = true): SecurityHeaders => ({
  values: values as SecurityHeaders['values'],
  complete,
  retrievedAt: new Date(),
});

const sPage = (values: Record<string, string[]>, url = 'https://example.com/', complete = true): CrawlPageResult =>
  page({ requestedUrl: url, finalUrl: url, securityHeaders: sh(values, complete) });

const evalSh = (p: CrawlPageResult) => run(securityHeadersRule, p, ctx(crawl([p])));

/* ---------------------------- HSTS ---------------------------- */
describe('security headers — HSTS', () => {
  it('present with valid max-age', () => {
    const f = evalSh(sPage({ 'strict-transport-security': ['max-age=31536000'] }));
    expect(byRule(f, 'security-hsts-missing')).toHaveLength(0);
  });
  it('missing on HTTPS', () => {
    expect(byRule(evalSh(sPage({})), 'security-hsts-missing')).toHaveLength(1);
  });
  it('received over HTTP is reported as ignored', () => {
    const f = evalSh(sPage({ 'strict-transport-security': ['max-age=31536000'] }, 'http://example.com/'));
    expect(byRule(f, 'security-hsts-over-http')).toHaveLength(1);
  });
  it('max-age=0', () => {
    expect(byRule(evalSh(sPage({ 'strict-transport-security': ['max-age=0'] })), 'security-hsts-max-age-zero')).toHaveLength(1);
  });
  it('invalid max-age', () => {
    expect(byRule(evalSh(sPage({ 'strict-transport-security': ['max-age=abc'] })), 'security-hsts-invalid-max-age')).toHaveLength(1);
  });
  it('includeSubDomains recorded', () => {
    expect(byRule(evalSh(sPage({ 'strict-transport-security': ['max-age=31536000; includeSubDomains'] })), 'security-hsts-include-subdomains')).toHaveLength(1);
  });
  it('preload recorded as declaration only', () => {
    const f = byRule(evalSh(sPage({ 'strict-transport-security': ['max-age=31536000; preload'] })), 'security-hsts-preload-declared');
    expect(f).toHaveLength(1);
    expect(f[0]!.description).toMatch(/does NOT mean/i);
  });
});

/* ---------------------------- CSP ---------------------------- */
describe('security headers — CSP', () => {
  it('enforced CSP present → no missing finding', () => {
    expect(byRule(evalSh(sPage({ 'content-security-policy': ["default-src 'self'"] })), 'security-csp-missing')).toHaveLength(0);
  });
  it('report-only is not enforced', () => {
    const f = evalSh(sPage({ 'content-security-policy-report-only': ["default-src 'self'"] }));
    expect(byRule(f, 'security-csp-report-only')).toHaveLength(1);
  });
  it('multiple CSP headers preserved separately', () => {
    const f = byRule(evalSh(sPage({ 'content-security-policy': ["default-src 'self'", "img-src *"] })), 'security-csp-multiple');
    expect(f).toHaveLength(1);
    expect(f[0]!.evidence!.content).toContain('default-src');
    expect(f[0]!.evidence!.content).toContain('img-src');
  });
  it('frame-ancestors reported', () => {
    expect(byRule(evalSh(sPage({ 'content-security-policy': ["frame-ancestors 'none'"] })), 'security-csp-frame-ancestors')).toHaveLength(1);
  });
});

/* ------------------- XCTO / Referrer / Permissions ------------------- */
describe('security headers — other', () => {
  it('X-Frame-Options present → no frame-protection-missing', () => {
    expect(byRule(evalSh(sPage({ 'x-frame-options': ['DENY'] })), 'security-frame-protection-missing')).toHaveLength(0);
  });
  it('X-Content-Type-Options nosniff → no XCTO finding', () => {
    const f = evalSh(sPage({ 'x-content-type-options': ['nosniff'] }));
    expect(byRule(f, 'security-xcto-missing')).toHaveLength(0);
    expect(byRule(f, 'security-xcto-not-nosniff')).toHaveLength(0);
  });
  it('Referrer-Policy valid → no missing/unrecognized', () => {
    const f = evalSh(sPage({ 'referrer-policy': ['strict-origin-when-cross-origin'] }));
    expect(byRule(f, 'security-referrer-policy-missing')).toHaveLength(0);
    expect(byRule(f, 'security-referrer-policy-unrecognized')).toHaveLength(0);
  });
  it('Permissions-Policy presence recorded without overclaim', () => {
    const f = byRule(evalSh(sPage({ 'permissions-policy': ['geolocation=()'] })), 'security-permissions-policy-present');
    expect(f).toHaveLength(1);
    expect(f[0]!.description).toMatch(/does not mean every browser feature is restricted/i);
  });
  it('duplicate header values preserved', () => {
    const f = byRule(evalSh(sPage({ 'content-security-policy': ['a', 'b', 'c'] })), 'security-csp-multiple');
    expect(f[0]!.evidence!.content.split(' || ')).toHaveLength(3);
  });
  it('truncated observation is reported', () => {
    const f = evalSh(sPage({ 'content-security-policy': ['x'] }, 'https://example.com/', false));
    expect(byRule(f, 'security-headers-incomplete')).toHaveLength(1);
  });
  it('findings are labeled browser security hygiene, not ranking factors', () => {
    const f = evalSh(sPage({}));
    expect(f.length).toBeGreaterThan(0);
    expect(f.every((x) => /Browser Security Hygiene/i.test(x.title))).toBe(true);
  });
});

/* ---------------------------- TLS ---------------------------- */
const tls = (o: Partial<TlsInfo> = {}): TlsInfo => ({
  protocol: 'TLSv1.3',
  cipher: 'TLS_AES_256_GCM_SHA384',
  validFrom: 'Jan 1 00:00:00 2026 GMT',
  validTo: new Date(Date.now() + 365 * 864e5).toUTCString(),
  subjectAltName: 'DNS:example.com',
  authorized: true,
  authorizationError: null,
  retrievedAt: new Date(),
  ...o,
});

const tPage = (o: Partial<TlsInfo> | null, url = 'https://example.com/') =>
  page({ requestedUrl: url, finalUrl: url, ...(o === null ? {} : { tls: tls(o) }) });

const evalTls = (p: CrawlPageResult) => run(tlsRule, p, ctx(crawl([p])));

describe('TLS rule', () => {
  it('healthy certificate → no expiry finding', () => {
    const f = evalTls(tPage({}));
    expect(byRule(f, 'tls-expiring-30')).toHaveLength(0);
    expect(byRule(f, 'tls-expiring-7')).toHaveLength(0);
  });
  it('expiring within 30 days', () => {
    const f = evalTls(tPage({ validTo: new Date(Date.now() + 20 * 864e5).toUTCString() }));
    expect(byRule(f, 'tls-expiring-30')).toHaveLength(1);
  });
  it('expiring within 7 days', () => {
    const f = evalTls(tPage({ validTo: new Date(Date.now() + 5 * 864e5).toUTCString() }));
    expect(byRule(f, 'tls-expiring-7')).toHaveLength(1);
  });
  it('legacy TLS version', () => {
    expect(byRule(evalTls(tPage({ protocol: 'TLSv1.1' })), 'tls-legacy-version')).toHaveLength(1);
  });
  it('failed HTTPS handshake produces no TLS-metadata finding (branch unreachable)', () => {
    // An unauthorized cert aborts before any response, so no page has TLS
    // metadata. The typed error is surfaced by the availability rule instead.
    const p = page({
      requestedUrl: 'https://example.com/',
      finalUrl: 'https://example.com/',
      crawlStatus: 'failed',
      httpStatus: null,
      error: 'self-signed certificate (DEPTH_ZERO_SELF_SIGNED_CERT)',
    });
    expect(evalTls(p)).toHaveLength(0);
  });
  it('metadata unavailable on HTTPS → notMeasured', () => {
    const f = evalTls(tPage(null));
    expect(byRule(f, 'tls-observation-unavailable')[0]!.measurementState.kind).toBe('notMeasured');
  });
  it('HTTP page → no TLS findings', () => {
    expect(evalTls(tPage(null, 'http://example.com/'))).toHaveLength(0);
  });
});

/* ---------------------------- Mobile ---------------------------- */
const mPage = (viewport: Array<{ content: string | null; properties?: Record<string, string> }>, o: Partial<CrawlPageResult> = {}) =>
  page({
    depth: 0,
    documentSignals: signals({
      viewport: viewport.map((v) => ({ content: v.content, properties: v.properties ?? {} })),
    }),
    ...o,
  });

const evalMobile = (p: CrawlPageResult) => run(mobileSignalsRule, p, ctx(crawl([p])));

describe('Mobile signals', () => {
  it('missing viewport', () => {
    expect(byRule(evalMobile(mPage([])), 'mobile-viewport-missing')).toHaveLength(1);
  });
  it('valid width=device-width', () => {
    const f = evalMobile(mPage([{ content: 'width=device-width, initial-scale=1', properties: { width: 'device-width', 'initial-scale': '1' } }]));
    expect(byRule(f, 'mobile-viewport-missing')).toHaveLength(0);
    expect(byRule(f, 'mobile-viewport-width-not-device')).toHaveLength(0);
  });
  it('empty viewport', () => {
    expect(byRule(evalMobile(mPage([{ content: '' }])), 'mobile-viewport-empty')).toHaveLength(1);
  });
  it('duplicate viewport (same content)', () => {
    expect(byRule(evalMobile(mPage([{ content: 'width=device-width', properties: { width: 'device-width' } }, { content: 'width=device-width', properties: { width: 'device-width' } }])), 'mobile-viewport-multiple')).toHaveLength(1);
  });
  it('conflicting viewport declarations', () => {
    expect(byRule(evalMobile(mPage([{ content: 'width=device-width', properties: { width: 'device-width' } }, { content: 'width=1024', properties: { width: '1024' } }])), 'mobile-viewport-conflicting')).toHaveLength(1);
  });
  it('fixed-width viewport', () => {
    expect(byRule(evalMobile(mPage([{ content: 'width=1024', properties: { width: '1024' } }])), 'mobile-viewport-fixed-width')).toHaveLength(1);
  });
  it('Vary: User-Agent present', () => {
    const f = evalMobile(mPage([{ content: 'width=device-width', properties: { width: 'device-width' } }], { headers: { vary: 'User-Agent' } }));
    expect(byRule(f, 'mobile-dynamic-serving-hint')).toHaveLength(1);
  });
  it('Vary: User-Agent absent → no hint', () => {
    const f = evalMobile(mPage([{ content: 'width=device-width', properties: { width: 'device-width' } }]));
    expect(byRule(f, 'mobile-dynamic-serving-hint')).toHaveLength(0);
  });
  it('parity marked notMeasured, rendering never claimed measured', () => {
    const f = byRule(evalMobile(mPage([{ content: 'width=device-width', properties: { width: 'device-width' } }])), 'mobile-rendering-not-measured');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
  });
});
