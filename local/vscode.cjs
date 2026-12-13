// ASCII only for the initial Windows PowerShell 5.1 copy. No shell or pnpm
// wrapper around the server: the original terminal stays attached for stop.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const ref = 'refs/remotes/origin/independent-system';
const base = 'a29ac39655143dfc5b3f9ce1989399550691e7eb';

async function main() {
  const action = process.argv[2] || 'start';
  if (!['start', 'update', 'prepare'].includes(action)) throw Error('Use start, update or prepare.');
  if (process.env.GIT_INDEX_FILE || process.env.GIT_DIR || process.env.GIT_WORK_TREE ||
      git('rev-parse', '--show-prefix') || git('branch', '--show-current') !== 'independent-system') {
    throw Error('seabreeze-main qovlugunda independent-system budagini yoxlayin.');
  }
  if (!fs.existsSync('.env')) throw Error('.env tapilmadi.');
  if (!/^(https:\/\/github\.com\/|git@github\.com:)terezipostu\/seabreeze(?:\.git)?\/?$/i.test(git('remote', 'get-url', 'origin'))) {
    throw Error('Git origin: terezipostu/seabreeze reposunu yoxlayin.');
  }
  if (action === 'update') {
    console.log('SeaBreeze - GitHub yenilemesi yoxlanilir...');
    execFileSync('git', ['fetch', '--no-tags', 'origin', 'refs/heads/independent-system:' + ref], { stdio: 'inherit' });
  }
  const active = path.resolve('.cache', 'sb-terminal-version');
  const pin = action === 'start' ? fs.readFileSync(active, 'utf8').trim() : git('rev-parse', '--verify', ref + '^{commit}');
  if (!/^[0-9a-f]{40}$/.test(pin)) throw Error('Buraxilis tapilmadi.');
  git('merge-base', '--is-ancestor', pin, ref);
  git('merge-base', '--is-ancestor', base, pin);
  const run = path.resolve('.cache', 'sb-' + pin.slice(0, 12), 'local', 'run.mjs');
  const compiled = path.resolve(path.dirname(run), '../artifacts/api-server/dist/.local-api.json');
  const script = git('show', pin + ':local/release-copy.cjs');
  if (!script) throw Error('Buraxilis skripti tapilmadi.');
  const child = spawnSync(process.execPath, ['-', pin, '--terminal'], {
    input: script, stdio: ['pipe', 'inherit', 'inherit'],
  });
  if (child.error) throw child.error;
  if (child.status !== 0 || !fs.existsSync(run)) throw Error('Yenileme yarimciq qaldi.');
  if (action === 'prepare') {
    const from = path.join(path.dirname(run), 'vscode.cjs');
    const to = path.resolve('.cache', 'sb-panel.cjs');
    if (!fs.existsSync(to)) fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
    else if (!fs.readFileSync(from).equals(fs.readFileSync(to))) throw Error('Existing .cache/sb-panel.cjs preserved.');
  }
  if (action !== 'start') {
    const tmp = active + '.' + process.pid;
    fs.writeFileSync(tmp, pin, { flag: 'wx' });
    fs.renameSync(tmp, active);
  }
  if (action === 'prepare') return;
  console.log('SeaBreeze - VS Code ' + pin.slice(0, 12));
  for (const key of ['LOCAL_TIMING', 'HAULING_SKIP_UNCHANGED_RECEIPTS', 'HAULING_RECEIPT_JSONB', 'HAULING_RECEIPT_PREFILTER']) {
    process.env['SEABREEZE_' + key] ??= '1';
  }
  process.argv = [process.execPath, run, 'built', '--installed'];
  if (!fs.existsSync(compiled)) process.argv.push('--check-indexes');
  await import(pathToFileURL(run).href);
}
main().catch(err => {
  console.error('SeaBreeze dayandi.', err.message);
  process.exitCode = 1;
});
