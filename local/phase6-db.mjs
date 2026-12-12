// Run only after the successful Phase 6 build report, from the live repository root.
// Uses randomly named, local-only test databases and fixture services. Never starts the application.
import { spawnSync, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, lstatSync } from "node:fs";
import { randomBytes, createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const root=process.cwd(), sandbox=path.join(tmpdir(),"seabreeze-phase6-wJTL50"), test=path.join(sandbox,"checkout");
const base="238a661d408dcaa596a1749698fc28fa78a31777", head="2f0c89e6b63382799af7ef008e95488b0f00fb26";
const onsite="artifacts/seabreeze-panel/src/pages/on-site.tsx";
const ensure=(ok,msg)=>{if(!ok)throw new Error(msg)};
const git=(dir,...args)=>execFileSync("git",["-C",dir,...args],{encoding:"utf8"}).trimEnd();
const status=dir=>git(dir,"status","--porcelain=v1","-z","--untracked-files=normal").split("\0").filter(Boolean).sort();
const hash=(dir,file)=>createHash("sha256").update(readFileSync(path.join(dir,file))).digest("hex");
const cases=[
 ["src/lib/hauling/contractor-reports.test.ts"],
 ["src/routes/hauling-summary-reset.test.ts"],
 ["src/lib/hauling/operations/operations.test.ts"],
 ["src/lib/hauling/reports.test.ts"],
 ["src/lib/reports/reports.test.ts"],
 ["src/routes/field-roles.test.ts"],
 ["src/routes/warehouse-request-filters.test.ts"],
 ["src/routes/bot-request-flow.test.ts"],
 ["src/routes/bot.test.ts"],
 ["src/lib/hauling/sync.test.ts","--test-name-pattern=Uğursuz, natamam|optional receipt prefilter|optional sync timings|optional receipt JSONB"],
];
let stage="preflight";
try{
 ensure(git(root,"branch","--show-current")==="independent-system"&&git(root,"rev-parse","HEAD")===base,"Unexpected live branch/HEAD");
 ensure(lstatSync(test).isDirectory()&&lstatSync(path.join(test,".git")).isFile(),"Test worktree missing");
 ensure(path.resolve(git(test,"rev-parse","--show-toplevel"))===test&&git(test,"rev-parse","--path-format=absolute","--git-common-dir")===git(root,"rev-parse","--path-format=absolute","--git-common-dir")&&git(test,"branch","--show-current")===""&&git(test,"rev-parse","HEAD")===head,"Unexpected test worktree");
 const report=JSON.parse(readFileSync(path.join(sandbox,"validation.json"),"utf8"));
 ensure(report.result==="BUILD_AND_UNIT_TESTS_PASSED_DB_NOT_RUN"&&report.base===base&&report.head===head&&path.resolve(report.checkout)===test&&report.liveDeployment===false,"Build report missing or invalid");
 ensure(!existsSync(path.join(test,".env"))&&!existsSync(path.join(test,"local-data")),"Unexpected private data in test checkout");
 const liveStatus=status(root), testStatus=status(test);
 ensure([liveStatus,testStatus].every(s=>s.every(x=>x===" M "+onsite)),"Unexpected working-tree changes");
 const onsiteHash=hash(root,onsite);
 ensure(hash(test,onsite)===onsiteHash,"Protected on-site file differs");
 const password=process.env.SB6_LOCAL_TEST_PASSWORD;
 delete process.env.SB6_LOCAL_TEST_PASSWORD;
 ensure(typeof password==="string"&&password.length>0,"Missing local PostgreSQL password");
 const prefix="sb6_"+randomBytes(8).toString("hex");
 const dbUrl="postgresql://postgres:"+encodeURIComponent(password)+"@127.0.0.1:5433/";
 const allowed=new Set(["PATH","PATHEXT","SYSTEMROOT","WINDIR","COMSPEC","USERPROFILE","HOMEDRIVE","HOMEPATH","HOME","APPDATA","LOCALAPPDATA","TEMP","TMP","TMPDIR","LANG","LC_ALL","TERM","PNPM_HOME","PROGRAMFILES","PROGRAMFILES(X86)","PROGRAMDATA","OS","NUMBER_OF_PROCESSORS","PROCESSOR_ARCHITECTURE"]);
 const env={...Object.fromEntries(Object.entries(process.env).filter(([k])=>allowed.has(k.toUpperCase()))),CI:"true",NODE_ENV:"test",LOG_LEVEL:"silent",DATABASE_URL:dbUrl+"postgres",TEST_DATABASE_URL:dbUrl+prefix+"_test"};
 const helper=await import(pathToFileURL(path.join(root,"local/startup-utils.mjs")).href);
 const pnpm=helper.resolvePnpm(process.platform,process.env.npm_execpath,process.execPath,existsSync);
 for(const [file] of cases) ensure(lstatSync(path.join(test,"artifacts/api-server",file)).isFile(),"Missing test: "+file);
 console.log("Local PostgreSQL only: 127.0.0.1:5433; new test database prefix: "+prefix);
 const passed=[],failed=[];
 for(const [file,pattern] of cases){
  stage=file;
  console.log("\n=== "+file+" ===");
  const r=spawnSync(pnpm.command,[...pnpm.prefix,"--filter","@workspace/api-server","exec","tsx","--test",...(pattern?[pattern]:[]),file],{cwd:test,env,stdio:"inherit",shell:false});
  if(r.status===0) passed.push(file);
  else {failed.push({file,exit:r.status});break;}
 }
 ensure(git(root,"rev-parse","HEAD")===base&&git(test,"rev-parse","HEAD")===head&&hash(root,onsite)===onsiteHash&&hash(test,onsite)===onsiteHash&&JSON.stringify(status(root))===JSON.stringify(liveStatus),"Protected source changed during checks");
 const result={result:failed.length?"SELECTED_DB_TESTS_FAILED":"SELECTED_DB_TESTS_PASSED",base,head,databaseHost:"127.0.0.1:5433",databasePrefix:prefix,passed,failed,selectedFiles:cases.length,liveDeployment:false};
 writeFileSync(path.join(sandbox,"validation-db.json"),JSON.stringify(result,null,2));
 console.log("\n"+JSON.stringify(result,null,2));
 if(failed.length)process.exitCode=1;
}catch(e){
 console.error("DB VALIDATION STOPPED at "+stage+": "+e.message);
 process.exitCode=1;
}
