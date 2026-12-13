@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
title SeaBreeze - Panel
echo SeaBreeze Construction - V5
echo.

rem This file can live in Downloads, on the desktop or in the local folder.
set "SB_ROOT=%USERPROFILE%\Desktop\seabreeze-main"
if exist "%~dp0..\local\run.mjs" if exist "%~dp0..\.git" set "SB_ROOT=%~dp0.."
if not exist "%SB_ROOT%\local\run.mjs" goto no_project
cd /d "%SB_ROOT%" || goto no_project
if not exist ".git" goto no_project
if not exist ".env" goto no_env
where git.exe >nul 2>&1 || goto no_tools
where node.exe >nul 2>&1 || goto no_tools
where pnpm >nul 2>&1 || goto no_tools

rem Read Git output directly. Never use a pipe to FINDSTR for branch or conflict checks.
rem The branch controls only the pinned upgrade. Launch from the available scripts.
set "SB_FIX=a7adf107779e84a9f0a47f6393422c6350aad56b"
set "SB_TRIED=0"
set "SB_CHECK=const fs=require('node:fs'),cp=require('node:child_process');"
set "SB_CHECK=%SB_CHECK%const git=(...args)=>cp.execFileSync('git',args,{encoding:'utf8',windowsHide:true}).trim();"
set "SB_CHECK=%SB_CHECK%const branch=git('branch','--show-current');console.log('Git budağı:',branch||'detached HEAD');"
set "SB_CHECK=%SB_CHECK%if(git('ls-files','-u')||['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-merge','rebase-apply'].some(k=>fs.existsSync(git('rev-parse','--git-path',k))))process.exit(14);"
set "SB_CHECK=%SB_CHECK%const scripts=JSON.parse(fs.readFileSync('package.json','utf8').replace(/^\uFEFF/,'')).scripts||{};"
set "SB_CHECK=%SB_CHECK%const has=(name,mode)=>scripts['local:'+name]==='node local/run.mjs '+mode;"
set "SB_CHECK=%SB_CHECK%const run=fs.readFileSync('local/run.mjs','utf8');const exists=k=>fs.existsSync('local/'+k+'.mjs');"
set "SB_CHECK=%SB_CHECK%if(['compiled-cache','panel-built','startup-utils','shutdown-utils'].some(k=>run.includes('./'+k+'.mjs')&&!exists(k)))process.exit(15);"
set "SB_CHECK=%SB_CHECK%const updated=!!process.env.SB_FIX&&cp.spawnSync('git',['merge-base','--is-ancestor',process.env.SB_FIX,'HEAD'],{windowsHide:true}).status===0;"
set "SB_CHECK=%SB_CHECK%if(branch==='independent-system'&&!updated&&process.env.SB_TRIED==='0')process.exit(12);"
set "SB_CHECK=%SB_CHECK%if(!updated)console.log('V5 tətbiq edilməyib. Mövcud versiya açılır.');"
set "SB_CHECK=%SB_CHECK%if(has('start','built')&&exists('panel-built'))process.exit(0);"
set "SB_CHECK=%SB_CHECK%if(has('built','built')&&exists('panel-built'))process.exit(10);"
set "SB_CHECK=%SB_CHECK%if(has('dev','dev'))process.exit(11);process.exit(13);"

:choose
node.exe -e "%SB_CHECK%"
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
echo GitHub yeniləməsi yoxlanılır...
git fetch --no-tags origin independent-system
if errorlevel 1 goto fallback
git cat-file -e %SB_FIX%:local/upgrade-9b76709.cjs
if errorlevel 1 goto fallback
git show %SB_FIX%:local/upgrade-9b76709.cjs | node - %SB_FIX%
if errorlevel 1 goto fallback
git merge-base --is-ancestor %SB_FIX% HEAD
if errorlevel 1 goto fallback
echo Məlumat bazasının oxu indeksləri yoxlanılır...
call pnpm local:indexes
if errorlevel 1 echo İndekslər tam qurulmadı. Sonra pnpm local:indexes ilə təkrar yoxlaya bilərsiniz.
goto choose

:fallback
echo Yeniləmə tamamlanmadı. Mövcud versiyanın işə salınması yoxlanılır.
goto choose

:built
echo Mövcud yığılmış versiya seçildi. Yeni optimallaşdırmalar tam tətbiq olunmaya bilər.
set "SB_MODE=local:built"
goto launch

:dev
echo Mövcud versiya Vite ilə açılır. Yeni optimallaşdırmalar tam tətbiq olunmaya bilər.
set "SB_MODE=local:dev"
goto launch

:ready
set "SB_MODE=local:start"
git merge-base --is-ancestor %SB_FIX% HEAD >nul 2>&1
if errorlevel 1 goto launch
echo SeaBreeze V5 yeniləməsi aktivdir.
rem Preserve explicit environment and local settings. The local file takes precedence.
if not defined SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS set "SEABREEZE_HAULING_SKIP_UNCHANGED_RECEIPTS=1"
if not defined SEABREEZE_HAULING_RECEIPT_JSONB set "SEABREEZE_HAULING_RECEIPT_JSONB=1"
if not defined SEABREEZE_HAULING_RECEIPT_PREFILTER set "SEABREEZE_HAULING_RECEIPT_PREFILTER=1"

:launch
set "SB_CHECK="
echo İşə salınır - pnpm %SB_MODE%
echo Panel hazır olanda brauzer açılacaq. Bu pəncərəni açıq saxlayın.
rem Wait for the compiled page or the Vite entry and the API. Only open a local, numeric port.
set "SB_OPEN=const env=require('node:fs').readFileSync('.env','utf8');const m=env.match(/^\s*PANEL_PORT\s*=\s*['\x22]?(\d+)['\x22]?\s*$/m);const p=Number(m?.[1]||process.env.PANEL_PORT||5173);"
set "SB_OPEN=%SB_OPEN%if(!Number.isInteger(p)||p<1||p>65535)process.exit(1);const end=Date.now()+120000;const base='http://127.0.0.1:'+p;"
set "SB_OPEN=%SB_OPEN%async function get(path){const r=await fetch(base+path,{signal:AbortSignal.timeout(1400),redirect:'error'});return r.ok?await r.text():''}"
set "SB_OPEN=%SB_OPEN%async function wait(){try{const html=await get('/');if((html.includes('/assets/index-')||html.includes('/src/main.tsx'))&&JSON.parse(await get('/api/healthz')).status==='ok'){"
set "SB_OPEN=%SB_OPEN%const url='http://localhost:'+p+'/';console.log(url);const b=require('node:child_process').spawn('explorer.exe',[url],{stdio:'ignore',detached:true});b.on('error',()=>console.log(url));b.unref();return}}catch{}"
set "SB_OPEN=%SB_OPEN%if(Date.now()<end)setTimeout(wait,900)}wait()"
start "" /b node.exe -e "%SB_OPEN%"
set "SB_OPEN="
call pnpm %SB_MODE%
if errorlevel 1 goto failed
exit /b 0

:no_project
echo Layihə tapılmadı. Faylı seabreeze-main qovluğunun içindəki local qovluğuna qoyun.
goto failed
:no_env
echo Layihənin .env faylı tapılmadı. Mövcud panel qovluğunu yoxlayın.
goto failed
:no_tools
echo Git, Node.js və ya pnpm tapılmadı. VS Code terminalında bu əmrlərin əlçatan olduğunu yoxlayın.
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
