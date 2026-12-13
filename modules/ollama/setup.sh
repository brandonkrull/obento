#!/usr/bin/env bash
# 'obento setup ollama' on a model server: downloads the models the home server asks for (OLLAMA_MODELS in
# .env), or updates them. Safe to re-run: a model that's current isn't downloaded again.
set -euo pipefail
models="${OLLAMA_MODELS:-nomic-embed-text llamaindex/ocria-1 gemma4:e4b}"
for model in ${models//,/ }; do
  echo "==> $model"
  docker exec ollama ollama pull "$model"
done
