FROM debian:trixie-slim AS engine
ARG TRANSCRIBE_COMMIT=fcdf11ce393741db1bf7a84c9d3b6d74c6684866
ARG GGML_NATIVE=OFF
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git cmake ninja-build g++ libvulkan-dev glslc spirv-headers libopenblas-dev \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN git init --quiet transcribe.cpp \
  && git -C transcribe.cpp remote add origin https://github.com/handy-computer/transcribe.cpp.git \
  && git -C transcribe.cpp fetch --quiet --depth 1 origin "${TRANSCRIBE_COMMIT}" \
  && git -C transcribe.cpp checkout --quiet FETCH_HEAD \
  && test "$(git -C transcribe.cpp rev-parse HEAD)" = "${TRANSCRIBE_COMMIT}"
COPY native/stt-worker /src/stt-worker
RUN CC=gcc /src/stt-worker/test/run-tests.sh
RUN EXTRA_SIMD=""; \
    if [ "${GGML_NATIVE}" = "OFF" ] && [ "$(uname -m)" = "x86_64" ]; then \
      EXTRA_SIMD="-DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON"; \
    fi; \
    cmake -S transcribe.cpp -B build -G Ninja \
      -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_PROJECT_transcribe_INCLUDE=/src/stt-worker/stt-worker.cmake \
      -DCMAKE_POSITION_INDEPENDENT_CODE=ON \
      -DCMAKE_C_FLAGS_RELEASE="-O3 -DNDEBUG" \
      -DCMAKE_CXX_FLAGS_RELEASE="-O3 -DNDEBUG" \
      -DCMAKE_C_FLAGS="-U_FORTIFY_SOURCE -D_FORTIFY_SOURCE=3 -fstack-protector-strong -fPIE" \
      -DCMAKE_CXX_FLAGS="-U_FORTIFY_SOURCE -D_FORTIFY_SOURCE=3 -fstack-protector-strong -fPIE" \
      -DCMAKE_EXE_LINKER_FLAGS="-pie -Wl,-z,relro,-z,now,-z,noexecstack" \
      -DTRANSCRIBE_VULKAN=ON \
      -DTRANSCRIBE_BUILD_TESTS=OFF \
      -DGGML_NATIVE="${GGML_NATIVE}" \
      ${EXTRA_SIMD} \
      -DBUILD_SHARED_LIBS=OFF \
  && cmake --build build --target transcribe-cli cw-stt-worker \
  && install -D -s -m 0755 build/bin/transcribe-cli /opt/transcribe/bin/transcribe-cli \
  && install -D -s -m 0755 build/bin/cw-stt-worker /opt/transcribe/bin/cw-stt-worker \
  && /src/stt-worker/check-elf-hardening.sh /opt/transcribe/bin/transcribe-cli /opt/transcribe/bin/cw-stt-worker

FROM node:24-trixie-slim AS app
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY patches ./patches
COPY packages/protocol/package.json ./packages/protocol/package.json
COPY packages/language-routing/package.json ./packages/language-routing/package.json
COPY packages/stt-runner/package.json ./packages/stt-runner/package.json
COPY apps/stt/package.json ./apps/stt/package.json
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter "@codevo-whisper/stt..." --filter codevo-whisper
COPY scripts ./scripts
COPY packages/protocol ./packages/protocol
COPY packages/language-routing ./packages/language-routing
COPY packages/stt-runner ./packages/stt-runner
COPY apps/stt ./apps/stt
RUN pnpm --filter @codevo-whisper/stt build

FROM node:24-trixie-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends libvulkan1 mesa-vulkan-drivers libopenblas0 libgomp1 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=engine /opt/transcribe /opt/transcribe
RUN for binary in /opt/transcribe/bin/*; do if ldd "$binary" | grep -q 'not found'; then ldd "$binary"; exit 1; fi; done
WORKDIR /app
COPY --from=app /repo/apps/stt/dist ./dist
RUN install -d -m 0755 -o node -g node /models /cache/mesa
ENV NODE_ENV=production \
  NODE_OPTIONS="--max-old-space-size=256" \
  OPENBLAS_NUM_THREADS=1 \
  OMP_NUM_THREADS=4 \
  XDG_CACHE_HOME=/cache \
  MESA_SHADER_CACHE_DIR=/cache/mesa \
  STT_ENGINE=worker \
  STT_WORKER_BINARY=/opt/transcribe/bin/cw-stt-worker \
  STT_BINARY=/opt/transcribe/bin/transcribe-cli \
  STT_MODEL_PATH=/models/parakeet-ultra-F16.gguf \
  STT_CONDITIONED_MODEL_PATH=/models/canary-1b-v2-Q8_0.gguf \
  STT_LID_MODEL_PATH=/models/lang-id-voxlingua107-ecapa-Q8_0.gguf \
  STT_WHISPER_MODEL_PATH=/models/whisper-large-v3-F16.gguf \
  STT_MODELS_DIR=/models \
  STT_MODEL_DOWNLOADS=enabled \
  STT_MAX_RESIDENT_MODELS=2 \
  STT_IDLE_UNLOAD_MS=600000 \
  STT_BACKEND=vulkan \
  STT_LID_BACKEND=cpu \
  STT_THREADS=4 \
  STT_PORT=8001
USER node
EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8001/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/main.js"]
