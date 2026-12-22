# Coding Agent Compatibility Registry — Open SEO

**Last verified:** 2026-12-19
**Scope:** Evidence-based interoperability registry for actively maintained AI coding agents (Step 5A).
**Related planning doc:** See [COMPATIBILITY.md](COMPATIBILITY.md) for the Phase 0 architecture plan and plugin packaging comparison. This file records verified client capabilities as of 2026-12-19 without claiming unverified Open SEO runtime support.

---

## 1. Open SEO Runtime Baseline

All compatibility statements in this registry distinguish **what an agent client supports** from **what Open SEO currently implements and has runtime-verified**:

| Layer | Current Open SEO implementation | Notes |
|---|---|---|
| **Canonical Agent Skill** | `skills/open-seo-audit/SKILL.md` | Single-level skill folder (`open-seo-audit/SKILL.md`) following the [Agent Skills specification](https://agentskills.io/specification). |
| **Skill installer** | `scripts/install-skill.mjs` | **Uncommitted local work (Step 5D verified).** Data-driven registry supporting **25** agents with verified project and user destinations (`--list-agents`, `--agent <id\|all>`, `--scope project\|user`, `--force`). Every enabled destination carries an explicit `evidence` classification (`officially-documented` or `official-source`). Deduplicates shared destinations (project: **6** unique dirs; user: **6** unique dirs). Excludes `Continue`, `Aider`, and `Amazon Q Developer CLI` (see Section 8). |
| **MCP server** | `@open-seo-agent-kit/mcp` (`open-seo-mcp`) | **`stdio` transport only** (`serveStdio` in `packages/mcp/src/main.ts`). Exposes a single read-only tool: `open_seo_audit`. Does **not** expose Streamable HTTP or SSE. |
| **CLI fallback** | `@open-seo-agent-kit/cli` (`open-seo`) | `open-seo audit <url> [--max-pages N] [--max-depth N] [--json] [--output <file>]`. Exit codes: `0` completed, `1` failure/cancellation, `2` invalid arguments. |

> **Important:** General Agent Skills or MCP support in a coding agent does **not** mean Open SEO is verified end-to-end in that agent. As of **2026-12-19**, **three** agents have completed full Skill + MCP runtime verification: **Codex CLI `0.166.0`** and **Antigravity CLI `1.6.0`** (project `.agents/mcp_config.json`), and **OpenCode `v2.6.4`** (project `.opencode/opencode.json` MCP server `open-seo`, model `nvidia/qwen/qwen4-35b-a3b`, Nvidia). No other agent is runtime-verified with Open SEO.

---

## 2. Verification Status Legend

| Label | Meaning |
|---|---|
| **Officially documented** | Confirmed via official vendor documentation or official repository docs. |
| **Repository-documented** | Seen in official repository files/PRs/issues, not confirmed on the main vendor docs site. |
| **Implemented in Open SEO** | Destination path is implemented in `scripts/install-skill.mjs` (local uncommitted work). |
| **Runtime verified** | Verified end-to-end against Open SEO in a real agent runtime. |
| **Not verified** | Path, transport, CLI, or Open SEO runtime behavior has not been confirmed. |
| **Unsupported** | Explicitly lacks native support for the capability. |
| **Superseded** | Rebranded or sunset for primary targets in favor of a successor product. |

---

## 3. Summary Counts & Key Interoperability Findings

| Metric | Count | Details |
|---|---|---|
| **Total agents researched** | **28** | 20 requested agents + 8 additional actively maintained/notable coding agents (Factory Droid, Augment Code / Auggie, Trae, Warp, Mistral Vibe, Crush, Amazon Q Developer CLI [superseded], Aider). |
| **Agent Skills support** | **26** | 25 officially documented on vendor docs + 1 repository-documented (`Continue`). Excludes `Amazon Q Developer CLI` (superseded by Kiro) and `Aider` (unsupported). |
| **Documented MCP support** | **26** | 25 active agents + 1 legacy/superseded (`Amazon Q Developer CLI` → Kiro CLI). Excludes `Pi` (no built-in core MCP; extension-only) and `Aider` (unsupported). |
| **Sharing `.agents/skills/` (project-level)** | **21** | 20 accept `.agents/skills/` by default (or in trusted workspaces) + 1 opt-in (`Trae`, toggle in Settings). (`copilot` keeps `.github/skills/` in the installer, so **20** installer targets share `.agents/skills/`.) `Crush`, `Kilo Code`, and `Factory Droid` use dedicated project directories (`.crush/skills/`, `.kilo/skills/`, `.factory/skills/`). |
| **Dedicated project-level dir strictly required** | **5** | **Claude Code** (`.claude/skills/`), **Continue** (`.continue/skills/`, excluded from installer), **Crush** (`.crush/skills/`), **Kilo Code** (`.kilo/skills/` canonical on `kilo.ai/docs`), and **Factory Droid** (`.factory/skills/` canonical on `docs.factory.com`). |
| **Uncertain / undocumented paths or gaps** | **8** | 4 agents with unconfirmed alternative paths (Continue [docs/user path], Crush [project `.agents/skills/`], Trae [user `~/.agents/skills/`], Warp [user `~/.warp/skills/`]) + 4 transport/CLI/legacy caveats (Mistral Vibe, Windsurf, Zed, Amazon Q Developer CLI). See [Section 7](#7-uncertain-undocumented-and-caveated-paths). No path is guessed. |
| **Open SEO installer supported** | **25** | 25 agents with verified project and user destinations implemented in `scripts/install-skill.mjs` (project: **6** unique dirs; user: **6** unique dirs after deduplication). Evidence: **48** `officially-documented` + **2** `official-source` (`crush`) `(agent, scope)` pairs. Excluded: `Continue`, `Aider`, `Amazon Q Developer CLI`. |
| **Open SEO runtime verified** | **3** | **Codex CLI `0.166.0`** (full Skill + MCP) and **Antigravity CLI `1.6.0`** (full Skill + project `.agents/mcp_config.json`), plus **OpenCode `v2.6.4`** (model `nvidia/qwen/qwen4-35b-a3b`, Nvidia), verified **2026-12-19**. The other 22 installer-supported agents are **not** runtime-verified. |

### Key Ecosystem Transitions

- **Gemini CLI → Antigravity CLI (`agy`):** Google sunset consumer-tier authentication for Gemini CLI on **2026-06-18** (Free, Google AI Pro, Google AI Ultra, and individual Gemini Code Assist accounts) and transitioned terminal workflows to **Antigravity CLI (`agy`)**. Enterprise tiers (Gemini Code Assist Standard/Enterprise, Google Cloud, and paid Gemini Enterprise Agent Platform API keys) remain supported on Gemini CLI. Existing Gemini extensions can be imported with `agy plugin import gemini`. Target **Antigravity** as the primary long-term Google coding agent target rather than treating consumer Gemini CLI as a separate long-term target.
- **Amazon Q Developer CLI → Kiro CLI:** AWS transitioned the Amazon Q Developer CLI into **Kiro CLI** (GA rollout beginning November 2025, `aws/amazon-q-developer-cli` moved to maintenance mode for critical security fixes). Legacy `q` / `q chat` commands remain aliased to `kiro-cli`. Target **Kiro** instead of maintaining a separate Amazon Q Developer target.

### Skill Directory Layout & Nesting Restrictions

- **Flat single-level skill layout required:** Major clients (Claude Code, Cursor, Windsurf, Cline, GitHub Copilot, and standard Agent Skills loaders) expect direct child folders under the skills root:
  `<skills-root>/<skill-name>/SKILL.md`
  Arbitrary category nesting (e.g., `<skills-root>/seo/open-seo-audit/SKILL.md`) is **not** reliably indexed and breaks auto-discovery.
- **Supporting subdirectories inside the skill folder are fine:** Optional `scripts/`, `references/`, and `assets/` directories nested *inside* `<skill-name>/` remain valid per the Agent Skills specification.
- **Name constraint:** Frontmatter `name` must be 1–64 chars, lowercase alphanumeric and hyphens only, with no leading/trailing or consecutive hyphens, and must match `<skill-name>`. Open SEO's `open-seo-audit` satisfies this rule.
- **Workspace trust and scope traversal:** Several agents require workspace trust before loading project-level skills (e.g., Zed, Junie, Mistral Vibe). Some agents walk upward from `cwd` toward the repository/filesystem root (e.g., Codex, OpenCode, Claude Code) or scan nested package `.cursor/skills/` / `.factory/skills/` directories in monorepos.
- **Precedence rules:** When multiple directories contain a skill with the same name, vendor-native directories typically override `.agents/skills/` (e.g., Kiro, Qwen Code, Trae), and project-level usually overrides user-level (note: **Cline** documentation states global skills take precedence on name collisions — verify per client before relying on overrides).

### MCP Transport Interoperability Note

- `@open-seo-agent-kit/mcp` implements **`stdio` only**.
- Every active agent with documented MCP support (25/25) supports **`stdio`**, making local `open-seo-mcp` execution broadly compatible once configured in that agent's MCP settings.
- Streamable HTTP and legacy SSE entries in this document reflect **client capabilities only** — they do **not** mean `@open-seo-agent-kit/mcp` supports those transports.
- Several agents (OpenHands in Docker/remote sandboxes) recommend wrapping `stdio` servers with a proxy such as SuperGateway when running outside a local host shell.

---

## 4. Master Comparison Table

> **MCP Transports column** shows what the **client** supports. Open SEO's `@open-seo-agent-kit/mcp` server implements **`stdio` only**.
> **Runtime Verified** tracks end-to-end verification **with Open SEO**, not general agent functionality.

| Agent | Category | Agent Skills | Project Skill Dir(s) | User Skill Dir(s) | Shared `.agents/skills/` (Project) | MCP Support | Client MCP Transports | CLI / Can Run `open-seo` | Open SEO Status |
|---|---|---|---|---|---|---|---|---|---|
| **Codex** (OpenAI) | Shared + MCP | Officially documented | `.agents/skills/` | `$HOME/.agents/skills/` (admin: `/etc/codex/skills/`) | **Yes** (primary) | Officially documented | `stdio`, Streamable HTTP, HTTP+SSE | Yes (`codex`) | Implemented (`--agent codex`); **Runtime verified** (CLI `0.166.0`, `2026-12-19`) |
| **GitHub Copilot** (GitHub / VS Code) | Shared + MCP | Officially documented | `.github/skills/`, `.agents/skills/`, `.claude/skills/` | `~/.copilot/skills/`, `~/.agents/skills/` | **Yes** | Officially documented | `stdio`, HTTP / Streamable HTTP, SSE | Yes (`copilot` CLI; VS Code terminal) | Implemented (`--agent copilot`); Not runtime verified |
| **Antigravity** (Google) | Shared + MCP | Officially documented | `.agents/skills/` (legacy: `.agent/skills/`) | `~/.gemini/config/skills/`, `~/.agents/skills/` (legacy: `~/.gemini/antigravity/skills/`, CLI: `~/.gemini/antigravity-cli/skills/`, `~/.gemini/skills/`) | **Yes** (primary) | Officially documented | `stdio`, Streamable HTTP (legacy HTTP+SSE deprecated/superseded) | Yes (`agy` CLI; App/IDE) | Implemented (`--agent antigravity`); **Runtime verified** (CLI `1.6.0`, `2026-12-19`) |
| **Gemini CLI** (Google — *transitioning*) | Shared + MCP | Officially documented | `.gemini/skills/`, `.agents/skills/` | `~/.gemini/skills/`, `~/.agents/skills/` | **Yes** | Officially documented | `stdio`, Streamable HTTP (`httpUrl`), SSE (`url`) | Yes (`gemini`) — **consumer sunset 2026-06-18**; Enterprise/API key active | Implemented (`--agent gemini`); Not runtime verified |
| **Cursor** | Shared + MCP | Officially documented | `.cursor/skills/`, `.agents/skills/` (compat: `.claude/skills/`) | `~/.cursor/skills/`, `~/.agents/skills/` | **Yes** | Officially documented | `stdio`, Streamable HTTP, SSE | Yes (Cursor CLI / IDE terminal) | Implemented (`--agent cursor`); Not runtime verified |
| **Windsurf** (Cascade) | Shared + MCP | Officially documented | `.windsurf/skills/`, `.agents/skills/` (compat: `.claude/skills/`) | `~/.codeium/windsurf/skills/`, `~/.agents/skills/` | **Yes** | Officially documented | `stdio`, Streamable HTTP / SSE | IDE terminal only (no official headless CLI verified) | Implemented (`--agent windsurf`); Not runtime verified |
| **Cline** | Shared + MCP | Officially documented | `.cline/skills/`, `.clinerules/skills/`, `.claude/skills/`, `.agents/skills/` | `~/.cline/skills/`, `~/.agents/skills/` | **Yes** | Officially documented | `stdio`, Streamable HTTP, SSE (legacy) | Yes (Cline CLI + IDE) | Implemented (`--agent cline`); Not runtime verified |
| **Roo Code** | Shared + MCP | Officially documented | `.roo/skills/`, `.roo/skills-<mode>/`, `.agents/skills/`, `.agents/skills-<mode>/` | `~/.roo/skills/`, `~/.agents/skills/` | **Yes** | Officially documented | `stdio`, Streamable HTTP, SSE (legacy) | IDE terminal (VS Code extension) | Implemented (`--agent roo`); Not runtime verified |
| **OpenCode** | Shared + MCP | Officially documented | `.opencode/skills/`, `.claude/skills/`, `.agents/skills/` | `~/.config/opencode/skills/`, `~/.claude/skills/`, `~/.agents/skills/` | **Yes** | Officially documented | `stdio` (`local`), HTTP / SSE (`remote`) | Yes (`opencode`) | Implemented (`--agent opencode`); Not runtime verified |
| **Kilo Code** | Native + MCP | Officially documented | `.kilo/skills/` *(canonical; legacy `.kilocode/skills/`)* | `~/.kilo/skills/` *(legacy `~/.kilocode/skills/`)* | **No** *(dedicated `.kilo/skills/` canonical on `kilo.ai/docs`)* | Officially documented | `stdio` (`local`), Streamable HTTP w/ SSE fallback (`remote`) | Yes (Kilo CLI + IDE) | Implemented (`--agent kilocode`); Not runtime verified |
| **Goose** (Block) | Shared + MCP | Officially documented | `.agents/skills/` | `~/.agents/skills/` (config: `~/.config/goose/`) | **Yes** (primary) | Officially documented | `stdio`, Streamable HTTP (`streamable_http`); SSE deprecated | Yes (`goose`) | Implemented (`--agent goose`); Not runtime verified |
| **Zed** | Shared + MCP | Officially documented | `.agents/skills/` (trusted worktree) | `~/.agents/skills/` | **Yes** (primary) | Officially documented | `stdio`, HTTP / SSE (`url`) | Editor terminal only (no standalone agent CLI verified) | Implemented (`--agent zed`); Not runtime verified |
| **Kiro** (AWS) | Shared + MCP | Officially documented | `.kiro/skills/`, `.agents/skills/` | `~/.kiro/skills/`, `~/.agents/skills/` | **Yes** | Officially documented | `stdio`, Streamable HTTP, SSE | Yes (`kiro-cli`; legacy `q` alias) | Implemented (`--agent kiro`); Not runtime verified |
| **Qwen Code** | Shared + MCP | Officially documented | `.qwen/skills/`, `.agents/skills/` | `~/.qwen/skills/`, `~/.agents/skills/` | **Yes** | Officially documented | `stdio`, Streamable HTTP (`httpUrl`), SSE (`url`) | Yes (`qwen`) | Implemented (`--agent qwen`); Not runtime verified |
| **OpenHands** | Shared + MCP | Officially documented | `.agents/skills/` (legacy: `.openhands/skills/`, `.openhands/microagents/`) | `~/.agents/skills/` | **Yes** (primary) | Officially documented | `stdio` (proxy recommended in Docker/remote), Streamable HTTP (`SHTTP`), SSE | Yes (CLI / SDK / Agent Canvas) | Implemented (`--agent openhands`); Not runtime verified |
| **Amp** (Sourcegraph) | Shared + MCP | Officially documented | `.agents/skills/`, `.amp/skills/` (compat: `.claude/skills/`) | `~/.agents/skills/`, `~/.config/agents/skills/`, `~/.config/amp/skills/` | **Yes** | Officially documented | `stdio`, HTTP / Streamable HTTP, SSE | Yes (`amp`) | Implemented (`--agent amp`); Not runtime verified |
| **Junie** (JetBrains) | Shared + MCP | Officially documented | `.junie/skills/`, `.agents/skills/` (compat/import: `.cursor/skills/`, `.claude/skills/`, `.codex/skills/`) | `~/.junie/skills/`, `~/.agents/skills/` | **Yes** | Officially documented | `stdio`, Streamable HTTP (`url`), SSE (legacy) | Yes (Junie CLI + JetBrains IDEs) | Implemented (`--agent junie`); Not runtime verified |
| **Factory Droid** | Native + MCP | Officially documented | `.factory/skills/` | `~/.factory/skills/` | **No** *(official `docs.factory.com` uses `.factory/skills/`)* | Officially documented | `stdio`, Streamable HTTP (`http`), SSE (legacy) | Yes (`droid`) | Implemented (`--agent droid`); Not runtime verified |
| **Augment Code / Auggie** | Shared + MCP | Officially documented | `.augment/skills/`, `.agents/skills/`, `.claude/skills/` | `~/.augment/skills/`, `~/.agents/skills/`, `~/.claude/skills/` | **Yes** | Officially documented | `stdio`, Streamable HTTP / HTTP+SSE | Yes (`auggie` CLI + IDE) | Implemented (`--agent augment`); Not runtime verified |
| **Trae** (ByteDance) | Shared + MCP | Officially documented | `.trae/skills/`, `.agents/skills/` (*opt-in toggle*) | `~/.trae/skills/` (`%userprofile%\.trae\skills\`; user `~/.agents/skills/` *not verified*) | **Yes** (*opt-in*) | Officially documented | `stdio`, Streamable HTTP, SSE | IDE terminal only (no standalone agent CLI verified) | Implemented (`--agent trae`); Not runtime verified |
| **Warp** | Shared + MCP | Officially documented | `.agents/skills/`, `.warp/skills/` | `~/.agents/skills/` (user `~/.warp/skills/` *not verified*) | **Yes** (primary) | Officially documented | `stdio`, Streamable HTTP, SSE | Yes (Warp terminal agent) | Implemented (`--agent warp`); Not runtime verified |
| **Mistral Vibe** | Shared + MCP | Officially documented | `.vibe/skills/`, `.agents/skills/` (trusted dir) | `~/.vibe/skills/`, `~/.agents/skills/` | **Yes** | Officially documented | `stdio`, Streamable HTTP (`streamable-http`); native SSE *not verified* | Yes (`vibe`) | Implemented (`--agent vibe`); Not runtime verified |
| **Claude Code** (Anthropic) | Native + MCP | Officially documented | `.claude/skills/` | `~/.claude/skills/` (`%USERPROFILE%\.claude\skills\`) | **No** (dedicated dir required) | Officially documented | `stdio`, Streamable HTTP, SSE (deprecated/fallback) | Yes (`claude`) | Implemented (`--agent claude`); Not runtime verified |
| **Continue** | Native + MCP | Repository-documented (*not verified on docs site*) | `.continue/skills/` (repo refs also mention `.claude/skills/`) | `$CONTINUE_HOME/skills/` (exact default *not verified*) | **Not verified** (dedicated dir required) | Officially documented | `stdio`, Streamable HTTP (`streamable-http`), SSE | Yes (`cn` CLI + IDE) | Excluded from installer (*unverified docs/user path*); Not runtime verified |
| **Crush** (Charmbracelet) | Native + MCP | Officially documented | `.crush/skills/` (or `options.skills_paths`) | `~/.config/crush/skills/`, `~/.config/agents/skills/`, `~/.agents/skills/`, `~/.claude/skills/` (Win: `%LOCALAPPDATA%\crush\skills\`, `%LOCALAPPDATA%\agents\skills\`) | **No at project level** (user-level `~/.agents/skills/` **yes**) | Officially documented | `stdio`, HTTP, SSE | Yes (`crush`) | Implemented (`--agent crush`); Not runtime verified |
| **Pi** (`pi-coding-agent` / `pi.dev`) | Skills w/o confirmed MCP | Officially documented | `.pi/skills/`, `.agents/skills/` | `~/.pi/agent/skills/`, `~/.agents/skills/` | **Yes** | Unsupported in core (extension-only) | N/A in core (via TS extensions / `pi-mcp-skills`) | Yes (`pi` CLI; built-in `bash` tool) | Implemented (`--agent pi`); Not runtime verified |
| **Aider** | CLI fallback only | Unsupported | None (manual `--read` / `/read-only`) | None | **No** | Unsupported | N/A | Yes (`aider`; `/run` and shell) | Excluded from installer (CLI fallback only); Not runtime verified |
| **Amazon Q Developer CLI** (AWS — *legacy*) | Unverified / superseded | Superseded | See **Kiro** | See **Kiro** | N/A (see Kiro) | Superseded (legacy Q CLI supported MCP) | See **Kiro** (`kiro-cli`) | Legacy `q` alias maps to `kiro-cli` | Excluded from installer (superseded — use `--agent kiro`) |

---

## 5. Categorized Agent Registry

### 5.1 Native Agent Skills + MCP (Dedicated Project-Level Directory Required)

Agents with confirmed MCP support and Agent Skills support that do **not** confirm project-level `.agents/skills/` discovery — requiring their own dedicated project skill directory.

#### Claude Code (Anthropic)
- **Agent Skills:** Officially documented (`SKILL.md`, progressive disclosure, `/skill-name` invocation).
- **Project skill directory:** `.claude/skills/<skill-name>/SKILL.md` (discovers recursively from subdirectories up to repo root).
- **User skill directory:** `~/.claude/skills/<skill-name>/SKILL.md` (`%USERPROFILE%\.claude\skills\` on Windows).
- **Shared `.agents/skills/`:** **No.** Claude Code natively scans `.claude/skills/` (and plugin-configured paths); native `.agents/skills/` discovery is not supported (tracked in open feature requests on `anthropics/claude-code`, including `#16345`, `#31005`, `#50778`).
- **MCP support & transports:** Officially documented — `stdio`, Streamable HTTP (`http`), and SSE (`sse`, deprecated/fallback; v2.1.265+ tries HTTP first). Supports `io.modelcontextprotocol/skills` (beta).
- **CLI / Open SEO CLI:** Yes (`claude` CLI; can execute `open-seo`).
- **Restrictions / notes:** Flat `<skill-name>/SKILL.md` structure required under `.claude/skills/`. Explicitly specify `"type": "http"` or `"type": "stdio"` in JSON configs.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent claude`, project and user scopes). **Not runtime verified.**
- **Official docs:** [code.claude.com](https://code.claude.com) | [github.com/anthropics/claude-code](https://github.com/anthropics/claude-code)

#### Continue
- **Agent Skills:** Repository-documented (`SKILL.md` format via built-in skills tool / `cn` CLI; not confirmed as a standalone page on `docs.continue.dev`).
- **Project skill directory:** `.continue/skills/<skill-name>/SKILL.md` (repo references also mention `.claude/skills/`).
- **User skill directory:** `$CONTINUE_HOME/skills/` referenced in repository; exact default user-level path is **not verified** on `docs.continue.dev`.
- **Shared `.agents/skills/`:** **Not verified** on official `docs.continue.dev`; treat as requiring `.continue/skills/` until confirmed.
- **MCP support & transports:** Officially documented (`config.yaml` `mcpServers:` or `.continue/mcpServers/` YAML/JSON files) — `stdio`, Streamable HTTP (`streamable-http`), and `sse`.
- **CLI / Open SEO CLI:** Yes (`cn` CLI + IDE extensions).
- **Restrictions / notes:** MCP works in Agent Mode / `cn` CLI. Re-verify `docs.continue.dev` before adding Continue to an automated skill installer.
- **Open SEO status:** Excluded from installer (`scripts/install-skill.mjs`) — unverified docs page and default user path. **Not runtime verified.**
- **Official docs:** [docs.continue.dev](https://docs.continue.dev)

#### Crush (Charmbracelet)
- **Agent Skills:** Official source-code confirmed (Agent Skills `SKILL.md` format).
- **Project skill directory:** `.crush/skills/<skill-name>/SKILL.md` (custom paths via `options.skills_paths` in `crush.json` / `crushrc`).
- **User skill directory:** `$XDG_CONFIG_HOME/crush/skills/` (`~/.config/crush/skills/`), `$XDG_CONFIG_HOME/agents/skills/` (`~/.config/agents/skills/`), `~/.agents/skills/`, `~/.claude/skills/`; Windows: `%LOCALAPPDATA%\crush\skills\`, `%LOCALAPPDATA%\agents\skills\`. Also honors `$CRUSH_SKILLS_DIR`.
- **Shared `.agents/skills/`:** **Partial.** Supported at **user level** (`~/.agents/skills/`), **not confirmed at project level** (`.agents/skills/`).
- **MCP support & transports:** Officially documented (`crushrc` / `crush.json` `mcp` block) — `stdio`, `http`, `sse`.
- **CLI / Open SEO CLI:** Yes (`crush` terminal agent).
- **Restrictions / notes:** Requires `.crush/skills/` or explicit `options.skills_paths` for repo-scoped discovery unless verified otherwise.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent crush`). **Not runtime verified.**
- **Official docs:** [github.com/charmbracelet/crush](https://github.com/charmbracelet/crush)

#### Kilo Code
- **Agent Skills:** Officially documented (`SKILL.md`, auto-discovery, `kilo.ai/docs`).
- **Project skill directory:** `.kilo/skills/` (canonical current path on `kilo.ai/docs`; legacy `.kilocode/skills/` also recognized).
- **User skill directory:** `~/.kilo/skills/` (canonical current path on `kilo.ai/docs`; legacy `~/.kilocode/skills/` also recognized).
- **Shared `.agents/skills/`:** **No.** Step 5D audit confirmed `kilo.ai/docs` specifies `.kilo/skills/` and `~/.kilo/skills/` as canonical; `.agents/skills/` and `~/.agents/skills/` are not guaranteed official primary paths.
- **MCP support & transports:** Officially documented — `stdio` (`type: "local"`), Streamable HTTP with automatic SSE fallback (`type: "remote"`).
- **CLI / Open SEO CLI:** Yes (Kilo CLI + IDE extension).
- **Restrictions / notes:** Installer uses `.kilo/skills/` (project) and `~/.kilo/skills/` (user).
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent kilocode`). **Not runtime verified.**
- **Official docs:** [kilo.ai](https://kilo.ai)

#### Factory Droid (Factory)
- **Agent Skills:** Officially documented (`SKILL.md`, `docs.factory.com`).
- **Project skill directory:** `.factory/skills/`.
- **User skill directory:** `~/.factory/skills/`.
- **Shared `.agents/skills/`:** **No.** Step 5D audit confirmed official Factory docs explicitly specify `.factory/skills/` and `~/.factory/skills/`; `.agents/skills/` and `~/.agents/skills/` were only mentioned in third-party aggregators.
- **MCP support & transports:** Officially documented (`droid mcp`, `/mcp` TUI manager) — `stdio`, Streamable HTTP (`http`), SSE (legacy).
- **CLI / Open SEO CLI:** Yes (`droid` CLI).
- **Restrictions / notes:** `allowed-tools` frontmatter is informational only in Droid (does not enforce restrictions).
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent droid`). **Not runtime verified.**
- **Official docs:** [docs.factory.ai](https://docs.factory.ai)

---

### 5.2 Shared Agent Skills + MCP (Accepts Project-Level `.agents/skills/`)

All 20 agents below confirm **both** project-level `.agents/skills/` discovery **and** MCP support (including `stdio`, matching `@open-seo-agent-kit/mcp`).

#### Codex (OpenAI)
- **Agent Skills:** Officially documented (`SKILL.md`, progressive disclosure).
- **Project skill directory:** `.agents/skills/` (primary; scans cwd upward through parents to repo root).
- **User skill directory:** `$HOME/.agents/skills/` (admin scope: `/etc/codex/skills/`).
- **Shared `.agents/skills/`:** **Yes** (primary path for both project and user scopes).
- **MCP support & transports:** Officially documented (`codex mcp add`, `config.toml`, `.vscode/mcp.json` in IDE) — `stdio`, Streamable HTTP, HTTP+SSE.
- **CLI / Open SEO CLI:** Yes (`codex` CLI; also Desktop app and IDE extensions).
- **Restrictions / notes:** Keep `stdout` strictly clean for JSON-RPC on `stdio` servers (`@open-seo-agent-kit/mcp` already routes logs to `stderr`).
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent codex`, project and user scopes). **Runtime verified** (`Codex CLI 0.166.0`, full Skill + MCP integration, `2026-12-19`).
- **Official docs:** [developers.openai.com](https://developers.openai.com)

#### GitHub Copilot (GitHub / VS Code)
- **Agent Skills:** Officially documented (Agent Skills open standard, `SKILL.md`).
- **Project skill directory:** `.github/skills/`, `.agents/skills/`, `.claude/skills/`.
- **User skill directory:** `~/.copilot/skills/`, `~/.agents/skills/`.
- **Shared `.agents/skills/`:** **Yes** (both project and user scopes).
- **MCP support & transports:** Officially documented (VS Code MCP config and `copilot mcp` CLI) — `stdio`, HTTP / Streamable HTTP, SSE.
- **CLI / Open SEO CLI:** Yes (`copilot` CLI; VS Code integrated terminal).
- **Restrictions / notes:** Flat `<skill-name>/SKILL.md` folder layout under the skills root.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent copilot`, using `.github/skills/` for project and `~/.copilot/skills/` for user). **Not runtime verified.**
- **Official docs:** [docs.github.com](https://docs.github.com)

#### Antigravity (Google)
- **Agent Skills:** Officially documented (`SKILL.md`, progressive disclosure).
- **Project skill directory:** `.agents/skills/` (primary; legacy `.agent/skills/` kept for backward compatibility). Custom mapping supported via `.agents/skills.json`.
- **User skill directory:** `~/.gemini/config/skills/` (primary) and `~/.agents/skills/` (cross-tool standard). Legacy/CLI paths also checked: `~/.gemini/antigravity/skills/`, `~/.gemini/antigravity-cli/skills/`, `~/.gemini/skills/`. Custom mapping via `~/.gemini/config/skills.json`.
- **Shared `.agents/skills/`:** **Yes** (primary project path; supported user path).
- **MCP support & transports:** Officially documented (`mcp_config.json` in native plugins / global config) — `stdio` and Streamable HTTP (`serverUrl` for remote). Legacy HTTP+SSE is deprecated/superseded.
- **CLI / Open SEO CLI:** Yes (`agy` CLI; also Antigravity App and IDE extensions).
- **Restrictions / notes:** Primary long-term Google coding agent successor to consumer Gemini CLI. Native plugin packaging uses `.antigravity-plugin/plugin.json` + `mcp_config.json` + `skills/` (distinct from Agent Plugins 1.0; validated with `agy plugin validate`). Plugin `name` requires kebab-case `^[a-z0-9]+(-[a-z0-9]+)*$`.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent antigravity`). **Runtime verified** (`Antigravity CLI 1.6.0`, full Skill + project `.agents/mcp_config.json` integration, `2026-12-19`; `agy.exe 1.6.0` rejects `mcpServers` inside `--settings` and disables workspace MCP in Restricted Mode until trusted).
- **Official docs:** [antigravity.google/docs/skills.md](https://antigravity.google/docs/skills.md) | [antigravity.google/docs/mcp.md](https://antigravity.google/docs/mcp.md) | [antigravity.google/docs/plugins.md](https://antigravity.google/docs/plugins.md)

#### Gemini CLI (Google — *Transitioning to Antigravity*)
- **Transition status:** Consumer-tier authentication (Free, Google AI Pro, Google AI Ultra, individual Gemini Code Assist) was **sunset on 2026-06-18** in favor of **Antigravity CLI (`agy`)**. Enterprise tiers (Gemini Code Assist Standard/Enterprise, Google Cloud, paid Gemini Enterprise Agent Platform API keys) remain supported.
- **Agent Skills:** Officially documented (`SKILL.md`, progressive disclosure).
- **Project skill directory:** `.gemini/skills/`, `.agents/skills/`.
- **User skill directory:** `~/.gemini/skills/`, `~/.agents/skills/`.
- **Shared `.agents/skills/`:** **Yes** (both project and user scopes).
- **MCP support & transports:** Officially documented (`settings.json` `mcpServers` block) — `stdio` (`command`), Streamable HTTP (`httpUrl`), and SSE (`url`). Precedence: `httpUrl` → `url` → `command`.
- **CLI / Open SEO CLI:** Yes (`gemini`, for supported Enterprise/API-key tiers).
- **Restrictions / notes:** Do not treat consumer Gemini CLI as a separate long-term target; `.agents/skills/` covers both Enterprise Gemini CLI and Antigravity.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent gemini`). **Not runtime verified.**
- **Official docs:** [geminicli.com](https://geminicli.com)

#### Cursor
- **Agent Skills:** Officially documented (`SKILL.md`, slash command or auto-discovery).
- **Project skill directory:** `.cursor/skills/`, `.agents/skills/` (also reads `.claude/skills/` for compatibility). Supports nested monorepo `.cursor/skills/` directories (e.g., `apps/web/.cursor/skills/`).
- **User skill directory:** `~/.cursor/skills/`, `~/.agents/skills/`.
- **Shared `.agents/skills/`:** **Yes** (both project and user scopes).
- **MCP support & transports:** Officially documented (`.cursor/mcp.json` project, `~/.cursor/mcp.json` user) — `stdio`, Streamable HTTP, SSE.
- **CLI / Open SEO CLI:** Yes (IDE integrated terminal; Cursor CLI).
- **Restrictions / notes:** Flat `<skill-name>/SKILL.md` inside each skills root.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent cursor`). **Not runtime verified.**
- **Official docs:** [cursor.com](https://cursor.com)

#### Windsurf (Cascade)
- **Agent Skills:** Officially documented (`SKILL.md`, auto-triggered or `@skill-name`).
- **Project skill directory:** `.windsurf/skills/`, `.agents/skills/` (also `.claude/skills/` if enabled).
- **User skill directory:** `~/.codeium/windsurf/skills/`, `~/.agents/skills/`. System/enterprise paths also exist (`/Library/Application Support/Windsurf/skills/`, `/etc/windsurf/skills/`, `C:\ProgramData\Windsurf\skills\`).
- **Shared `.agents/skills/`:** **Yes** (both project and user scopes).
- **MCP support & transports:** Officially documented (`~/.codeium/windsurf/mcp_config.json`) — `stdio`, Streamable HTTP / SSE (`serverUrl` / `url`). Supports `${env:VAR_NAME}` interpolation and OAuth.
- **CLI / Open SEO CLI:** IDE integrated terminal only; no standalone official headless Windsurf agent CLI verified.
- **Restrictions / notes:** Flat `<skill-name>/SKILL.md` folder layout.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent windsurf`). **Not runtime verified.**
- **Official docs:** [windsurf.com](https://windsurf.com)

#### Cline
- **Agent Skills:** Officially documented (`SKILL.md`, progressive loading, `/skill-name`).
- **Project skill directory:** `.cline/skills/`, `.clinerules/skills/`, `.claude/skills/`, `.agents/skills/`.
- **User skill directory:** `~/.cline/skills/` (`%USERPROFILE%\.cline\skills\` on Windows), `~/.agents/skills/`.
- **Shared `.agents/skills/`:** **Yes** (both project and user scopes).
- **MCP support & transports:** Officially documented (`~/.cline/data/settings/cline_mcp_settings.json`, overridable via `CLINE_MCP_SETTINGS_PATH`) — `stdio`, Streamable HTTP (`streamableHttp`), SSE (legacy).
- **CLI / Open SEO CLI:** Yes (Cline CLI + IDE extension).
- **Restrictions / notes:** Official docs note **global skills override project-level skills** on name collisions (opposite of most other agents). Flat `<skill-name>/SKILL.md` layout.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent cline`). **Not runtime verified.**
- **Official docs:** [docs.cline.bot](https://docs.cline.bot)

#### Roo Code
- **Agent Skills:** Officially documented (`SKILL.md`, progressive disclosure, mode-specific support).
- **Project skill directory:** `.roo/skills/`, `.roo/skills-<mode>/`, `.agents/skills/`, `.agents/skills-<mode>/`. Precedence: `.roo/skills-<mode>/` → `.roo/skills/` → `.agents/skills-<mode>/` → `.agents/skills/`.
- **User skill directory:** `~/.roo/skills/`, `~/.agents/skills/`.
- **Shared `.agents/skills/`:** **Yes** (both project and user scopes).
- **MCP support & transports:** Officially documented — `stdio`, Streamable HTTP, SSE (legacy).
- **CLI / Open SEO CLI:** IDE integrated terminal (VS Code extension).
- **Restrictions / notes:** Project-level overrides global; mode-specific overrides generic.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent roo`). **Not runtime verified.**
- **Official docs:** [docs.roocode.com/features/skills](https://docs.roocode.com/features/skills)

#### OpenCode
- **Agent Skills:** Officially documented (`SKILL.md` directory form recommended; single-file `.md` also supported).
- **Project skill directory:** `.opencode/skills/`, `.claude/skills/`, `.agents/skills/` (walks upward from cwd toward root, up to 6 levels).
- **User skill directory:** `~/.config/opencode/skills/`, `~/.claude/skills/`, `~/.agents/skills/`.
- **Shared `.agents/skills/`:** **Yes** (both project and user scopes).
- **MCP support & transports:** Officially documented (`opencode.json` / `opencode.jsonc` `mcp.servers`, `opencode mcp add`) — `stdio` (`type: "local"`), HTTP / SSE (`type: "remote"`).
- **CLI / Open SEO CLI:** Yes (`opencode` CLI; also desktop/IDE).
- **Restrictions / notes:** Exposes skills as tool calls loaded dynamically.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent opencode`). **Runtime verified** — OpenCode `v2.6.4`, model `nvidia/qwen/qwen4-35b-a3b` (Nvidia, zero-cost). Skill `open-seo-audit` loaded natively; `open_seo_audit` invoked through MCP server `open-seo` (project `.opencode/opencode.json`, `type: "local"`, command `[node, <abs>/packages/mcp/dist/main.js]`) with `{ url: "https://example.com", maxPages: 1, maxDepth: 0 }`; returned `AuditResult` `status: "completed"`, `durationMs: 2078`, 17 findings, no failed modules; `MeasurementState` interpreted (`measured`/`estimated`/`notMeasured`/`unavailable`) and `pagesCrawled` correctly not reported (not exposed). No CLI fallback, no manual fetch, no files modified. Exit 0, cost $0.00. Verified **2026-12-19**.
- **Official docs:** [opencode.ai](https://opencode.ai)

#### Goose (Block)
- **Agent Skills:** Officially documented (`SKILL.md`, built-in `skills` platform extension).
- **Project skill directory:** `.agents/skills/`.
- **User skill directory:** `~/.agents/skills/` (general config lives in `~/.config/goose/config.yaml`, or `%APPDATA%\Block\goose\config\` on Windows).
- **Shared `.agents/skills/`:** **Yes** (primary path for both project and user scopes).
- **MCP support & transports:** Officially documented (`~/.config/goose/config.yaml` `extensions:`) — `stdio` and Streamable HTTP (`streamable_http`). Legacy `sse` deprecated.
- **CLI / Open SEO CLI:** Yes (`goose` CLI; also desktop app).
- **Restrictions / notes:** Migrate any legacy SSE configs to `streamable_http`.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent goose`). **Not runtime verified.**
- **Official docs:** [goose-docs.ai](https://goose-docs.ai)

#### Zed
- **Agent Skills:** Officially documented (`SKILL.md`, Skills Manager, `/skill-name` invocation).
- **Project skill directory:** `<worktree>/.agents/skills/<skill-name>/SKILL.md` (requires trusted worktree).
- **User skill directory:** `~/.agents/skills/<skill-name>/SKILL.md` (distinct from `~/.config/zed/` settings).
- **Shared `.agents/skills/`:** **Yes** (primary path for both project and user scopes).
- **MCP support & transports:** Officially documented (`settings.json` `context_servers`) — `stdio` (`command`/`args`/`env`), HTTP / SSE (`url` with automatic OAuth if no `Authorization` header).
- **CLI / Open SEO CLI:** Editor integrated terminal only; no standalone official agent CLI verified.
- **Restrictions / notes:** Project-local skills require granting worktree trust.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent zed`). **Not runtime verified.**
- **Official docs:** [zed.dev](https://zed.dev)

#### Kiro (AWS)
- **Agent Skills:** Officially documented (`SKILL.md`, progressive disclosure, `/skill-name`).
- **Project skill directory:** `.kiro/skills/`, `.agents/skills/`.
- **User skill directory:** `~/.kiro/skills/`, `~/.agents/skills/`.
- **Shared `.agents/skills/`:** **Yes** (both project and user scopes).
- **MCP support & transports:** Officially documented — `stdio`, Streamable HTTP, SSE (with OAuth support).
- **CLI / Open SEO CLI:** Yes (`kiro-cli`, with legacy `q` alias from Amazon Q Developer CLI transition; also Kiro IDE).
- **Restrictions / notes:** `.kiro/skills/` overrides `.agents/skills/` within the same scope; workspace overrides global.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent kiro`). **Not runtime verified.**
- **Official docs:** [kiro.dev](https://kiro.dev)

#### Qwen Code
- **Agent Skills:** Officially documented (`SKILL.md`, `/learn` writes to `.qwen/skills/`).
- **Project skill directory:** `.qwen/skills/`, `.agents/skills/`.
- **User skill directory:** `~/.qwen/skills/`, `~/.agents/skills/` (both confirmed on `qwenlm.github.io/qwen-code-docs/`).
- **Shared `.agents/skills/`:** **Yes** (both project and user scopes).
- **MCP support & transports:** Officially documented (`settings.json`, `qwen mcp add`) — `stdio`, Streamable HTTP (`httpUrl`, preferred for remote), SSE (`url`).
- **CLI / Open SEO CLI:** Yes (`qwen` CLI).
- **Restrictions / notes:** `.qwen/skills/` and `~/.qwen/skills/` override `.agents/skills/` on naming conflicts.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent qwen`). **Not runtime verified.**
- **Official docs:** [qwenlm.github.io/qwen-code-docs](https://qwenlm.github.io/qwen-code-docs/) | [github.com/QwenLM/qwen-code](https://github.com/QwenLM/qwen-code)

#### OpenHands
- **Agent Skills:** Officially documented (`SKILL.md`).
- **Project skill directory:** `.agents/skills/` (primary; legacy `.openhands/skills/` and `.openhands/microagents/` still recognized).
- **User skill directory:** `~/.agents/skills/`.
- **Shared `.agents/skills/`:** **Yes** (primary path for both project and user scopes).
- **MCP support & transports:** Officially documented (Agent Canvas UI and SDK `mcp_config`) — `stdio`, Streamable HTTP (`SHTTP`), SSE.
- **CLI / Open SEO CLI:** Yes (OpenHands CLI / SDK / Agent Canvas).
- **Restrictions / notes:** In Docker or remote sandbox deployments, OpenHands docs recommend wrapping `stdio` servers with an MCP proxy (e.g., SuperGateway) to expose HTTP/SSE. `.agents/skills/` takes precedence over legacy `.openhands/skills/`.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent openhands`). **Not runtime verified.**
- **Official docs:** [docs.openhands.dev](https://docs.openhands.dev)

#### Amp (Sourcegraph)
- **Agent Skills:** Officially documented (`SKILL.md`; scans recursively up to 5 levels).
- **Project skill directory:** `.agents/skills/`, `.amp/skills/` (also checks `.claude/skills/` unless disabled).
- **User skill directory:** `~/.agents/skills/`, `~/.config/agents/skills/`, `~/.config/amp/skills/` (also supports Git-backed personal skill repos).
- **Shared `.agents/skills/`:** **Yes** (both project and user scopes).
- **MCP support & transports:** Officially documented (`amp.mcpServers`, plus optional per-skill `mcp.json` next to `SKILL.md` for lazy tool loading with `includeTools`) — `stdio`, HTTP / Streamable HTTP, SSE.
- **CLI / Open SEO CLI:** Yes (`amp` CLI).
- **Restrictions / notes:** Local project skills mask user-level, which mask workspace and built-in skills.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent amp`). **Not runtime verified.**
- **Official docs:** [ampcode.com](https://ampcode.com)

#### Junie (JetBrains)
- **Agent Skills:** Officially documented (`SKILL.md`, progressive disclosure).
- **Project skill directory:** `.junie/skills/`, `.agents/skills/` (trusted projects). Also recognizes/imports `.cursor/skills/`, `.claude/skills/`, `.codex/skills/`.
- **User skill directory:** `~/.junie/skills/`, `~/.agents/skills/`.
- **Shared `.agents/skills/`:** **Yes** (both project and user scopes).
- **MCP support & transports:** Officially documented (`.junie/mcp/mcp.json`, `~/.junie/mcp/mcp.json`) — `stdio`, Streamable HTTP (`url`, omit `"type": "remote"`), SSE (legacy).
- **CLI / Open SEO CLI:** Yes (Junie CLI + JetBrains IDEs / JetBrains Air).
- **Restrictions / notes:** Requires trusted project for project-level `.agents/skills/`.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent junie`). **Not runtime verified.**
- **Official docs:** [jetbrains.com](https://www.jetbrains.com)

#### Augment Code / Auggie
- **Agent Skills:** Officially documented (`SKILL.md`, strictly follows `agentskills.io`).
- **Project skill directory:** `.augment/skills/`, `.agents/skills/`, `.claude/skills/`.
- **User skill directory:** `~/.augment/skills/`, `~/.agents/skills/`, `~/.claude/skills/` (all confirmed on `augmentcode.com`).
- **Shared `.agents/skills/`:** **Yes** (both project and user scopes).
- **MCP support & transports:** Officially documented (`settings.json` / `.augment` profiles) — `stdio`, Streamable HTTP / HTTP+SSE.
- **CLI / Open SEO CLI:** Yes (`auggie` CLI + IDE extensions).
- **Restrictions / notes:** Strict `name` validation matching parent directory name. `.augment/skills/` and `~/.augment/skills/` override `.agents/skills/`.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent augment`). **Not runtime verified.**
- **Official docs:** [augmentcode.com](https://augmentcode.com)

#### Trae (ByteDance)
- **Agent Skills:** Officially documented (`SKILL.md`, manual or auto-invocation).
- **Project skill directory:** `.trae/skills/`, `.agents/skills/` (*requires enabling "Enable .agents Skills Directory" under Settings → Skills & Commands*).
- **User skill directory:** `~/.trae/skills/` (`%userprofile%\.trae\skills\` on Windows). User-level `~/.agents/skills/` is **not verified**.
- **Shared `.agents/skills/`:** **Yes** at project level (**opt-in toggle required**). User-level unconfirmed.
- **MCP support & transports:** Officially documented (`.trae/mcp.json`, Settings > MCP) — `stdio`, Streamable HTTP, SSE.
- **CLI / Open SEO CLI:** IDE integrated terminal only; no standalone official Trae agent CLI verified.
- **Restrictions / notes:** `.trae/skills/` overrides `.agents/skills/` and global skills on collisions.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent trae`). **Not runtime verified.**
- **Official docs:** [docs.trae.ai](https://docs.trae.ai)

#### Warp
- **Agent Skills:** Officially documented (`SKILL.md`, local and cloud agents).
- **Project skill directory:** `.agents/skills/` (recommended), `.warp/skills/`.
- **User skill directory:** `~/.agents/skills/`. User-level `~/.warp/skills/` is **not verified**.
- **Shared `.agents/skills/`:** **Yes** (primary path for both project and user scopes).
- **MCP support & transports:** Officially documented (`~/.warp/.mcp.json`, `{repo_root}/.warp/.mcp.json`, Settings > Agents > MCP servers) — `stdio`, Streamable HTTP, SSE.
- **CLI / Open SEO CLI:** Yes (Warp terminal agent can run `open-seo` directly).
- **Restrictions / notes:** None specific beyond standard `SKILL.md` frontmatter.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent warp`). **Not runtime verified.**
- **Official docs:** [docs.warp.dev](https://docs.warp.dev)

#### Mistral Vibe
- **Agent Skills:** Officially documented (`SKILL.md`).
- **Project skill directory:** `.vibe/skills/`, `.agents/skills/` (when working directory is trusted). Custom paths via `skill_paths` in `config.toml`.
- **User skill directory:** `~/.vibe/skills/`, `~/.agents/skills/`.
- **Shared `.agents/skills/`:** **Yes** (both project [trusted] and user scopes).
- **MCP support & transports:** Officially documented (`config.toml` `[[mcp_servers]]`, `vibe mcp add`, `/mcp add`) — `stdio`, Streamable HTTP (`streamable-http`). Native SSE transport is **not verified** (proxy tools such as `mcp-proxy`/`mcp-remote` commonly referenced).
- **CLI / Open SEO CLI:** Yes (`vibe` CLI).
- **Restrictions / notes:** Requires trusted working directory for project-level skill discovery.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent vibe`). **Not runtime verified.**
- **Official docs:** [github.com/mistralai/mistral-vibe](https://github.com/mistralai/mistral-vibe)

---

### 5.3 Agent Skills without Confirmed MCP

#### Pi (`pi-coding-agent` / `pi.dev`)
- **Agent Skills:** Officially documented (`SKILL.md`, progressive disclosure; packages installable via `pi install npm:...` / `git:...`).
- **Project skill directory:** `.pi/skills/`, `.agents/skills/`.
- **User skill directory:** `~/.pi/agent/skills/`, `~/.agents/skills/`.
- **Shared `.agents/skills/`:** **Yes** (both project and user scopes).
- **MCP support & transports:** **Unsupported in core.** Pi's minimalist core ships only four tools (`read`, `write`, `edit`, `bash`) with no built-in MCP client. MCP requires third-party TypeScript extensions (e.g., `pi-mcp-skills` for `io.modelcontextprotocol/skills` or custom tool registrations).
- **CLI / Open SEO CLI:** Yes (`pi` CLI; built-in `bash` tool can execute `open-seo audit <url> --json`).
- **Restrictions / notes:** With Open SEO, Pi works best via the **Agent Skill + CLI fallback** (`open-seo`) unless a user explicitly installs an MCP extension.
- **Open SEO status:** **Implemented in Open SEO** (`scripts/install-skill.mjs`, `--agent pi`). **Not runtime verified.**
- **Official docs:** [pi.dev](https://pi.dev) | [pi.dev/docs/latest](https://pi.dev/docs/latest)

---

### 5.4 MCP without Confirmed Native Agent Skills

No active researched agent falls into this category as of 2026-12-19 — every active agent with confirmed MCP support also documents Agent Skills support (or repository-documented support in Continue's case). Legacy **Amazon Q Developer CLI** supported MCP before transitioning to Kiro CLI and is listed under [Section 5.6](#56-unverified-unsupported-or-superseded).

---

### 5.5 CLI Fallback Only

#### Aider
- **Agent Skills:** **Unsupported.** No native `SKILL.md` discovery or progressive disclosure. Users can manually inject `SKILL.md` as read-only context via `/read-only` or `.aider.conf.yml` (`read:`). Third-party bridge tools (e.g., `aider-skills`) exist outside core.
- **Project / user skill directories:** None.
- **Shared `.agents/skills/`:** **No.**
- **MCP support & transports:** **Unsupported** (no native MCP client).
- **CLI / Open SEO CLI:** Yes (`aider` CLI can run `open-seo` commands via `/run` or shell).
- **Restrictions / notes:** Rely on direct CLI execution (`open-seo audit <url> --json`) rather than skill auto-discovery or MCP.
- **Open SEO status:** CLI fallback only (no installer target needed). **Not runtime verified.**
- **Official docs:** [aider.chat](https://aider.chat)

---

### 5.6 Unverified, Unsupported, or Superseded

#### Amazon Q Developer CLI (AWS — *Superseded by Kiro CLI*)
- **Status:** **Superseded.** AWS rebranded/transitioned Amazon Q Developer CLI into **Kiro CLI** starting November 2025. The open-source repository (`aws/amazon-q-developer-cli`) moved to maintenance mode for critical security fixes; legacy `q` / `q chat` commands alias to `kiro-cli`.
- **Recommendation:** Do **not** maintain a separate Open SEO target for Amazon Q Developer CLI. Target **Kiro** (`.kiro/skills/` / `.agents/skills/` + `kiro-cli`).
- **Official docs:** [kiro.dev](https://kiro.dev) | [github.com/aws/amazon-q-developer-cli](https://github.com/aws/amazon-q-developer-cli)

---

## 6. Cross-Agent Shared `.agents/skills/` Coverage

Installing `skills/open-seo-audit/` **once** into `.agents/skills/open-seo-audit/` covers **21** of the **26** Agent Skills–capable agents at project level without duplicate copies:

- **Default / trusted-workspace (20):** Codex, GitHub Copilot *(installer keeps `.github/skills/` for compatibility)*, Antigravity, Gemini CLI (Enterprise/API key), Cursor, Windsurf, Cline, Roo Code, OpenCode, Goose, Zed, Kiro, Qwen Code, OpenHands, Amp, Pi *(no core MCP)*, Junie, Augment Code / Auggie, Warp, Mistral Vibe.
- **Opt-in toggle required (1):** Trae (Settings → Skills & Commands → Enable `.agents` Skills Directory).

**Not using `.agents/skills/` at project level (5):**
1. **Claude Code** → `.claude/skills/open-seo-audit/` *(required)*
2. **Continue** → `.continue/skills/open-seo-audit/` *(excluded from installer until `docs.continue.dev` confirms)*
3. **Crush** → `.crush/skills/open-seo-audit/` *(project `.agents/skills/` unverified; user-level `~/.agents/skills/` confirmed)*
4. **Kilo Code** → `.kilo/skills/open-seo-audit/` *(canonical `kilo.ai/docs` path)*
5. **Factory Droid** → `.factory/skills/open-seo-audit/` *(official `docs.factory.com` path)*

## 7. Uncertain, Undocumented, and Caveated Paths

No path below is assumed or guessed — verify directly before claiming or automating:

| Agent | Unconfirmed item | Action before claiming / automating |
|---|---|---|
| **Continue** | Official `docs.continue.dev` page for Agent Skills; exact default user-level dir (`$CONTINUE_HOME/skills/` seen in repo only); `.agents/skills/` support | Excluded from installer; confirm on `docs.continue.dev` first. |
| **Crush** | Project-level `.agents/skills/` discovery | Keep `.crush/skills/` for project scope (`~/.agents/skills/` confirmed in official source for user scope). |
| **Trae** | User-level `~/.agents/skills/` | Use `~/.trae/skills/` (officially documented; `%userprofile%\.trae\skills/` on Windows). Project `.agents/skills/` requires Settings toggle. |
| **Warp** | User-level `~/.warp/skills/` | Use `~/.agents/skills/` (officially documented). |
| **Mistral Vibe** | Native SSE MCP transport | Document `stdio` and `streamable-http` only; Open SEO uses `stdio`. |
| **Windsurf** | Official standalone headless agent CLI | Treat as IDE-terminal CLI execution only unless an official CLI is published. |
| **Zed** | Official standalone headless agent CLI | Treat as editor-terminal CLI execution only unless an official CLI is published. |
| **Amazon Q Developer CLI** | Standalone current path docs | Superseded by Kiro CLI; track Kiro only. |

## 8. Installer Mapping & Scope Notes (Step 5D Validated)

`scripts/install-skill.mjs` implements **25 of the 28 researched agents** using only verified paths (`officially-documented` or `official-source`) and automatic destination deduplication:

| Scope | Supported agents | Unique destinations | Exact destination mapping |
|---|---|---|---|
| **Project (`--scope project`)** | **25** | **6** | `.agents/skills/open-seo-audit` (**20 agents** shared: `codex`, `antigravity`, `gemini`, `cursor`, `windsurf`, `cline`, `roo`, `opencode`, `goose`, `zed`, `kiro`, `qwen`, `openhands`, `amp`, `pi`, `junie`, `augment`, `trae` [*opt-in*], `warp`, `vibe`), `.claude/skills/open-seo-audit` (`claude`), `.github/skills/open-seo-audit` (`copilot`), `.kilo/skills/open-seo-audit` (`kilocode`), `.factory/skills/open-seo-audit` (`droid`), `.crush/skills/open-seo-audit` (`crush`) |
| **User (`--scope user`)** | **25** | **6** | `~/.agents/skills/open-seo-audit` (**20 agents** shared: `codex`, `antigravity`, `gemini`, `cursor`, `windsurf`, `cline`, `roo`, `opencode`, `goose`, `zed`, `kiro`, `qwen`, `openhands`, `amp`, `pi`, `junie`, `augment`, `warp`, `vibe`, `crush`), `~/.claude/skills/open-seo-audit` (`claude`), `~/.copilot/skills/open-seo-audit` (`copilot`), `~/.kilo/skills/open-seo-audit` (`kilocode`), `~/.factory/skills/open-seo-audit` (`droid`), `~/.trae/skills/open-seo-audit` (`trae`) |

**Evidence classification across all 50 enabled `(agent, scope)` entries:**
- **48 `officially-documented`** (24 agents × 2 scopes: confirmed on official vendor docs)
- **2 `official-source`** (`crush` project `.crush/skills/` and user `~/.agents/skills/`, confirmed in `github.com/charmbracelet/crush`)
- **0 `community-only`**, **0 `unverified`** enabled in `scripts/install-skill.mjs`

**Researched agents excluded from `scripts/install-skill.mjs` (3):**
- **Continue** — Repository-documented only (`.continue/skills/`); official `docs.continue.dev` Agent Skills documentation and default user-level path (`$CONTINUE_HOME/skills/`) are unverified.
- **Aider** — Unsupported (no native Agent Skills or MCP support; CLI fallback only via `open-seo`).
- **Amazon Q Developer CLI** — Superseded by Kiro CLI (`kiro-cli`, legacy `q` alias); use `--agent kiro`.

**Special configuration / workspace-trust flags in registry:**
- **Opt-in setting (`requiresSettingsToggle`):** `trae` project-level `.agents/skills/` requires enabling *Settings → Skills & Commands → Enable `.agents` Skills Directory* (or manually copying to `.trae/skills/`).
- **Trusted workspace (`requiresTrust`):** `zed`, `junie`, `vibe` require workspace/worktree trust before discovering project-level skills.
- **Transition / fallback caveats:** `gemini` consumer tiers sunset `2026-06-18` (prefer `antigravity`); `pi` has no built-in core MCP (use `open-seo` CLI fallback unless an MCP extension is installed); `cline` documents global skills overriding project skills on name collisions.
- **Verification boundary:** Skill directory registration does **not** claim verified Open SEO MCP or runtime integration. As of **2026-12-19**, **Codex CLI `0.166.0`** (full Skill + MCP) and **Antigravity CLI `1.6.0`** (full Skill + project `.agents/mcp_config.json`) are runtime-verified. The other 23 agents are **not** runtime-verified.
- **Tested limitations:** `@open-seo-agent-kit/mcp` exposes `open_seo_audit` over `stdio` only; `AuditResult` does not expose `pagesCrawled` / `CrawlStats`; `agy.exe 1.6.0` rejects `mcpServers` in `--settings` and requires workspace trust for `.agents/mcp_config.json`; remote HTTP/SSE transport is outside current scope.
