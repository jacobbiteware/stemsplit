"""
Stem separator using the Demucs Python API directly.

We call the API (not the CLI) so we control audio I/O ourselves — using
soundfile for loading/saving instead of torchaudio, which in v2.11 requires
torchcodec/shared-ffmpeg DLLs that may not be available on all systems.
"""

import shutil
from pathlib import Path

import numpy as np
import soundfile as sf
import torch

OUTPUTS_DIR = Path(__file__).parent / "outputs"

# Demucs expects audio at this sample rate
TARGET_SR = 44100


def _load_audio(path: Path) -> tuple[torch.Tensor, int]:
    """Load audio file → (channels, samples) float32 tensor + sample rate."""
    data, sr = sf.read(str(path), always_2d=True, dtype="float32")
    # soundfile gives (samples, channels) — transpose to (channels, samples)
    wav = torch.from_numpy(data.T)
    return wav, sr


def _resample(wav: torch.Tensor, orig_sr: int, target_sr: int) -> torch.Tensor:
    """Resample tensor (channels, samples) using scipy."""
    if orig_sr == target_sr:
        return wav
    from math import gcd
    from scipy.signal import resample_poly
    g = gcd(orig_sr, target_sr)
    arr = resample_poly(wav.numpy(), target_sr // g, orig_sr // g, axis=1)
    return torch.from_numpy(arr.astype(np.float32))


def _save_audio(path: Path, wav: torch.Tensor, sr: int) -> None:
    """Save (channels, samples) tensor to WAV via soundfile."""
    # soundfile expects (samples, channels)
    sf.write(str(path), wav.numpy().T, sr, subtype="PCM_24")


def separate_stems(audio_path: str) -> dict:
    """
    Separate an audio file into 4 stems using htdemucs.
    Returns {"song_id": str, "stems": {stem_name: abs_path, ...}}
    """
    from demucs.pretrained import get_model
    from demucs.apply import apply_model

    audio_path = Path(audio_path)
    song_id = audio_path.stem
    output_dir = OUTPUTS_DIR / song_id

    if output_dir.exists():
        shutil.rmtree(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    # ── Load & resample ───────────────────────────────────────────────────────
    wav, sr = _load_audio(audio_path)

    # Ensure stereo — Demucs htdemucs expects 2 channels
    if wav.shape[0] == 1:
        wav = wav.repeat(2, 1)
    elif wav.shape[0] > 2:
        wav = wav[:2]

    wav = _resample(wav, sr, TARGET_SR)

    # ── Normalise (matches Demucs CLI behaviour) ──────────────────────────────
    ref = wav.mean(0)
    mean = ref.mean()
    std = ref.std() + 1e-8
    wav = (wav - mean) / std

    # ── Load model & separate ─────────────────────────────────────────────────
    model = get_model("htdemucs")
    model.eval()

    with torch.no_grad():
        # apply_model expects (batch, channels, samples)
        # num_workers=2 uses parallel processing on CPU for faster separation
        sources = apply_model(model, wav.unsqueeze(0), progress=True, num_workers=2)[0]
        # sources: (n_stems, channels, samples)

    # De-normalise
    sources = sources * std + mean

    # ── Save stems ────────────────────────────────────────────────────────────
    stems: dict[str, str] = {}
    for stem_name, source in zip(model.sources, sources):
        dest = output_dir / f"{stem_name}.wav"
        _save_audio(dest, source, TARGET_SR)
        stems[stem_name] = str(dest)

    return {"song_id": song_id, "stems": stems}
