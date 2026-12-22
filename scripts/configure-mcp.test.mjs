import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  MANUAL_MCP_AGENTS,
  MCP_ADAPTERS,
  MCP_AGENT_REGISTRY,
  SERVER_NAME,
  SUPPORTED_MCP_AGENTS,
  configureMcp,
  main,
  parseConfiguratorArgs,
  planMcpConfig,
  renderAgentList,
  resolveConfigTarget,
} from './configure-mcp.mjs';

const tempRoots = [];

async function makeTempDir(prefix = 'open-seo-mcp-cfg-test-') {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

async function makeFakeMcpEntry(workDir) {
  const entryPath = join(workDir, 'packages', 'mcp', 'dist', 'main.js');
  await mkdir(join(workDir, 'packages', 'mcp', 'dist'), { recursive: true });
  await writeFile(entryPath, '// fake compiled entry\n', 'utf8');
  return entryPath;
}

afterEach(async () => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    await rm(dir, { recursive: true, force: true });
  }
});

const EXPECTED_PROJECT_TARGETS = {
  claude: { path: ['.mcp.json'], adapter: 'mcp-servers-stdio' },
  copilot: { path: ['.vscode', 'mcp.json'], adapter: 'vscode-servers' },
  antigravity: { path: ['.agents', 'mcp_config.json'], adapter: 'mcp-servers' },
  gemini: { path: ['.gemini', 'settings.json'], adapter: 'mcp-servers' },
  cursor: { path: ['.cursor', 'mcp.json'], adapter: 'mcp-servers-stdio' },
  roo: { path: ['.roo', 'mcp.json'], adapter: 'mcp-servers' },
  opencode: { path: ['.opencode', 'opencode.json'], adapter: 'opencode-local' },
  kilocode: { path: ['.kilo', 'kilo.json'], adapter: 'kilo-local' },
  kiro: { path: ['.kiro', 'settings', 'mcp.json'], adapter: 'mcp-servers' },
  qwen: { path: ['.qwen', 'settings.json'], adapter: 'mcp-servers' },
  amp: { path: ['.amp', 'settings.json'], adapter: 'amp-mcp-servers' },
  junie: { path: ['.junie', 'mcp', 'mcp.json'], adapter: 'mcp-servers' },
  droid: { path: ['.factory', 'mcp.json'], adapter: 'mcp-servers-stdio' },
  augment: { path: ['.augment', 'settings.json'], adapter: 'mcp-servers' },
  trae: { path: ['.trae', 'mcp.json'], adapter: 'mcp-servers' },
  warp: { path: ['.warp', '.mcp.json'], adapter: 'mcp-servers' },
};

const EXPECTED_USER_TARGETS = {
  claude: { path: ['.claude.json'], adapter: 'mcp-servers-stdio' },
  copilot: { path: ['.copilot', 'mcp-config.json'], adapter: 'mcp-servers-stdio' },
  antigravity: { path: ['.gemini', 'config', 'mcp_config.json'], adapter: 'mcp-servers' },
  gemini: { path: ['.gemini', 'settings.json'], adapter: 'mcp-servers' },
  cursor: { path: ['.cursor', 'mcp.json'], adapter: 'mcp-servers-stdio' },
  windsurf: { path: ['.codeium', 'windsurf', 'mcp_config.json'], adapter: 'mcp-servers' },
  cline: {
    path: ['.cline', 'data', 'settings', 'cline_mcp_settings.json'],
    adapter: 'mcp-servers',
  },
  roo: {
    path: [
      '.config',
      'Code',
      'User',
      'globalStorage',
      'rooveterinaryinc.roo-cline',
      'settings',
      'mcp_settings.json',
    ],
    adapter: 'mcp-servers',
  },
  opencode: { path: ['.config', 'opencode', 'opencode.json'], adapter: 'opencode-local' },
  kilocode: { path: ['.config', 'kilo', 'kilo.json'], adapter: 'kilo-local' },
  zed: { path: ['.config', 'zed', 'settings.json'], adapter: 'zed-context-servers' },
  kiro: { path: ['.kiro', 'settings', 'mcp.json'], adapter: 'mcp-servers' },
  qwen: { path: ['.qwen', 'settings.json'], adapter: 'mcp-servers' },
  openhands: { path: ['.openhands', 'mcp.json'], adapter: 'mcp-servers' },
  amp: { path: ['.config', 'amp', 'settings.json'], adapter: 'amp-mcp-servers' },
  junie: { path: ['.junie', 'mcp', 'mcp.json'], adapter: 'mcp-servers' },
  droid: { path: ['.factory', 'mcp.json'], adapter: 'mcp-servers-stdio' },
  augment: { path: ['.augment', 'settings.json'], adapter: 'mcp-servers' },
  warp: { path: ['.warp', '.mcp.json'], adapter: 'mcp-servers' },
};

describe('MCP_AGENT_REGISTRY metadata', () => {
  it('covers all 25 agents cleanly with valid adapters and no overlap', () => {
    assert.equal(MCP_AGENT_REGISTRY.length, 20);
    assert.equal(MANUAL_MCP_AGENTS.length, 5);
    assert.equal(SUPPORTED_MCP_AGENTS.length + MANUAL_MCP_AGENTS.length, 25);

    const seen = new Set();
    for (const entry of MCP_AGENT_REGISTRY) {
      assert.match(entry.id, /^[a-z0-9-]+$/);
      assert.notEqual(entry.id, 'all');
      assert.equal(seen.has(entry.id), false, `Duplicate automated ID: ${entry.id}`);
      seen.add(entry.id);
      assert.ok(entry.scopes.project || entry.scopes.user);
      for (const scope of ['project', 'user']) {
        const spec = entry.scopes[scope];
        if (!spec) continue;
        assert.ok(spec.adapter in MCP_ADAPTERS, `Unknown adapter ${spec.adapter}`);
        assert.ok(spec.segments || spec.resolveSegments);
      }
    }

    for (const manual of MANUAL_MCP_AGENTS) {
      assert.equal(seen.has(manual.id), false, `Overlap between automated and manual: ${manual.id}`);
      seen.add(manual.id);
      assert.ok(manual.reason.length > 0);
      assert.ok(manual.hint.length > 0);
    }

    assert.deepEqual(
      MANUAL_MCP_AGENTS.map((item) => item.id).sort(),
      ['codex', 'crush', 'goose', 'pi', 'vibe']
    );
  });
});

describe('resolveConfigTarget', () => {
  it('maps exact project and user destinations and adapters across supported scopes', () => {
    const projectRoot = resolve('/tmp-project-root');
    const homeDir = resolve('/tmp-home-dir');

    const actualProjectIds = MCP_AGENT_REGISTRY.filter((e) => e.scopes.project).map((e) => e.id);
    assert.deepEqual(actualProjectIds.sort(), Object.keys(EXPECTED_PROJECT_TARGETS).sort());
    for (const [agent, expected] of Object.entries(EXPECTED_PROJECT_TARGETS)) {
      const target = resolveConfigTarget(agent, 'project', { projectRoot, homeDir, platform: 'linux' });
      assert.equal(target.filePath, join(projectRoot, ...expected.path), `${agent}:project path`);
      assert.equal(target.adapterName, expected.adapter, `${agent}:project adapter`);
    }

    const actualUserIds = MCP_AGENT_REGISTRY.filter((e) => e.scopes.user).map((e) => e.id);
    assert.deepEqual(actualUserIds.sort(), Object.keys(EXPECTED_USER_TARGETS).sort());
    for (const [agent, expected] of Object.entries(EXPECTED_USER_TARGETS)) {
      const target = resolveConfigTarget(agent, 'user', { projectRoot, homeDir, platform: 'linux' });
      assert.equal(target.filePath, join(homeDir, ...expected.path), `${agent}:user path`);
      assert.equal(target.adapterName, expected.adapter, `${agent}:user adapter`);
    }
  });

  it('resolves platform-specific Roo Code and Zed paths and Windows-compatible paths', () => {
    const homeDir = 'C:\\Users\\Dev';
    const rooWin = resolveConfigTarget('roo', 'user', { homeDir, platform: 'win32' });
    assert.equal(
      rooWin.filePath,
      join(
        resolve(homeDir),
        'AppData',
        'Roaming',
        'Code',
        'User',
        'globalStorage',
        'rooveterinaryinc.roo-cline',
        'settings',
        'mcp_settings.json'
      )
    );
    assert.equal(isAbsolute(rooWin.filePath), true);

    const zedWin = resolveConfigTarget('zed', 'user', { homeDir, platform: 'win32' });
    assert.equal(zedWin.filePath, join(resolve(homeDir), 'AppData', 'Roaming', 'Zed', 'settings.json'));

    const rooMac = resolveConfigTarget('roo', 'user', { homeDir: '/Users/dev', platform: 'darwin' });
    assert.ok(rooMac.filePath.includes(join('Library', 'Application Support', 'Code', 'User')));
  });

  it('rejects unsupported scopes and manual/extension-only agents clearly', () => {
    for (const agent of ['windsurf', 'cline', 'zed', 'openhands']) {
      assert.throws(
        () => resolveConfigTarget(agent, 'project', {}),
        new RegExp(`does not support --scope project`)
      );
    }
    assert.throws(() => resolveConfigTarget('trae', 'user', {}), /does not support --scope user/);
    assert.throws(() => resolveConfigTarget('codex', 'project', {}), /requires manual setup \[manual-toml\]/);
    assert.throws(() => resolveConfigTarget('vibe', 'user', {}), /requires manual setup \[manual-toml\]/);
    assert.throws(() => resolveConfigTarget('goose', 'user', {}), /requires manual setup \[manual-yaml\]/);
    assert.throws(() => resolveConfigTarget('crush', 'project', {}), /requires manual setup \[manual-script\]/);
    assert.throws(() => resolveConfigTarget('pi', 'project', {}), /requires manual setup \[extension-required\]/);
  });
});

describe('JSON schema adapters and safe merge behavior', () => {
  it('writes exact agent-specific schemas while preserving unrelated keys and servers', async () => {
    const workDir = await makeTempDir();
    const projectRoot = join(workDir, 'project');
    const homeDir = join(workDir, 'home');
    const mcpEntry = await makeFakeMcpEntry(workDir);
    const nodeExecutable = '/custom/bin/node';

    const cases = [
      {
        agent: 'claude',
        scope: 'project',
        rel: ['.mcp.json'],
        initial: { mcpServers: { other: { command: 'npx', args: ['other-mcp'] } } },
        verify: (data) => {
          assert.deepEqual(data.mcpServers.other, { command: 'npx', args: ['other-mcp'] });
          assert.deepEqual(data.mcpServers[SERVER_NAME], {
            type: 'stdio',
            command: nodeExecutable,
            args: [mcpEntry],
          });
        },
      },
      {
        agent: 'copilot',
        scope: 'project',
        rel: ['.vscode', 'mcp.json'],
        initial: { inputs: [], servers: { github: { url: 'https://example.com/mcp' } } },
        verify: (data) => {
          assert.deepEqual(data.inputs, []);
          assert.deepEqual(data.servers.github, { url: 'https://example.com/mcp' });
          assert.deepEqual(data.servers[SERVER_NAME], {
            command: nodeExecutable,
            args: [mcpEntry],
          });
        },
      },
      {
        agent: 'opencode',
        scope: 'project',
        rel: ['.opencode', 'opencode.json'],
        initial: { theme: 'dark', mcp: { servers: { docs: { type: 'remote', url: 'https://x' } } } },
        verify: (data) => {
          assert.equal(data.theme, 'dark');
          assert.deepEqual(data.mcp.servers.docs, { type: 'remote', url: 'https://x' });
          assert.deepEqual(data.mcp.servers[SERVER_NAME], {
            type: 'local',
            command: [nodeExecutable, mcpEntry],
            disabled: false,
          });
        },
      },
      {
        agent: 'kilocode',
        scope: 'project',
        rel: ['.kilo', 'kilo.json'],
        initial: { mcp: { keep: { type: 'local', command: ['echo', 'hi'] } } },
        verify: (data) => {
          assert.deepEqual(data.mcp.keep, { type: 'local', command: ['echo', 'hi'] });
          assert.deepEqual(data.mcp[SERVER_NAME], {
            type: 'local',
            command: [nodeExecutable, mcpEntry],
            enabled: true,
          });
        },
      },
      {
        agent: 'zed',
        scope: 'user',
        rel: ['.config', 'zed', 'settings.json'],
        initial: { vim_mode: true, context_servers: { old: { command: 'old', args: [] } } },
        verify: (data) => {
          assert.equal(data.vim_mode, true);
          assert.deepEqual(data.context_servers.old, { command: 'old', args: [] });
          assert.deepEqual(data.context_servers[SERVER_NAME], {
            command: nodeExecutable,
            args: [mcpEntry],
          });
        },
      },
      {
        agent: 'amp',
        scope: 'project',
        rel: ['.amp', 'settings.json'],
        initial: { 'amp.model': 'default', 'amp.mcpServers': { existing: { url: 'https://y' } } },
        verify: (data) => {
          assert.equal(data['amp.model'], 'default');
          assert.deepEqual(data['amp.mcpServers'].existing, { url: 'https://y' });
          assert.deepEqual(data['amp.mcpServers'][SERVER_NAME], {
            command: nodeExecutable,
            args: [mcpEntry],
          });
        },
      },
    ];

    for (const testCase of cases) {
      const base = testCase.scope === 'project' ? projectRoot : homeDir;
      const targetPath = join(base, ...testCase.rel);
      await mkdir(join(targetPath, '..'), { recursive: true });
      await writeFile(targetPath, `${JSON.stringify(testCase.initial, null, 2)}\n`, 'utf8');

      const result = await configureMcp({
        agent: testCase.agent,
        scope: testCase.scope,
        projectRoot,
        homeDir,
        platform: 'linux',
        mcpEntry,
        nodeExecutable,
      });
      assert.equal(result.targets[0].action, 'update', `${testCase.agent} should update`);
      const parsed = JSON.parse(await readFile(targetPath, 'utf8'));
      testCase.verify(parsed);
    }
  });

  it('is idempotent when identical configuration already exists', async () => {
    const workDir = await makeTempDir();
    const projectRoot = join(workDir, 'project');
    const homeDir = join(workDir, 'home');
    const mcpEntry = await makeFakeMcpEntry(workDir);

    const first = await configureMcp({
      agent: 'cursor',
      scope: 'project',
      projectRoot,
      homeDir,
      mcpEntry,
      nodeExecutable: 'node',
    });
    assert.equal(first.targets[0].action, 'create');

    const second = await configureMcp({
      agent: 'cursor',
      scope: 'project',
      projectRoot,
      homeDir,
      mcpEntry,
      nodeExecutable: 'node',
    });
    assert.equal(second.targets[0].action, 'unchanged');
  });

  it('blocks conflicts without --force and replaces only open-seo with --force', async () => {
    const workDir = await makeTempDir();
    const projectRoot = join(workDir, 'project');
    const homeDir = join(workDir, 'home');
    const mcpEntry = await makeFakeMcpEntry(workDir);
    const targetPath = join(projectRoot, '.cursor', 'mcp.json');

    await mkdir(join(projectRoot, '.cursor'), { recursive: true });
    await writeFile(
      targetPath,
      JSON.stringify(
        {
          mcpServers: {
            other: { command: 'npx', args: ['keep-me'] },
            [SERVER_NAME]: { command: 'node', args: ['/old/path.js'] },
          },
        },
        null,
        2
      ),
      'utf8'
    );

    await assert.rejects(
      () =>
        configureMcp({
          agent: 'cursor',
          scope: 'project',
          projectRoot,
          homeDir,
          mcpEntry,
          nodeExecutable: 'node',
        }),
      /Conflicting "open-seo" entry/
    );

    const replaced = await configureMcp({
      agent: 'cursor',
      scope: 'project',
      force: true,
      projectRoot,
      homeDir,
      mcpEntry,
      nodeExecutable: 'node',
    });
    assert.equal(replaced.targets[0].action, 'replace');
    const data = JSON.parse(await readFile(targetPath, 'utf8'));
    assert.deepEqual(data.mcpServers.other, { command: 'npx', args: ['keep-me'] });
    assert.deepEqual(data.mcpServers[SERVER_NAME], {
      type: 'stdio',
      command: 'node',
      args: [mcpEntry],
    });
  });

  it('refuses invalid JSON/JSONC and non-object containers without modifying files', async () => {
    const workDir = await makeTempDir();
    const projectRoot = join(workDir, 'project');
    const mcpEntry = await makeFakeMcpEntry(workDir);
    const opencodePath = join(projectRoot, '.opencode', 'opencode.json');

    await mkdir(join(projectRoot, '.opencode'), { recursive: true });
    const jsonc = '{\n  // user comment\n  "mcp": {}\n}\n';
    await writeFile(opencodePath, jsonc, 'utf8');

    await assert.rejects(
      () => configureMcp({ agent: 'opencode', scope: 'project', projectRoot, mcpEntry }),
      /not valid strict JSON/
    );
    assert.equal(await readFile(opencodePath, 'utf8'), jsonc);

    await writeFile(opencodePath, JSON.stringify({ mcp: 'not-an-object' }), 'utf8');
    await assert.rejects(
      () => configureMcp({ agent: 'opencode', scope: 'project', projectRoot, mcpEntry }),
      /non-object field "mcp"/
    );
  });

  it('deduplicates shared destination paths and refuses conflicting adapters on the same path', async () => {
    const workDir = await makeTempDir();
    const projectRoot = join(workDir, 'project');
    const mcpEntry = await makeFakeMcpEntry(workDir);

    const sharedRegistry = [
      {
        id: 'agent-a',
        name: 'Agent A',
        scopes: { project: { adapter: 'mcp-servers', segments: ['.shared', 'mcp.json'] }, user: null },
      },
      {
        id: 'agent-b',
        name: 'Agent B',
        scopes: { project: { adapter: 'mcp-servers', segments: ['.shared', 'mcp.json'] }, user: null },
      },
    ];

    const plan = await planMcpConfig({
      agent: 'all',
      scope: 'project',
      projectRoot,
      mcpEntry,
      registry: sharedRegistry,
      manualAgents: [],
    });
    assert.equal(plan.targets.length, 1);
    assert.equal(plan.targets[0].shared, true);
    assert.deepEqual(plan.targets[0].agents, ['agent-a', 'agent-b']);

    const conflictRegistry = [
      sharedRegistry[0],
      {
        id: 'agent-b',
        name: 'Agent B',
        scopes: { project: { adapter: 'vscode-servers', segments: ['.shared', 'mcp.json'] }, user: null },
      },
    ];
    await assert.rejects(
      () =>
        planMcpConfig({
          agent: 'all',
          scope: 'project',
          projectRoot,
          mcpEntry,
          registry: conflictRegistry,
          manualAgents: [],
        }),
      /Conflicting adapters/
    );
  });
});

describe('preflight, dry-run, missing entry, and CLI', () => {
  it('preflights --agent all atomically, reports skipped agents, and leaves disk untouched on --dry-run', async () => {
    const workDir = await makeTempDir();
    const projectRoot = join(workDir, 'project');
    const homeDir = join(workDir, 'home');
    const mcpEntry = await makeFakeMcpEntry(workDir);

    // Dry-run must not create any directory or file
    const dryRun = await configureMcp({
      agent: 'all',
      scope: 'project',
      dryRun: true,
      projectRoot,
      homeDir,
      platform: 'linux',
      mcpEntry,
    });
    assert.equal(dryRun.targets.length, 16);
    assert.equal(dryRun.skipped.length, 9); // 4 global-only/unverified + 5 manual/extension
    assert.equal(existsSync(projectRoot), false);

    // Create a conflict in one file — atomic preflight blocks all 14 other files
    await mkdir(join(projectRoot, '.cursor'), { recursive: true });
    await writeFile(
      join(projectRoot, '.cursor', 'mcp.json'),
      JSON.stringify({ mcpServers: { [SERVER_NAME]: { command: 'old', args: [] } } }),
      'utf8'
    );
    await assert.rejects(
      () =>
        configureMcp({
          agent: 'all',
          scope: 'project',
          projectRoot,
          homeDir,
          platform: 'linux',
          mcpEntry,
        }),
      /Conflicting "open-seo" entry/
    );
    assert.equal(existsSync(join(projectRoot, '.mcp.json')), false);
    assert.equal(existsSync(join(projectRoot, '.vscode', 'mcp.json')), false);
    assert.equal(existsSync(join(projectRoot, '.agents', 'mcp_config.json')), false);

    // User-scope dry-run reports 19 targets and 6 skipped (trae + 5 manual/extension)
    const userDryRun = await configureMcp({
      agent: 'all',
      scope: 'user',
      dryRun: true,
      projectRoot,
      homeDir,
      platform: 'linux',
      mcpEntry,
    });
    assert.equal(userDryRun.targets.length, 19);
    assert.equal(userDryRun.skipped.length, 6);
    assert.equal(existsSync(homeDir), false);
  });

  it('coexists cleanly with .agents/skills/open-seo-audit/ for Antigravity project scope', async () => {
    const workDir = await makeTempDir();
    const projectRoot = join(workDir, 'project');
    const homeDir = join(workDir, 'home');
    const mcpEntry = await makeFakeMcpEntry(workDir);
    const skillDir = join(projectRoot, '.agents', 'skills', 'open-seo-audit');
    const skillFile = join(skillDir, 'SKILL.md');
    const mcpPath = join(projectRoot, '.agents', 'mcp_config.json');

    await mkdir(skillDir, { recursive: true });
    await writeFile(skillFile, '# Open SEO Audit Skill\n', 'utf8');

    const result = await configureMcp({
      agent: 'antigravity',
      scope: 'project',
      projectRoot,
      homeDir,
      mcpEntry,
      nodeExecutable: 'node',
    });
    assert.equal(result.targets.length, 1);
    assert.equal(result.targets[0].filePath, mcpPath);
    assert.equal(result.targets[0].action, 'create');

    const parsed = JSON.parse(await readFile(mcpPath, 'utf8'));
    assert.deepEqual(parsed, {
      mcpServers: {
        [SERVER_NAME]: {
          command: 'node',
          args: [mcpEntry],
        },
      },
    });
    assert.equal(await readFile(skillFile, 'utf8'), '# Open SEO Audit Skill\n');
    assert.equal(existsSync(join(homeDir, '.gemini', 'config', 'mcp_config.json')), false);
  });

  it('fails clearly when the compiled MCP server entry is missing', async () => {
    const workDir = await makeTempDir();
    await assert.rejects(
      () =>
        configureMcp({
          agent: 'claude',
          scope: 'project',
          projectRoot: join(workDir, 'project'),
          mcpEntry: join(workDir, 'does-not-exist.js'),
        }),
      /Compiled MCP server entry not found.*npm install && npm run build/
    );
  });

  it('prints --list-agents, rejects manual/invalid agents, and supports subprocess --dry-run', async () => {
    const rendered = renderAgentList();
    assert.match(rendered, /Automated JSON agents: 20 \| Manual \/ extension agents: 5/);
    assert.match(rendered, /codex \(Codex\) \[manual-toml\]/);
    assert.match(rendered, /pi \(Pi\) \[extension-required\]/);
    assert.match(rendered, /trae — Trae \[opt-in setting\]/);

    let out = '';
    assert.equal(
      await main(['--list-agents'], { stdout: (t) => (out += t), stderr: () => {} }),
      0
    );
    assert.equal(out, rendered);

    for (const argv of [
      [],
      ['--agent', 'claude'],
      ['--scope', 'project'],
      ['--agent', 'codex', '--scope', 'project'],
      ['--agent', 'pi', '--scope', 'project'],
      ['--agent', 'unknown', '--scope', 'project'],
      ['--agent', 'claude', '--scope', 'global'],
      ['--agent', 'claude', '--scope', 'project', 'extra'],
    ]) {
      assert.equal(parseConfiguratorArgs(argv).kind, 'error', `Expected error for: ${argv.join(' ')}`);
      let err = '';
      assert.equal(await main(argv, { stdout: () => {}, stderr: (t) => (err += t) }), 2);
      assert.ok(err.trim().length > 0);
    }

    const workDir = await makeTempDir();
    const projectRoot = join(workDir, 'project');
    await mkdir(projectRoot, { recursive: true });
    const scriptPath = fileURLToPath(new URL('./configure-mcp.mjs', import.meta.url));
    const proc = spawnSync(
      process.execPath,
      [scriptPath, '--agent', 'all', '--scope', 'project', '--dry-run'],
      { cwd: projectRoot, encoding: 'utf8' }
    );
    assert.equal(proc.status, 0);
    assert.match(proc.stdout, /\[dry-run\] Would create/);
    assert.match(proc.stdout, /Skipped codex \[manual-toml\]/);
    assert.match(proc.stdout, /Skipped pi \[extension-required\]/);
    assert.equal(existsSync(join(projectRoot, '.mcp.json')), false);
  });
});
