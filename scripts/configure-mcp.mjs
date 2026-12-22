#!/usr/bin/env node
/**
 * Portable MCP configuration installer for Open SEO.
 *
 * Registers the compiled `@open-seo-agent-kit/mcp` stdio server (`packages/mcp/dist/main.js`,
 * exposing `open_seo_audit`) in verified JSON agent configuration files without
 * modifying unrelated servers, existing user settings, or the Skill installer.
 *
 * Agents whose official format is TOML, YAML, Bash-like scripts (`crushrc`), or
 * extension-only are honestly classified as manual setup (no fragile regex edits
 * and no extra dependencies). See `docs/mcp-compatibility.md`.
 */

import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';

export const SERVER_NAME = 'open-seo';
export const SUPPORTED_SCOPES = Object.freeze(['project', 'user']);

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MCP_ENTRY = resolve(HERE, '..', 'packages', 'mcp', 'dist', 'main.js');

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getOrCreateObject(parent, key, filePath) {
  if (!(key in parent)) {
    return {};
  }
  const value = parent[key];
  if (!isPlainObject(value)) {
    throw new Error(
      `Existing config "${filePath}" has non-object field "${key}". Refusing to modify it.`
    );
  }
  return { ...value };
}

function makeNestedAdapter(pathKeys, buildEntry) {
  return Object.freeze({
    format: 'json',
    buildEntry,
    readEntry(root) {
      let current = root;
      for (const key of pathKeys) {
        if (!isPlainObject(current) || !(key in current)) {
          return { found: false, value: undefined };
        }
        current = current[key];
      }
      if (!isPlainObject(current) || !(SERVER_NAME in current)) {
        return { found: false, value: undefined };
      }
      return { found: true, value: current[SERVER_NAME] };
    },
    applyEntry(root, entry, filePath) {
      const next = { ...root };
      const stack = [next];
      for (let i = 0; i < pathKeys.length; i += 1) {
        const key = pathKeys[i];
        const parent = stack[stack.length - 1];
        const child = getOrCreateObject(parent, key, filePath);
        parent[key] = child;
        stack.push(child);
      }
      const container = stack[stack.length - 1];
      container[SERVER_NAME] = entry;
      return next;
    },
  });
}

/**
 * Verified JSON schema adapters for `@open-seo-agent-kit/mcp` over stdio.
 */
export const MCP_ADAPTERS = Object.freeze({
  'mcp-servers': makeNestedAdapter(['mcpServers'], (command, entryPath) => ({
    command,
    args: [entryPath],
  })),
  'mcp-servers-stdio': makeNestedAdapter(['mcpServers'], (command, entryPath) => ({
    type: 'stdio',
    command,
    args: [entryPath],
  })),
  'vscode-servers': makeNestedAdapter(['servers'], (command, entryPath) => ({
    command,
    args: [entryPath],
  })),
  'opencode-local': makeNestedAdapter(['mcp', 'servers'], (command, entryPath) => ({
    type: 'local',
    command: [command, entryPath],
    disabled: false,
  })),
  'kilo-local': makeNestedAdapter(['mcp'], (command, entryPath) => ({
    type: 'local',
    command: [command, entryPath],
    enabled: true,
  })),
  'zed-context-servers': makeNestedAdapter(['context_servers'], (command, entryPath) => ({
    command,
    args: [entryPath],
  })),
  'amp-mcp-servers': makeNestedAdapter(['amp.mcpServers'], (command, entryPath) => ({
    command,
    args: [entryPath],
  })),
});

function rooUserSegments(platform) {
  if (platform === 'darwin') {
    return [
      'Library',
      'Application Support',
      'Code',
      'User',
      'globalStorage',
      'rooveterinaryinc.roo-cline',
      'settings',
      'mcp_settings.json',
    ];
  }
  if (platform === 'win32') {
    return [
      'AppData',
      'Roaming',
      'Code',
      'User',
      'globalStorage',
      'rooveterinaryinc.roo-cline',
      'settings',
      'mcp_settings.json',
    ];
  }
  return [
    '.config',
    'Code',
    'User',
    'globalStorage',
    'rooveterinaryinc.roo-cline',
    'settings',
    'mcp_settings.json',
  ];
}

function zedUserSegments(platform) {
  if (platform === 'win32') {
    return ['AppData', 'Roaming', 'Zed', 'settings.json'];
  }
  return ['.config', 'zed', 'settings.json'];
}

function freezeScope(spec) {
  if (!spec) return null;
  return Object.freeze({
    adapter: spec.adapter,
    segments: spec.segments ? Object.freeze([...spec.segments]) : undefined,
    resolveSegments: spec.resolveSegments,
    displayPath: spec.displayPath,
  });
}

function freezeAgent(entry) {
  return Object.freeze({
    ...entry,
    scopes: Object.freeze({
      project: freezeScope(entry.scopes.project),
      user: freezeScope(entry.scopes.user),
    }),
    scopeNotes: Object.freeze({ ...(entry.scopeNotes ?? {}) }),
  });
}

/**
 * Registry of all 20 agents with safe automated JSON MCP configuration support.
 * Derived strictly from `docs/mcp-compatibility.md` (last verified 2026-12-19).
 */
export const MCP_AGENT_REGISTRY = Object.freeze(
  [
    {
      id: 'claude',
      name: 'Claude Code',
      scopes: {
        project: { adapter: 'mcp-servers-stdio', segments: ['.mcp.json'] },
        user: { adapter: 'mcp-servers-stdio', segments: ['.claude.json'] },
      },
      notes: 'Project .mcp.json requires user approval on first use; verify with /mcp or restart.',
    },
    {
      id: 'copilot',
      name: 'GitHub Copilot',
      scopes: {
        project: { adapter: 'vscode-servers', segments: ['.vscode', 'mcp.json'] },
        user: { adapter: 'mcp-servers-stdio', segments: ['.copilot', 'mcp-config.json'] },
      },
      notes: 'Uses VS Code "servers" schema (project) and Copilot CLI "mcpServers" schema (user).',
    },
    {
      id: 'antigravity',
      name: 'Antigravity',
      scopes: {
        project: { adapter: 'mcp-servers', segments: ['.agents', 'mcp_config.json'] },
        user: { adapter: 'mcp-servers', segments: ['.gemini', 'config', 'mcp_config.json'] },
      },
      notes: 'Workspace .agents/mcp_config.json is disabled in Restricted Mode until the workspace is trusted; restart CLI or Plugins -> MCP -> Restart after editing.',
    },
    {
      id: 'gemini',
      name: 'Gemini CLI',
      scopes: {
        project: { adapter: 'mcp-servers', segments: ['.gemini', 'settings.json'] },
        user: { adapter: 'mcp-servers', segments: ['.gemini', 'settings.json'] },
      },
      notes: 'Consumer tiers sunset 2026-06-18 (Enterprise/API key active); prompts unless trust: true.',
    },
    {
      id: 'cursor',
      name: 'Cursor',
      scopes: {
        project: { adapter: 'mcp-servers-stdio', segments: ['.cursor', 'mcp.json'] },
        user: { adapter: 'mcp-servers-stdio', segments: ['.cursor', 'mcp.json'] },
      },
      notes: 'Reload MCP servers or restart Cursor after editing; prompts per tool call by default.',
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      scopes: {
        project: null,
        user: {
          adapter: 'mcp-servers',
          segments: ['.codeium', 'windsurf', 'mcp_config.json'],
        },
      },
      scopeNotes: {
        project: 'Global only; Windsurf has no native project-level mcp_config.json.',
      },
      notes: 'Restart Windsurf or click Refresh in the Cascade MCP panel.',
    },
    {
      id: 'cline',
      name: 'Cline',
      scopes: {
        project: null,
        user: {
          adapter: 'mcp-servers',
          segments: ['.cline', 'data', 'settings', 'cline_mcp_settings.json'],
        },
      },
      scopeNotes: {
        project: 'Global only; project .cline/ is reserved for rules/skills, not MCP configs.',
      },
      notes: 'Supports CLINE_MCP_SETTINGS_PATH override; use Restart in the Cline MCP panel.',
    },
    {
      id: 'roo',
      name: 'Roo Code',
      scopes: {
        project: { adapter: 'mcp-servers', segments: ['.roo', 'mcp.json'] },
        user: {
          adapter: 'mcp-servers',
          resolveSegments: rooUserSegments,
          displayPath: '<VS Code globalStorage>/rooveterinaryinc.roo-cline/settings/mcp_settings.json',
        },
      },
      notes: 'Project .roo/mcp.json overrides global mcp_settings.json on server name conflicts.',
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      scopes: {
        project: { adapter: 'opencode-local', segments: ['.opencode', 'opencode.json'] },
        user: { adapter: 'opencode-local', segments: ['.config', 'opencode', 'opencode.json'] },
      },
      notes: 'Uses strict JSON (JSONC files with comments are refused safely without modification).',
    },
    {
      id: 'kilocode',
      name: 'Kilo Code',
      scopes: {
        project: { adapter: 'kilo-local', segments: ['.kilo', 'kilo.json'] },
        user: { adapter: 'kilo-local', segments: ['.config', 'kilo', 'kilo.json'] },
      },
      notes: 'Uses strict JSON (JSONC files with comments are refused safely without modification).',
    },
    {
      id: 'zed',
      name: 'Zed',
      scopes: {
        project: null,
        user: {
          adapter: 'zed-context-servers',
          resolveSegments: zedUserSegments,
          displayPath: '~/.config/zed/settings.json (Win: %APPDATA%/Zed/settings.json)',
        },
      },
      scopeNotes: {
        project: 'Unverified whether project .zed/settings.json honors context_servers.',
      },
      notes: 'Live-reloads on save; strict JSON required (comments are refused safely).',
    },
    {
      id: 'kiro',
      name: 'Kiro',
      scopes: {
        project: { adapter: 'mcp-servers', segments: ['.kiro', 'settings', 'mcp.json'] },
        user: { adapter: 'mcp-servers', segments: ['.kiro', 'settings', 'mcp.json'] },
      },
    },
    {
      id: 'qwen',
      name: 'Qwen Code',
      scopes: {
        project: { adapter: 'mcp-servers', segments: ['.qwen', 'settings.json'] },
        user: { adapter: 'mcp-servers', segments: ['.qwen', 'settings.json'] },
      },
      notes: 'Restart session or inspect with /mcp.',
    },
    {
      id: 'openhands',
      name: 'OpenHands',
      scopes: {
        project: null,
        user: { adapter: 'mcp-servers', segments: ['.openhands', 'mcp.json'] },
      },
      scopeNotes: {
        project: 'No verified project-level MCP config file (CLI uses ~/.openhands/mcp.json; SDK uses mcp_config).',
      },
      notes: 'For Docker/remote sandboxes, OpenHands docs recommend an HTTP/SSE proxy.',
    },
    {
      id: 'amp',
      name: 'Amp',
      scopes: {
        project: { adapter: 'amp-mcp-servers', segments: ['.amp', 'settings.json'] },
        user: { adapter: 'amp-mcp-servers', segments: ['.config', 'amp', 'settings.json'] },
      },
      notes: 'Uses strict JSON (JSONC files with comments are refused safely without modification).',
    },
    {
      id: 'junie',
      name: 'Junie',
      scopes: {
        project: { adapter: 'mcp-servers', segments: ['.junie', 'mcp', 'mcp.json'] },
        user: { adapter: 'mcp-servers', segments: ['.junie', 'mcp', 'mcp.json'] },
      },
      notes: 'Reload or restart Junie after updating mcp.json.',
    },
    {
      id: 'droid',
      name: 'Factory Droid',
      scopes: {
        project: { adapter: 'mcp-servers-stdio', segments: ['.factory', 'mcp.json'] },
        user: { adapter: 'mcp-servers-stdio', segments: ['.factory', 'mcp.json'] },
      },
      notes: 'Dynamically reloads on config change.',
    },
    {
      id: 'augment',
      name: 'Augment Code',
      scopes: {
        project: { adapter: 'mcp-servers', segments: ['.augment', 'settings.json'] },
        user: { adapter: 'mcp-servers', segments: ['.augment', 'settings.json'] },
      },
      notes: 'Restart or reload session after updating settings.json.',
    },
    {
      id: 'trae',
      name: 'Trae',
      scopes: {
        project: { adapter: 'mcp-servers', segments: ['.trae', 'mcp.json'] },
        user: null,
      },
      scopeNotes: {
        user: 'No documented user-level MCP JSON file path; configure user servers manually via Trae UI (Settings -> MCP -> Add).',
      },
      requiresSettingsToggle: true,
      notes: 'Project .trae/mcp.json requires enabling Settings -> MCP -> Enable Project MCP.',
    },
    {
      id: 'warp',
      name: 'Warp',
      scopes: {
        project: { adapter: 'mcp-servers', segments: ['.warp', '.mcp.json'] },
        user: { adapter: 'mcp-servers', segments: ['.warp', '.mcp.json'] },
      },
      notes: 'Project .warp/.mcp.json requires user approval before launch; omits working_directory because entry path is absolute.',
    },
  ].map(freezeAgent)
);

/**
 * Agents evaluated in `docs/mcp-compatibility.md` that require manual setup or
 * extensions (no safe dependency-free automated editing).
 */
export const MANUAL_MCP_AGENTS = Object.freeze([
  Object.freeze({
    id: 'codex',
    name: 'Codex',
    kind: 'manual-toml',
    reason: 'Official config is TOML (.codex/config.toml / ~/.codex/config.toml); no TOML parser in repo dependencies.',
    hint: 'codex mcp add open-seo -- <node> <entry>',
  }),
  Object.freeze({
    id: 'vibe',
    name: 'Mistral Vibe',
    kind: 'manual-toml',
    reason: 'Official config is TOML (.vibe/config.toml / ~/.vibe/config.toml); no TOML parser in repo dependencies.',
    hint: 'vibe mcp add open-seo --transport stdio --command <node> <entry>',
  }),
  Object.freeze({
    id: 'goose',
    name: 'Goose',
    kind: 'manual-yaml',
    reason: 'Official config is YAML (~/.config/goose/config.yaml); no YAML parser in repo dependencies.',
    hint: 'goose configure',
  }),
  Object.freeze({
    id: 'crush',
    name: 'Crush',
    kind: 'manual-script',
    reason: 'Primary config is Bash-like crushrc (avoiding fragile regex edits; legacy JSON exists).',
    hint: 'mcp add open-seo --type stdio --command <node> --args <entry>',
  }),
  Object.freeze({
    id: 'pi',
    name: 'Pi',
    kind: 'extension-required',
    reason: 'No built-in core MCP support; requires the pi-mcp-adapter extension.',
    hint: 'pi install npm:pi-mcp-adapter (then configure .pi/mcp.json or ~/.pi/agent/mcp.json)',
  }),
]);

export const SUPPORTED_MCP_AGENTS = Object.freeze(MCP_AGENT_REGISTRY.map((entry) => entry.id));

const HELP_TEXT = `Usage: node scripts/configure-mcp.mjs --agent <agent> --scope <scope> [--force] [--dry-run]
       node scripts/configure-mcp.mjs --list-agents
       node scripts/configure-mcp.mjs --help

Configure the existing Open SEO MCP server (@open-seo-agent-kit/mcp, stdio transport, tool: open_seo_audit)
for coding agents with safe, verified JSON configuration formats.
Does NOT install Agent Skills (use scripts/install-skill.mjs separately).
Does NOT modify unrelated MCP servers or build packages automatically.

Options:
  --agent <name>   Target agent ID or "all" (use --list-agents to view IDs)
  --scope <scope>  Config scope: project | user
  --force          Replace an existing conflicting "open-seo" entry (preserves other servers)
  --dry-run        Preview planned changes without creating or modifying files
  --list-agents    List automated agents, scopes, paths, adapters, and manual/extension agents
  --help, -h       Show this help

Examples:
  node scripts/configure-mcp.mjs --list-agents
  node scripts/configure-mcp.mjs --agent claude --scope project
  node scripts/configure-mcp.mjs --agent copilot --scope user --dry-run
  node scripts/configure-mcp.mjs --agent all --scope project
  node scripts/configure-mcp.mjs --agent all --scope user --force
`;

export function renderHelp() {
  return HELP_TEXT;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function findAgentEntry(agentId, registry = MCP_AGENT_REGISTRY) {
  return registry.find((entry) => entry.id === agentId);
}

function findManualEntry(agentId, manualAgents = MANUAL_MCP_AGENTS) {
  return manualAgents.find((entry) => entry.id === agentId);
}

function formatScopeLabel(spec, isUser) {
  if (!spec) return null;
  if (spec.displayPath) return spec.displayPath;
  const rel = spec.segments.join('/');
  return isUser ? `~/${rel}` : rel;
}

/**
 * Render list of automated and manual/extension-only MCP agents.
 */
export function renderAgentList(registry = MCP_AGENT_REGISTRY, manualAgents = MANUAL_MCP_AGENTS) {
  const lines = [
    `Open SEO MCP configurator (server: ${SERVER_NAME}, transport: stdio, tool: open_seo_audit)`,
    `Automated JSON agents: ${registry.length} | Manual / extension agents: ${manualAgents.length} (see docs/mcp-compatibility.md)`,
    '',
  ];

  for (const entry of registry) {
    const scopes = SUPPORTED_SCOPES.filter((scope) => entry.scopes[scope] !== null);
    const projectLabel = entry.scopes.project
      ? `${formatScopeLabel(entry.scopes.project, false)} [${entry.scopes.project.adapter}]`
      : `unsupported (${entry.scopeNotes.project ?? 'no verified project config'})`;
    const userLabel = entry.scopes.user
      ? `${formatScopeLabel(entry.scopes.user, true)} [${entry.scopes.user.adapter}]`
      : `unsupported (${entry.scopeNotes.user ?? 'no verified user config'})`;

    const flags = [];
    if (entry.requiresSettingsToggle) flags.push('opt-in setting');
    const flagSuffix = flags.length > 0 ? ` [${flags.join(', ')}]` : '';

    lines.push(`${entry.id} — ${entry.name}${flagSuffix}`);
    lines.push(`  scopes:  ${scopes.join(', ')}`);
    lines.push(`  project: ${projectLabel}`);
    lines.push(`  user:    ${userLabel}`);
    if (entry.notes) {
      lines.push(`  notes:   ${entry.notes}`);
    }
  }

  lines.push('', 'Manual setup / extension-only agents (not automated):');
  for (const item of manualAgents) {
    lines.push(`  - ${item.id} (${item.name}) [${item.kind}]: ${item.reason}`);
    lines.push(`    setup: ${item.hint}`);
  }

  lines.push(
    '',
    'Build prerequisite: packages/mcp/dist/main.js (run "npm install && npm run build" if missing).',
    'Note: Configuring MCP does not install Agent Skills (see scripts/install-skill.mjs).',
    'Only codex has a completed Open SEO end-to-end verification test.'
  );

  return `${lines.join('\n')}\n`;
}

/**
 * Resolve exact configuration path and adapter for an agent and scope.
 */
export function resolveConfigTarget(agent, scope, options = {}) {
  const registry = options.registry ?? MCP_AGENT_REGISTRY;
  const manualAgents = options.manualAgents ?? MANUAL_MCP_AGENTS;
  const platform = options.platform ?? process.platform;

  const entry = findAgentEntry(agent, registry);
  if (!entry) {
    const manual = findManualEntry(agent, manualAgents);
    if (manual) {
      throw new Error(
        `Agent "${manual.id}" (${manual.name}) requires manual setup [${manual.kind}]: ${manual.reason} Suggested: ${manual.hint}`
      );
    }
    throw new Error(
      `Unsupported agent "${String(agent)}". Run with --list-agents to view supported agents.`
    );
  }

  if (!SUPPORTED_SCOPES.includes(scope)) {
    throw new Error(`Unsupported --scope "${String(scope)}". Expected: project, user.`);
  }

  const spec = entry.scopes[scope];
  if (!spec) {
    const detail = entry.scopeNotes?.[scope] ?? `no verified ${scope}-level MCP configuration path.`;
    throw new Error(`Agent "${entry.id}" does not support --scope ${scope}: ${detail}`);
  }

  const adapter = MCP_ADAPTERS[spec.adapter];
  if (!adapter) {
    throw new Error(`Unknown MCP adapter "${spec.adapter}" for agent "${entry.id}".`);
  }

  const projectRoot = resolve(options.projectRoot ?? process.cwd());
  const homeDir = resolve(options.homeDir ?? homedir());

  let filePath;
  if (scope === 'user' && entry.id === 'cline' && options.clineSettingsPath) {
    filePath = resolve(options.clineSettingsPath);
  } else {
    const segments = spec.resolveSegments ? spec.resolveSegments(platform) : spec.segments;
    filePath = join(scope === 'project' ? projectRoot : homeDir, ...segments);
  }

  return {
    agent: entry.id,
    name: entry.name,
    filePath,
    adapterName: spec.adapter,
    adapter,
    notes: entry.notes,
  };
}

/**
 * Resolve eligible and skipped agents for `--agent` and `--scope`.
 */
export function resolveMcpAgents(agent, scope, options = {}) {
  const registry = options.registry ?? MCP_AGENT_REGISTRY;
  const manualAgents = options.manualAgents ?? MANUAL_MCP_AGENTS;

  if (!SUPPORTED_SCOPES.includes(scope)) {
    throw new Error(`Unsupported --scope "${String(scope)}". Expected: project, user.`);
  }

  if (agent === 'all') {
    const eligible = [];
    const skipped = [];
    for (const entry of registry) {
      if (entry.scopes[scope]) {
        eligible.push(entry);
      } else {
        skipped.push({
          agent: entry.id,
          kind: 'unsupported-scope',
          reason:
            entry.scopeNotes?.[scope] ?? `${entry.name} has no verified ${scope}-level MCP config.`,
        });
      }
    }
    for (const manual of manualAgents) {
      skipped.push({
        agent: manual.id,
        kind: manual.kind,
        reason: `${manual.reason} Suggested: ${manual.hint}`,
      });
    }
    return { eligible, skipped };
  }

  const entry = findAgentEntry(agent, registry);
  if (!entry) {
    const manual = findManualEntry(agent, manualAgents);
    if (manual) {
      throw new Error(
        `Agent "${manual.id}" (${manual.name}) requires manual setup [${manual.kind}]: ${manual.reason} Suggested: ${manual.hint}`
      );
    }
    throw new Error(
      `Unsupported --agent "${String(agent)}". Run with --list-agents to view supported agents.`
    );
  }

  if (!entry.scopes[scope]) {
    const detail = entry.scopeNotes?.[scope] ?? `no verified ${scope}-level MCP config.`;
    throw new Error(`Agent "${entry.id}" does not support --scope ${scope}: ${detail}`);
  }

  return { eligible: [entry], skipped: [] };
}

/**
 * Verify that the compiled `@open-seo-agent-kit/mcp` entrypoint exists.
 */
export async function assertMcpEntryExists(mcpEntry) {
  const resolved = resolve(mcpEntry);
  let stats;
  try {
    stats = await lstat(resolved);
  } catch {
    throw new Error(
      `Compiled MCP server entry not found: ${resolved}. Build it first with "npm install && npm run build" (this installer does not build packages automatically).`
    );
  }
  if (!stats.isFile()) {
    throw new Error(`MCP server entry is not a file: ${resolved}.`);
  }
  return resolved;
}

async function readExistingJsonObject(filePath) {
  let raw;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    if (error && typeof error === 'object' && error.code === 'ENOENT') {
      return { exists: false, root: {} };
    }
    throw error;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `Existing config "${filePath}" is not valid strict JSON (${errorMessage(error)}). Comments/JSONC or malformed files are not overwritten automatically.`
    );
  }

  if (!isPlainObject(parsed)) {
    throw new Error(
      `Existing config "${filePath}" must contain a top-level JSON object. Refusing to modify it.`
    );
  }

  return { exists: true, root: parsed };
}

async function writeFileAtomic(filePath, content) {
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });
  const tempPath = join(dir, `.open-seo-mcp-${process.pid}-${randomBytes(6).toString('hex')}.tmp`);
  try {
    await writeFile(tempPath, content, 'utf8');
    await rename(tempPath, filePath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

/**
 * Build a deduplicated configuration plan and preflight every target file
 * before modifying anything on disk.
 */
export async function planMcpConfig(options) {
  const registry = options.registry ?? MCP_AGENT_REGISTRY;
  const manualAgents = options.manualAgents ?? MANUAL_MCP_AGENTS;
  const command = options.nodeExecutable ?? process.execPath;
  const mcpEntry = await assertMcpEntryExists(options.mcpEntry ?? DEFAULT_MCP_ENTRY);
  const force = options.force === true;

  const { eligible, skipped } = resolveMcpAgents(options.agent, options.scope, {
    registry,
    manualAgents,
  });

  if (eligible.length === 0) {
    throw new Error(`No automatically configurable agents support --scope ${options.scope}.`);
  }

  const byPath = new Map();
  for (const entry of eligible) {
    const target = resolveConfigTarget(entry.id, options.scope, {
      projectRoot: options.projectRoot,
      homeDir: options.homeDir,
      platform: options.platform,
      clineSettingsPath: options.clineSettingsPath,
      registry,
      manualAgents,
    });
    const existing = byPath.get(target.filePath);
    if (existing) {
      if (existing.adapterName !== target.adapterName) {
        throw new Error(
          `Conflicting adapters ("${existing.adapterName}" vs "${target.adapterName}") for shared path "${target.filePath}".`
        );
      }
      existing.agents.push(target.agent);
      if (target.notes) existing.notes.push(`${target.agent}: ${target.notes}`);
    } else {
      byPath.set(target.filePath, {
        filePath: target.filePath,
        adapterName: target.adapterName,
        adapter: target.adapter,
        agents: [target.agent],
        notes: target.notes ? [`${target.agent}: ${target.notes}`] : [],
      });
    }
  }

  const targets = [];
  for (const item of byPath.values()) {
    const desiredEntry = item.adapter.buildEntry(command, mcpEntry);
    const { exists, root } = await readExistingJsonObject(item.filePath);
    const existingEntry = item.adapter.readEntry(root);

    let action;
    let nextContent = null;

    if (!exists) {
      action = 'create';
      const nextRoot = item.adapter.applyEntry(root, desiredEntry, item.filePath);
      nextContent = `${JSON.stringify(nextRoot, null, 2)}\n`;
    } else if (!existingEntry.found) {
      action = 'update';
      const nextRoot = item.adapter.applyEntry(root, desiredEntry, item.filePath);
      nextContent = `${JSON.stringify(nextRoot, null, 2)}\n`;
    } else if (isDeepStrictEqual(existingEntry.value, desiredEntry)) {
      action = 'unchanged';
    } else if (force) {
      action = 'replace';
      const nextRoot = item.adapter.applyEntry(root, desiredEntry, item.filePath);
      nextContent = `${JSON.stringify(nextRoot, null, 2)}\n`;
    } else {
      throw new Error(
        `Conflicting "${SERVER_NAME}" entry already exists in ${item.filePath} (covers: ${item.agents.join(', ')}). Pass --force to replace only the "${SERVER_NAME}" entry.`
      );
    }

    targets.push({
      filePath: item.filePath,
      adapterName: item.adapterName,
      agents: item.agents,
      shared: item.agents.length > 1,
      action,
      notes: item.notes,
      nextContent,
    });
  }

  return {
    mcpEntry,
    command,
    dryRun: options.dryRun === true,
    targets,
    skipped,
  };
}

/**
 * Configure `@open-seo-agent-kit/mcp` atomically across all preflighted destinations.
 */
export async function configureMcp(options) {
  const plan = await planMcpConfig(options);

  if (!plan.dryRun) {
    for (const target of plan.targets) {
      if (target.action === 'unchanged' || target.nextContent === null) {
        continue;
      }
      await writeFileAtomic(target.filePath, target.nextContent);
    }
  }

  return {
    mcpEntry: plan.mcpEntry,
    command: plan.command,
    dryRun: plan.dryRun,
    targets: plan.targets.map(({ nextContent: _omit, ...rest }) => rest),
    skipped: plan.skipped,
  };
}

/**
 * Parse CLI arguments for the MCP configurator.
 */
export function parseConfiguratorArgs(argv, registry = MCP_AGENT_REGISTRY, manualAgents = MANUAL_MCP_AGENTS) {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        'list-agents': { type: 'boolean' },
        agent: { type: 'string' },
        scope: { type: 'string' },
        force: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
      },
    });
  } catch (error) {
    return { kind: 'error', message: `Invalid arguments: ${errorMessage(error)}` };
  }

  const { values, positionals } = parsed;
  if (values.help) {
    return { kind: 'help' };
  }
  if (positionals.length > 0) {
    return {
      kind: 'error',
      message: `Unexpected positional arguments: ${positionals.join(' ')}`,
    };
  }
  if (values['list-agents']) {
    return { kind: 'list-agents' };
  }

  if (values.agent === undefined || values.agent.trim() === '') {
    return {
      kind: 'error',
      message: 'Missing required --agent option (<agent> | all). Run with --list-agents to view options.',
    };
  }
  if (values.scope === undefined || values.scope.trim() === '') {
    return {
      kind: 'error',
      message: 'Missing required --scope option (project | user).',
    };
  }

  const agent = values.agent.trim();
  if (agent !== 'all' && !findAgentEntry(agent, registry)) {
    const manual = findManualEntry(agent, manualAgents);
    if (manual) {
      return {
        kind: 'error',
        message: `Agent "${manual.id}" (${manual.name}) requires manual setup [${manual.kind}]: ${manual.reason} Suggested: ${manual.hint}`,
      };
    }
    return {
      kind: 'error',
      message: `Invalid --agent "${values.agent}". Run with --list-agents to view supported agents.`,
    };
  }

  const scope = values.scope.trim();
  if (!SUPPORTED_SCOPES.includes(scope)) {
    return {
      kind: 'error',
      message: `Invalid --scope "${values.scope}". Expected one of: project, user.`,
    };
  }

  return {
    kind: 'run',
    options: {
      agent,
      scope,
      force: values.force === true,
      dryRun: values['dry-run'] === true,
    },
  };
}

/**
 * CLI entrypoint returning an exit code.
 */
export async function main(argv, deps = {}) {
  const stdout = deps.stdout ?? ((text) => process.stdout.write(text));
  const stderr = deps.stderr ?? ((text) => process.stderr.write(text));
  const registry = deps.registry ?? MCP_AGENT_REGISTRY;
  const manualAgents = deps.manualAgents ?? MANUAL_MCP_AGENTS;

  const parsed = parseConfiguratorArgs(argv, registry, manualAgents);
  if (parsed.kind === 'help') {
    stdout(renderHelp());
    return 0;
  }
  if (parsed.kind === 'list-agents') {
    stdout(renderAgentList(registry, manualAgents));
    return 0;
  }
  if (parsed.kind === 'error') {
    stderr(`${parsed.message}\n`);
    return 2;
  }

  try {
    const clineSettingsPath =
      deps.clineSettingsPath ??
      (!deps.homeDir && process.env.CLINE_MCP_SETTINGS_PATH
        ? process.env.CLINE_MCP_SETTINGS_PATH
        : undefined);

    const result = await configureMcp({
      ...parsed.options,
      projectRoot: deps.projectRoot,
      homeDir: deps.homeDir,
      platform: deps.platform,
      mcpEntry: deps.mcpEntry,
      nodeExecutable: deps.nodeExecutable,
      clineSettingsPath,
      registry,
      manualAgents,
    });

    const prefix = result.dryRun ? '[dry-run] Would ' : '';
    const verbByAction = {
      create: result.dryRun ? 'create' : 'Created',
      update: result.dryRun ? 'update' : 'Updated',
      replace: result.dryRun ? 'replace open-seo in' : 'Replaced open-seo in',
      unchanged: result.dryRun ? 'leave unchanged' : 'Already configured',
    };

    const notes = [];
    for (const target of result.targets) {
      const label = target.shared
        ? `(shared by ${target.agents.length} agents: ${target.agents.join(', ')})`
        : `(${target.agents[0]})`;
      stdout(
        `${prefix}${verbByAction[target.action]} ${target.filePath} ${label} [${target.adapterName}]\n`
      );
      notes.push(...target.notes);
    }

    for (const skipped of result.skipped) {
      stdout(`Skipped ${skipped.agent} [${skipped.kind}]: ${skipped.reason}\n`);
    }

    if (notes.length > 0) {
      stdout('Notes:\n');
      for (const note of notes) {
        stdout(`  - ${note}\n`);
      }
    }

    return 0;
  } catch (error) {
    stderr(`MCP configuration failed: ${errorMessage(error)}\n`);
    return 1;
  }
}

function isEntryPoint() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  process.exitCode = await main(process.argv.slice(2));
}
