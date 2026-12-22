# Agent Compatibility — Open SEO

**Applies to:** v0.1.0 (initial Phase 0 architecture plan)  
**Status:** Historical planning doc — see [agent-compatibility.md](agent-compatibility.md) (25 skill targets) and [mcp-compatibility.md](mcp-compatibility.md) (20 automated MCP targets) for live verified registries.

Open SEO is **agent-agnostic**. The core library is pure TypeScript with no agent dependency. Compatibility is achieved through three official, vendor-neutral integration layers:

1. **Agent Skills specification** ([agentskills.io/specification](https://agentskills.io/specification)) — `SKILL.md` skill directories, model-invoked via description matching. Donated to the Agentic AI Foundation (Linux Foundation) on 2026-10-22.
2. **Model Context Protocol (MCP)** ([modelcontextprotocol.io](https://modelcontextprotocol.io), spec 2025-11-25 / 2026-07-28; TS SDK `@modelcontextprotocol/server` and `@modelcontextprotocol/client` v2) — server exposing Tools/Resources, user-invoked via agent tool selection.
3. **Agent Plugins Specification 1.0.0** ([agent-plugins.org/specification](https://agent-plugins.org/specification)) — portable plugin packages with root `plugin.json`, `skills/`, and `mcp.json`. 1.0.0 is the current published release; 1.1.0 is a working draft.

Shared capabilities live in the `@open-seo-agent-kit/*` npm packages. Agent-specific integration code (`SKILL.md`, command templates, adapter configs, plugin manifests) lives under `skills/`, `integrations/`, and `plugins/` and is **separate from the core library**.

## 1. Primary invocation convention

`website.com/open-seo`

When an installed compatible agent receives this command, it should understand that the user wants Open SEO to audit and optimize the specified website. The exact invocation must eventually be supported through agent-specific commands, Skills, and compatible integrations. **Do not assume every agent automatically recognizes the same command syntax.**

Each agent integration maps its native invocation mechanism to this convention:

| Agent | Native invocation mapped to `website.com/open-seo` |
|---|---|
| Claude Code | `/open-seo <url>` command or `open-seo` skill |
| OpenCode | `/open-seo <url>` command or `open-seo` skill |
| Gemini CLI | `/open-seo <url>` command or `open-seo` skill |
| Cursor | `open-seo` skill / rule |
| GitHub Copilot | `open-seo` agent skill |
| OpenAI Codex CLI | `open-seo` skill |
| Google Antigravity | TBD — agent-first IDE; mechanism to confirm |

## 2. Per-agent integration plan

| Agent | Integration mechanism | Location | Plugin package | Skill dir convention | Command | Status |
|---|---|---|---|---|---|---|
| Claude Code | Agent Skill + custom command | `.claude/skills/open-seo/`, `.claude/commands/open-seo.md` | Agent Plugins 1.0 (`plugin.json` + `skills/` + `mcp.json`) | `.claude/skills/<name>/SKILL.md` | `/open-seo <url>` | Planned |
| OpenCode | Agent Skill + custom command | `.opencode/skills/open-seo/` (also reads `.claude/skills/`, `.agents/skills/`) | Agent Plugins 1.0 | `.opencode/skills/<name>/SKILL.md` | `/open-seo <url>` | Planned |
| Gemini CLI | Agent Skill | `.gemini/skills/open-seo/` | Agent Plugins 1.0 / Antigravity import | `.gemini/skills/<name>/SKILL.md` | `/open-seo <url>` | Planned |
| Cursor | Agent Skill / rule | `.cursor/skills/open-seo/` | Agent Plugins 1.0 | `.cursor/skills/<name>/SKILL.md` | Skill (model-invoked) | Planned |
| GitHub Copilot | Agent skill (VS Code) | Workspace or user skill directory | Agent Plugins 1.0 | Skill directory with `SKILL.md` | Skill / chat | Planned |
| OpenAI Codex CLI | Agent skill | `.agents/skills/open-seo/` | Agent Plugins 1.0 | `.agents/skills/<name>/SKILL.md` | Skill (model-invoked) | Planned |
| Google Antigravity | Native Plugin adapter | `.antigravity-plugin/plugin.json` + `skills/` + `mcp_config.json` + optional `agents/`, `rules/`, `hooks.json` | Antigravity Native Plugin (`agy plugin` CLI) | `skills/<name>/SKILL.md` | `/<skill-name>` via plugin | Confirmed mechanism, untested |

**Important:** The `open-seo` skill name must satisfy the Agent Skills `name` constraints: 1–64 characters, lowercase alphanumeric + hyphens, no leading/trailing hyphen, no consecutive hyphens, and must match the parent directory name. Antigravity plugin `name` must additionally satisfy kebab-case `^[a-z0-9]+(-[a-z0-9]+)*$`.

## 3. Skill contract

Each Open SEO skill follows the Agent Skills `SKILL.md` format:

```markdown
---
name: open-seo-audit
description: Audit a website for SEO, GEO, and AEO issues. Produces evidence-backed findings and an improvement plan. Read-only by default.
license: MIT
compatibility: Node.js LTS. Auditing is read-only by default; fixes require explicit authorization.
---
# Open SEO Audit
<instructions for the agent>
```

- `name` and `description` are loaded at startup (~100 tokens) for all skills.
- Full `SKILL.md` body is loaded when the skill is activated (< 5000 tokens recommended).
- `scripts/`, `references/`, `assets/` are optional supporting directories.
- Validate with `skills-ref validate ./<skill>`.

The skill instructs the agent to invoke the Open SEO CLI or MCP server with a URL. The skill itself contains no crawling logic — that lives in `@open-seo-agent-kit/cli` and `@open-seo-agent-kit/crawler`.

## 4. MCP server contract

`@open-seo-agent-kit/mcp` exposes:

**Tools** (user-invoked):
- `open-seo-audit { url, modules?, severity? }` — run a full or scoped audit
- `open-seo-technical { url }` — technical SEO audit
- `open-seo-geo { url }` — GEO/AEO audit
- `open-seo-content { url }` — content/E-E-A-T audit
- `open-seo-schema { url }` — structured data audit
- `open-seo-backlinks { url }` — backlink analysis (free + paid)
- `open-seo-plan { auditId }` — generate improvement plan from a prior audit
- `open-seo-fix-propose { auditId, findingId }` — propose a fix (read-only proposal)
- `open-seo-fix-apply { auditId, findingId, authorize: true }` — apply a fix (authorized only)

**Resources** (agent-readable context):
- `open-seo://audit/{id}` — full audit result JSON
- `open-seo://report/{id}` — Markdown report
- `open-seo://schema/{id}` — structured data findings

**Security:** Every mutating tool (`fix-apply`) requires explicit user confirmation via the agent's permission flow. MCP tool safety principles from the MCP spec apply: hosts must obtain explicit user consent before invoking any tool.

## 5. Plugin packaging comparison: Agent Plugins 1.0 vs Antigravity Native

Open SEO supports two plugin packaging formats. They are **not identical** — do not assume one manifest works for both.

| Aspect | Agent Plugins 1.0 | Antigravity Native Plugin |
|---|---|---|
| Manifest location | Root `plugin.json` | `.antigravity-plugin/plugin.json` (root `plugin.json` as fallback) |
| Manifest schema | `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json` | `https://antigravity.google/schemas/v1/plugin.json` |
| MCP config file | `mcp.json` | `mcp_config.json` |
| Skills | `skills/<name>/SKILL.md` | `skills/<name>/SKILL.md` |
| Additional components | None (v1: skills + MCP only) | `agents/`, `rules/`, `hooks.json` |
| Name constraints | `a-z`, `0-9`, `-`, `.` (1–64 chars) | kebab-case `^[a-z0-9]+(-[a-z0-9]+)*$` |
| CLI | Client-dependent | `agy plugin validate / install / list / enable / disable / uninstall` |
| Schema fetch at load | Not allowed (client must recognize `$schema`) | Not required |
| Client-specific data | `extensions` field in `plugin.json` | Not defined; native fields only |

### Agent Plugins 1.0 plugin layout

```
open-seo-plugin/
├── plugin.json                              # Required, closed schema
├── skills/
│   └── open-seo-audit/
│       └── SKILL.md                         # Agent Skills format
└── mcp.json                                 # MCP server configuration
```

### Antigravity Native plugin layout

```
open-seo-antigravity/
├── .antigravity-plugin/
│   └── plugin.json                          # Required manifest
├── skills/
│   └── open-seo-audit/
│       └── SKILL.md                         # Agent Skills format
├── mcp_config.json                          # MCP server configuration
├── agents/                                  # Optional: custom agent templates
├── rules/                                   # Optional: codebase rules
└── hooks.json                               # Optional: lifecycle hooks
```

### Shared component strategy

The `SKILL.md` content is **identical** across both formats — it is the portable Agent Skills definition. The only differences are the manifest file name/location/schema, the MCP config filename, and optional Antigravity-specific directories. No SEO business logic is duplicated: every skill instructs the agent to invoke the same Open SEO CLI or MCP server entry points.

## 6. Command vs skill convention

| Concept | Invoked by | Example | Open SEO use |
|---|---|---|---|
| Command | User (`/name`) | `/open-seo https://example.com` | Direct user request to audit a URL |
| Skill | Agent (description match) | Agent detects SEO task and loads `open-seo-audit` | Proactive assistance when user discusses SEO |

Open SEO provides both: a command for explicit user invocation, and skills for agent-proactive assistance.

## 7. Compatibility claims matrix (honest)

| Agent | Claimed? | Basis | Verification needed |
|---|---|---|---|
| Claude Code | Planned | `.claude/skills/` + commands documented | Implement + test skill + command |
| OpenCode | Planned | Cross-reads `.claude/skills/`, `.opencode/skills/` | Implement + test |
| Gemini CLI | Planned | `.gemini/skills/`, Agent Skills v0.26.0+ | Implement + test |
| Cursor | Planned | `.cursor/skills/` | Implement + test |
| GitHub Copilot | Planned | VS Code agent skills | Implement + test |
| OpenAI Codex CLI | Planned | `.agents/skills/` | Implement + test |
| Google Antigravity | Confirmed mechanism, untested | Antigravity Native Plugin spec + `agy plugin` CLI | Install + validate with `agy plugin` before claiming |
| Other agents | Planned if spec-compliant | Agent Skills or MCP support | Verify per agent |

No agent compatibility is claimed in code or documentation until the integration is implemented and tested. `COMPATIBILITY.md` is the plan, not a promise.

## 8. Assumptions

- Agents that support the Agent Skills `SKILL.md` format can reuse the same skill definition across Claude Code, OpenCode, Gemini CLI, Cursor, and Codex (skills are intentionally cross-compatible per the spec).
- The MCP TypeScript SDK runs on Node.js LTS in all target agent environments.
- Agent permission flows (user consent before tool invocation) are honored by each host.
- Antigravity's `agy plugin` CLI can install and validate plugins from local directories and GitHub repositories.

## 9. Unresolved decisions

- Whether to ship one `open-seo` skill or multiple scoped skills (`open-seo-audit`, `open-seo-geo`, `open-seo-technical`, etc.).
- Whether the MCP server is shipped as a standalone package or embedded in `@open-seo-agent-kit/cli`.
- Antigravity plugin compatibility: must be tested with `agy plugin validate` and `agy plugin install` before being claimed.
- Agent Plugins 1.0 plugin compatibility: must be tested with a conformant client before being claimed.
