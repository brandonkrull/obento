# Text-to-speech on a model server: a small server (server.py) around the Kokoro model, in English and Japanese.
# Module voice, OBENTO_ROLE=models; RUNBOOK "Model server". It speaks on the GPU and falls back to the CPU when
# the GPU can't be used.
FROM python:3.12-slim-bookworm AS build
ARG KOKORO_VERSION=0.9.4
ARG TORCH_VERSION=2.9.1
# Where torch comes from: PyTorch's builds for CUDA 13, which exist for x86 and ARM and know the DGX Spark's GPU.
# https://download.pytorch.org/whl/cpu makes a smaller, CPU-only image.
ARG TORCH_INDEX=https://download.pytorch.org/whl/cu130
# A compiler for the Japanese reading library (pyopenjtalk), which has no ready-made build for ARM.
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake git \
    && rm -rf /var/lib/apt/lists/*
RUN python -m venv /opt/venv
ENV PATH=/opt/venv/bin:$PATH
RUN pip install --no-cache-dir torch==${TORCH_VERSION} --index-url ${TORCH_INDEX}
RUN pip install --no-cache-dir "kokoro==${KOKORO_VERSION}" "misaki[ja]==${KOKORO_VERSION}" soundfile \
       "fastapi>=0.115,<1" "uvicorn>=0.30,<1" \
    # What Kokoro would otherwise fetch at run time: the dictionary for Japanese and the English tagger.
    && python -m unidic download \
    && pip install --no-cache-dir \
       https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl

FROM python:3.12-slim-bookworm
# ffmpeg writes mp3, aac and opus; curl is for the health check.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 kokoro && mkdir /models && chown kokoro /models
COPY --from=build /opt/venv /opt/venv
COPY server.py /app/server.py
USER kokoro
WORKDIR /app
# The model and voices are kept in the volume at /models; nothing else is written.
ENV PATH=/opt/venv/bin:$PATH HF_HOME=/models HOME=/tmp PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
EXPOSE 8080
CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8080", "--log-level", "warning"]
