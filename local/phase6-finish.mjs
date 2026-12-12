// Continue the retained, already integrated Phase 6 worktree.
// Repair only the exactly identified duplicated pool import; no database tests or live restart.
import { spawnSync, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, lstatSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const sandbox = path.join(tmpdir(), "seabreeze-phase6-wJTL50");
const test = path.join(sandbox, "checkout");
const index = "artifacts/api-server/src/index.ts";
const onsite = "artifacts/seabreeze-panel/src/pages/on-site.tsx";
const bot = "artifacts/api-server/src/lib/bot-records.ts";
const patch = "e0fb006e3aad4115e973f82d7675dda326188864";
const oldBot = "0fd63240fc617ae3784650d17f3280f9925ac4f7";
const newBot = "27bfed944c0bcc844ef94a1e252e840d3925bff8";
const poolImport = 'import { pool } from "@workspace/db";';
const norm = s => s.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
const ensure = (ok, msg) => { if (!ok) throw new Error(msg); };
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trimEnd();
const gitRun = (dir, ...args) => {
  const r = spawnSync("git", ["-C",dir,...args], { stdio: "inherit", shell: false });
  ensure(r.status === 0, "Git operation failed: " + args[0]);
};
const safeStatus = dir => {
  const s = git(dir,"status","--porcelain=v1","-z","--untracked-files=normal").split("\0").filter(Boolean);
  ensure(s.every(x => x === " M "+index || x === " M "+onsite), "Unexpected changes: "+dir);
};
const snapshot = dir => {
  const target = path.join(dir,index);
  ensure(lstatSync(target).isFile(), "Expected regular file");
  ensure(git(dir,"rev-parse","HEAD:"+index).startsWith("cb3b042"), "Unexpected committed index.ts");
  const clean = execFileSync("git",["-C",dir,"show","HEAD:"+index]);
  const canonical = norm(clean.toString("utf8"));
  ensure(canonical.split(poolImport).length===2 &&
    canonical.includes("void shutdownWork.track(startImports());") &&
    canonical.includes("void shutdownWork.track(startHaulingOperations());") &&
    canonical.includes("poolMetrics.unref();") &&
    !/^(<<<<<<<|=======|>>>>>>>)/m.test(canonical), "Committed source is not the expected shutdown implementation");
  const duplicated = canonical.replace('import { createServer } from "node:http";\n\n',
    'import { createServer } from "node:http";\n'+poolImport+'\n');
  ensure(duplicated.split(poolImport).length===3, "Expected duplicate import form");
  const bytes = readFileSync(target), current = norm(bytes.toString("utf8"));
  ensure(current===canonical || current===duplicated, "Unknown index.ts content: "+dir);
  return { target, bytes, clean, needsRepair: current!==canonical };
};

let stage = "preflight";
try {
  ensure(git(root,"branch","--show-current")==="independent-system" && git(root,"rev-parse","HEAD").startsWith("238a661"), "Unexpected live branch/HEAD");
  ensure(/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)terezipostu\/seabreeze(?:\.git)?\/?$/i.test(git(root,"remote","get-url","origin")), "Unexpected remote");
  ensure(lstatSync(test).isDirectory() && lstatSync(path.join(test,".git")).isFile(), "Isolated checkout not found");
  ensure(path.resolve(git(test,"rev-parse","--show-toplevel"))===test &&
    git(test,"rev-parse","--path-format=absolute","--git-common-dir")===git(root,"rev-parse","--path-format=absolute","--git-common-dir") &&
    git(test,"branch","--show-current")==="", "Wrong worktree");
  ensure(!existsSync(path.join(test,".env")) && !existsSync(path.join(test,"local-data")), "Unexpected private data in test checkout");
  safeStatus(root); safeStatus(test);
  const currentHead = git(test,"rev-parse","HEAD");
  const botBlob = git(test,"rev-parse","HEAD:"+bot);
  const already = botBlob===newBot && git(test,"rev-parse","HEAD^").startsWith("2770a79") &&
    git(test,"diff","--name-only","HEAD^","HEAD")===bot;
  ensure(already || (currentHead.startsWith("2770a79") && botBlob===oldBot), "Unexpected integrated test version");
  const files = [snapshot(root),snapshot(test)];
  const onsiteBytes = readFileSync(path.join(root,onsite));
  ensure(onsiteBytes.equals(readFileSync(path.join(test,onsite))), "Protected on-site file differs");
  const helper = await import(pathToFileURL(path.join(root,"local/startup-utils.mjs")).href);
  const pnpm = helper.resolvePnpm(process.platform,process.env.npm_execpath,process.execPath,existsSync);

  if (!already) {
    stage = "apply bot type correction in isolated checkout";
    gitRun(root,"fetch","--no-tags","origin","refs/heads/performance/phase-6-bot-types");
    ensure(git(root,"rev-parse","FETCH_HEAD")===patch,"Unexpected bot patch");
    const hooks = path.join(sandbox,"empty-hooks");
    ensure(lstatSync(hooks).isDirectory(),"Unexpected hooks path");
    gitRun(test,"-c","core.hooksPath="+hooks,"-c","user.name=SeaBreeze Validation","-c","user.email=validation@localhost","-c","commit.gpgSign=false","cherry-pick",patch);
    ensure(git(test,"rev-parse","HEAD:"+bot)===newBot,"Unexpected bot file after patch");
  }
  stage = "repair duplicated pool import";
  const backup = mkdtempSync(path.join(tmpdir(),"sb-index-backup-"));
  for (const [i,f] of files.entries()) {
    ensure(readFileSync(f.target).equals(f.bytes),"Index changed during validation");
    writeFileSync(path.join(backup,i+"-index.ts"),f.bytes,{flag:"wx"});
  }
  for (const f of files) if (f.needsRepair) writeFileSync(f.target,f.clean);
  console.log("POOL IMPORT FIXED. Backup:",backup);
  console.log("BOT TYPES FIXED IN ISOLATED CHECKOUT.");

  const allowed = new Set(["PATH","PATHEXT","SYSTEMROOT","WINDIR","COMSPEC","USERPROFILE","HOMEDRIVE","HOMEPATH","HOME","APPDATA","LOCALAPPDATA","TEMP","TMP","TMPDIR","LANG","LC_ALL","TERM","PNPM_HOME","PROGRAMFILES","PROGRAMFILES(X86)","PROGRAMDATA","OS","NUMBER_OF_PROCESSORS","PROCESSOR_ARCHITECTURE"]);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>allowed.has(k.toUpperCase())));
  const completed = [];
  const run = (command,args,label,extra={}) => {
    stage=label; console.log("\n=== "+label+" ===");
    const r=spawnSync(command,args,{cwd:test,env:{...env,CI:"true",NODE_ENV:"test",LOG_LEVEL:"silent",...extra},stdio:"inherit",shell:false});
    ensure(r.status===0,label+" failed or interrupted");
    completed.push(label);
  };
  const p=(args,label,extra)=>run(pnpm.command,[...pnpm.prefix,...args],label,extra);
  run(process.execPath,["--test","local/startup-utils.test.mjs","local/shutdown-utils.test.mjs","local/panel-built.test.mjs"],"Local server tests");
  p(["--filter","@workspace/api-server","exec","tsx","--test","src/lib/performance-stats.test.ts"],"API metric tests");
  p(["run","typecheck"],"Workspace typecheck");
  // The existing build skips optional geo download in development; no server starts.
  p(["--filter","@workspace/api-server","run","build"],"API build",{NODE_ENV:"development"});
  p(["--filter","@workspace/seabreeze-panel","run","build"],"Compiled panel build",{NODE_ENV:"production",PORT:"5173",BASE_PATH:"/",VITE_SEABREEZE_LOCAL_BUILT:"1"});
  ensure(existsSync(path.join(test,"artifacts/seabreeze-panel/dist/local-built/index.html")) &&
    !existsSync(path.join(test,"artifacts/seabreeze-panel/dist/local-built/sw.js")),"Unexpected compiled frontend");
  ensure(git(root,"rev-parse","HEAD").startsWith("238a661") &&
    onsiteBytes.equals(readFileSync(path.join(root,onsite))) &&
    onsiteBytes.equals(readFileSync(path.join(test,onsite))),"Protected source changed");
  safeStatus(root);safeStatus(test);
  const report={result:"BUILD_AND_UNIT_TESTS_PASSED_DB_NOT_RUN",base:git(root,"rev-parse","HEAD"),head:git(test,"rev-parse","HEAD"),checkout:test,completed,databaseTests:false,liveDeployment:false};
  writeFileSync(path.join(sandbox,"validation.json"),JSON.stringify(report,null,2));
  console.log("\n"+JSON.stringify(report,null,2));
} catch(err) {
  console.error("\nVALIDATION STOPPED at "+stage+": "+err.message);
  console.error("No live restart, database tests or deployment attempted.");
  process.exitCode=1;
}
