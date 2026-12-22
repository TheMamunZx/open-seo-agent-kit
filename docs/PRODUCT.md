# Product Requirements — Open SEO

**Applies to:** v0.1.0 (original product specification)  
**Status:** Initial release shipped (`v0.1.0` published on npm)  
**Repository:** open-seo-agent-kit

## 1. Vision

Build a universal, agent-agnostic SEO, GEO and AEO toolkit inspired by the capabilities of [Claude SEO](https://github.com/AgriciDaniel/claude-seo). It must work across multiple AI coding agents rather than depending on Claude Code or any single vendor.

**Primary invocation convention:** `website.com/open-seo`

When an installed compatible agent receives this command, it should understand that the user wants Open SEO to audit and optimize the specified website. The exact invocation must eventually be supported through agent-specific commands, Skills and compatible integrations. Do not assume every agent automatically recognizes the same command syntax.

SEO, GEO and AEO must be first-class capabilities in the architecture.

## 2. Core requirements

| # | Capability | Description | First-class? |
|---|---|---|---|
| 1 | Technical SEO | Crawlability, indexability, security, URLs, mobile, rendering, CWV, IndexNow | Yes |
| 2 | On-page SEO | Titles, meta descriptions, headings, content structure, internal links | Yes |
| 3 | Off-page SEO | Backlink analysis, brand mentions, off-site signals | Yes |
| 4 | Content SEO | E-E-A-T, thin content, freshness, keyword optimization | Yes |
| 5 | Keyword Research | Volume, difficulty, intent (free + paid sources) | Yes |
| 6 | Competitor Analysis | Compare against competitor pages/domains | Yes |
| 7 | GEO | Generative Engine Optimization (AI search citation readiness) | Yes |
| 8 | AEO | Answer Engine Optimization (direct-answer, passage structure) | Yes |
| 9 | AI Search Visibility | Visibility across Google AIO/AI Mode, ChatGPT, Perplexity, Bing Copilot | Yes |
| 10 | Schema and Structured Data | JSON-LD detection, validation, recommendations | Yes |
| 11 | E-E-A-T Analysis | Experience, Expertise, Authoritativeness, Trustworthiness | Yes |
| 12 | Backlink Analysis | Backlink profile, referring domains, anchor text | Yes |
| 13 | Local SEO | Local business signals, maps, NAP consistency | Yes |
| 14 | E-commerce SEO | Product markup, merchant signals, category SEO | Yes |
| 15 | International SEO | Hreflang, x-default, regional targeting | Yes |
| 16 | Website Crawling | Polite, safe, bounded crawling of accessible pages | Yes |
| 17 | Automated SEO Fixes | Code fixes applied only with explicit authorization | Yes |
| 18 | Progress Tracking and Reporting | Findings history, re-audit diff, improvement tracking | Yes |

## 3. Non-goals (initial product)

- No frontend dashboard.
- No mandatory paid API key.
- No database dependency (file/JSON state only; optional future).
- No automatic modification of production websites.
- No guaranteed ranking improvements (all scores are heuristics).
- No speculative features not listed above.

## 4. Invocation and execution rules

The system must:

1. **Accept a website URL** from the user.
2. **Detect the available project context** (local repo vs remote URL vs agent workspace).
3. **Crawl and audit accessible pages** read-only, politely and safely.
4. **Generate evidence-backed findings** (each finding cites the page, element, HTTP status, rule, and severity).
5. **Prioritize issues by severity and impact** (Critical / High / Medium / Low).
6. **Create an actionable SEO + GEO + AEO improvement plan.**
7. **Apply code fixes only when repository access is available**, never on a live production site.
8. **Validate all modifications with appropriate tests.**
9. **Never modify a production website without explicit authorization.**

## 5. Claude SEO capability mapping (reference)

Open SEO is inspired by [Claude SEO](https://github.com/AgriciDaniel/claude-seo) (29 sub-skills). Major capabilities carried forward as capability areas, reimplemented in TypeScript and made agent-agnostic:

| Claude SEO skill | Open SEO capability area | Notes |
|---|---|---|
| seo-technical | Technical SEO | Crawlability, indexability, security, URLs, mobile, CWV, schema, JS rendering, IndexNow |
| seo-content | Content SEO + E-E-A-T | Who/How/Why test, AI citation readiness, draft cleanup |
| seo-geo | GEO / AEO | Citability, structural readability, AI crawler access, brand signals |
| seo-schema | Structured Data | JSON-LD/Microdata/RDFa detection and validation |
| seo-backlinks | Off-page SEO / Backlink Analysis | Requires paid data source for real backlink data |
| seo-local | Local SEO | — |
| seo-ecommerce | E-commerce SEO | — |
| seo-hreflang / seo-bing / seo-cluster / seo-sitemap | International / Keyword / Sitemap | — |
| seo-agentic | AI Search Visibility / Agent readiness | llms.txt, agent accessibility, WebMCP |
| seo-plan | Progress Tracking / Improvement plan | — |
| seo-google / seo-dataforseo | Paid integrations | Optional, API-key gated |

Open SEO does **not** copy Claude SEO source code. It reimplements equivalent capabilities in TypeScript under its own security and architecture model.

## 6. Measurement philosophy

All Open SEO scores (0–100, pass/warn/fail) are **heuristics**, not search-engine internal signals. Reports must:

- State that scores are internal heuristics.
- Cite the primary source for every rule (e.g., Google Search Central, official crawler docs).
- Distinguish measured findings from estimated ones.
- Avoid presenting a score as a predicted ranking or citation rate.

This follows Claude SEO's own honest scoping and Google's guidance that no third-party tool has access to internal ranking data.

## 7. Licensing

MIT License (planned). Third-party scripts and reference data remain under their original licenses.

## 8. Open questions

- Whether to include a bundled `llms.txt` generator (Google states llms.txt carries no ranking weight; may still help non-Google systems).
- Whether to bundle a keyword dataset for offline keyword research, or require a paid API for volume/difficulty.
- Whether to ship example SKILL.md skills in the repo root or per-agent integration packages.
