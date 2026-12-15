"""
Text-to-speech for the home: the OpenAI-compatible speech API in front of the Kokoro model.

  GET  /                   200 once the model and the preloaded voices are ready (the health check)
  GET  /v1/audio/voices    the voices that can be asked for
  POST /v1/audio/speech    {"input": "...", "voice": "af_heart", "speed": 1.0, "response_format": "mp3"}
                           -> the audio. "model" is accepted and ignored; there is one.

GET / also says whether it is speaking on the GPU ("device": "cuda") or the CPU. A voice's first letter is its language (a: American English, b: British English, j: Japanese, and Kokoro's
others), so asking for a Japanese voice is how Japanese is asked for. Text and audio are held in memory for the
request and never written or logged.
"""
import io
import os
import subprocess
import threading
import time

import numpy as np
import soundfile as sf
import torch
from fastapi import FastAPI, HTTPException, Response
from kokoro import KModel, KPipeline
from pydantic import BaseModel, Field

REPO = "hexgrad/Kokoro-82M"
SAMPLE_RATE = 24000
MAX_CHARS = 5000
DEFAULT_VOICE = os.environ.get("VOICE_DEFAULT", "af_heart")
PRELOAD = [v.strip() for v in os.environ.get("VOICE_PRELOAD", DEFAULT_VOICE).split(",") if v.strip()]
# On the CPU, more threads than this make it slower, not faster, on a machine that is busy with other models.
CPU_THREADS = int(os.environ.get("VOICE_CPU_THREADS", "8"))

# What ffmpeg is asked for, per format; wav and flac are written directly.
FORMATS = {
    "mp3": ("audio/mpeg", ["-f", "mp3", "-c:a", "libmp3lame", "-b:a", "64k"]),
    "aac": ("audio/aac", ["-f", "adts", "-c:a", "aac", "-b:a", "48k"]),
    "opus": ("audio/ogg", ["-f", "ogg", "-c:a", "libopus", "-b:a", "32k"]),
    "wav": ("audio/wav", None),
    "flac": ("audio/flac", None),
}
LANGUAGES = {"a": "American English", "b": "British English", "j": "Japanese", "e": "Spanish", "f": "French", "h": "Hindi", "i": "Italian", "p": "Brazilian Portuguese", "z": "Mandarin Chinese"}

app = FastAPI(title="obento voice", docs_url=None, redoc_url=None)
lock = threading.Lock()  # one sentence at a time: the model is not safe to share between threads
model: KModel | None = None
pipelines: dict[str, KPipeline] = {}
device = "cpu"
ready = False


def pipeline_for(voice: str) -> KPipeline:
    code = voice[:1]
    if code not in LANGUAGES or len(voice) < 4 or voice[2] != "_":
        raise HTTPException(400, f"unknown voice '{voice}': see /v1/audio/voices")
    if code not in pipelines:
        pipelines[code] = KPipeline(lang_code=code, repo_id=REPO, model=model)
    return pipelines[code]


def speak(text: str, voice: str, speed: float) -> np.ndarray:
    with lock:
        pipe = pipeline_for(voice)
        try:
            parts = [audio for _, _, audio in pipe(text, voice=voice, speed=speed) if audio is not None]
        except HTTPException:
            raise
        except Exception as error:  # a voice that doesn't exist, most often
            raise HTTPException(400, f"could not speak with voice '{voice}' ({type(error).__name__})") from None
    if not parts:
        raise HTTPException(422, "nothing to say in that text")
    return np.concatenate([np.asarray(p, dtype=np.float32) for p in parts])


def encode(audio: np.ndarray, fmt: str) -> bytes:
    buffer = io.BytesIO()
    if fmt == "flac":
        sf.write(buffer, audio, SAMPLE_RATE, format="FLAC")
        return buffer.getvalue()
    sf.write(buffer, audio, SAMPLE_RATE, format="WAV", subtype="PCM_16")
    args = FORMATS[fmt][1]
    if args is None:
        return buffer.getvalue()
    done = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", "pipe:0", "-ac", "1", *args, "pipe:1"], input=buffer.getvalue(), capture_output=True, timeout=120)
    if done.returncode != 0:
        raise HTTPException(500, f"could not write {fmt}")
    return done.stdout


@app.on_event("startup")
def load() -> None:
    def work() -> None:
        global model, device, ready
        started = time.monotonic()
        torch.set_num_threads(max(1, min(CPU_THREADS, os.cpu_count() or 1)))
        model = KModel(repo_id=REPO).eval()
        if torch.cuda.is_available():
            # Say one sentence on the GPU before trusting it: a GPU this build of torch can't drive fails here,
            # and the CPU takes over.
            try:
                model.to("cuda")
                speak("Ready.", PRELOAD[0] if PRELOAD else DEFAULT_VOICE, 1.0)
                device = "cuda"
            except Exception as error:
                print(f"voice: the GPU can't be used ({type(error).__name__}); speaking on the CPU", flush=True)
                pipelines.clear()
                model.to("cpu")
        for voice in PRELOAD:
            speak("Ready.", voice, 1.0)
        ready = True
        print(f"voice: ready in {time.monotonic() - started:.0f}s on {device} with {', '.join(PRELOAD)}", flush=True)

    # In the background, so the server answers "not ready" during the first start's downloads instead of nothing.
    threading.Thread(target=work, daemon=True).start()


@app.get("/")
def health() -> dict[str, object]:
    if not ready:
        raise HTTPException(503, "loading the model")
    return {"status": "ok", "model": REPO, "default_voice": DEFAULT_VOICE, "device": device}


@app.get("/v1/audio/voices")
def voices() -> dict[str, object]:
    return {"default": DEFAULT_VOICE, "loaded": PRELOAD, "languages": LANGUAGES, "more": f"https://huggingface.co/{REPO}/blob/main/VOICES.md"}


class SpeechRequest(BaseModel):
    input: str = Field(min_length=1, max_length=MAX_CHARS)
    voice: str = DEFAULT_VOICE
    speed: float = Field(default=1.0, ge=0.5, le=2.0)
    response_format: str = "mp3"
    model: str | None = None


@app.post("/v1/audio/speech")
def speech(request: SpeechRequest) -> Response:
    if not ready:
        raise HTTPException(503, "loading the model")
    fmt = request.response_format.lower()
    if fmt not in FORMATS:
        raise HTTPException(400, f"response_format must be one of {', '.join(FORMATS)}")
    audio = speak(request.input, request.voice, request.speed)
    return Response(content=encode(audio, fmt), media_type=FORMATS[fmt][0])
