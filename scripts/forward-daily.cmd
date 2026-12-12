@echo off
rem Pion forward test: daily launcher for Windows (record, then measure, then report). Read-only.
rem Register it by hand in Task Scheduler (see "Run it daily on Windows" in the README).
rem Output goes to .cache\forward\daily.log (git-ignored). Each step runs even if an earlier one failed.
rem Nothing here prints environment values: the npm scripts load .env.local themselves.
setlocal EnableExtensions

rem Project folder = the parent of this script's folder, with an uppercase drive letter (some tools
rem misbehave with "c:\..."). Derived from %~dp0, so it keeps working if the folder moves.
for %%I in ("%~dp0..") do set "PION_ROOT=%%~fI"
set "PION_DRIVE=%PION_ROOT:~0,1%"
for %%L in (A B C D E F G H I J K L M N O P Q R S T U V W X Y Z) do if /I "%PION_DRIVE%"=="%%L" set "PION_DRIVE=%%L"
set "PION_ROOT=%PION_DRIVE%%PION_ROOT:~1%"
cd /d "%PION_ROOT%" || (echo Could not open the project folder. & exit /b 1)

set "PION_LOGDIR=%PION_ROOT%\.cache\forward"
set "PION_LOG=%PION_LOGDIR%\daily.log"
if not exist "%PION_LOGDIR%" mkdir "%PION_LOGDIR%"

rem Keep the log small: at about 1 MB it becomes daily.log.1 (replacing the older one) and a new log starts.
if exist "%PION_LOG%" for %%F in ("%PION_LOG%") do if %%~zF GEQ 1000000 move /y "%PION_LOG%" "%PION_LOG%.1" >nul

set "PION_FAILED=0"
call :stamp
>>"%PION_LOG%" echo.
>>"%PION_LOG%" echo ===== %PION_TS% daily forward-test run in %PION_ROOT%
call :step record
call :step measure
call :step report
call :stamp
>>"%PION_LOG%" echo ===== %PION_TS% done, steps failed: %PION_FAILED%
echo Pion forward test finished (steps failed: %PION_FAILED%). Log: .cache\forward\daily.log
if not "%PION_FAILED%"=="0" exit /b 1
exit /b 0

:step
call :stamp
>>"%PION_LOG%" echo ----- %PION_TS% npm run forward -- %1
echo Running: forward %1
call npm.cmd run forward -- %1 >>"%PION_LOG%" 2>&1
set "PION_RC=%ERRORLEVEL%"
call :stamp
>>"%PION_LOG%" echo ----- %PION_TS% forward %1 exit code %PION_RC%
if not "%PION_RC%"=="0" set /a PION_FAILED+=1 >nul
exit /b 0

:stamp
rem ISO time in UTC from Node (already required by Pion); %DATE% and %TIME% depend on the locale.
set "PION_TS="
for /f "usebackq delims=" %%T in (`node -e "console.log(new Date().toISOString())"`) do set "PION_TS=%%T"
if not defined PION_TS set "PION_TS=%DATE% %TIME%"
exit /b 0
