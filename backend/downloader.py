"""
YouTube audio downloader using yt-dlp.

Tries player clients in order of reliability. The android client works without
PO tokens or JS challenge solving on current yt-dlp versions.
"""

import re
import subprocess
from pathlib import Path

import yt_dlp

DOWNLOADS_DIR = Path(__file__).parent / "outputs" / "downloads"
DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)

COOKIES_FILE = Path(__file__).parent / "cookies.txt"


def _sanitize(name: str) -> str:
    return re.sub(r'[\\/*?:"<>|]', "_", name).strip()


def _find_wav(title: str, hook_paths: list[str]) -> Path:
    # The postprocessor renames the file: look for <stem>.wav
    for p in hook_paths:
        wav = Path(p).with_suffix(".wav")
        if wav.exists():
            return wav
        # yt-dlp postprocessor may put it in DOWNLOADS_DIR with same stem
        wav2 = DOWNLOADS_DIR / f"{Path(p).stem}.wav"
        if wav2.exists():
            return wav2

    candidate = DOWNLOADS_DIR / f"{_sanitize(title)}.wav"
    if candidate.exists():
        return candidate

    # Last resort: newest WAV in downloads dir
    wavs = sorted(DOWNLOADS_DIR.glob("*.wav"), key=lambda f: f.stat().st_mtime)
    if wavs:
        return wavs[-1]

    raise RuntimeError("yt-dlp finished but no WAV file was found.")


def download_youtube(url: str) -> str:
    """Download audio from a YouTube URL. Returns local WAV path."""
    DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)

    hook_paths: list[str] = []

    def _hook(d: dict) -> None:
        if d["status"] == "finished":
            hook_paths.append(d["filename"])

    base: dict = {
        "format": "bestaudio/best",
        "outtmpl": str(DOWNLOADS_DIR / "%(title)s.%(ext)s"),
        "postprocessors": [{
            "key": "FFmpegExtractAudio",
            "preferredcodec": "wav",
            "preferredquality": "0",
        }],
        "progress_hooks": [_hook],
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": 30,
        "retries": 2,
    }

    # Build strategy list — android first (works without PO token),
    # then cookies.txt (if user has done one-time sign-in), then other clients.
    strategies: list[dict] = [
        {"extractor_args": {"youtube": {"player_client": ["android"]}}},
    ]
    if COOKIES_FILE.exists():
        strategies.insert(0, {"cookiefile": str(COOKIES_FILE)})
    for client in ("tv_embedded", "web_embedded", "ios", "mweb"):
        strategies.append({"extractor_args": {"youtube": {"player_client": [client]}}})

    errors: list[str] = []
    for extra in strategies:
        hook_paths.clear()
        try:
            with yt_dlp.YoutubeDL({**base, **extra}) as ydl:
                info = ydl.extract_info(url, download=True)
                return str(_find_wav(info.get("title", "audio"), hook_paths))
        except Exception as exc:
            errors.append(str(exc)[:120])
            continue  # always try next strategy

    raise RuntimeError(
        "YOUTUBE_AUTH_REQUIRED — all strategies failed.\n" + "\n".join(errors[-3:])
    )
