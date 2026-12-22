#!/usr/bin/env node
/**
 * Portable Agent Skill installer for Open SEO.
 *
 * Copies the canonical skill directory (`skills/open-seo-audit/`) into verified
 * agent-specific project or user skill directories without modifying the
 * canonical source or configuring MCP/CLI runtimes.
 *
 * Destinations are derived from `docs/agent-compatibility.md` (last verified
 * 2026-12-19). Shared destinations (such as `.agents/skills/`) are deduplicated
 * so the canonical skill is copied only once per unique path.
 */

import { cp, lstat, mkdir, rm } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export const SKILL_NAME = 'open-seo-audit';
export const SUPPORTED_SCOPES = Object.freeze(['project', 'user']);
export const VERIFIED_EVIDENCE_LEVELS = Object.freeze([
  'officially-documented',
  'official-source',
]);

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_SOURCE_DIR = resolve(HERE, '..', 'skills', SKILL_NAME);

function freezeEntry(entry) {
  return Object.freeze({
    ...entry,
    scopes: Object.freeze({
      project: entry.scopes.project ? Object.freeze([...entry.scopes.project]) : null,
      user: entry.scopes.user ? Object.freeze([...entry.scopes.user]) : null,
    }),
    evidence: Object.freeze({
      project: entry.evidence?.project ?? null,
      user: entry.evidence?.user ?? null,
    }),
  });
}

const SHARED_AGENTS_SKILLS = ['.agents', 'skills', SKILL_NAME];
const OFFICIAL_BOTH = { project: 'officially-documented', user: 'officially-documented' };

/**
 * Data-driven registry of coding agents with verified Agent Skills install
 * destinations (see `docs/agent-compatibility.md`, Step 5D audit 2026-12-19).
 */
export const AGENT_REGISTRY = Object.freeze(
  [
    {
      id: 'codex',
      name: 'Codex',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      runtimeVerified: true,
      notes: 'Runtime verified (prior Open SEO E2E test).',
    },
    {
      id: 'claude',
      name: 'Claude Code',
      scopes: {
        project: ['.claude', 'skills', SKILL_NAME],
        user: ['.claude', 'skills', SKILL_NAME],
      },
      evidence: OFFICIAL_BOTH,
      notes: 'Requires dedicated .claude/skills/ directory.',
    },
    {
      id: 'copilot',
      name: 'GitHub Copilot',
      scopes: {
        project: ['.github', 'skills', SKILL_NAME],
        user: ['.copilot', 'skills', SKILL_NAME],
      },
      evidence: OFFICIAL_BOTH,
      notes: 'Uses .github/skills/ (project) and ~/.copilot/skills/ (user); also reads .agents/skills/.',
    },
    {
      id: 'antigravity',
      name: 'Antigravity',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      notes: 'Also reads ~/.gemini/config/skills/ (user, higher precedence).',
    },
    {
      id: 'gemini',
      name: 'Gemini CLI',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      notes: 'Consumer tiers sunset 2026-06-18 (Enterprise/API key active); prefer antigravity.',
    },
    {
      id: 'cursor',
      name: 'Cursor',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      notes: 'Also reads .cursor/skills/ and ~/.cursor/skills/.',
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      notes: 'IDE terminal only; also reads .windsurf/skills/ and ~/.codeium/windsurf/skills/.',
    },
    {
      id: 'cline',
      name: 'Cline',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      notes: 'Global skills override project skills on name collisions.',
    },
    {
      id: 'roo',
      name: 'Roo Code',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      notes: 'Also supports .roo/skills/ and mode-specific skill directories.',
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      notes: 'Also reads .opencode/skills/ and ~/.config/opencode/skills/.',
    },
    {
      id: 'kilocode',
      name: 'Kilo Code',
      scopes: {
        project: ['.kilo', 'skills', SKILL_NAME],
        user: ['.kilo', 'skills', SKILL_NAME],
      },
      evidence: OFFICIAL_BOTH,
      notes: 'Uses canonical kilo.ai/docs paths (.kilo/skills/ and ~/.kilo/skills/); legacy .kilocode/skills/ also recognized.',
    },
    {
      id: 'goose',
      name: 'Goose',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
    },
    {
      id: 'zed',
      name: 'Zed',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      requiresTrust: true,
      notes: 'Requires trusted worktree for project skills; editor terminal only.',
    },
    {
      id: 'kiro',
      name: 'Kiro',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      notes: 'Successor to Amazon Q Developer CLI; .kiro/skills/ overrides .agents/skills/ (CLI 3.7.1+).',
    },
    {
      id: 'qwen',
      name: 'Qwen Code',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      notes: 'Native .qwen/skills/ and ~/.qwen/skills/ take precedence over .agents/skills/.',
    },
    {
      id: 'openhands',
      name: 'OpenHands',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      notes: 'For stdio MCP in Docker/remote sandboxes, docs recommend an HTTP/SSE proxy.',
    },
    {
      id: 'amp',
      name: 'Amp',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      notes: 'Also reads .amp/skills/ and ~/.config/agents/skills/ (higher precedence).',
    },
    {
      id: 'pi',
      name: 'Pi',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      notes: 'No built-in core MCP; uses Open SEO CLI fallback unless an MCP extension is installed.',
    },
    {
      id: 'junie',
      name: 'Junie',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      requiresTrust: true,
      notes: 'Requires trusted project for .agents/skills/.',
    },
    {
      id: 'droid',
      name: 'Factory Droid',
      scopes: {
        project: ['.factory', 'skills', SKILL_NAME],
        user: ['.factory', 'skills', SKILL_NAME],
      },
      evidence: OFFICIAL_BOTH,
      notes: 'Uses official docs.factory.com paths (.factory/skills/ and ~/.factory/skills/).',
    },
    {
      id: 'augment',
      name: 'Augment Code',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      notes: 'Native .augment/skills/ and ~/.augment/skills/ take precedence over .agents/skills/.',
    },
    {
      id: 'trae',
      name: 'Trae',
      scopes: {
        project: SHARED_AGENTS_SKILLS,
        user: ['.trae', 'skills', SKILL_NAME],
      },
      evidence: OFFICIAL_BOTH,
      requiresSettingsToggle: true,
      notes:
        'Project .agents/skills/ requires enabling Settings -> Skills & Commands -> Enable .agents Skills Directory (or copy to .trae/skills/). IDE terminal only.',
    },
    {
      id: 'warp',
      name: 'Warp',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      notes: 'Primary documented paths are .agents/skills/ and ~/.agents/skills/.',
    },
    {
      id: 'vibe',
      name: 'Mistral Vibe',
      scopes: { project: SHARED_AGENTS_SKILLS, user: SHARED_AGENTS_SKILLS },
      evidence: OFFICIAL_BOTH,
      requiresTrust: true,
      notes: 'Requires trusted working directory for project skills.',
    },
    {
      id: 'crush',
      name: 'Crush',
      scopes: {
        project: ['.crush', 'skills', SKILL_NAME],
        user: SHARED_AGENTS_SKILLS,
      },
      evidence: {
        project: 'official-source',
        user: 'official-source',
      },
      notes: 'Confirmed in official charmbracelet/crush source/docs; project .agents/skills/ is unverified.',
    },
  ].map(freezeEntry)
);

/**
 * Researched agents intentionally excluded from automated skill installation.
 */
export const EXCLUDED_AGENTS = Object.freeze([
  Object.freeze({
    name: 'Continue',
    reason:
      'Repository-documented only (.continue/skills/); official docs.continue.dev Agent Skills docs and default user path are unverified.',
  }),
  Object.freeze({
    name: 'Aider',
    reason: 'No native Agent Skills or MCP support (CLI fallback only via open-seo).',
  }),
  Object.freeze({
    name: 'Amazon Q Developer CLI',
    reason: 'Superseded by Kiro CLI; use --agent kiro instead.',
  }),
]);

export const SUPPORTED_AGENTS = Object.freeze(AGENT_REGISTRY.map((entry) => entry.id));

const HELP_TEXT = `Usage: node scripts/install-skill.mjs --agent <agent> --scope <scope> [--force]
       node scripts/install-skill.mjs --list-agents
       node scripts/install-skill.mjs --help

Install the canonical Open SEO Agent Skill (${SKILL_NAME}) into verified agent skill directories.
Installs the Skill only; MCP server or CLI setup is a separate step.
Shared destinations (such as .agents/skills/) are deduplicated automatically.

Options:
  --agent <name>   Target agent ID or "all" (use --list-agents to view IDs)
  --scope <scope>  Install scope: project | user
  --force          Replace existing installed copies at target destinations
  --list-agents    List supported agents, verified scopes, destinations, and notes
  --help, -h       Show this help

Examples:
  node scripts/install-skill.mjs --list-agents
  node scripts/install-skill.mjs --agent codex --scope project
  node scripts/install-skill.mjs --agent claude --scope user
  node scripts/install-skill.mjs --agent all --scope project
  node scripts/install-skill.mjs --agent all --scope project --force
`;

export function renderHelp() {
  return HELP_TEXT;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function getRegistry(registry = AGENT_REGISTRY) {
  return registry;
}

function findAgentEntry(agentId, registry = AGENT_REGISTRY) {
  return getRegistry(registry).find((entry) => entry.id === agentId);
}

function formatRelPath(segments, isUser = false) {
  if (!segments) return 'unsupported';
  const joined = segments.join('/');
  return isUser ? `~/${joined}` : joined;
}

function countSharedAgents(registry, scope, segments) {
  if (!segments) return 0;
  const key = segments.join('/');
  return registry.filter((entry) => entry.scopes[scope]?.join('/') === key).length;
}

/**
 * Render human-readable list of supported agents, verified scopes,
 * destinations, shared-directory counts, and setup notes.
 */
export function renderAgentList(registry = AGENT_REGISTRY, excluded = EXCLUDED_AGENTS) {
  const lines = [
    `Open SEO Agent Skill installer (${SKILL_NAME})`,
    `Supported agents: ${registry.length} (see docs/agent-compatibility.md for full research)`,
    '',
  ];

  for (const entry of registry) {
    const scopes = SUPPORTED_SCOPES.filter((scope) => entry.scopes[scope] !== null);
    const projectShared = countSharedAgents(registry, 'project', entry.scopes.project);
    const userShared = countSharedAgents(registry, 'user', entry.scopes.user);
    const projectEvidence = entry.evidence?.project ? ` [${entry.evidence.project}]` : '';
    const userEvidence = entry.evidence?.user ? ` [${entry.evidence.user}]` : '';
    const projectLabel = entry.scopes.project
      ? `${formatRelPath(entry.scopes.project)}${projectShared > 1 ? ` (shared: ${projectShared} agents)` : ''}${projectEvidence}`
      : `unsupported${entry.scopeNotes?.project ? ` (${entry.scopeNotes.project})` : ''}`;
    const userLabel = entry.scopes.user
      ? `${formatRelPath(entry.scopes.user, true)}${userShared > 1 ? ` (shared: ${userShared} agents)` : ''}${userEvidence}`
      : `unsupported${entry.scopeNotes?.user ? ` (${entry.scopeNotes.user})` : ''}`;

    const flags = [];
    if (entry.runtimeVerified) flags.push('runtime verified');
    if (entry.requiresTrust) flags.push('trusted workspace');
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

  if (excluded.length > 0) {
    lines.push('', 'Researched agents excluded from automated installation:');
    for (const item of excluded) {
      lines.push(`  - ${item.name}: ${item.reason}`);
    }
  }

  lines.push(
    '',
    'Note: Skill directory registration does not imply verified Open SEO MCP/runtime integration.',
    'Only codex has a completed Open SEO end-to-end verification test.'
  );

  return `${lines.join('\n')}\n`;
}

async function pathExists(targetPath) {
  try {
    await lstat(targetPath);
    return true;
  } catch (error) {
    if (error && typeof error === 'object' && error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

function isSameOrNested(parentPath, childPath) {
  const rel = relative(resolve(parentPath), resolve(childPath));
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
}

/**
 * Resolve target agents for `--agent`, separating eligible and scope-excluded entries.
 */
export function resolveAgents(agent, scope, registry = AGENT_REGISTRY) {
  const list = getRegistry(registry);
  if (scope !== undefined && !SUPPORTED_SCOPES.includes(scope)) {
    throw new Error(`Unsupported --scope "${String(scope)}". Expected: project, user.`);
  }

  if (agent === 'all') {
    if (scope === undefined) {
      return { eligible: [...list], excluded: [] };
    }
    const eligible = [];
    const excluded = [];
    for (const entry of list) {
      if (entry.scopes[scope]) {
        eligible.push(entry);
      } else {
        excluded.push({
          agent: entry.id,
          reason:
            entry.scopeNotes?.[scope] ??
            `${entry.name} has no verified ${scope}-level Skill directory.`,
        });
      }
    }
    return { eligible, excluded };
  }

  const entry = findAgentEntry(agent, list);
  if (!entry) {
    const valid = list.map((item) => item.id).join(', ');
    throw new Error(
      `Unsupported --agent "${String(agent)}". Use --list-agents to view options. Expected one of: ${valid}, all.`
    );
  }

  if (scope !== undefined && !entry.scopes[scope]) {
    const detail =
      entry.scopeNotes?.[scope] ??
      `no verified ${scope}-level Skill directory is documented.`;
    throw new Error(`Agent "${entry.id}" does not support --scope ${scope}: ${detail}`);
  }

  return { eligible: [entry], excluded: [] };
}

/**
 * Compute the exact destination directory for an agent and scope.
 */
export function resolveDestination(agent, scope, options = {}) {
  const registry = getRegistry(options.registry);
  const entry = findAgentEntry(agent, registry);
  if (!entry) {
    throw new Error(
      `Unsupported agent "${String(agent)}". Use --list-agents to view supported agents.`
    );
  }
  if (!SUPPORTED_SCOPES.includes(scope)) {
    throw new Error(`Unsupported --scope "${String(scope)}". Expected: project, user.`);
  }

  const segments = entry.scopes[scope];
  if (!segments) {
    const detail =
      entry.scopeNotes?.[scope] ??
      `no verified ${scope}-level Skill directory is documented.`;
    throw new Error(`Agent "${entry.id}" does not support --scope ${scope}: ${detail}`);
  }

  const projectRoot = resolve(options.projectRoot ?? process.cwd());
  const userHome = resolve(options.homeDir ?? homedir());

  if (scope === 'project') {
    return join(projectRoot, ...segments);
  }
  return join(userHome, ...segments);
}

/**
 * Build a deduplicated installation plan grouped by exact destination path.
 */
export function planInstall(agent, scope, options = {}) {
  const registry = getRegistry(options.registry);
  const { eligible, excluded } = resolveAgents(agent, scope, registry);
  if (eligible.length === 0) {
    throw new Error(`No supported agents can be installed for --scope ${scope}.`);
  }

  const byDestination = new Map();
  for (const entry of eligible) {
    const destination = resolveDestination(entry.id, scope, {
      projectRoot: options.projectRoot,
      homeDir: options.homeDir,
      registry,
    });
    const existing = byDestination.get(destination);
    if (existing) {
      existing.agents.push(entry.id);
      if (entry.notes) existing.notes.push(`${entry.id}: ${entry.notes}`);
    } else {
      byDestination.set(destination, {
        destination,
        agents: [entry.id],
        notes: entry.notes ? [`${entry.id}: ${entry.notes}`] : [],
      });
    }
  }

  const destinations = [...byDestination.values()].map((item) => ({
    destination: item.destination,
    agents: item.agents,
    shared: item.agents.length > 1,
    notes: item.notes,
  }));

  return { destinations, excluded };
}

/**
 * Parse CLI arguments for the skill installer.
 */
export function parseInstallerArgs(argv, registry = AGENT_REGISTRY) {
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
      message: 'Missing required --agent option (<agent> | all). Run with --list-agents to view supported agents.',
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
    },
  };
}

/**
 * Install the canonical skill directory into deduplicated verified destinations.
 */
export async function installSkill(options) {
  const sourceDir = resolve(options.sourceDir ?? DEFAULT_SOURCE_DIR);
  const force = options.force === true;

  let sourceStat;
  try {
    sourceStat = await lstat(sourceDir);
  } catch {
    throw new Error(`Canonical skill directory not found: ${sourceDir}`);
  }
  if (!sourceStat.isDirectory()) {
    throw new Error(`Canonical skill source is not a directory: ${sourceDir}`);
  }
  if (!(await pathExists(join(sourceDir, 'SKILL.md')))) {
    throw new Error(`Canonical skill directory is missing SKILL.md: ${sourceDir}`);
  }

  const plan = planInstall(options.agent, options.scope, {
    projectRoot: options.projectRoot,
    homeDir: options.homeDir,
    registry: options.registry,
  });

  // Preflight every unique destination before deleting or copying anything.
  for (const target of plan.destinations) {
    if (isSameOrNested(sourceDir, target.destination) || isSameOrNested(target.destination, sourceDir)) {
      throw new Error(`Refusing to overwrite or nest canonical skill source: ${target.destination}`);
    }
    if (!force && (await pathExists(target.destination))) {
      throw new Error(
        `Destination already exists: ${target.destination} (covers: ${target.agents.join(', ')}). Pass --force to replace it.`
      );
    }
  }

  for (const target of plan.destinations) {
    if (force && (await pathExists(target.destination))) {
      await rm(target.destination, { recursive: true, force: true });
    }
    await mkdir(dirname(target.destination), { recursive: true });
    await cp(sourceDir, target.destination, { recursive: true, errorOnExist: true });
  }

  return plan;
}

/**
 * CLI entrypoint returning an exit code.
 */
export async function main(argv, deps = {}) {
  const stdout = deps.stdout ?? ((text) => process.stdout.write(text));
  const stderr = deps.stderr ?? ((text) => process.stderr.write(text));
  const registry = deps.registry ?? AGENT_REGISTRY;

  const parsed = parseInstallerArgs(argv, registry);
  if (parsed.kind === 'help') {
    stdout(renderHelp());
    return 0;
  }
  if (parsed.kind === 'list-agents') {
    stdout(renderAgentList(registry, deps.excluded ?? EXCLUDED_AGENTS));
    return 0;
  }
  if (parsed.kind === 'error') {
    stderr(`${parsed.message}\n`);
    return 2;
  }

  try {
    const result = await installSkill({
      ...parsed.options,
      sourceDir: deps.sourceDir,
      projectRoot: deps.projectRoot,
      homeDir: deps.homeDir,
      registry,
    });

    const notes = [];
    for (const target of result.destinations) {
      const label = target.shared
        ? `(shared by ${target.agents.length} agents: ${target.agents.join(', ')})`
        : `(${target.agents[0]})`;
      stdout(`Installed ${SKILL_NAME} ${label} to ${target.destination}\n`);
      notes.push(...target.notes);
    }

    for (const skipped of result.excluded) {
      stdout(`Skipped ${skipped.agent} (${parsed.options.scope} scope unsupported): ${skipped.reason}\n`);
    }

    if (notes.length > 0) {
      stdout('Notes:\n');
      for (const note of notes) {
        stdout(`  - ${note}\n`);
      }
    }

    return 0;
  } catch (error) {
    stderr(`Skill installation failed: ${errorMessage(error)}\n`);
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
