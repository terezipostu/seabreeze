// Executed from the pinned Git object with node - <commit>. Keep this file ASCII.
// For a divergent installation, leave its branch, index and local work intact.
// A detached checkout gets its own builds and references the installed packages.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = process.cwd();
const git = (cwd, ...args) => execFileSync(process.env.SB_GIT || 'git', args, {
  cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024,
}).trimEnd();
const check = (value, why) => { if (!value) throw Error(why); };
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const same = (a, b) => path.relative(fs.realpathSync(a), fs.realpathSync(b)) === '';
function directory(dir) {
  let entry = stat(dir);
  if (!entry) { fs.mkdirSync(dir); entry = stat(dir); }
  check(entry.isDirectory() && !entry.isSymbolicLink(), 'Unexpected path: ' + dir);
}

// Never link the workspace namespace back to the old source tree. Junctions
// to third-party dependencies work without Windows developer mode or pnpm.
function link(dest, src) {
  let entry = stat(dest);
  if (!entry) {
    fs.symlinkSync(src, dest, process.platform === 'win32' ? 'junction' : 'dir');
    entry = stat(dest);
  }
  check(entry.isSymbolicLink() && same(dest, src), 'Existing package link differs: ' + dest);
}
function dependencies(copy) {
  const libraries = ['api-client-react', 'api-zod', 'db', 'scale'];
  for (const project of ['artifacts/api-server', 'artifacts/seabreeze-panel', ...libraries.map(k => 'lib/' + k)]) {
    const local = path.join(root, project, 'node_modules');
    const modules = path.join(copy, project, 'node_modules');
    directory(modules);
    if (fs.existsSync(local)) {
      for (const name of fs.readdirSync(local)) {
        if (name.startsWith('.') || name === '@workspace') continue;
        const dep = path.join(local, name);
        if (fs.statSync(dep).isDirectory()) link(path.join(modules, name), dep);
      }
    }
    if (project.startsWith('artifacts/')) {
      const space = path.join(modules, '@workspace');
      directory(space);
      const pkg = JSON.parse(fs.readFileSync(path.join(copy, project, 'package.json'), 'utf8'));
      for (const k of libraries) {
        if (pkg.dependencies?.['@workspace/' + k] || pkg.devDependencies?.['@workspace/' + k]) {
          link(path.join(space, k), path.join(copy, 'lib', k));
        }
      }
    }
  }
}

// When a terminal update changes the lockfile, install in the clean worktree.
// Never run pnpm in the office tree or over its linked third-party packages.
async function terminalDependencies(copy, target) {
  const modules = path.join(copy, 'node_modules');
  const complete = path.join(copy, '.cache', 'terminal-install');
  const tools = ['artifacts/api-server/node_modules/esbuild', 'artifacts/seabreeze-panel/node_modules/vite'];
  const installed = dir => tools.every(file => fs.existsSync(path.join(dir, file, 'package.json')));
  directory(path.dirname(complete));
  const ownInstall = stat(complete);
  check(!ownInstall || ownInstall.isFile(), 'Invalid package marker');
  if (ownInstall && fs.readFileSync(complete, 'utf8') === target && installed(copy)) return;
  const changed = git(root, 'diff', '--name-only', target, '--', 'pnpm-lock.yaml', 'pnpm-workspace.yaml');
  if (!ownInstall && !changed && installed(root) && !stat(modules)) return dependencies(copy);

  for (const dir of ['artifacts/api-server', 'artifacts/seabreeze-panel', 'lib/db', 'lib/scale', 'lib/api-zod', 'lib/api-client-react']) {
    const deps = path.join(copy, dir, 'node_modules');
    check(!stat(deps) || (ownInstall && stat(deps).isDirectory()), 'Existing linked dependencies protected');
  }
  check(!stat(modules) || (ownInstall && stat(modules).isDirectory()), 'Unexpected node_modules');
  fs.writeFileSync(complete, 'installing', { flag: ownInstall ? 'w' : 'wx' });
  const { pathToFileURL } = require('node:url');
  const { resolvePnpm } = await import(pathToFileURL(path.join(copy, 'local/startup-utils.mjs')).href);
  const pm = resolvePnpm(process.platform, process.env.npm_execpath, process.execPath, fs.existsSync);
  console.log('SeaBreeze - pnpm install --frozen-lockfile');
  execFileSync(pm.command, [...pm.prefix, 'install', '--frozen-lockfile'], { cwd: copy, stdio: 'inherit' });
  check(installed(copy), 'Missing Vite or esbuild after install');
  fs.writeFileSync(complete, target);
}

async function prepare(target) {
  check(/^[0-9a-f]{40}$/.test(target || ''), 'Invalid release ID');
  check(!process.env.GIT_INDEX_FILE && !process.env.GIT_DIR && !process.env.GIT_WORK_TREE, 'Custom Git environment');
  // Ask Git for related metadata together. Starting Git for each field is
  // particularly costly on Windows. Keep the independent ancestry checks.
  const states = ['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-merge','rebase-apply'];
  const [top, common, branch, ...paths] = git(root, 'rev-parse', '--show-toplevel',
    '--path-format=absolute', '--git-common-dir', '--symbolic-full-name', 'HEAD',
    ...states.flatMap(k => ['--git-path', k])).split(/\r?\n/);
  check(same(top, root) && branch === 'refs/heads/independent-system',
    'Start in the independent-system project root');
  git(root, 'merge-base', '--is-ancestor', target, 'refs/remotes/origin/independent-system');
  git(root, 'merge-base', '--is-ancestor', '2d4efc629dfdaddbfd7f455c4a056a09a24a8884', 'HEAD');
  check(paths.length === states.length && !paths.some(p => fs.existsSync(p)) &&
    !git(root, 'ls-files', '-u'), 'Unfinished Git operation');
  check(fs.existsSync(path.join(root, '.env')), 'Missing local configuration');

  const cache = path.join(root, '.cache');
  directory(cache);
  const copy = path.join(cache, 'sb-' + target.slice(0, 12));
  if (!stat(copy)) git(root, 'worktree', 'add', '--quiet', '--detach', copy, target);
  const checkout = stat(copy);
  check(checkout.isDirectory() && !checkout.isSymbolicLink() && stat(path.join(copy, '.git'))?.isFile(),
    'Unexpected release directory');
  const [copyTop, copyCommon, commit, ref, ...extra] = git(copy, 'rev-parse', '--show-toplevel',
    '--path-format=absolute', '--git-common-dir', 'HEAD', '--symbolic-full-name', 'HEAD').split(/\r?\n/);
  check(!extra.length && same(copyTop, copy) && same(copyCommon, common) && commit === target && ref === 'HEAD',
    'Release checkout does not match');
  check(!git(copy, 'status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none'),
    'Release copy was edited. Originals preserved.');
  if (process.argv[3] === '--terminal') await terminalDependencies(copy, target);
  else dependencies(copy);
  console.log('SeaBreeze release copy OK ' + target.slice(0, 12));
}

prepare(process.argv[2]).catch(err => { console.error('Release copy stopped.', err.message); process.exitCode = 1; });
