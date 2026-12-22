# MCP Configuration Compatibility Registry — Open SEO

**Last verified:** 2026-12-19
**Scope:** Exact MCP client configuration compatibility for all **25** agents supported by `scripts/install-skill.mjs` (Step 5C).
**Related doc:** See [agent-compatibility.md](agent-compatibility.md) for the 28-agent Agent Skills research registry and skill directory paths (not duplicated here).

---

## 1. Open SEO MCP Server Baseline

| Property | Value | Source |
|---|---|---|
| **Package** | `@open-seo-agent-kit/mcp` (`0.1.0`) | `packages/mcp/package.json` |
| **Bin / Entry** | `open-seo-mcp` → `./dist/main.js` (`packages/mcp/dist/main.js`) | `packages/mcp/package.json`, `packages/mcp/src/main.ts` |
| **Transport** | **`stdio` only** (`serveStdio` from `@modelcontextprotocol/server/stdio`) | `packages/mcp/src/main.ts` |
| **Stdout / Stderr** | `stdout` reserved strictly for JSON-RPC; logs routed to `stderr` | `packages/mcp/src/main.ts` |
| **Registered Tool** | `open_seo_audit` (`url` required; optional `maxPages`, `maxDepth`) | `packages/mcp/src/server.ts` |
| **Tool Annotations** | `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: true` | `packages/mcp/src/server.ts` |
| **Required Env Vars** | **None** (zero API keys required for default audit pipeline) | `packages/mcp/src/server.ts` |
| **Working Directory** | Not required when using an absolute path to `packages/mcp/dist/main.js` (or global `open-seo-mcp`) | — |
| **Security Guarantees** | SSRF deny-by-default, DNS-rebinding pinning, TLS verification, robots.txt, rate limits, `ctx.mcpReq.signal` cancellation | `packages/mcp/src/server.ts` |

> **Critical distinction:** General MCP support or `stdio` compatibility does **not** mean Open SEO has been runtime-verified in that client. As of **2026-12-19**, **three** agents have completed full Skill + MCP runtime verification: **Codex CLI `0.166.0`** and **Antigravity CLI `1.6.0`** (project `.agents/mcp_config.json`), and **OpenCode `v2.6.4`** (project `.opencode/opencode.json` MCP server `open-seo`, model `nvidia/qwen/qwen4-35b-a3b`, Nvidia). No other agent is runtime-verified with Open SEO.

### Invocation Command Pattern

When running from a built repository checkout (no global install required):
- `command`: `node`
- `args`: `["/absolute/path/to/open-seo-agent-kit/packages/mcp/dist/main.js"]`

When installed globally on `PATH`:
- `command`: `open-seo-mcp`
- `args`: `[]`

On Windows, use forward slashes (`C:/path/to/.../main.js`) or escaped backslashes (`C:\\path\\to\\...\\main.js`) in JSON/TOML configs.

---

## 2. Verification Status Legend

| Label | Meaning |
|---|---|
| **Officially documented** | Confirmed on official vendor documentation or official docs site. |
| **Official source/repo** | Confirmed from the agent's official GitHub repository / CLI docs. |
| **Community-documented** | Noted from community issue tracking or discussions only; treat as caveat. |
| **Unverified** | Exact file path, field, or runtime behavior could not be confirmed. |
| **Unsupported** | Not supported natively by the agent core. |

---

## 3. Summary Counts

| Metric | Count | Details |
|---|---|---|
| **Agents researched** | **25** | All 25 installer-supported agents from Step 5B. |
| **Documented native MCP support** | **24** | All except `pi` (extension-only via `pi-mcp-adapter`). |
| **Supports `stdio` transport** | **25** | **24 native** + **1 via extension** (`pi` with `pi-mcp-adapter`). |
| **Documented project-level MCP config** | **19 native** | Plus **1 extension-only** (`pi`), **1 unverified** (`zed`), **4 global-only/unsupported** (`windsurf`, `cline`, `goose`, `openhands`). |
| **Documented user-level MCP config** | **23 native** | Plus **1 extension-only** (`pi`), **1 UI-only / unverified file path** (`trae`). |
| **Requires extension** | **1** | `pi` (`pi install npm:pi-mcp-adapter`). |
| **Requires manual / UI-only user setup** | **1** | `trae` (no documented user-level JSON path; project `.trae/mcp.json` also requires *Enable Project MCP* toggle). |
| **Has CLI helper for MCP registration** | **14** | `codex`, `claude`, `copilot`, `gemini`, `cline`, `opencode`, `goose` (interactive wizard), `qwen`, `openhands`, `amp`, `droid`, `augment`, `vibe`, `crush` (`crushrc` script syntax). |
| **Automated in `scripts/configure-mcp.mjs`** | **20** | Safe strict-JSON adapters only (**16** project scope, **19** user scope). Excludes **5** manual/extension agents (`codex`, `vibe`, `goose`, `crush`, `pi`). |
| **Open SEO runtime verified** | **3** | **Codex CLI `0.166.0`** (full Skill + MCP) and **Antigravity CLI `1.6.0`** (full Skill + project `.agents/mcp_config.json`), plus **OpenCode `v2.6.4`** (model `nvidia/qwen/qwen4-35b-a3b`, Nvidia), verified **2026-12-19**. All other 22 agents are **not** runtime-verified. |

### Safe-Merge Considerations for Future Automated Setup (Step 5D)

- **Standard JSON with `mcpServers` (16 native + `pi` extension):** `claude`, `copilot` (CLI), `antigravity`, `gemini`, `cursor`, `windsurf`, `cline`, `roo`, `kiro`, `qwen`, `openhands`, `junie`, `droid`, `augment`, `trae` (project), `warp`, plus `pi` (extension). Safe to merge by adding/updating only `mcpServers["open-seo"]` while preserving existing entries.
- **Non-standard JSON root keys / schemas (6, incl. VS Code Copilot):**
  - `copilot` (VS Code `.vscode/mcp.json`): top-level **`servers`**
  - `opencode` (`opencode.json`): nested **`mcp.servers`**, `type: "local"`, **`command` as array**, **`environment`**
  - `kilocode` (`kilo.json`): top-level **`mcp`**, `type: "local"`, **`command` as array**, **`environment`**
  - `zed` (`settings.json`): top-level **`context_servers`**
  - `amp` (`settings.json`): top-level **`amp.mcpServers`**
  - `crush` (legacy `crush.json` / `.crush.json`): top-level **`mcp`**, `type: "stdio"` (primary format is Bash-like `crushrc` — avoid blind regex edits on `crushrc`)
- **TOML configs (2):** `codex` (`[mcp_servers.open-seo]`), `vibe` (`[[mcp_servers]]` array of tables — must deduplicate by `name`).
- **YAML config (1):** `goose` (`extensions:` map with `type: stdio`, `cmd`, `args`, `envs`).
- **Do not assume `cwd`:** Several clients do not document `cwd` (or use `working_directory` in Warp). Passing an absolute path to `packages/mcp/dist/main.js` avoids needing `cwd` entirely.

---

## 4. Master Comparison Table

> **Schema key** shows the container + notable deviations from `{ mcpServers: { name: { command, args, env } } }`.
> **`stdio` compatible?** reflects whether Open SEO's current unmodified `@open-seo-agent-kit/mcp` (`stdio`) fits the documented client contract (not runtime verification).

| Agent | Native MCP | `stdio` | Project Config Path | User Config Path | Format & Schema | `cmd` / `args` / `env` / `cwd` | Approval / Restart | CLI Setup | Open SEO Status |
|---|---|---|---|---|---|---|---|---|---|
| **codex** | Official | Yes | `.codex/config.toml` *(trusted)* | `~/.codex/config.toml` | TOML `[mcp_servers.<name>]` | `command`, `args`, `env`, `cwd` | Project requires trust; tool approval configurable | `codex mcp add` | **Runtime verified** (CLI `0.166.0`, `2026-12-19`) |
| **claude** | Official | Yes | `.mcp.json` | `~/.claude.json` | JSON `mcpServers` (`type: "stdio"`) | `command`, `args`, `env`, `cwd` | Project `.mcp.json` requires user approval; restart/check `/mcp` | `claude mcp add` | Not runtime verified |
| **copilot** | Official | Yes | `.vscode/mcp.json` *(VS Code)* | `~/.copilot/mcp-config.json` *(CLI)* | JSON `servers` *(VS Code)* / `mcpServers` *(CLI)* | `command`, `args`, `env`, `cwd` | VS Code trust/prompt; CLI `copilot mcp` | `copilot mcp add` | Not runtime verified |
| **antigravity** | Official | Yes | `.agents/mcp_config.json` *(disabled in Restricted Mode until trusted)* | `~/.gemini/config/mcp_config.json` | JSON `mcpServers` | `command`, `args`, `env`, `cwd` | Trust workspace for project config; restart CLI or Plugins → MCP → Restart | None (UI/plugins) | **Runtime verified** (CLI `1.6.0`, project MCP, `2026-12-19`) |
| **gemini** | Official | Yes | `.gemini/settings.json` | `~/.gemini/settings.json` | JSON `mcpServers` | `command`, `args`, `env`, `cwd` | Prompts unless `"trust": true` | `gemini mcp add` | Not runtime verified |
| **cursor** | Official | Yes | `.cursor/mcp.json` | `~/.cursor/mcp.json` | JSON `mcpServers` (`type: "stdio"`) | `command`, `args`, `env` (`envFile`), `cwd` *unverified* | Prompts per tool call by default; reload/restart | None (UI/file) | Not runtime verified |
| **windsurf** | Official | Yes | **Global only** | `~/.codeium/windsurf/mcp_config.json` | JSON `mcpServers` | `command`, `args`, `env`, `cwd` *unverified* | Restart or Refresh in Cascade MCP panel | None (UI/file) | Not runtime verified |
| **cline** | Official | Yes | **Global only** | `~/.cline/data/settings/cline_mcp_settings.json` *(env override)* | JSON `mcpServers` | `command`, `args`, `env`, `cwd` | `autoApprove` array; Restart button in UI | `cline mcp add` | Not runtime verified |
| **roo** | Official | Yes | `.roo/mcp.json` | `<globalStorage>/rooveterinaryinc.roo-cline/settings/mcp_settings.json` | JSON `mcpServers` | `command`, `args`, `env`, `cwd` | `alwaysAllow` array; `watchPaths` auto-restart | None (UI/file) | Not runtime verified |
| **opencode** | Official | Yes | `opencode.json` / `.opencode/opencode.json` | `~/.config/opencode/opencode.json` | JSON/JSONC `mcp.servers` (`type: "local"`) | `command` *(array)*, `environment`, `cwd` *unverified* | Restart/reload session | `opencode mcp add` | **Runtime verified** (OpenCode `v2.6.4`, model `nvidia/qwen/qwen4-35b-a3b`, Nvidia, `2026-12-19`) |
| **kilocode** | Official | Yes | `kilo.json` / `.kilo/kilo.json` *(`.kilocode/mcp.json` legacy)* | `~/.config/kilo/kilo.json` | JSON/JSONC `mcp` (`type: "local"`) | `command` *(array)*, `environment`/`env`, `cwd` | `enabled` toggle; restart/reload | None (UI/file) | Not runtime verified |
| **goose** | Official | Yes | **Global only** | `~/.config/goose/config.yaml` *(Win: `%APPDATA%\Block\goose\config\config.yaml`)* | YAML `extensions:` (`type: stdio`) | `cmd`, `args`, `envs`, `cwd` *unverified* | `enabled: true`; reload session | `goose configure` | Not runtime verified |
| **zed** | Official | Yes | **Unverified** *(`.zed/settings.json` for general settings)* | `~/.config/zed/settings.json` *(Win: `%APPDATA%\Zed\settings.json`)* | JSON `context_servers` | `command`, `args`, `env`, `cwd` *unverified* | Live-reloads on save | None (UI/file) | Not runtime verified |
| **kiro** | Official | Yes | `.kiro/settings/mcp.json` | `~/.kiro/settings/mcp.json` | JSON `mcpServers` | `command`, `args`, `env`, `cwd` *unverified* | `autoApprove` array; `disabled` flag | None confirmed | Not runtime verified |
| **qwen** | Official | Yes | `.qwen/settings.json` | `~/.qwen/settings.json` | JSON `mcpServers` | `command`, `args`, `env`, `cwd` | `trust` boolean; restart or `/mcp` | `qwen mcp add` | Not runtime verified |
| **openhands** | Official | Yes | **Global/SDK only** *(no project file verified)* | `~/.openhands/mcp.json` *(CLI, official repo)* | JSON `mcpServers` | `command`, `args`, `env`, `cwd` | Proxy (SuperGateway) advised in Docker/remote | `openhands mcp add` | Not runtime verified |
| **amp** | Official | Yes | `.amp/settings.json` | `~/.config/amp/settings.json` | JSON/JSONC `amp.mcpServers` | `command`, `args`, `env`, `cwd` *unverified* | Also supports per-skill `mcp.json` | `amp mcp add` | Not runtime verified |
| **pi** | **No** *(extension)* | Via `pi-mcp-adapter` | `.pi/mcp.json` *(trusted, extension)* | `~/.pi/agent/mcp.json` *(extension)* | JSON/JSONC `mcpServers` *(extension)* | `command`, `args`, `env` *(extension)* | `/reload` or restart; project trust required | `pi install npm:pi-mcp-adapter` | Not runtime verified |
| **junie** | Official | Yes | `.junie/mcp/mcp.json` | `~/.junie/mcp/mcp.json` | JSON `mcpServers` | `command`, `args`, `env`, `cwd` *unverified* | Reload/restart | None (UI/file) | Not runtime verified |
| **droid** | Official | Yes | `.factory/mcp.json` | `~/.factory/mcp.json` | JSON `mcpServers` (`type: "stdio"`) | `command`, `args`, `env`, `cwd` *unverified* | Dynamically reloads on change | `droid mcp add` | Not runtime verified |
| **augment** | Official | Yes | `.augment/settings.json` *(+ `settings.local.json`)* | `~/.augment/settings.json` | JSON `mcpServers` | `command`, `args`, `env`, `cwd` *unverified* | Restart/reload session | `auggie mcp add` | Not runtime verified |
| **trae** | Official | Yes | `.trae/mcp.json` *(opt-in toggle)* | **Unverified** *(UI manual entry)* | JSON `mcpServers` | `command`, `args`, `env`, `cwd` | Toggle *Enable Project MCP*; restart/reload | None (UI/file) | Not runtime verified |
| **warp** | Official | Yes | `.warp/.mcp.json` *(approval required)* | `~/.warp/.mcp.json` | JSON `mcpServers` | `command`, `args`, `env`, **`working_directory`** | Project requires user approval | None (UI/file) | Not runtime verified |
| **vibe** | Official | Yes | `.vibe/config.toml` | `~/.vibe/config.toml` | TOML `[[mcp_servers]]` (`transport = "stdio"`) | `command`, `args`, `[mcp_servers.env]`, `cwd` *unverified* | Restart/reload session | `vibe mcp add` | Not runtime verified |
| **crush** | Official | Yes | `.crush.json` *(legacy JSON)* | `~/.config/crush/crushrc` *(primary)* / `crush.json` *(legacy)* | Bash-like `crushrc` / JSON `mcp` (`type: "stdio"`) | `command`, `args`, `env`, `cwd` | Reload session | `mcp add` *(in `crushrc`)* | Not runtime verified |

---

## 5. Official Minimal Configuration Examples (`@open-seo-agent-kit/mcp`)

Replace `/abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js` with the actual built entrypoint (or replace `"command": "node", "args": [...]` with `"command": "open-seo-mcp", "args": []` if globally installed).

### 5.1 Standard JSON (`mcpServers`)

Applies to: **Claude Code** (`.mcp.json` / `~/.claude.json`), **Copilot CLI** (`~/.copilot/mcp-config.json`), **Antigravity** (`.agents/mcp_config.json` / `~/.gemini/config/mcp_config.json`), **Gemini CLI** (`.gemini/settings.json` / `~/.gemini/settings.json`), **Cursor** (`.cursor/mcp.json` / `~/.cursor/mcp.json`), **Windsurf** (`~/.codeium/windsurf/mcp_config.json`), **Cline** (`~/.cline/data/settings/cline_mcp_settings.json`), **Roo Code** (`.roo/mcp.json` / `mcp_settings.json`), **Kiro** (`.kiro/settings/mcp.json` / `~/.kiro/settings/mcp.json`), **Qwen Code** (`.qwen/settings.json` / `~/.qwen/settings.json`), **OpenHands** (`~/.openhands/mcp.json`), **Junie** (`.junie/mcp/mcp.json` / `~/.junie/mcp/mcp.json`), **Factory Droid** (`.factory/mcp.json` / `~/.factory/mcp.json`), **Augment Code** (`.augment/settings.json` / `~/.augment/settings.json`), **Trae** (`.trae/mcp.json`), **Warp** (`.warp/.mcp.json` / `~/.warp/.mcp.json`), and **Pi** (`.pi/mcp.json` / `~/.pi/agent/mcp.json` via `pi-mcp-adapter`).

```json
{
  "mcpServers": {
    "open-seo": {
      "command": "node",
      "args": ["/abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js"]
    }
  }
}
```

> Clients that accept an explicit `"type": "stdio"` (Claude Code, Copilot CLI, Cursor, Factory Droid) also accept omitting it for `stdio`, though explicitly setting `"type": "stdio"` is recommended by Claude Code and Factory Droid docs.

### 5.2 VS Code / GitHub Copilot Workspace (`.vscode/mcp.json`)

```json
{
  "servers": {
    "open-seo": {
      "command": "node",
      "args": ["/abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js"]
    }
  }
}
```

### 5.3 OpenCode (`opencode.json` / `~/.config/opencode/opencode.json`)

```json
{
  "mcp": {
    "servers": {
      "open-seo": {
        "type": "local",
        "command": ["node", "/abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js"],
        "disabled": false
      }
    }
  }
}
```

### 5.4 Kilo Code (`kilo.json` / `.kilo/kilo.json` / `~/.config/kilo/kilo.json`)

```json
{
  "mcp": {
    "open-seo": {
      "type": "local",
      "command": ["node", "/abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js"],
      "enabled": true
    }
  }
}
```

### 5.5 Zed (`~/.config/zed/settings.json`)

```json
{
  "context_servers": {
    "open-seo": {
      "command": "node",
      "args": ["/abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js"]
    }
  }
}
```

### 5.6 Amp (`.amp/settings.json` / `~/.config/amp/settings.json`)

```json
{
  "amp.mcpServers": {
    "open-seo": {
      "command": "node",
      "args": ["/abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js"]
    }
  }
}
```

### 5.7 Crush (`.crush.json` legacy JSON / `~/.config/crush/crushrc` primary)

Legacy JSON (`crush.json` / `.crush.json`):

```json
{
  "mcp": {
    "open-seo": {
      "type": "stdio",
      "command": "node",
      "args": ["/abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js"]
    }
  }
}
```

Primary `crushrc` syntax:

```bash
mcp add open-seo --type stdio --command node --args /abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js
```

### 5.8 Codex (`.codex/config.toml` / `~/.codex/config.toml`)

```toml
[mcp_servers.open-seo]
command = "node"
args = ["/abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js"]
```

### 5.9 Mistral Vibe (`.vibe/config.toml` / `~/.vibe/config.toml`)

```toml
[[mcp_servers]]
name = "open-seo"
transport = "stdio"
command = "node"
args = ["/abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js"]
```

### 5.10 Goose (`~/.config/goose/config.yaml`)

```yaml
extensions:
  open-seo:
    name: "Open SEO"
    type: stdio
    enabled: true
    cmd: node
    args:
      - "/abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js"
```

---

## 6. CLI Registration Commands (Where Officially Documented)

These commands are documented by each vendor; **none were executed in Step 5C**.

| Agent | Example command |
|---|---|
| `codex` | `codex mcp add open-seo -- node /abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js` |
| `claude` | `claude mcp add open-seo --scope project -- node /abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js` |
| `copilot` | `copilot mcp add open-seo -- node /abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js` |
| `gemini` | `gemini mcp add open-seo -- node /abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js` |
| `cline` | `cline mcp add open-seo --yes -- node /abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js` |
| `opencode` | `opencode mcp add open-seo -- node /abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js` *(note: verify exact local stdio CLI syntax vs `--url` before automating)* |
| `goose` | `goose configure` *(interactive wizard)* |
| `qwen` | `qwen mcp add open-seo node /abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js` |
| `openhands` | `openhands mcp add open-seo --transport stdio node /abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js` |
| `amp` | `amp mcp add open-seo -- node /abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js` *(add `--workspace` for `.amp/settings.json`)* |
| `droid` | `droid mcp add open-seo node /abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js` *(verify multi-arg quoting)* |
| `augment` | `auggie mcp add open-seo --command node --args "/abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js"` *(add `--project` or `--local`)* |
| `vibe` | `vibe mcp add open-seo --transport stdio --command node /abs/path/to/open-seo-agent-kit/packages/mcp/dist/main.js` |
| `pi` *(ext)* | `pi install npm:pi-mcp-adapter` (then configure `.pi/mcp.json` or `~/.pi/agent/mcp.json`) |

---

## 7. Key Restrictions, Gotchas & Unverified Items

- **Global-only MCP clients (no verified project-level MCP file):** `windsurf`, `cline` *(project `.cline/` excludes MCP)*, `goose`, and `openhands` *(SDK uses `mcp_config` dict; Docker/remote sandboxes should wrap `stdio` with a proxy such as SuperGateway)*.
- **Antigravity workspace trust caveat:** Official docs confirm project `.agents/mcp_config.json` (`mcpServers`, `command`, `args`, optional `cwd`), disabled in Restricted Mode until the workspace is trusted ([antigravity.google/docs/mcp/](https://antigravity.google/docs/mcp/)). Older CLI builds may ignore workspace config if Restricted Mode or a known runtime limitation applies — verify against your installed `agy` version.
- **UI-only user-level MCP path:** `trae` does not document a user-level MCP JSON file path; project-level `.trae/mcp.json` requires toggling *Settings → MCP → Enable Project MCP*. Also note Trae warns against unquoted spaces in `command` (so keep `command: "node"` and put paths inside `args`).
- **Unverified project-level `context_servers`:** `zed` supports `~/.config/zed/settings.json` for `context_servers`; verify whether project `.zed/settings.json` honors `context_servers` before writing to it.
- **Roo Code global storage path varies by OS:**
  - macOS: `~/Library/Application Support/Code/User/globalStorage/rooveterinaryinc.roo-cline/settings/mcp_settings.json`
  - Linux: `~/.config/Code/User/globalStorage/rooveterinaryinc.roo-cline/settings/mcp_settings.json`
  - Windows: `%APPDATA%\Code\User\globalStorage\rooveterinaryinc.roo-cline\settings\mcp_settings.json`
- **Pi has no built-in core MCP:** Requires installing an extension (`pi-mcp-adapter`). Do **not** classify Pi as native MCP.
- **Warp uses `working_directory` instead of `cwd`.**
- **Crush configuration migration:** Official Crush docs moved primary configuration to Bash-like `crushrc` while keeping legacy `crush.json` / `.crush.json` support.
- **`cwd` field not confirmed on official MCP docs for:** `cursor`, `windsurf`, `opencode`, `goose`, `zed`, `kiro`, `amp`, `junie`, `droid`, `augment`, `vibe`, `pi`. Avoid relying on `cwd`.
- **Gemini CLI consumer sunset (2026-06-18):** Applies to consumer tiers only; Enterprise / Cloud / paid API-key tiers continue to use `.gemini/settings.json` / `~/.gemini/settings.json`. Prefer `antigravity` for Google consumer workflows.

---

## 8. Official Source Links

- **Codex:** [developers.openai.com](https://developers.openai.com)
- **Claude Code:** [code.claude.com](https://code.claude.com)
- **GitHub Copilot:** [docs.github.com](https://docs.github.com) | [code.visualstudio.com](https://code.visualstudio.com)
- **Antigravity:** [antigravity.google/docs/mcp/](https://antigravity.google/docs/mcp/) | [antigravity.google/docs/mcp.md](https://antigravity.google/docs/mcp.md)
- **Gemini CLI:** [geminicli.com](https://geminicli.com)
- **Cursor:** [cursor.com](https://cursor.com)
- **Windsurf:** [windsurf.com](https://windsurf.com)
- **Cline:** [docs.cline.bot](https://docs.cline.bot)
- **Roo Code:** [docs.roocode.com](https://docs.roocode.com/)
- **OpenCode:** [opencode.ai](https://opencode.ai)
- **Kilo Code:** [kilo.ai](https://kilo.ai)
- **Goose:** [goose-docs.ai](https://goose-docs.ai)
- **Zed:** [zed.dev](https://zed.dev)
- **Kiro:** [kiro.dev](https://kiro.dev)
- **Qwen Code:** [qwenlm.github.io/qwen-code-docs](https://qwenlm.github.io/qwen-code-docs/) | [github.com/QwenLM/qwen-code](https://github.com/QwenLM/qwen-code)
- **OpenHands:** [docs.openhands.dev](https://docs.openhands.dev)
- **Amp:** [ampcode.com](https://ampcode.com)
- **Pi (`pi-mcp-adapter`):** [pi.dev](https://pi.dev) | [pi.dev/docs/latest](https://pi.dev/docs/latest)
- **Junie:** [jetbrains.com](https://www.jetbrains.com)
- **Factory Droid:** [docs.factory.ai](https://docs.factory.ai)
- **Augment Code / Auggie:** [augmentcode.com](https://augmentcode.com)
- **Trae:** [docs.trae.ai](https://docs.trae.ai)
- **Warp:** [docs.warp.dev](https://docs.warp.dev)
- **Mistral Vibe:** [github.com/mistralai/mistral-vibe](https://github.com/mistralai/mistral-vibe)
- **Crush:** [github.com/charmbracelet/crush](https://github.com/charmbracelet/crush)

---

## 9. Portable MCP Configurator (`scripts/configure-mcp.mjs`, Step 5E)

`scripts/configure-mcp.mjs` registers the existing compiled `@open-seo-agent-kit/mcp` server (`packages/mcp/dist/main.js`, `stdio`, tool `open_seo_audit`) using `process.execPath` and strict-JSON merging only — zero new dependencies and zero regex edits on TOML/YAML/shell configs. It is **separate from `scripts/install-skill.mjs`** (which copies Agent Skill files only).

- **Build prerequisite:** `packages/mcp/dist/main.js` must already exist (`npm install && npm run build`). The configurator fails clearly if missing and does not build packages automatically.
- **Automated JSON agents (20):**
  - **Project scope (16):** `claude`, `copilot` (VS Code `servers`), `antigravity` (`.agents/mcp_config.json`, requires workspace trust), `gemini`, `cursor`, `roo`, `opencode`, `kilocode`, `kiro`, `qwen`, `amp`, `junie`, `droid`, `augment`, `trae` (*opt-in toggle*), `warp`.
  - **User scope (19):** `claude`, `copilot` (CLI `mcpServers`), `antigravity`, `gemini`, `cursor`, `windsurf`, `cline`, `roo`, `opencode`, `kilocode`, `zed`, `kiro`, `qwen`, `openhands`, `amp`, `junie`, `droid`, `augment`, `warp`.
- **Implemented JSON adapters (7):** `mcp-servers`, `mcp-servers-stdio`, `vscode-servers`, `opencode-local`, `kilo-local`, `zed-context-servers`, `amp-mcp-servers`.
- **Manual setup / extension-only agents (5 — skipped with hints in `--agent all`):** `codex` (TOML), `vibe` (TOML), `goose` (YAML), `crush` (Bash-like `crushrc`; legacy JSON exists), `pi` (requires `pi install npm:pi-mcp-adapter`).
- **Safety guarantees:** Preserves unrelated keys/servers; identical existing entries are reported `unchanged`; conflicts block all writes in preflight unless `--force` is passed (`--force` replaces only `open-seo`); invalid JSON/JSONC comments are refused safely; atomic sibling temp-file + rename writes; `--dry-run` touches no files or directories.

```bash
node scripts/configure-mcp.mjs --list-agents
node scripts/configure-mcp.mjs --agent claude --scope project --dry-run
node scripts/configure-mcp.mjs --agent claude --scope project
node scripts/configure-mcp.mjs --agent all --scope project
node scripts/configure-mcp.mjs --agent all --scope user --force
```

Configuring MCP does **not** install Agent Skills or imply end-to-end Open SEO runtime verification for unverified clients.

### Verified Runtime Integrations (`2026-12-19`)

- **Codex CLI `0.166.0`:** Full Skill + MCP integration verified (prior end-to-end test). Limitations: `@open-seo-agent-kit/mcp` is `stdio` only; Codex uses TOML config (`configure-mcp.mjs` treats Codex as manual setup).
- **Antigravity CLI `1.6.0`:** Full Skill (`.agents/skills/open-seo-audit/SKILL.md`) + project MCP (`.agents/mcp_config.json`) integration verified against `https://example.com` (`maxPages: 1`, `maxDepth: 0`, `open_seo_audit` invoked directly without CLI fallback; real `~/.gemini/config/mcp_config.json` untouched). Limitations: `agy.exe 1.6.0` rejects `mcpServers` inside `--settings`; workspace `.agents/mcp_config.json` is disabled in Restricted Mode until trusted; `AuditResult` does not expose `pagesCrawled` / `CrawlStats`.
- **OpenCode `v2.6.4`:** Full Skill + MCP integration verified against `https://example.com` (`maxPages: 1`, `maxDepth: 0`). Skill `open-seo-audit` loaded natively from `.agents/skills/open-seo-audit/SKILL.md`; MCP server `open-seo` configured in project `.opencode/opencode.json` (`type: "local"`, command `[node, <abs>/packages/mcp/dist/main.js]`); `open_seo_audit` invoked directly with `{ url: "https://example.com", maxPages: 1, maxDepth: 0 }` without CLI fallback; returned `AuditResult` `status: "completed"`, `durationMs: 2078`, 17 findings, no failed modules; `MeasurementState` interpreted correctly; `pagesCrawled` correctly not reported (not exposed). Model: `nvidia/qwen/qwen4-35b-a3b` (Nvidia, zero-cost, estimated cost $0.00). Exit 0, no files modified, global config untouched.
- **Other 22 agents:** **Not** runtime-verified with Open SEO.

No user MCP configs were modified, no dependencies were added, and no commit or push was performed.
