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
  assert.ok(launcher.includes('set "SB_INDEXES="'));
  assert.ok(upgrade.includes('set "SB_INDEXES=--check-indexes"'));
  assert.ok(launcher.includes('"%SB_NODE%" local\\run.mjs %SB_ACTION% %SB_INDEXES%'));
  assert.ok(launcher.includes('if defined SB_DIRECT goto open_browser'));
  assert.ok(launcher.includes('if not defined SB_NODE goto no_node'));
  for (const line of lines) {
    const jump = line.match(/(?:^| )goto ([a-z_]+)$/i);
    if (jump) assert.ok(lines.includes(':' + jump[1]), line);
  }
});

test('reopening probes the configured loopback panel before upgrade and never opens unrelated services', async t => {
  const { createServer } = await import('node:http');
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const { cwd } = fixture(t, 'main', ['start']);
  let html = '<title>SeaBreeze Construction</title><script src="/assets/index-demo.js"></script>';
  let status = 'ok';
  const server = createServer((req, res) => {
    if (req.url === '/api/healthz') res.end(JSON.stringify({ status }));
    else res.end(html);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const port = server.address().port;
  writeFileSync(path.join(cwd, '.env'), 'PANEL_PORT="' + port + '"\r\n');
  async function probe(code, shouldOpen) {
    const mock = "require('node:child_process').spawn=(exe,args)=>{console.log('OPEN',exe,args[0]);return {on(){},unref(){}}};";
    const child = spawn(process.execPath, ['-e', mock + embedded('SB_OPEN'), 'reopen'], { cwd, timeout: 5000 });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', b => { output += b; });
    assert.equal((await once(child, 'close'))[0], code, output);
    assert.equal(output.includes('OPEN explorer.exe http://localhost:' + port + '/'), shouldOpen, output);
  }
  await probe(42, true);
  status = 'unavailable';
  await probe(43, false);
  status = 'ok';
  html = '<script src="/assets/index-other.js"></script>';
  await probe(0, false);
  html = '<title>SeaBreeze Construction</title><script src="/src/main.tsx"></script>';
  await probe(42, true);
  assert.ok(launcher.indexOf('"%SB_NODE%" -e "%SB_OPEN%" reopen') < launcher.indexOf('git fetch'));
});

test('only recognized compiled launchers qualify for the no-pnpm bridge, with either line ending', t => {
  const { cwd } = fixture(t, 'office-local', ['start']);
  const original = readFileSync(new URL('./run.mjs', import.meta.url), 'utf8');
  const checkOld = source => {
    writeFileSync(path.join(cwd, 'local/run.mjs'), source);
    return spawnSync(process.execPath, ['-e', embedded('SB_OLD')], { cwd }).status;
  };
  assert.equal(checkOld(original.replace(/\r?\n/g, '\r\n')), 0);
  assert.equal(checkOld(original.replace(/\r\n/g, '\n')), 0);
  assert.equal(checkOld(original + '\n// modified'), 1);
});

test('compatibility build runs only the two fixed workspace commands and cleans up on failure', t => {
  const { cwd } = fixture(t, 'main', ['start']);
  const temp = path.join(cwd, 'temp & test');
  mkdirSync(temp);
  writeFileSync(path.join(cwd, 'local/run.mjs'), [
    "import { spawnSync } from 'node:child_process';",
    "import assert from 'node:assert/strict';",
    "import { writeFileSync } from 'node:fs';",
    "assert.equal(process.argv[2], 'built');",
    "const entry = process.env.npm_execpath;",
    "writeFileSync('entry.txt', entry);",
    "for(const args of [['--filter','@workspace/db','run','push'],['--filter','@workspace/api-server','run','dev'],['--filter','@workspace/seabreeze-panel','run','build','extra']]) {",
    "assert.equal(spawnSync(process.execPath, [entry, ...args]).status,2);}",
    "process.exit(7);",
  ].join('\n'));
  const result = spawnSync(process.execPath, ['-e', embedded('SB_BUILD')], {
    cwd, env: { ...process.env, PATH: '', TMP: temp, TEMP: temp, TMPDIR: temp }, encoding: 'utf8',
  });
  assert.equal(result.status, 7, result.stderr);
  const entry = readFileSync(path.join(cwd, 'entry.txt'), 'utf8');
  assert.equal(path.dirname(path.dirname(entry)), temp);
  assert.throws(() => readFileSync(entry), { code: 'ENOENT' });
});

test('all Git state files still block upgrade after batching path checks', t => {
  const { cwd, git, choose } = fixture(t, 'independent-system', ['start']);
  for (const name of ['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-merge','rebase-apply']) {
    const file = path.resolve(cwd, git('rev-parse', '--git-path', name));
    if (name.startsWith('rebase-')) mkdirSync(file);
    else writeFileSync(file, 'pending');
    assert.equal(choose(), 'unfinished', name);
    rmSync(file, { recursive: true, force: true });
  }
  assert.equal(choose(), 'upgrade');
});

test('a checkout needing timing support must have the module before starting', t => {
  const { cwd, choose } = fixture(t, 'main', ['start']);
  writeFileSync(path.join(cwd, 'local/run.mjs'), "import('./timing.mjs');");
  assert.equal(choose(), 'incomplete');
  writeFileSync(path.join(cwd, 'local/timing.mjs'), '');
  assert.equal(choose(), 'ready');
});

test('fresh startup waits for the API and reports readiness before a single browser launch', t => {
  const { cwd } = fixture(t, 'independent-system', ['start']);
  writeFileSync(path.join(cwd, '.env'), 'PANEL_PORT=41234\r\n');
  const mock = [
    "let attempts=0;",
    "global.fetch=async url=>({ok:true,text:async()=>url.endsWith('/api/healthz')?",
    "JSON.stringify({status:++attempts===1?'starting':'ok'}):'SeaBreeze Construction /assets/index-app.js'});",
    "require('node:child_process').spawn=(exe,args)=>{console.log('OPEN',attempts,args[0]);return {on(){},unref(){}}};",
  ].join('');
  const r = spawnSync(process.execPath, ['-e', mock + embedded('SB_OPEN')], { cwd, encoding: 'utf8', timeout: 5000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Panel və API hazırdır — \d+ ms/);
  assert.equal(r.stdout.match(/OPEN/g)?.length, 1);
  assert.match(r.stdout, /OPEN 2 http:\/\/localhost:41234\//);
});

test('a divergent install launches the separate pinned copy without trying to merge it', () => {
  const section = (start, end) => launcher.slice(launcher.indexOf('\n:' + start), launcher.indexOf('\n:' + end));
  const selection = section('pinned', 'fallback');
  assert.match(selection, /git merge-base --is-ancestor HEAD %SB_FIX%[^\n]*\r?\nif errorlevel 2 goto fallback\r?\nif errorlevel 1 goto release_copy/);
  assert.match(selection, /git diff --quiet HEAD --\r?\nif errorlevel 2 goto fallback\r?\nif errorlevel 1 goto release_copy/);
  const copy = section('release_copy', 'built');
  assert.match(copy, /git show %SB_FIX%:local\/release-copy.cjs \| "%SB_NODE%" - %SB_FIX%/);
  assert.ok(copy.includes('set "SB_COPY=.cache\\sb-%SB_FIX:~0,12%"'));
  assert.match(copy, /if exist .*\.local-api\.json" goto copy_ready\r?\nset "SB_INDEXES=--check-indexes"/);
  assert.doesNotMatch(copy, /run\.mjs" indexes/);
  assert.ok(copy.includes('goto options'));
  assert.doesNotMatch(copy, /git (merge|switch|checkout|reset|clean)\b/);
  assert.ok(section('open_browser', 'run_copy').includes('if defined SB_COPY goto run_copy'));
  assert.ok(section('run_copy', 'legacy_start').includes('"%SB_NODE%" "%SB_COPY%\\local\\run.mjs" built --installed %SB_INDEXES%'));
  assert.ok(section('fallback', 'release_copy').includes("goto failed"));
});
