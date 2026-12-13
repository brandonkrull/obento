# Speech-to-text for voice notes on a machine at home with an Nvidia GPU: whisper.cpp's server,
# built from a pinned release for the GPU you name (whisper.cpp's own images are x86-only and
# leave out newer GPUs). Module speech, OBENTO_ROLE=models; RUNBOOK "Model server".
ARG CUDA_VERSION=13.0.2

FROM nvidia/cuda:${CUDA_VERSION}-devel-ubuntu24.04 AS build
ARG WHISPER_VERSION=v1.9.6
# The GPU's compute capability without the dot: 121 for a DGX Spark (GB10), 89 for an RTX 40xx,
# 86 for an RTX 30xx.
ARG CUDA_ARCH=121
RUN apt-get update && apt-get install -y --no-install-recommends git cmake build-essential ca-certificates \
    && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch ${WHISPER_VERSION} https://github.com/ggml-org/whisper.cpp /src
WORKDIR /src
# There's no GPU driver while building, so libcuda's symbols are left for run time.
RUN cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DGGML_CUDA=ON \
        -DCMAKE_CUDA_ARCHITECTURES=${CUDA_ARCH} -DWHISPER_BUILD_TESTS=OFF \
        -DCMAKE_EXE_LINKER_FLAGS=-Wl,--allow-shlib-undefined \
    && cmake --build build -j"$(nproc)" --target whisper-server

FROM nvidia/cuda:${CUDA_VERSION}-runtime-ubuntu24.04
# ffmpeg turns browser recordings (webm, mp4) into what whisper reads (--convert); curl fetches models.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 whisper && mkdir /models && chown whisper /models
COPY --from=build /src/build/bin/whisper-server /usr/local/bin/
COPY --from=build /src/models/download-ggml-model.sh /src/models/download-vad-model.sh /app/
USER whisper
WORKDIR /app
ENTRYPOINT ["bash", "-c"]
