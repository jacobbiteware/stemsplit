#!/usr/bin/env bash
# StemSplit build script — produces distributable in dist-electron/
set -e

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

echo "=== [1/6] Installing Python dependencies ==="
pip install -r backend/requirements.txt

echo "=== [2/6] Pre-downloading Demucs model weights ==="
python - <<'EOF'
from demucs.pretrained import get_model
get_model('htdemucs')
print("Model weights downloaded.")
EOF

echo "=== [3/6] Building Python backend with PyInstaller ==="
pip install pyinstaller
pyinstaller backend.spec --distpath backend-dist --workpath build-pyinstaller --noconfirm
echo "Backend binary created in backend-dist/"

echo "=== [4/6] Installing Node.js dependencies ==="
npm install
(cd frontend && npm install)

echo "=== [5/6] Building React frontend ==="
(cd frontend && npm run build)
echo "Frontend built to frontend/dist/"

echo "=== [6/6] Packaging with electron-builder ==="
npm run electron:build
echo ""
echo "Build complete! Distributable is in dist-electron/"
