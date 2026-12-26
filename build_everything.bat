@echo off
:: Check for administrative privileges
net session >nul 2>&1
if %errorLevel% == 0 (
    echo [SUCCESS] Running with administrative privileges.
) else (
    echo [INFO] Requesting administrative privileges...
    powershell -Command "Start-Process '%~f0' -Verb RunAs"
    exit /b
)

cd /d "%~dp0"
if exist "C:\Program Files\Android\Android Studio\jbr" (
    set "JAVA_HOME=C:\Program Files\Android\Android Studio\jbr"
    set "PATH=%JAVA_HOME%\bin;%PATH%"
)
echo ======================================================
echo    QURAN TOOL - COMPREHENSIVE BUILD (PC + MOBILE)
echo ======================================================
echo.
echo [1/2] Starting Build Process...
echo.

call npm run build:all
set "BUILD_EXIT=%errorlevel%"

echo.
if not "%BUILD_EXIT%"=="0" (
    echo ======================================================
    echo    [FAILED] Build exited with error code %BUILD_EXIT%!
    echo    Mobile APK was NOT updated. Check the error above.
    echo ======================================================
) else (
    echo ======================================================
    echo    [SUCCESS] BUILD FINISHED!
    echo    PC: Check 'dist-electron'
    for %%F in ("android\app\build\outputs\apk\debug\app-debug.apk") do (
        echo    Mobile APK: %%~fF
        echo    Updated: %%~tF   Size: %%~zF bytes
    )
    echo ======================================================
)
echo    Window stays open so you can copy any output freely.
echo ======================================================
cmd /k
