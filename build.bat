@echo off
REM StemSplit build script for Windows
REM Produces a distributable .exe in dist-electron\

setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo === [1/6] Installing Python dependencies ===
pip install -r backend\requirements.txt
if errorlevel 1 goto :error

echo === [2/6] Pre-downloading Demucs model weights ===
python -c "from demucs.pretrained import get_model; get_model('htdemucs'); print('Model weights downloaded.')"
if errorlevel 1 goto :error

echo === [3/6] Building Python backend with PyInstaller ===
pip install pyinstaller
pyinstaller backend.spec --distpath backend-dist --workpath build-pyinstaller --noconfirm
if errorlevel 1 goto :error
echo Backend binary created in backend-dist\

echo === [4/6] Installing Node.js dependencies ===
call npm install
if errorlevel 1 goto :error
cd frontend
call npm install
if errorlevel 1 goto :error
cd ..

echo === [5/6] Building React frontend ===
cd frontend
call npm run build
if errorlevel 1 goto :error
cd ..
echo Frontend built to frontend\dist\

echo === [6/6] Packaging with electron-builder ===
call npm run electron:build
if errorlevel 1 goto :error

echo.
echo Build complete! Distributable is in dist-electron\
goto :end

:error
echo Build failed with error %errorlevel%
exit /b %errorlevel%

:end
endlocal
