import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const launcher = readFileSync(new URL('./SeaBreeze_Baslat.cmd', import.meta.url), 'utf8');
const lines = launcher.split(/\r?\n/);
function embedded(name) {
  const prefix = 'set "' + name + '=';
  let code = '';
  for (const line of lines) {
    if (!line.startsWith(prefix)) continue;
    const next = line.slice(prefix.length, -1);
    if (next) code = next.replace('%' + name + '%', () => code);
  }
  assert.ok(code.length > 0 && code.length < 8000);
  assert.doesNotMatch(code, /[%"]/);
  return code;
}

const check = embedded('SB_CHECK');

function fixture(t, branch, modes) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'sb panel '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', branch);
  git('-c', 'user.email=fixture@localhost', '-c', 'user.name=Fixture',
    '-c', 'commit.gpgSign=false', 'commit', '-q', '--allow-empty', '-m', 'fixture');
  mkdirSync(path.join(cwd, 'local'));
  const scripts = {};
  for (const mode of modes) scripts['local:' + mode] = 'node local/run.mjs ' + (mode === 'dev' ? 'dev' : 'built');
  writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ scripts }));
  writeFileSync(path.join(cwd, 'local/run.mjs'), '');
  if (modes.includes('built') || modes.includes('start')) writeFileSync(path.join(cwd, 'local/panel-built.mjs'), '');
  function choose(tried = '0', pinned, extra = {}) {
    const env = { ...process.env, SB_TRIED: tried, SB_FIX: pinned || "f".repeat(40), ...extra };
    const result = spawnSync(process.execPath, ['-e', check], { cwd, env, encoding: 'utf8' });
    assert.notEqual(result.status, 1, result.stderr);
    const jump = lines.find(l => l.startsWith('if "%SB_RESULT%"=="' + result.status + '" goto '));
    assert.ok(jump, 'Missing CMD route for ' + result.status);
    const label = jump.split(' goto ')[1];
    assert.ok(lines.includes(':' + label));
    return label;
  }
  return { cwd, git, choose };
}

test('new installs can run offline on any branch, including a detached checkout', t => {
  const { git, choose } = fixture(t, 'main', ['start','built','dev']);
  assert.equal(choose(), 'ready');
  git('switch', '--detach', '-q');
  assert.equal(choose(), 'ready');
  assert.equal(git('branch', '--show-current'), '');
});

test('an older installation on another branch can open without merging or switching branches', t => {
  const { git, choose } = fixture(t, 'office-local', ['built','dev']);
  const head = git('rev-parse', 'HEAD');
  assert.equal(choose(), 'built');
  assert.equal(git('branch','--show-current'), 'office-local');
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(fixture(t, 'main', ['dev']).choose(), 'dev');
});

test('only the expected branch tries to upgrade, and only once', t => {
  const { choose } = fixture(t, 'independent-system', ['built','dev']);
  assert.equal(choose(), 'upgrade');
  assert.equal(choose('1'), 'built');
  const current = fixture(t, 'independent-system', ['start']);
  assert.equal(current.choose(), 'upgrade');
  assert.equal(current.choose('1'), 'ready');
  assert.equal(current.choose('0', current.git('rev-parse','HEAD')), 'ready');
  assert.ok(launcher.includes('git show %SB_FIX%:local/upgrade-9b76709.cjs | node - %SB_FIX%'));
});

test('a pending merge blocks all launch modes', t => {
  const { cwd, git, choose } = fixture(t, 'office-local', ['start']);
  writeFileSync(path.join(cwd,'.git','MERGE_HEAD'), git('rev-parse','HEAD')+'\n');
  assert.equal(choose(), 'unfinished');
  assert.equal(choose('1'), 'unfinished');
});

test('missing runtime files or missing launch scripts give explicit errors', t => {
  const { cwd, choose } = fixture(t, 'main', ['dev']);
  writeFileSync(path.join(cwd,'local/run.mjs'), 'import "./startup-utils.mjs";');
  assert.equal(choose(), 'incomplete');
  assert.equal(fixture(t, 'main', []).choose(), 'no_script');
});

test('the browser can recognize both the built entry and Vite', () => {
  const open = embedded('SB_OPEN');
  assert.ok(open.includes('/assets/index-') && open.includes('/src/main.tsx') && open.includes('/api/healthz'));
  assert.equal(spawnSync(process.execPath, ['--check','-'], { input: open }).status, 0);
});

test('without Git only the installed version is selected and unfinished work is protected', t => {
  const { cwd, choose } = fixture(t, 'independent-system', ['start']);
  const absent = { SB_NO_GIT: '1', SB_GIT: path.join(cwd, 'absent.exe'), PATH: '' };
  assert.equal(choose('0', undefined, absent), 'ready');
  writeFileSync(path.join(cwd, '.git', 'MERGE_HEAD'), 'unfinished');
  assert.equal(choose('0', undefined, absent), 'unfinished');
});

test('without Git, committed conflict markers in the previously broken files still block launch', t => {
  const { cwd, choose } = fixture(t, 'main', ['dev']);
  for (const file of ['lib/debounced-filter.ts', 'components/sb/shell.tsx']) {
    const full = path.join(cwd, 'artifacts/seabreeze-panel/src', file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, 'import "react";\r\n<<<<<<< HEAD\r\n');
    assert.equal(choose('0', undefined, { SB_NO_GIT: '1', PATH: '' }), 'unfinished');
    rmSync(full);
  }
});

test('the pinned install can upgrade and start before any legacy pnpm requirement', () => {
  assert.doesNotMatch(launcher, /^where |goto no_tools/im);
  assert.ok(launcher.includes('%%~$PATH:I') && launcher.includes('%ProgramFiles%\\nodejs'));
  assert.ok(launcher.includes('%LOCALAPPDATA%\\Programs\\Git\\cmd'));
  assert.ok(launcher.includes('%APPDATA%\\npm'));
  const upgrade = launcher.slice(launcher.indexOf('\n:upgrade'), launcher.indexOf('\n:fallback'));
  assert.doesNotMatch(upgrade, /pnpm/i);
  assert.ok(upgrade.includes('"%SB_NODE%" local\\run.mjs indexes'));
  assert.ok(launcher.includes('"%SB_NODE%" local\\run.mjs %SB_ACTION%'));
  assert.ok(launcher.includes('if defined SB_DIRECT goto open_browser'));
  assert.ok(launcher.includes('if not defined SB_NODE goto no_node'));
  for (const line of lines) {
    const jump = line.match(/(?:^| )goto ([a-z_]+)$/i);
    if (jump) assert.ok(lines.includes(':' + jump[1]), line);
  }
});
