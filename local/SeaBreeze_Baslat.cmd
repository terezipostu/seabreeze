@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
title SeaBreeze - Panel
echo SeaBreeze Construction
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

rem Never start a checkout in the middle of a conflicted merge.
git branch --show-current | findstr /x /c:"independent-system" >nul
if errorlevel 1 goto wrong_branch
git ls-files -u | findstr . >nul
if not errorlevel 1 goto unfinished
git rev-parse -q --verify MERGE_HEAD >nul 2>&1
if not errorlevel 1 goto unfinished

rem No network access or repeated schema work on an updated installation.
set "SB_RELEASE=9b76709cc253c7e8280f4e4043cacbd2badd7cd1"
set "SB_FIX=b313affde24af6c670f7235cee670dde828973fd"
git merge-base --is-ancestor %SB_RELEASE% HEAD >nul 2>&1
if not errorlevel 1 goto ready

echo GitHub yeniləməsi yoxlanılır...
git fetch --no-tags origin independent-system
if errorlevel 1 goto failed
git cat-file -e %SB_FIX%:local/upgrade-9b76709.cjs
if errorlevel 1 goto failed
git show %SB_FIX%:local/upgrade-9b76709.cjs | node -
if errorlevel 1 goto failed
git merge-base --is-ancestor %SB_RELEASE% HEAD
if errorlevel 1 goto failed
call :check_start
if errorlevel 1 goto failed

echo Məlumat bazasının oxu indeksləri yoxlanılır...
call pnpm local:indexes
if errorlevel 1 echo İndekslər tam qurulmadı. Paneli açmaq mümkündür. İndeksləri ayrıca pnpm local:indexes ilə təkrar yoxlayın.

:ready
call :check_start
if errorlevel 1 goto failed
echo Panel işə düşür. İlk açılışda yığım bir qədər çəkə bilər.
echo Paneli dayandırmaq üçün bu pəncərədə stop yazıb Enter basın.
rem Wait for the compiled page and the API. Only open a local, numeric port.
set "SB_OPEN=const env=require('node:fs').readFileSync('.env','utf8');const m=env.match(/^\s*PANEL_PORT\s*=\s*['\x22]?(\d+)['\x22]?\s*$/m);const p=Number(m?.[1]||process.env.PANEL_PORT||5173);"
set "SB_OPEN=%SB_OPEN%if(!Number.isInteger(p)||p<1||p>65535)process.exit(1);const end=Date.now()+120000;const base='http://127.0.0.1:'+p;"
set "SB_OPEN=%SB_OPEN%async function get(path){const r=await fetch(base+path,{signal:AbortSignal.timeout(1400),redirect:'error'});return r.ok?await r.text():''}"
set "SB_OPEN=%SB_OPEN%async function wait(){try{if((await get('/')).includes('/assets/index-')&&JSON.parse(await get('/api/healthz')).status==='ok'){"
set "SB_OPEN=%SB_OPEN%const url='http://localhost:'+p+'/';console.log(url);const b=require('node:child_process').spawn('explorer.exe',[url],{stdio:'ignore',detached:true});b.on('error',()=>console.log(url));b.unref();return}}catch{}"
set "SB_OPEN=%SB_OPEN%if(Date.now()<end)setTimeout(wait,900)}wait()"
start "" /b node.exe -e "%SB_OPEN%"
set "SB_OPEN="
call pnpm local:start
if errorlevel 1 goto failed
exit /b 0

:check_start
node.exe -e "const fs=require('node:fs'),s=require('./package.json').scripts;for(const [k,v] of [['local:start','built'],['local:indexes','indexes']])if(s[k]!=='node local/run.mjs '+v)throw Error(k+' tapilmadi');for(const f of ['run','compiled-cache','panel-built','read-indexes'])if(!fs.existsSync('local/'+f+'.mjs'))throw Error(f+' tapilmadi')"
exit /b %errorlevel%

:no_project
echo Layihə tapılmadı. Faylı seabreeze-main qovluğunun içindəki local qovluğuna qoyun.
goto failed
:no_env
echo Layihənin .env faylı tapılmadı. Mövcud panel qovluğunu yoxlayın.
goto failed
:no_tools
echo Git, Node.js və ya pnpm tapılmadı. VS Code terminalında bu əmrlərin əlçatan olduğunu yoxlayın.
goto failed
:wrong_branch
echo Aktiv Git budağı independent-system deyil. Heç bir budaq dəyişdirilmədi.
goto failed
:unfinished
echo Yarımçıq Git birləşməsi var. Fayllar dəyişdirilmədi. git status ilə yoxlayın.
:failed
echo.
echo Paneli başlatmaq alınmadı. Yuxarıdakı xəta mesajını saxlayın.
pause
exit /b 1
