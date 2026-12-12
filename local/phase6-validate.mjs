/** Phase 6 integration gate. Run from the existing SeaBreeze project root.
 * Never starts servers, touches production DB, pushes, merges or edits live files.
 * Optional --db uses only the previously prepared local PostgreSQL 127.0.0.1:5433.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';

const patches = [
  ['performance/phase-6-route-metrics', '00fa333ad4ccac01019350937cf6e8e311a893de'],
  ['performance/phase-6-prefilter-timing', '1c0fa9235c6d859a1c6aebc723dc8b4d9eb359a6'],
  ['performance/phase-6-contractor-report-batch', '7f821859ad43da39793e12b5d1f834604c7d2f0b'],
  ['performance/phase-6-live-change-scan', '85842eaadfb9f6316f6d89a6746f3daf7b724364'],
  ['performance/phase-6-bot-list-waves', '6b2fec38c227d218fac5784b753e0d0627ef69a1'],
  ['performance/phase-6-dashboard-measures', '95a31403ed69fc1300d8d7b5e74c890a2e29c1e8'],
  ['performance/phase-6-local-built', 'a12bcf4f19588f781d5c4e7d231a1e594e0d5461'],
];
// Explicitly allow only the two known local unstaged files. Never commit them.
const localFiles = [
  'artifacts/api-server/src/index.ts',
  'artifacts/seabreeze-panel/src/pages/on-site.tsx',
];
function changedLocalFiles(status) {
  const entries = status.split('\0').filter(Boolean);
  const allowed = new Set(localFiles.map(file => ' M ' + file));
  ensure(entries.every(entry => allowed.has(entry)) &&
    new Set(entries).size === entries.length, 'Unexpected local changes. Nothing has been changed.');
  return entries.map(entry => entry.slice(3));
}
const withDb = process.argv.includes('--db');
let checkout, base, head, stage = 'preflight';
const completed = [];
function ensure(ok, message) { if (!ok) throw new Error(message); }
function git(args, cwd = process.cwd(), capture = true) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', shell: false });
  ensure(r.status === 0, 'Git operation failed: ' + args[0]);
  return capture ? r.stdout.trimEnd() : '';
}
function checkLocalDb() {
  let a, b;
  try { a = new URL(process.env.DATABASE_URL ?? ''); b = new URL(process.env.TEST_DATABASE_URL ?? ''); }
  catch { throw new Error('Set the two local test database environment variables first.'); }
  for (const u of [a, b]) ensure(['postgres:', 'postgresql:'].includes(u.protocol) && u.hostname === '127.0.0.1' && u.port === '5433' && u.username === 'postgres' && u.password && !u.search && !u.hash, 'Only the dedicated loopback PostgreSQL on port 5433 is accepted.');
  ensure(a.pathname === '/postgres' && b.pathname === '/seabreeze_test', 'Unexpected test database names.');
  // Existing labelled test databases are not reused. This run gets its own prefix.
  b.pathname = '/sb6_' + randomBytes(5).toString('hex') + '_test';
  return { DATABASE_URL: a.href, TEST_DATABASE_URL: b.href };
}
function isolatedEnv(extra = {}) {
  const allowed = new Set(['PATH','PATHEXT','SYSTEMROOT','WINDIR','COMSPEC','USERPROFILE','HOMEDRIVE','HOMEPATH','HOME','APPDATA','LOCALAPPDATA','TEMP','TMP','TMPDIR','LANG','LC_ALL','TERM','PNPM_HOME','PROGRAMFILES','PROGRAMFILES(X86)','PROGRAMDATA','OS','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE']);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key.toUpperCase())));
  return { ...env, ...extra };
}
function run(command, args, cwd, env, label) {
  stage = label;
  console.log('\n=== ' + label + ' ===');
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit', shell: false });
  ensure(result.status === 0, label + ' failed or was interrupted.');
  completed.push(label);
}
try {
  ensure(process.argv.slice(2).every(x => x === '--db'), 'Unknown option. Use no argument or --db.');
  const root = git(['rev-parse', '--show-toplevel']);
  ensure(git(['branch', '--show-current'], root) === 'independent-system', 'Expected independent-system branch.');
  const origin = git(['remote', 'get-url', 'origin'], root);
  ensure(/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)terezipostu\/seabreeze(?:\.git)?\/?$/i.test(origin), 'Unexpected origin repository.');
  base = git(['rev-parse', 'HEAD'], root);
  const status = git(['status', '--porcelain=v1', '-z', '--untracked-files=normal'], root);
  const dirty = changedLocalFiles(status);
  const snapshots = dirty.map(file => {
    const absolute = path.join(root, file);
    ensure(lstatSync(absolute).isFile(), 'Expected a regular local file: ' + file);
    return { file, bytes: readFileSync(absolute) };
  });
  console.log('Preserving local unstaged files: ' + (dirty.join(', ') || 'none'));
  const dbEnv = withDb ? checkLocalDb() : {};
  const helper = await import(pathToFileURL(path.join(root, 'local/startup-utils.mjs')).href);
  const pnpm = helper.resolvePnpm(process.platform, process.env.npm_execpath, process.execPath, existsSync);
  stage = 'fetch pinned patches';
  for (const [branch, sha] of patches) {
    git(['fetch', '--no-tags', 'origin', 'refs/heads/' + branch], root, false);
    ensure(git(['rev-parse', 'FETCH_HEAD'], root) === sha, 'Unexpected remote commit: ' + branch);
  }
  const sandbox = mkdtempSync(path.join(tmpdir(), 'seabreeze-phase6-'));
  checkout = path.join(sandbox, 'checkout');
  const hooks = path.join(sandbox, 'empty-hooks');
  mkdirSync(hooks);
  stage = 'create isolated checkout';
  git(['-c', 'core.hooksPath=' + hooks, 'worktree', 'add', '--detach', checkout, base], root, false);
  for (const [branch, sha] of patches) {
    stage = 'cherry-pick ' + branch;
    git(['-c', 'core.hooksPath=' + hooks, '-c', 'user.name=SeaBreeze Validation', '-c', 'user.email=validation@localhost', 'cherry-pick', sha], checkout, false);
  }
  head = git(['rev-parse', 'HEAD'], checkout);
  for (const { file, bytes } of snapshots) {
    // If a patch also edits a local file, stop rather than hiding that change.
    ensure(git(['diff', '--name-only', base, head, '--', file], checkout) === '',
      'A phase 6 patch overlaps a protected local file: ' + file);
    const target = path.join(checkout, file);
    ensure(lstatSync(target).isFile(), 'Expected a regular file in the isolated checkout: ' + file);
    writeFileSync(target, bytes);
  }
  ensure(!existsSync(path.join(checkout, '.env')) && !existsSync(path.join(checkout, 'local-data')), 'Unexpected private files in isolated checkout.');
  const env = isolatedEnv({ CI: 'true', NODE_ENV: 'test', LOG_LEVEL: 'silent' });
  const p = (args, label, extra = {}) => run(pnpm.command, [...pnpm.prefix, ...args], checkout, { ...env, ...extra }, label);
  p(['install', '--offline', '--frozen-lockfile'], 'Install locked dependencies (offline)');
  run(process.execPath, ['--test','local/startup-utils.test.mjs','local/shutdown-utils.test.mjs','local/panel-built.test.mjs'], checkout, env, 'Local server tests');
  p(['--filter','@workspace/api-server','exec','tsx','--test','src/lib/performance-stats.test.ts'], 'API metric tests');
  p(['run','typecheck'], 'Workspace typecheck');
  p(['--filter','@workspace/api-server','run','build'], 'API build');
  p(['--filter','@workspace/seabreeze-panel','run','build'], 'Compiled panel build', {NODE_ENV:'production',PORT:'5173',BASE_PATH:'/',VITE_SEABREEZE_LOCAL_BUILT:'1'});
  if (withDb) {
    const dbTests = [
      'src/lib/hauling/contractor-reports.test.ts',
      'src/routes/hauling-summary-reset.test.ts',
      'src/lib/hauling/operations/operations.test.ts',
      'src/lib/reports/reports.test.ts',
      'src/routes/field-roles.test.ts',
      'src/routes/warehouse-request-filters.test.ts',
      'src/routes/bot-request-flow.test.ts',
      'src/routes/bot.test.ts',
    ];
    for (const file of dbTests) p(['--filter','@workspace/api-server','exec','tsx','--test',file], 'Isolated test: ' + file, dbEnv);
    p(['--filter','@workspace/api-server','exec','tsx','--test','--test-name-pattern=Uğursuz, natamam|optional receipt prefilter|optional sync timings','src/lib/hauling/sync.test.ts'], 'Selected isolated sync tests', dbEnv);
  }
  ensure(git(['rev-parse','HEAD'], root) === base, 'Live branch changed during validation.');
  ensure(git(['status', '--porcelain=v1', '-z', '--untracked-files=normal'], root) === status,
    'Live working-tree status changed during validation; results require review.');
  for (const { file, bytes } of snapshots) {
    ensure(readFileSync(path.join(root, file)).equals(bytes),
      'A protected local file changed during validation: ' + file);
    ensure(readFileSync(path.join(checkout, file)).equals(bytes),
      'A protected copy changed during validation: ' + file);
  }
  const report = { result: withDb ? 'SELECTED_TESTS_PASSED' : 'BUILD_AND_UNIT_TESTS_PASSED_DB_NOT_RUN', base, head, checkout, preservedLocalFiles: dirty, completed, databaseTests: withDb, liveDeployment: false };
  writeFileSync(path.join(sandbox, 'validation.json'), JSON.stringify(report, null, 2));
  console.log('\n' + JSON.stringify(report, null, 2));
  console.log('Live server and working files were not modified. Do not deploy yet.');
} catch (error) {
  console.error('\nVALIDATION STOPPED at ' + stage + ': ' + (error?.message ?? 'unknown'));
  if (checkout) console.error('Isolated checkout retained: ' + checkout);
  console.error('No merge, push, live restart or deployment was attempted.');
  process.exitCode = 1;
}
