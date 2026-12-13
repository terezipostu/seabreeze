@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "PATH=%SystemRoot%\System32;%PATH%"
chcp 65001 >nul
title SeaBreeze - Panel
echo SeaBreeze Construction - CMD 7.2
echo.

rem This file can live in Downloads, on the desktop or in the local folder.
set "SB_ROOT=%USERPROFILE%\Desktop\seabreeze-main"
if not exist "%SB_ROOT%\local\run.mjs" if defined OneDrive if exist "%OneDrive%\Desktop\seabreeze-main\local\run.mjs" set "SB_ROOT=%OneDrive%\Desktop\seabreeze-main"
if exist "%~dp0local\run.mjs" if exist "%~dp0.git" set "SB_ROOT=%~dp0."
if exist "%~dp0..\local\run.mjs" if exist "%~dp0..\.git" set "SB_ROOT=%~dp0.."
if not exist "%SB_ROOT%\local\run.mjs" goto no_project
cd /d "%SB_ROOT%" || goto no_project
if not exist ".git" goto no_project
if not exist ".env" goto no_env
rem Explorer can have an older PATH than VS Code. All changes end at exit.
rem Never rely on where.exe, aliases, PowerShell profiles or the current folder.
set "SB_NODE="
set "SB_GIT="
set "SB_NO_GIT=0"
set "SB_PNPM="
set "SB_DIRECT="
set "SB_COPY="
set "SB_COMPAT="
set "SB_PNPM_JS="
set "SB_ACTION=built"
for %%I in (node.exe) do set "SB_NODE=%%~$PATH:I"
if not defined SB_NODE if defined NVM_SYMLINK if exist "%NVM_SYMLINK%\node.exe" set "SB_NODE=%NVM_SYMLINK%\node.exe"
if not defined SB_NODE if defined VOLTA_HOME if exist "%VOLTA_HOME%\bin\node.exe" set "SB_NODE=%VOLTA_HOME%\bin\node.exe"
for %%D in ("%ProgramFiles%\nodejs" "%ProgramW6432%\nodejs" "%LOCALAPPDATA%\Programs\nodejs" "%LOCALAPPDATA%\nodejs" "%LOCALAPPDATA%\Volta\bin" "%USERPROFILE%\scoop\apps\nodejs-lts\current" "%USERPROFILE%\scoop\apps\nodejs\current") do if not defined SB_NODE if exist "%%~D\node.exe" set "SB_NODE=%%~D\node.exe"
rem fnm and nvm can expose Node only during an interactive terminal session.
if not defined SB_NODE if defined NVM_HOME for /d %%D in ("%NVM_HOME%\v*") do if exist "%%~D\node.exe" set "SB_NODE=%%~D\node.exe"
if not defined SB_NODE for /d %%D in ("%APPDATA%\fnm\node-versions\v*" "%LOCALAPPDATA%\fnm\node-versions\v*") do if exist "%%~D\installation\node.exe" set "SB_NODE=%%~D\installation\node.exe"
if not defined SB_NODE goto no_node
for %%I in ("%SB_NODE%") do set "PATH=%%~dpI;%PATH%"
echo Node.js yoxlanılır...
"%SB_NODE%" --version
if errorlevel 1 goto bad_node

rem Check the UI and its proxied API before fetching or changing a working tree.
set "SB_OPEN=const env=require('node:fs').readFileSync('.env','utf8');"
set "SB_OPEN=%SB_OPEN%const m=env.match(/^\s*PANEL_PORT\s*=\s*['\x22]?(\d+)['\x22]?\s*$/m);"
set "SB_OPEN=%SB_OPEN%const p=Number(m?.[1]||process.env.PANEL_PORT||5173);"
set "SB_OPEN=%SB_OPEN%if(!Number.isInteger(p)||p<1||p>65535)process.exit(1);"
set "SB_OPEN=%SB_OPEN%const once=process.argv[1]==='reopen';"
set "SB_OPEN=%SB_OPEN%const start=Date.now(),end=start+120000;const base='http://127.0.0.1:'+p;"
set "SB_OPEN=%SB_OPEN%async function get(path){"
set "SB_OPEN=%SB_OPEN%const r=await fetch(base+path,{signal:AbortSignal.timeout(once?1000:3500),redirect:'error'});"
set "SB_OPEN=%SB_OPEN%return r.ok?await r.text():'';"
set "SB_OPEN=%SB_OPEN%}"
set "SB_OPEN=%SB_OPEN%async function wait(){"
set "SB_OPEN=%SB_OPEN%let panel=false;"
set "SB_OPEN=%SB_OPEN%try{"
set "SB_OPEN=%SB_OPEN%const html=await get('/');"
set "SB_OPEN=%SB_OPEN%panel=html.includes('SeaBreeze Construction')&&(html.includes('/assets/index-')||html.includes('/src/main.tsx'));"
set "SB_OPEN=%SB_OPEN%if(panel&&JSON.parse(await get('/api/healthz')).status==='ok'){"
set "SB_OPEN=%SB_OPEN%if(once)process.exitCode=42;else console.log('[Sürət] Panel və API hazırdır — '+(Date.now()-start)+' ms');"
set "SB_OPEN=%SB_OPEN%const url='http://localhost:'+p+'/';console.log(url);"
set "SB_OPEN=%SB_OPEN%const b=require('node:child_process').spawn('explorer.exe',[url],{stdio:'ignore',detached:true});"
set "SB_OPEN=%SB_OPEN%b.on('error',()=>console.log(url));b.unref();return;"
set "SB_OPEN=%SB_OPEN%}"
set "SB_OPEN=%SB_OPEN%}catch{}"
set "SB_OPEN=%SB_OPEN%if(once){if(panel)process.exitCode=43;return;}"
set "SB_OPEN=%SB_OPEN%if(Date.now()<end)setTimeout(wait,Date.now()-start<4000?150:450);"
set "SB_OPEN=%SB_OPEN%}"
set "SB_OPEN=%SB_OPEN%wait();"
"%SB_NODE%" -e "%SB_OPEN%" reopen
set "SB_HEALTH=%errorlevel%"
if "%SB_HEALTH%"=="42" goto running
if "%SB_HEALTH%"=="43" goto api_not_ready

for %%I in (git.exe) do set "SB_GIT=%%~$PATH:I"
for %%D in ("%ProgramFiles%\Git\cmd" "%ProgramW6432%\Git\cmd" "%LOCALAPPDATA%\Programs\Git\cmd" "%USERPROFILE%\scoop\apps\git\current\cmd") do if not defined SB_GIT if exist "%%~D\git.exe" set "SB_GIT=%%~D\git.exe"
if not defined SB_GIT for /d %%D in ("%LOCALAPPDATA%\GitHubDesktop\app-*") do if exist "%%~D\resources\app\git\cmd\git.exe" set "SB_GIT=%%~D\resources\app\git\cmd\git.exe"
if not defined SB_GIT goto without_git
for %%I in ("%SB_GIT%") do set "PATH=%%~dpI;%PATH%"
"%SB_GIT%" --version
if errorlevel 1 goto without_git
goto legacy_tools

:without_git
set "SB_NO_GIT=1"
echo Git tapılmadı və ya işləmir. Yeniləmə ötürüldü. Yerli versiya yoxlanılır.

:legacy_tools
rem Only a pre-6.1 checkout might still need a package manager to start.
if defined PNPM_HOME set "PATH=%PATH%;%PNPM_HOME%"
set "PATH=%PATH%;%LOCALAPPDATA%\pnpm;%APPDATA%\npm;%USERPROFILE%\scoop\shims"
for %%I in (pnpm.exe pnpm.cmd pnpm.bat) do if not defined SB_PNPM set "SB_PNPM=%%~$PATH:I"

rem Read Git output directly. Never use a pipe to FINDSTR for branch or conflict checks.
rem The branch controls only the pinned upgrade. Launch from the available scripts.
set "SB_FIX=9e60e0e2ed33ce96d6776ea4b203e8b226e11c56"
set "SB_TRIED=0"
set "SB_CHECK=const fs=require('node:fs'),cp=require('node:child_process');"
set "SB_CHECK=%SB_CHECK%const withGit=process.env.SB_NO_GIT!=='1';const git=(...args)=>cp.execFileSync(process.env.SB_GIT||'git',args,{encoding:'utf8',windowsHide:true}).trim();"
set "SB_CHECK=%SB_CHECK%const branch=withGit?git('branch','--show-current'):'';if(withGit)console.log('Git budağı:',branch||'detached HEAD');"
set "SB_CHECK=%SB_CHECK%const path=require('node:path');let gd='.git';if(!withGit&&!fs.statSync(gd).isDirectory()){const ptr=fs.readFileSync(gd,'utf8').trim().match(/^gitdir: (.+)$/);if(!ptr)process.exit(14);gd=ptr[1];if(!fs.existsSync(gd))process.exit(14)}"
set "SB_CHECK=%SB_CHECK%const states=['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-merge','rebase-apply'];"
set "SB_CHECK=%SB_CHECK%const paths=withGit?git('rev-parse',...states.flatMap(k=>['--git-path',k])).split(/\r?\n/):states.map(k=>path.join(gd,k));"
set "SB_CHECK=%SB_CHECK%if(paths.length!==states.length||paths.some(k=>fs.existsSync(k))||(withGit&&git('ls-files','-u')))process.exit(14);"
set "SB_CHECK=%SB_CHECK%if(['package.json','local/run.mjs','artifacts/seabreeze-panel/src/components/sb/shell.tsx','artifacts/seabreeze-panel/src/lib/debounced-filter.ts'].some(f=>fs.existsSync(f)&&/^(<<<<<<< |\|{7} |=======\r?$|>>>>>>> )/m.test(fs.readFileSync(f,'utf8'))))process.exit(14);"
set "SB_CHECK=%SB_CHECK%const scripts=JSON.parse(fs.readFileSync('package.json','utf8').replace(/^\uFEFF/,'')).scripts||{};"
set "SB_CHECK=%SB_CHECK%const has=(name,mode)=>scripts['local:'+name]==='node local/run.mjs '+mode;"
set "SB_CHECK=%SB_CHECK%const run=fs.readFileSync('local/run.mjs','utf8');const exists=k=>fs.existsSync('local/'+k+'.mjs');"
set "SB_CHECK=%SB_CHECK%if(['compiled-cache','panel-built','startup-utils','shutdown-utils','timing'].some(k=>run.includes('./'+k+'.mjs')&&!exists(k)))process.exit(15);"
set "SB_CHECK=%SB_CHECK%const updated=withGit&&!!process.env.SB_FIX&&cp.spawnSync(process.env.SB_GIT||'git',['merge-base','--is-ancestor',process.env.SB_FIX,'HEAD'],{windowsHide:true}).status===0;"
set "SB_CHECK=%SB_CHECK%if(branch==='independent-system'&&!updated&&process.env.SB_TRIED==='0')process.exit(12);"
set "SB_CHECK=%SB_CHECK%if(withGit&&!updated)console.log('V7.2 tətbiq edilməyib. Mövcud versiya açılır.');"
set "SB_CHECK=%SB_CHECK%if(has('start','built')&&exists('panel-built'))process.exit(0);"
set "SB_CHECK=%SB_CHECK%if(has('built','built')&&exists('panel-built'))process.exit(10);"
set "SB_CHECK=%SB_CHECK%if(has('dev','dev'))process.exit(11);process.exit(13);"

:choose
"%SB_NODE%" -e "%SB_CHECK%"
set "SB_RESULT=%errorlevel%"
if "%SB_RESULT%"=="0" goto ready
if "%SB_RESULT%"=="10" goto built
if "%SB_RESULT%"=="11" goto dev
if "%SB_RESULT%"=="12" goto upgrade
if "%SB_RESULT%"=="13" goto no_script
if "%SB_RESULT%"=="14" goto unfinished
if "%SB_RESULT%"=="15" goto incomplete
goto failed

:upgrade
set "SB_TRIED=1"
rem The versioned copy can be reopened offline once the pinned commit is present.
git merge-base --is-ancestor %SB_FIX% refs/remotes/origin/independent-system >nul 2>&1
if not errorlevel 1 goto pinned
echo GitHub yeniləməsi yoxlanılır...
git fetch --no-tags origin independent-system
if errorlevel 1 goto fallback
:pinned
git merge-base --is-ancestor %SB_FIX% refs/remotes/origin/independent-system >nul 2>&1
if errorlevel 1 goto fallback
rem Only fast-forward a clean checkout. Local history and edits stay in place.
git merge-base --is-ancestor HEAD %SB_FIX% >nul 2>&1
if errorlevel 2 goto fallback
if errorlevel 1 goto release_copy
git diff --quiet HEAD --
if errorlevel 2 goto fallback
if errorlevel 1 goto release_copy
git cat-file -e %SB_FIX%:local/upgrade-9b76709.cjs
if errorlevel 1 goto fallback
git show %SB_FIX%:local/upgrade-9b76709.cjs | node - %SB_FIX%
if errorlevel 1 goto fallback
git merge-base --is-ancestor %SB_FIX% HEAD
if errorlevel 1 goto fallback
echo Məlumat bazasının oxu indeksləri yoxlanılır...
"%SB_NODE%" local\run.mjs indexes
if errorlevel 1 echo İndekslər tam qurulmadı. Sonra node local/run.mjs indexes ilə təkrar yoxlaya bilərsiniz.
goto choose

:fallback
echo V7.2 hazırlana bilmədi. Əvvəlki versiya avtomatik açılmadı.
goto failed

:release_copy
echo Yerli kod və dəyişikliklər saxlanılır. GitHub versiyası ayrıca yoxlanılır.
git cat-file -e %SB_FIX%:local/release-copy.cjs
if errorlevel 1 goto fallback
git show %SB_FIX%:local/release-copy.cjs | "%SB_NODE%" - %SB_FIX%
if errorlevel 1 goto fallback
set "SB_COPY=.cache\sb-%SB_FIX:~0,12%"
if not exist "%SB_COPY%\local\run.mjs" goto fallback
if exist "%SB_COPY%\artifacts\api-server\dist\.local-api.json" goto copy_ready
echo Məlumat bazasının oxu indeksləri yoxlanılır...
"%SB_NODE%" "%SB_COPY%\local\run.mjs" indexes --installed
if errorlevel 1 echo İndekslər tam qurulmadı. Panelin işə salınması davam edir.

:copy_ready
set "SB_MODE=local:start"
set "SB_DIRECT=1"
echo SeaBreeze V7.2 ayrıca nüsxədən açılır.
goto options

:built
echo Mövcud yığılmış versiya seçildi. Yeni optimallaşdırmalar tam tətbiq olunmaya bilər.
set "SB_MODE=local:built"
goto launch

:dev
echo Mövcud versiya Vite ilə açılır. Yeni optimallaşdırmalar tam tətbiq olunmaya bilər.
set "SB_MODE=local:dev"
set "SB_ACTION=dev"
goto launch

:ready
set "SB_MODE=local:start"
if "%SB_NO_GIT%"=="1" goto launch
git merge-base --is-ancestor %SB_FIX% HEAD >nul 2>&1
if errorlevel 1 goto launch
set "SB_DIRECT=1"
echo SeaBreeze V7.2 yeniləməsi aktivdir.
:options
if not defined SEABREEZE_LOCAL_TIMING set "SEABREEZE_LOCAL_TIMING=1"
rem Preserve explicit environment and local settings. The local file takes precedence.
if not defined SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS set "SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS=1"
if not defined SEABREEZE_HAULING_RECEIPT_JSONB set "SEABREEZE_HAULING_RECEIPT_JSONB=1"
if not defined SEABREEZE_HAULING_RECEIPT_PREFILTER set "SEABREEZE_HAULING_RECEIPT_PREFILTER=1"

:launch
set "SB_CHECK="
rem A new or previously updated checkout works with Node alone, even offline.
if defined SB_DIRECT goto open_browser
"%SB_NODE%" -e "process.exit(require('node:fs').readFileSync('local/run.mjs','utf8').includes('const { vite } = toolPaths()')?0:1)"
if not errorlevel 1 set "SB_DIRECT=1"
if defined SB_DIRECT goto open_browser
if defined SB_PNPM goto open_browser
for %%D in ("%APPDATA%\npm" "%ProgramFiles%\nodejs" "%SB_ROOT%") do if not defined SB_PNPM_JS if exist "%%~D\node_modules\pnpm\bin\pnpm.cjs" set "SB_PNPM_JS=%%~D\node_modules\pnpm\bin\pnpm.cjs"
if defined SB_PNPM_JS goto open_browser
if not "%SB_ACTION%"=="built" goto no_pnpm

rem Check the previous compiled launcher before offering a Node-only fallback.
rem Unknown/custom launchers still require their original package manager.
set "SB_OLD=const src=require('node:fs').readFileSync('local/run.mjs','utf8').replace(/\r\n/g,'\n');"
set "SB_OLD=%SB_OLD%const hash=require('node:crypto').createHash('sha256').update(src).digest('hex');"
set "SB_OLD=%SB_OLD%const known=['54b2b71e390c99ce1100c763585de2872eeb575c021d6c1a669c7846bac7bb7b','f196f338a0930d464ee5e27d705f29d118a37af25ca2f43c5a4b48206b08e51a','0d7c2b97261ac3e4cc3500243b3912854bcbc6b1ce9a2bc982125434f792e771'];"
set "SB_OLD=%SB_OLD%if(!known.includes(hash))process.exit(1);"
"%SB_NODE%" -e "%SB_OLD%"
if errorlevel 1 goto no_pnpm
set "SB_COMPAT=1"

:open_browser
echo İşə salınır - %SB_MODE%
echo Panel hazır olanda brauzer açılacaq. Bu pəncərəni açıq saxlayın.
start "" /b "%SB_NODE%" -e "%SB_OPEN%"
set "SB_OPEN="
if not defined SB_DIRECT goto legacy_start
if defined SB_COPY goto run_copy
"%SB_NODE%" local\run.mjs %SB_ACTION%
if errorlevel 1 goto failed
exit /b 0

:run_copy
"%SB_NODE%" "%SB_COPY%\local\run.mjs" built --installed
if errorlevel 1 goto failed
exit /b 0

:legacy_start
if defined SB_COMPAT goto legacy_node
echo Köhnə versiya üçün pnpm istifadə edilir.
if defined SB_PNPM goto legacy_shim
"%SB_NODE%" "%SB_PNPM_JS%" %SB_MODE%
if errorlevel 1 goto failed
exit /b 0

:legacy_shim
call "%SB_PNPM%" %SB_MODE%
if errorlevel 1 goto failed
exit /b 0

:legacy_node
echo Köhnə panel quraşdırılmış paketlərdən Node.js ilə açılır.
rem Older run.mjs accepts an npm_execpath entry. Only the two fixed local
rem builds are supported. No downloads, shell, project edits or global settings.
set "SB_BUILD=function build(){"
set "SB_BUILD=%SB_BUILD%const cp=require('node:child_process'),path=require('node:path');"
set "SB_BUILD=%SB_BUILD%const args=process.argv.slice(2);"
set "SB_BUILD=%SB_BUILD%if(args.length!==4||args[0]!=='--filter'||args[2]!=='run'||args[3]!=='build')process.exit(2);"
set "SB_BUILD=%SB_BUILD%const name=args[1];"
set "SB_BUILD=%SB_BUILD%if(name!=='@workspace/api-server'&&name!=='@workspace/seabreeze-panel')process.exit(2);"
set "SB_BUILD=%SB_BUILD%const cwd=path.resolve('artifacts',name.slice(11));"
set "SB_BUILD=%SB_BUILD%let cli=['./build.mjs'];"
set "SB_BUILD=%SB_BUILD%if(name==='@workspace/seabreeze-panel'){"
set "SB_BUILD=%SB_BUILD%const local=require('node:module').createRequire(path.join(cwd,'package.json'));"
set "SB_BUILD=%SB_BUILD%const vite=path.join(path.dirname(local.resolve('vite/package.json')),'bin','vite.js');"
set "SB_BUILD=%SB_BUILD%cli=[vite,'build','--config','vite.config.ts'];"
set "SB_BUILD=%SB_BUILD%}"
set "SB_BUILD=%SB_BUILD%const result=cp.spawnSync(process.execPath,cli,{cwd,stdio:'inherit',shell:false});"
set "SB_BUILD=%SB_BUILD%if(result.error)console.error(result.error.message);"
set "SB_BUILD=%SB_BUILD%process.exit(result.status??1);"
set "SB_BUILD=%SB_BUILD%}"
set "SB_BUILD=%SB_BUILD%const fs=require('node:fs'),cp=require('node:child_process'),path=require('node:path');"
set "SB_BUILD=%SB_BUILD%const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'seabreeze-build-'));"
set "SB_BUILD=%SB_BUILD%const file=path.join(dir,'pnpm.cjs');"
set "SB_BUILD=%SB_BUILD%try{"
set "SB_BUILD=%SB_BUILD%fs.writeFileSync(file,'('+build.toString()+')();',{flag:'wx',mode:0o600});"
set "SB_BUILD=%SB_BUILD%const r=cp.spawnSync(process.execPath,['local/run.mjs','built'],{env:{...process.env,npm_execpath:file},stdio:'inherit',shell:false});"
set "SB_BUILD=%SB_BUILD%if(r.error)console.error(r.error.message);"
set "SB_BUILD=%SB_BUILD%process.exitCode=r.status??1;"
set "SB_BUILD=%SB_BUILD%}finally{fs.rmSync(file,{force:true});fs.rmdirSync(dir);}"
"%SB_NODE%" -e "%SB_BUILD%"
if errorlevel 1 goto failed
exit /b 0

:running
echo Panel artıq işləyir. Mövcud panel brauzerdə açılır.
echo Yeniləmək üçün əvvəlki pəncərədə stop yazıb Enter basın və bu faylı yenidən açın.
exit /b 0
:api_not_ready
echo Panel açıqdır, amma API hələ hazır deyil. Əvvəlki pəncərədə serverin vəziyyətini yoxlayın.
echo İkinci server başladılmadı. Fayllar dəyişdirilmədi.
goto failed

:no_project
echo Layihə tapılmadı. Faylı seabreeze-main qovluğunun içindəki local qovluğuna qoyun.
goto failed
:no_env
echo Layihənin .env faylı tapılmadı. Mövcud panel qovluğunu yoxlayın.
goto failed
:no_node
echo Node.js tapılmadı. VS Code terminalında node --version əmrini yoxlayın.
echo Node.js quraşdırılıbsa, həmin terminaldan bu CMD faylını açın.
goto failed
:bad_node
echo Node.js işə düşmədi. Node.js quraşdırılmasını yoxlayın.
goto failed
:no_pnpm
echo Köhnə yerli versiya üçün pnpm tapılmadı. V7.2 yeniləməsi tətbiq olunmayıb.
echo VS Code terminalında pnpm --version və git --version əmrlərini yoxlayın.
goto failed
:no_script
echo Bu versiyada local:start, local:built və ya local:dev əmri tapılmadı.
goto failed
:incomplete
echo Başlatma fayllarından biri çatışmır. Layihədə git status ilə yoxlayın.
goto failed
:unfinished
echo Yarımçıq Git birləşməsi var. Fayllar dəyişdirilmədi. git status ilə yoxlayın.
:failed
echo.
echo Paneli başlatmaq alınmadı. Yuxarıdakı xəta mesajını saxlayın.
pause
exit /b 1
