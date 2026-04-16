import asyncio
import io
import re
import shutil
import tempfile
import threading
import uuid
from pathlib import Path

import numpy as np
import scipy.io.wavfile as wav_io
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel

from downloader import download_youtube, COOKIES_FILE
from separator import separate_stems, OUTPUTS_DIR

app = FastAPI(title="StemSplit API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# In-memory registry: song_id -> { stem_name: absolute_path }
_song_registry: dict[str, dict[str, str]] = {}


def _register(result: dict) -> str:
    """Store separation result and return the song_id."""
    song_id = result["song_id"]
    _song_registry[song_id] = result["stems"]
    return song_id


def _stem_url(song_id: str, stem: str) -> str:
    return f"/stream/{song_id}/{stem}"


def _build_response(song_id: str) -> dict:
    stems = _song_registry.get(song_id, {})
    return {
        "song_id": song_id,
        "stems": {s: _stem_url(song_id, s) for s in stems},
    }


# ── YouTube auth (one-time sign-in flow) ─────────────────────────────────────

_auth_state: dict = {"status": "idle"}   # idle | running | done | error


@app.get("/youtube-auth-status")
async def youtube_auth_status():
    return _auth_state


@app.post("/youtube-auth-start")
async def youtube_auth_start():
    """
    Open a real visible Chromium window so the user can sign into YouTube.
    Captures their session cookies and saves them to cookies.txt automatically.
    Runs in a background thread so the HTTP response returns immediately.
    """
    if _auth_state["status"] == "running":
        return {"status": "running", "message": "Sign-in already in progress."}

    _auth_state.update({"status": "running", "message": "Browser opening…"})

    def _run():
        try:
            from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout

            with sync_playwright() as p:
                # Visible browser — user can actually interact with it
                browser = p.chromium.launch(
                    headless=False,
                    args=["--no-sandbox", "--disable-blink-features=AutomationControlled"],
                )
                ctx = browser.new_context(
                    user_agent=(
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                        "AppleWebKit/537.36 (KHTML, like Gecko) "
                        "Chrome/124.0.0.0 Safari/537.36"
                    ),
                )
                page = ctx.new_page()
                page.add_init_script(
                    "Object.defineProperty(navigator,'webdriver',{get:()=>undefined})"
                )

                _auth_state["message"] = (
                    "A browser window has opened. Sign into YouTube, then close the window."
                )

                # Send the user to YouTube — they'll be prompted to sign in
                page.goto("https://www.youtube.com", timeout=30_000)

                # Wait until the user closes the window (up to 10 minutes)
                try:
                    page.wait_for_event("close", timeout=600_000)
                except PWTimeout:
                    pass
                except Exception:
                    pass

                # Harvest cookies after the user closes the tab/window
                cookies = ctx.cookies(["https://www.youtube.com", "https://accounts.google.com"])

                browser.close()

            # Convert to Netscape cookies.txt format
            lines = ["# Netscape HTTP Cookie File\n"]
            for c in cookies:
                domain = c["domain"]
                flag = "TRUE" if domain.startswith(".") else "FALSE"
                secure = "TRUE" if c.get("secure") else "FALSE"
                expires = int(c.get("expires", 0))
                if expires < 0:
                    expires = 0
                name = c["name"]
                value = c["value"]
                path = c.get("path", "/")
                lines.append(f"{domain}\t{flag}\t{path}\t{secure}\t{expires}\t{name}\t{value}\n")

            COOKIES_FILE.write_text("".join(lines), encoding="utf-8")
            _auth_state.update({"status": "done", "message": "YouTube connected! You can close this notice."})

        except Exception as exc:
            _auth_state.update({"status": "error", "message": str(exc)})

    threading.Thread(target=_run, daemon=True).start()
    return _auth_state


# ── Upload ────────────────────────────────────────────────────────────────────

@app.post("/upload")
async def upload_audio(file: UploadFile = File(...)):
    suffix = Path(file.filename).suffix.lower()
    if suffix not in {".mp3", ".wav", ".flac", ".m4a", ".ogg"}:
        raise HTTPException(400, "Unsupported file type. Upload MP3 or WAV.")

    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        shutil.copyfileobj(file.file, tmp)
        tmp_path = tmp.name

    loop = asyncio.get_event_loop()
    try:
        result = await loop.run_in_executor(None, separate_stems, tmp_path)
    except Exception as exc:
        raise HTTPException(500, str(exc))
    finally:
        Path(tmp_path).unlink(missing_ok=True)

    song_id = _register(result)
    return _build_response(song_id)


# ── YouTube ───────────────────────────────────────────────────────────────────

class YouTubeRequest(BaseModel):
    url: str


@app.post("/youtube")
async def from_youtube(req: YouTubeRequest):
    loop = asyncio.get_event_loop()
    try:
        audio_path = await loop.run_in_executor(None, download_youtube, req.url)
        result = await loop.run_in_executor(None, separate_stems, audio_path)
    except Exception as exc:
        raise HTTPException(500, str(exc))

    song_id = _register(result)
    return _build_response(song_id)


# ── Stream ────────────────────────────────────────────────────────────────────

@app.get("/stream/{song_id}/{stem}")
async def stream_stem(song_id: str, stem: str):
    stems = _song_registry.get(song_id)
    if not stems:
        raise HTTPException(404, "Song not found.")
    path = stems.get(stem)
    if not path or not Path(path).exists():
        raise HTTPException(404, f"Stem '{stem}' not found.")
    return FileResponse(path, media_type="audio/wav")


# ── Export single stem ────────────────────────────────────────────────────────

@app.get("/export/{song_id}/{stem}")
async def export_stem(song_id: str, stem: str):
    stems = _song_registry.get(song_id)
    if not stems:
        raise HTTPException(404, "Song not found.")
    path = stems.get(stem)
    if not path or not Path(path).exists():
        raise HTTPException(404, f"Stem '{stem}' not found.")

    filename = f"{song_id}_{stem}.wav"
    return FileResponse(
        path,
        media_type="audio/wav",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ── Export mix ────────────────────────────────────────────────────────────────

class MixRequest(BaseModel):
    stems: list[str]


@app.post("/export-mix/{song_id}")
async def export_mix(song_id: str, req: MixRequest):
    stems_map = _song_registry.get(song_id)
    if not stems_map:
        raise HTTPException(404, "Song not found.")

    if not req.stems:
        raise HTTPException(400, "Provide at least one stem.")

    arrays: list[np.ndarray] = []
    sample_rate: int | None = None

    for stem in req.stems:
        path = stems_map.get(stem)
        if not path or not Path(path).exists():
            raise HTTPException(404, f"Stem '{stem}' not found.")
        sr, data = wav_io.read(path)
        if sample_rate is None:
            sample_rate = sr
        arrays.append(data.astype(np.float64))

    # Sum stems (they were originally split from the same signal, so summing
    # recombines them without clipping artifacts when normalised).
    mixed = sum(arrays)

    # Normalise to prevent clipping
    max_val = np.max(np.abs(mixed))
    if max_val > 0:
        mixed = mixed / max_val * 0.95

    # Convert back to int16
    mixed_int16 = (mixed * 32767).astype(np.int16)

    buf = io.BytesIO()
    wav_io.write(buf, sample_rate, mixed_int16)
    buf.seek(0)

    stems_label = "_".join(req.stems)
    filename = f"{song_id}_{stems_label}.wav"

    return StreamingResponse(
        buf,
        media_type="audio/wav",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
