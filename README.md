# StemSplit

AI-powered audio stem separator. Upload a song or paste a YouTube URL and get back isolated **vocals, drums, bass,** and **other** stems you can play, toggle, and export.

Powered by [Demucs](https://github.com/facebookresearch/demucs) (htdemucs model).

---

## Requirements

| Dependency | Version | Notes |
|---|---|---|
| Python | 3.10+ | pyenv or system install |
| Node.js | 18+ | nvm or system install |
| ffmpeg | any recent | **Must be on your PATH** — see below |

### Installing ffmpeg

| Platform | Command |
|---|---|
| macOS | `brew install ffmpeg` |
| Windows | `choco install ffmpeg` or download from [ffmpeg.org](https://ffmpeg.org/download.html) and add to PATH |
| Linux | `sudo apt install ffmpeg` / `sudo dnf install ffmpeg` |

---

## Running in Development

### 1. Start the Python backend

```bash
cd stemsplit/backend
pip install -r requirements.txt
python -m uvicorn main:app --reload --port 8000
```

### 2. Start the React frontend

```bash
cd stemsplit/frontend
npm install
npm run dev
# opens http://localhost:5173
```

### 3. (Optional) Run Electron desktop wrapper

```bash
cd stemsplit
npm install
npm run electron:dev
```

---

## Building the Distributable

Run the appropriate build script from the `stemsplit/` root directory:

**macOS / Linux:**
```bash
chmod +x build.sh
./build.sh
```

**Windows:**
```bat
build.bat
```

The script will:
1. Install Python dependencies
2. Download Demucs model weights (~1 GB, one-time)
3. Build the Python backend into a single binary with PyInstaller
4. Build the React frontend
5. Package everything with electron-builder

Output files land in `stemsplit/dist-electron/`:
| Platform | Output |
|---|---|
| Windows | `StemSplit Setup 1.0.0.exe` |
| macOS | `StemSplit-1.0.0.dmg` |
| Linux | `StemSplit-1.0.0.AppImage` |

> **Note:** electron-builder cross-compilation (e.g. building a .exe from macOS) can be unreliable. Build on the target platform for best results.

---

## First-Run Notes

- **First separation is slow.** If model weights weren't bundled at build time, Demucs downloads ~1 GB on first use.
- **CPU separation takes 1–3 minutes** for a 3-minute song. Separation is much faster on a CUDA GPU.
- yt-dlp requires ffmpeg on the system PATH for YouTube downloads to work.

---

## API Endpoints

| Method | Path | Description |
|---|---|---|
| POST | `/upload` | Upload MP3/WAV, returns stem URLs |
| POST | `/youtube` | Download & separate from YouTube URL |
| GET | `/stream/{song_id}/{stem}` | Stream a stem WAV (supports range requests) |
| GET | `/export/{song_id}/{stem}` | Download a stem as an attachment |
| POST | `/export-mix/{song_id}` | Mix selected stems and download |

Interactive docs available at `http://localhost:8000/docs` when running in dev.

---

## Project Structure

```
stemsplit/
├── backend/           Python FastAPI + Demucs
├── frontend/          React + Vite + Wavesurfer.js
├── electron/          Electron main & preload
├── backend.spec       PyInstaller spec
├── build.sh / .bat    Build scripts
└── package.json       Electron + electron-builder config
```
