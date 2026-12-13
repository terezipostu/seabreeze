// One-time bridge for existing Windows installations with independently
// cherry-picked performance patches. Run from the project root. ASCII so that
// Windows PowerShell can pass it to node through a pipe without encoding loss.
'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const release = '9b76709cc253c7e8280f4e4043cacbd2badd7cd1';
const previous = '2d4efc629dfdaddbfd7f455c4a056a09a24a8884';
const server = 'artifacts/api-server/src/index.ts';
const bridge = 'b313affde24af6c670f7235cee670dde828973fd';
const markers = /^(?:<<<<<<< |=======\r?$|>>>>>>> |\|{7} )/m;

// Only replace exact files from the earlier trial and intermediate report
// revisions. Unknown conflicts stop before changing the checkout or index.
const older = new Map([
  ['artifacts/api-server/src/lib/hauling/sync.ts', ['721a14d8c73454dfa4609596360d8b21fe2d5e88']],
  ['artifacts/api-server/src/lib/hauling/sync.test.ts', ['daf5b256658acbd8d2725abe39906e186e4174c9']],
  ['artifacts/api-server/src/lib/hauling/receipt-prefilter.ts', ['ba710c9dc9c2246dfdac4c673083781df9f26ebe']],
  ['local/run.mjs', ['b383282770480fc48595e65c33c85ef45ce6b325', 'f9a0575d99af8eb8ea3366c91e7b91af1e0ab2b8', 'e50bd886dba8f36a3882a23c48e5bbd026a4dec0']],
  ['local/panel-built.mjs', ['7b240f51f0cc87ec46fa3045a0f97910f9d4c4af']],
  ['local/panel-built.test.mjs', ['710f103596bc6c3e6532fb3587f0fee340651490']],
  ['docs/performance/phase-6-local-built.md', ['26930bfb6535e5f0dff20a63b0f9523f711da8a2']],
  ['package.json', ['299ce34a35a7f43c9ca3d09255c95a5b4711200b']],
  ['artifacts/api-server/src/lib/record-measures.ts', ['a19ba4a7637e9198612f7c1e7324690cb319be2c']],
  ['artifacts/api-server/src/lib/hauling/queries.ts', ['f3c26fd2f22c6af6980e75038efc6fb9da8644e2']],
  ['artifacts/api-server/src/lib/reports/reports.test.ts', ['6f89151da2833b7bf1f5533ae3eae5465fb3acb0', '7c6d444177553b4e2c98f00b0499b83a8443bfd2']],
  ['artifacts/api-server/src/routes/dashboard.ts', ['8cf93edbd53758c1f238dff93330c1e359ad6ae6', '2d274dd0b5f172d47af8410385d1e8bc41bcd670']],
  ['artifacts/api-server/src/lib/bot-records.ts', ['0fd63240fc617ae3784650d17f3280f9925ac4f7']],
]);
function check(ok, message) { if (!ok) throw new Error(message); }
function run(args, env = process.env, allowed = [0]) {
  const r = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 8*1024*1024, windowsHide: true, env });
  check(allowed.includes(r.status), r.stderr?.trim() || r.error?.message || ('Git: ' + args[0]));
  return r;
}
const git = (...args) => run(args).stdout.trimEnd();
const fileList = (...args) => run(args).stdout.split('\0').filter(Boolean);
const source = (ref, file) => git('show', ref + ':' + file);
const blob = (ref, file) => git('rev-parse', ref + ':' + file);

function keepServer(head) {
  // The local API may already have both graceful shutdown and pool metrics.
  // Preserve its code verbatim when it contains the same shutdown implementation.
  const actual = source(head, server);
  const pool = 'import { pool } from "@workspace/db";';
  const normalize = text => text.replace(pool, '').replace(/\s+/g, ' ').trim();
  const base = actual.replace(/  \/\/ Observe the existing pool[^]*?  poolMetrics\.unref\(\);\r?\n/, '');
  return actual.split(pool).length === 2 && !markers.test(actual) &&
    (normalize(base) === normalize(source(release, server)) ||
     (blob(head, server).startsWith('cb3b042') && actual.includes('poolMetrics.unref();') &&
      actual.includes('seabreeze:shutdown') && actual.includes('shutdownWork.track(startHaulingOperations())')));
}

function prepare(head, target) {
  const r = run(['merge-tree','--write-tree','--name-only','-z',head,target], process.env, [0,1]);
  const [tree, ...conflicts] = r.stdout.split('\0\0')[0].split('\0').filter(Boolean);
  check(/^[a-f0-9]{40}$/.test(tree), 'Git merge-tree neticesi taninmadi.');
  if (!r.status) return tree;
  check(conflicts.length, 'Git birlesdirmesi yoxlanmadi.');
  const choices = new Map();
  const unknown = [];
  for (const file of conflicts) {
    if (file === server && keepServer(head)) choices.set(file, head);
    else if (older.has(file) && older.get(file).includes(blob(head,file))) choices.set(file, target);
    else unknown.push(file);
  }
  check(!unknown.length, 'Ferqli yerli fayllar qorundu: ' + unknown.join(', '));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seabreeze-merge-'));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(dir, 'index') };
  try {
    run(['read-tree', tree], env);
    for (const [file, ref] of choices) {
      check(git('ls-tree',ref,'--',file).startsWith('100644 blob '), 'Fayl novu ferqlidir: '+file);
      run(['update-index','--cacheinfo','100644,' + blob(ref,file) + ',' + file], env);
    }
    console.log('Yoxlanmis birlesmeler:', choices.size);
    return run(['write-tree'], env).stdout.trim();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function upgrade() {
  check(!process.env.GIT_INDEX_FILE, 'Xususi Git indeksi aktivdir.');
  check(!git('rev-parse','--show-prefix') && git('branch','--show-current') === 'independent-system',
    'Layihenin esas qovlugunda, independent-system budaginda isledin.');
  const head = git('rev-parse','HEAD');
  // The launcher pins the exact checked build. Never merge an unknown newer
  // revision simply because it was just fetched.
  const remote = git('rev-parse','--verify','refs/remotes/origin/independent-system');
  const target = process.argv[2];
  check(/^[0-9a-f]{40}$/.test(target || '') && git('merge-base',target,remote) === target &&
    git('merge-base',bridge,target) === bridge, 'GitHub versiyasi deyisib. Yenileme dayandirildi.');
  for (const state of ['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-merge','rebase-apply']) {
    check(!fs.existsSync(git('rev-parse','--git-path',state)), 'Yarimciq Git emeliyyati: ' + state);
  }
  check(!git('ls-files','-u') && !git('diff','--cached','--name-only','HEAD'), 'Git indeksinde yerli deyisiklik var.');
  check(git('merge-base',previous,head) === previous, 'Evvelki panel yenilemesi tapilmadi.');
  if (git('merge-base',target,head) !== target) {
    // Resolve the startup changes against their original base first. Both
    // previews use a temporary index. Only the final tree can be installed.
    const first = git('merge-base',bridge,head) === bridge ? head :
      git('merge-base',head,bridge) === head ? bridge :
      git('commit-tree',prepare(head,bridge),'-p',head,'-p',bridge,'-m','Prepare known Windows startup revisions');
    const tree = prepare(first, target);
    const changes = fileList('diff','--no-renames','--name-only','-z',head,tree);
    const allowed = new Set(fileList('diff','--name-only','-z',previous,target));
    const dirty = new Set(fileList('diff','--name-only','-z','HEAD'));
    for (const file of changes) {
      check(allowed.has(file) && !dirty.has(file), 'Yerli deyisiklik qorundu: '+file);
      check(!markers.test(source(tree,file)), 'Yarimciq birlesme: '+file);
    }
    const commands = JSON.parse(source(tree,'package.json')).scripts;
    check(commands['local:start'] === 'node local/run.mjs built' && commands['local:indexes'] === 'node local/run.mjs indexes', 'Start emri tapilmadi.');
    // Only the prepared Git tree enters the merge. The working tree, .env,
    // unsaved edits and the user's real index are never used as merge inputs.
    const next = git('merge-base',head,target) === head ? target :
      git('commit-tree',tree,'-p',head,'-p',target,'-m','Merge SeaBreeze local startup and department optimizations');
    check(git('rev-parse','HEAD') === head && git('rev-parse',next+'^{tree}') === tree, 'Git veziyyeti deyisdi.');
    console.log('Evvelki versiya:',head.slice(0,12));
    git('merge','--ff-only','--no-autostash','--no-overwrite-ignore',next);
  }
  const commands = JSON.parse(fs.readFileSync('package.json','utf8')).scripts;
  check(commands['local:start'] === 'node local/run.mjs built' && commands['local:indexes'] === 'node local/run.mjs indexes' &&
    ['local/run.mjs','local/compiled-cache.mjs','local/panel-built.mjs','local/read-indexes.mjs'].every(f=>fs.existsSync(f)),
    'Start fayllarini yoxlayin.');
  console.log('Panel yenilendi. pnpm local:start hazirdir.');
}
try { upgrade(); } catch (e) {
  console.error('Yenileme dayandi.', e.message);
  process.exitCode = 1;
}
