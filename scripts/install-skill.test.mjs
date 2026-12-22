import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  AGENT_REGISTRY,
  DEFAULT_SOURCE_DIR,
  EXCLUDED_AGENTS,
  SKILL_NAME,
  SUPPORTED_AGENTS,
  VERIFIED_EVIDENCE_LEVELS,
  installSkill,
  main,
  parseInstallerArgs,
  planInstall,
  renderAgentList,
  resolveDestination,
} from './install-skill.mjs';

const tempRoots = [];

async function makeTempDir(prefix = 'open-seo-skill-test-') {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    await rm(dir, { recursive: true, force: true });
  }
});

const EXPECTED_PROJECT_DIRS = {
  codex: ['.agents', 'skills', SKILL_NAME],
  claude: ['.claude', 'skills', SKILL_NAME],
  copilot: ['.github', 'skills', SKILL_NAME],
  antigravity: ['.agents', 'skills', SKILL_NAME],
  gemini: ['.agents', 'skills', SKILL_NAME],
  cursor: ['.agents', 'skills', SKILL_NAME],
  windsurf: ['.agents', 'skills', SKILL_NAME],
  cline: ['.agents', 'skills', SKILL_NAME],
  roo: ['.agents', 'skills', SKILL_NAME],
  opencode: ['.agents', 'skills', SKILL_NAME],
  kilocode: ['.kilo', 'skills', SKILL_NAME],
  goose: ['.agents', 'skills', SKILL_NAME],
  zed: ['.agents', 'skills', SKILL_NAME],
  kiro: ['.agents', 'skills', SKILL_NAME],
  qwen: ['.agents', 'skills', SKILL_NAME],
  openhands: ['.agents', 'skills', SKILL_NAME],
  amp: ['.agents', 'skills', SKILL_NAME],
  pi: ['.agents', 'skills', SKILL_NAME],
  junie: ['.agents', 'skills', SKILL_NAME],
  droid: ['.factory', 'skills', SKILL_NAME],
  augment: ['.agents', 'skills', SKILL_NAME],
  trae: ['.agents', 'skills', SKILL_NAME],
  warp: ['.agents', 'skills', SKILL_NAME],
  vibe: ['.agents', 'skills', SKILL_NAME],
  crush: ['.crush', 'skills', SKILL_NAME],
};

const EXPECTED_USER_DIRS = {
  codex: ['.agents', 'skills', SKILL_NAME],
  claude: ['.claude', 'skills', SKILL_NAME],
  copilot: ['.copilot', 'skills', SKILL_NAME],
  antigravity: ['.agents', 'skills', SKILL_NAME],
  gemini: ['.agents', 'skills', SKILL_NAME],
  cursor: ['.agents', 'skills', SKILL_NAME],
  windsurf: ['.agents', 'skills', SKILL_NAME],
  cline: ['.agents', 'skills', SKILL_NAME],
  roo: ['.agents', 'skills', SKILL_NAME],
  opencode: ['.agents', 'skills', SKILL_NAME],
  kilocode: ['.kilo', 'skills', SKILL_NAME],
  goose: ['.agents', 'skills', SKILL_NAME],
  zed: ['.agents', 'skills', SKILL_NAME],
  kiro: ['.agents', 'skills', SKILL_NAME],
  qwen: ['.agents', 'skills', SKILL_NAME],
  openhands: ['.agents', 'skills', SKILL_NAME],
  amp: ['.agents', 'skills', SKILL_NAME],
  pi: ['.agents', 'skills', SKILL_NAME],
  junie: ['.agents', 'skills', SKILL_NAME],
  droid: ['.factory', 'skills', SKILL_NAME],
  augment: ['.agents', 'skills', SKILL_NAME],
  trae: ['.trae', 'skills', SKILL_NAME],
  warp: ['.agents', 'skills', SKILL_NAME],
  vibe: ['.agents', 'skills', SKILL_NAME],
  crush: ['.agents', 'skills', SKILL_NAME],
};

describe('AGENT_REGISTRY metadata', () => {
  it('contains valid unique entries matching flat <skills-root>/open-seo-audit paths', () => {
    assert.equal(AGENT_REGISTRY.length, 25);
    assert.equal(SUPPORTED_AGENTS.length, 25);

    const seen = new Set();
    for (const entry of AGENT_REGISTRY) {
      assert.match(entry.id, /^[a-z0-9-]+$/);
      assert.notEqual(entry.id, 'all');
      assert.equal(seen.has(entry.id), false, `Duplicate agent ID: ${entry.id}`);
      seen.add(entry.id);

      assert.ok(entry.name.trim().length > 0);
      assert.ok(entry.scopes.project || entry.scopes.user, `No scopes for ${entry.id}`);

      for (const scope of ['project', 'user']) {
        const segments = entry.scopes[scope];
        if (!segments) continue;
        assert.equal(segments.length, 3, `Expected flat 3-segment path for ${entry.id}:${scope}`);
        assert.equal(segments[1], 'skills');
        assert.equal(segments[2], SKILL_NAME);
        assert.ok(
          VERIFIED_EVIDENCE_LEVELS.includes(entry.evidence[scope]),
          `Missing verified evidence classification for ${entry.id}:${scope}`
        );
      }
    }

    assert.equal(
      AGENT_REGISTRY.filter((entry) => entry.runtimeVerified).map((entry) => entry.id).join(','),
      'codex'
    );
    assert.ok(EXCLUDED_AGENTS.some((item) => item.name === 'Continue'));
    assert.ok(EXCLUDED_AGENTS.some((item) => item.name === 'Aider'));
    assert.ok(EXCLUDED_AGENTS.some((item) => item.name === 'Amazon Q Developer CLI'));
  });
});

describe('resolveDestination', () => {
  it('preserves Codex, Claude, and Copilot compatibility for project and user scopes', () => {
    const projectRoot = resolve('/tmp-project-root');
    const homeDir = resolve('/tmp-home-dir');

    assert.equal(
      resolveDestination('codex', 'project', { projectRoot, homeDir }),
      join(projectRoot, '.agents', 'skills', SKILL_NAME)
    );
    assert.equal(
      resolveDestination('claude', 'project', { projectRoot, homeDir }),
      join(projectRoot, '.claude', 'skills', SKILL_NAME)
    );
    assert.equal(
      resolveDestination('copilot', 'project', { projectRoot, homeDir }),
      join(projectRoot, '.github', 'skills', SKILL_NAME)
    );
    assert.equal(
      resolveDestination('codex', 'user', { projectRoot, homeDir }),
      join(homeDir, '.agents', 'skills', SKILL_NAME)
    );
    assert.equal(
      resolveDestination('claude', 'user', { projectRoot, homeDir }),
      join(homeDir, '.claude', 'skills', SKILL_NAME)
    );
    assert.equal(
      resolveDestination('copilot', 'user', { projectRoot, homeDir }),
      join(homeDir, '.copilot', 'skills', SKILL_NAME)
    );
  });

  it('maps exact project and user destinations for every installable agent', () => {
    const projectRoot = resolve('/tmp-project-root');
    const homeDir = resolve('/tmp-home-dir');

    assert.deepEqual(Object.keys(EXPECTED_PROJECT_DIRS).sort(), [...SUPPORTED_AGENTS].sort());
    assert.deepEqual(Object.keys(EXPECTED_USER_DIRS).sort(), [...SUPPORTED_AGENTS].sort());

    for (const agent of SUPPORTED_AGENTS) {
      assert.equal(
        resolveDestination(agent, 'project', { projectRoot, homeDir }),
        join(projectRoot, ...EXPECTED_PROJECT_DIRS[agent]),
        `Mismatch for ${agent} project destination`
      );
      assert.equal(
        resolveDestination(agent, 'user', { projectRoot, homeDir }),
        join(homeDir, ...EXPECTED_USER_DIRS[agent]),
        `Mismatch for ${agent} user destination`
      );
    }
  });

  it('handles Windows-style absolute paths cleanly via path.join', () => {
    const projectRoot = 'C:\\Users\\Dev\\repo';
    const homeDir = 'C:\\Users\\Dev';
    const dest = resolveDestination('trae', 'user', { projectRoot, homeDir });
    assert.equal(dest, join(resolve(homeDir), '.trae', 'skills', SKILL_NAME));
    assert.equal(isAbsolute(dest), true);
  });

  it('rejects unsupported scopes with a clear explanation', () => {
    const customRegistry = [
      {
        id: 'project-only',
        name: 'Project Only Agent',
        scopes: { project: ['.only', 'skills', SKILL_NAME], user: null },
        scopeNotes: { user: 'No documented user-level skills directory.' },
      },
      {
        id: 'both',
        name: 'Both Scopes Agent',
        scopes: {
          project: ['.agents', 'skills', SKILL_NAME],
          user: ['.agents', 'skills', SKILL_NAME],
        },
      },
    ];

    assert.throws(
      () => resolveDestination('project-only', 'user', { registry: customRegistry }),
      /does not support --scope user: No documented user-level skills directory/
    );

    const plan = planInstall('all', 'user', {
      projectRoot: resolve('/tmp-project-root'),
      homeDir: resolve('/tmp-home-dir'),
      registry: customRegistry,
    });
    assert.equal(plan.destinations.length, 1);
    assert.deepEqual(plan.destinations[0].agents, ['both']);
    assert.deepEqual(plan.excluded, [
      { agent: 'project-only', reason: 'No documented user-level skills directory.' },
    ]);
  });
});

describe('planInstall and deduplication', () => {
  it('deduplicates shared .agents/skills/ destinations for --agent all in both scopes', () => {
    const projectRoot = resolve('/tmp-project-root');
    const homeDir = resolve('/tmp-home-dir');

    const projectPlan = planInstall('all', 'project', { projectRoot, homeDir });
    assert.equal(projectPlan.excluded.length, 0);
    assert.equal(projectPlan.destinations.length, 6);

    const sharedProject = projectPlan.destinations.find(
      (item) => item.destination === join(projectRoot, '.agents', 'skills', SKILL_NAME)
    );
    assert.ok(sharedProject);
    assert.equal(sharedProject.shared, true);
    assert.equal(sharedProject.agents.length, 20);
    assert.equal(sharedProject.agents.includes('claude'), false);
    assert.equal(sharedProject.agents.includes('copilot'), false);
    assert.equal(sharedProject.agents.includes('kilocode'), false);
    assert.equal(sharedProject.agents.includes('droid'), false);
    assert.equal(sharedProject.agents.includes('crush'), false);

    const userPlan = planInstall('all', 'user', { projectRoot, homeDir });
    assert.equal(userPlan.excluded.length, 0);
    assert.equal(userPlan.destinations.length, 6);

    const sharedUser = userPlan.destinations.find(
      (item) => item.destination === join(homeDir, '.agents', 'skills', SKILL_NAME)
    );
    assert.ok(sharedUser);
    assert.equal(sharedUser.shared, true);
    assert.equal(sharedUser.agents.length, 20);
    assert.equal(sharedUser.agents.includes('crush'), true);
    assert.equal(sharedUser.agents.includes('qwen'), true);
    assert.equal(sharedUser.agents.includes('augment'), true);
    assert.equal(sharedUser.agents.includes('kilocode'), false);
    assert.equal(sharedUser.agents.includes('droid'), false);
    assert.equal(sharedUser.agents.includes('trae'), false);
  });
});

describe('installSkill', () => {
  it('copies the complete canonical skill directory without modifying source', async () => {
    const workDir = await makeTempDir();
    const sourceDir = join(workDir, 'source', SKILL_NAME);
    const projectRoot = join(workDir, 'project');
    const homeDir = join(workDir, 'home');

    await mkdir(join(sourceDir, 'references'), { recursive: true });
    await writeFile(join(sourceDir, 'SKILL.md'), '# Test Skill\n', 'utf8');
    await writeFile(join(sourceDir, 'references', 'notes.md'), 'extra reference\n', 'utf8');

    const result = await installSkill({
      agent: 'codex',
      scope: 'project',
      sourceDir,
      projectRoot,
      homeDir,
    });

    const expectedDest = join(projectRoot, '.agents', 'skills', SKILL_NAME);
    assert.equal(result.destinations.length, 1);
    assert.equal(result.destinations[0].destination, expectedDest);
    assert.deepEqual(result.destinations[0].agents, ['codex']);
    assert.equal(result.destinations[0].shared, false);
    assert.equal(await readFile(join(expectedDest, 'SKILL.md'), 'utf8'), '# Test Skill\n');
    assert.equal(
      await readFile(join(expectedDest, 'references', 'notes.md'), 'utf8'),
      'extra reference\n'
    );
    assert.equal(await readFile(join(sourceDir, 'SKILL.md'), 'utf8'), '# Test Skill\n');
  });

  it('installs --agent all into unique deduplicated destinations for both scopes', async () => {
    const workDir = await makeTempDir();
    const projectRoot = join(workDir, 'project');
    const homeDir = join(workDir, 'home');
    const canonicalContent = await readFile(join(DEFAULT_SOURCE_DIR, 'SKILL.md'), 'utf8');

    const projectResult = await installSkill({
      agent: 'all',
      scope: 'project',
      projectRoot,
      homeDir,
    });
    assert.equal(projectResult.destinations.length, 6);
    for (const rel of [
      ['.agents', 'skills', SKILL_NAME],
      ['.claude', 'skills', SKILL_NAME],
      ['.github', 'skills', SKILL_NAME],
      ['.kilo', 'skills', SKILL_NAME],
      ['.factory', 'skills', SKILL_NAME],
      ['.crush', 'skills', SKILL_NAME],
    ]) {
      assert.equal(await readFile(join(projectRoot, ...rel, 'SKILL.md'), 'utf8'), canonicalContent);
    }

    const userResult = await installSkill({
      agent: 'all',
      scope: 'user',
      projectRoot,
      homeDir,
    });
    assert.equal(userResult.destinations.length, 6);
    for (const rel of [
      ['.agents', 'skills', SKILL_NAME],
      ['.claude', 'skills', SKILL_NAME],
      ['.copilot', 'skills', SKILL_NAME],
      ['.kilo', 'skills', SKILL_NAME],
      ['.factory', 'skills', SKILL_NAME],
      ['.trae', 'skills', SKILL_NAME],
    ]) {
      assert.equal(await readFile(join(homeDir, ...rel, 'SKILL.md'), 'utf8'), canonicalContent);
    }
  });

  it('protects existing destinations atomically unless --force is passed', async () => {
    const workDir = await makeTempDir();
    const projectRoot = join(workDir, 'project');
    const homeDir = join(workDir, 'home');
    const claudeDest = join(projectRoot, '.claude', 'skills', SKILL_NAME);

    await mkdir(claudeDest, { recursive: true });
    await writeFile(join(claudeDest, 'SKILL.md'), 'existing custom content\n', 'utf8');
    await writeFile(join(claudeDest, 'stale.txt'), 'stale\n', 'utf8');

    await assert.rejects(
      () => installSkill({ agent: 'claude', scope: 'project', projectRoot, homeDir }),
      /Destination already exists/
    );
    assert.equal(await readFile(join(claudeDest, 'SKILL.md'), 'utf8'), 'existing custom content\n');

    // Atomic preflight: no other destination is written when one blocks --agent all
    await assert.rejects(
      () => installSkill({ agent: 'all', scope: 'project', projectRoot, homeDir }),
      /Destination already exists/
    );
    assert.equal(existsSync(join(projectRoot, '.agents', 'skills', SKILL_NAME)), false);
    assert.equal(existsSync(join(projectRoot, '.github', 'skills', SKILL_NAME)), false);
    assert.equal(existsSync(join(projectRoot, '.kilo', 'skills', SKILL_NAME)), false);
    assert.equal(existsSync(join(projectRoot, '.factory', 'skills', SKILL_NAME)), false);
    assert.equal(existsSync(join(projectRoot, '.crush', 'skills', SKILL_NAME)), false);

    // Explicit --force replaces only the requested destination and removes stale files
    await installSkill({ agent: 'claude', scope: 'project', force: true, projectRoot, homeDir });
    assert.equal(existsSync(join(claudeDest, 'stale.txt')), false);
    assert.equal(
      await readFile(join(claudeDest, 'SKILL.md'), 'utf8'),
      await readFile(join(DEFAULT_SOURCE_DIR, 'SKILL.md'), 'utf8')
    );
    assert.equal(existsSync(join(projectRoot, '.agents', 'skills', SKILL_NAME)), false);
  });

  it('refuses to overwrite or nest the canonical source directory', async () => {
    const workDir = await makeTempDir();
    const projectRoot = join(workDir, 'repo');
    const homeDir = join(workDir, 'home');
    const canonicalInProject = join(projectRoot, '.agents', 'skills', SKILL_NAME);

    await mkdir(canonicalInProject, { recursive: true });
    await writeFile(join(canonicalInProject, 'SKILL.md'), '# Canonical\n', 'utf8');

    await assert.rejects(
      () =>
        installSkill({
          agent: 'codex',
          scope: 'project',
          force: true,
          sourceDir: canonicalInProject,
          projectRoot,
          homeDir,
        }),
      /Refusing to overwrite or nest canonical skill source/
    );
    assert.equal(await readFile(join(canonicalInProject, 'SKILL.md'), 'utf8'), '# Canonical\n');
  });

  it('fails with an error if the canonical skill source is missing', async () => {
    const workDir = await makeTempDir();
    await assert.rejects(
      () =>
        installSkill({
          agent: 'codex',
          scope: 'project',
          sourceDir: join(workDir, 'does-not-exist'),
          projectRoot: join(workDir, 'project'),
          homeDir: join(workDir, 'home'),
        }),
      /Canonical skill directory not found/
    );
  });
});

describe('CLI interface', () => {
  it('prints --list-agents with destinations, shared info, limitations, and excluded agents', async () => {
    const rendered = renderAgentList();
    assert.match(rendered, /Supported agents: 25/);
    assert.match(rendered, /codex — Codex \[runtime verified\]/);
    assert.match(rendered, /trae — Trae \[opt-in setting\]/);
    assert.match(rendered, /zed — Zed \[trusted workspace\]/);
    assert.match(rendered, /shared: 20 agents/);
    assert.match(rendered, /\[officially-documented\]/);
    assert.match(rendered, /\[official-source\]/);
    assert.match(rendered, /Continue:/);
    assert.match(rendered, /Aider:/);
    assert.match(rendered, /Amazon Q Developer CLI:/);

    let out = '';
    const code = await main(['--list-agents'], { stdout: (t) => (out += t), stderr: () => {} });
    assert.equal(code, 0);
    assert.equal(out, rendered);
  });

  it('rejects missing, invalid, and unexpected arguments with exit code 2', async () => {
    for (const argv of [
      [],
      ['--agent', 'codex'],
      ['--scope', 'project'],
      ['--agent', 'unknown', '--scope', 'project'],
      ['--agent', 'continue', '--scope', 'project'],
      ['--agent', 'aider', '--scope', 'project'],
      ['--agent', 'codex', '--scope', 'global'],
      ['--agent', 'codex', '--scope', 'project', '--bogus'],
      ['--agent', 'codex', '--scope', 'project', 'extra-arg'],
    ]) {
      assert.equal(parseInstallerArgs(argv).kind, 'error', `Expected error for: ${argv.join(' ')}`);

      let err = '';
      const code = await main(argv, { stdout: () => {}, stderr: (t) => (err += t) });
      assert.equal(code, 2);
      assert.ok(err.trim().length > 0);
    }
  });

  it('reports skipped unsupported scopes in --agent all and rejects direct unsupported scope', async () => {
    const workDir = await makeTempDir();
    const projectRoot = join(workDir, 'project');
    const homeDir = join(workDir, 'home');
    const customRegistry = [
      {
        id: 'project-only',
        name: 'Project Only',
        scopes: { project: ['.only', 'skills', SKILL_NAME], user: null },
        scopeNotes: { user: 'Only project scope is documented.' },
      },
      {
        id: 'shared',
        name: 'Shared Agent',
        scopes: {
          project: ['.agents', 'skills', SKILL_NAME],
          user: ['.agents', 'skills', SKILL_NAME],
        },
      },
    ];

    let err = '';
    const directCode = await main(['--agent', 'project-only', '--scope', 'user'], {
      registry: customRegistry,
      projectRoot,
      homeDir,
      stdout: () => {},
      stderr: (t) => (err += t),
    });
    assert.equal(directCode, 1);
    assert.match(err, /does not support --scope user/);

    let out = '';
    const allCode = await main(['--agent', 'all', '--scope', 'user'], {
      registry: customRegistry,
      projectRoot,
      homeDir,
      stdout: (t) => (out += t),
      stderr: () => {},
    });
    assert.equal(allCode, 0);
    assert.match(out, /Skipped project-only \(user scope unsupported\): Only project scope is documented\./);
    assert.equal(existsSync(join(homeDir, '.agents', 'skills', SKILL_NAME, 'SKILL.md')), true);
  });

  it('prints shared destination report and enforces overwrite protection via subprocess', async () => {
    const workDir = await makeTempDir();
    const projectRoot = join(workDir, 'project');
    await mkdir(projectRoot, { recursive: true });
    const scriptPath = fileURLToPath(new URL('./install-skill.mjs', import.meta.url));

    const okRun = spawnSync(
      process.execPath,
      [scriptPath, '--agent', 'all', '--scope', 'project'],
      { cwd: projectRoot, encoding: 'utf8' }
    );
    assert.equal(okRun.status, 0);
    assert.match(okRun.stdout, /shared by 20 agents/);
    assert.ok(okRun.stdout.includes(join(projectRoot, '.agents', 'skills', SKILL_NAME)));
    assert.ok(okRun.stdout.includes(join(projectRoot, '.claude', 'skills', SKILL_NAME)));
    assert.ok(okRun.stdout.includes(join(projectRoot, '.github', 'skills', SKILL_NAME)));
    assert.ok(okRun.stdout.includes(join(projectRoot, '.kilo', 'skills', SKILL_NAME)));
    assert.ok(okRun.stdout.includes(join(projectRoot, '.factory', 'skills', SKILL_NAME)));
    assert.ok(okRun.stdout.includes(join(projectRoot, '.crush', 'skills', SKILL_NAME)));

    const conflictRun = spawnSync(
      process.execPath,
      [scriptPath, '--agent', 'codex', '--scope', 'project'],
      { cwd: projectRoot, encoding: 'utf8' }
    );
    assert.notEqual(conflictRun.status, 0);
    assert.match(conflictRun.stderr, /Destination already exists/);

    const forceRun = spawnSync(
      process.execPath,
      [scriptPath, '--agent', 'copilot', '--scope', 'project', '--force'],
      { cwd: projectRoot, encoding: 'utf8' }
    );
    assert.equal(forceRun.status, 0);
    assert.ok(forceRun.stdout.includes(join(projectRoot, '.github', 'skills', SKILL_NAME)));
  });
});
