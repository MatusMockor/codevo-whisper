#!/usr/bin/env bash
set -euo pipefail

output=""
model=""
language="auto"
args=("$@")
while [[ $# -gt 0 ]]; do
  case "$1" in
    --output) output="$2"; shift 2 ;;
    --model) model="$2"; shift 2 ;;
    --language) language="$2"; shift 2 ;;
    *) shift ;;
  esac
done
wav="${args[${#args[@]}-1]}"

if [[ -n "${FAKE_CLI_ARGS_FILE:-}" ]]; then
  printf '%s\n' "${args[@]}" >> "$FAKE_CLI_ARGS_FILE"
  printf -- '--\n' >> "$FAKE_CLI_ARGS_FILE"
fi

if [[ -n "${FAKE_CLI_WAV_BYTES_FILE:-}" ]]; then
  od -An -t u4 -j 40 -N 4 "$wav" | tr -d ' ' >> "$FAKE_CLI_WAV_BYTES_FILE"
fi

if [[ -n "${FAKE_CLI_FAIL_MODEL:-}" && "$model" == "$FAKE_CLI_FAIL_MODEL" ]]; then
  echo "model load failed" >&2
  exit 3
fi

if [[ -n "${FAKE_CLI_NO_WORDS_MODEL:-}" && "$model" == "$FAKE_CLI_NO_WORDS_MODEL" && -z "$output" ]]; then
  echo "run: unsupported timestamp granularity"
  exit 1
fi

if [[ -n "${FAKE_CLI_DELAY_S:-}" ]]; then
  sleep "$FAKE_CLI_DELAY_S"
fi

if [[ -n "${FAKE_CLI_LID_OUTPUT_FILE:-}" && "$model" == *lang-id* ]]; then
  cat "$FAKE_CLI_LID_OUTPUT_FILE" > "$output"
  exit 0
fi

case "${FAKE_CLI_MODE:-text}" in
  text)
    printf '  %s \n' "${FAKE_CLI_TEXT:-ahoj svet}" > "$output"
    ;;
  text-lines)
    call=$(( $(cat "$FAKE_CLI_TEXT_LINES.calls" 2>/dev/null || echo 0) + 1 ))
    echo "$call" > "$FAKE_CLI_TEXT_LINES.calls"
    sed -n "${call}p" "$FAKE_CLI_TEXT_LINES" > "$output"
    ;;
  model-language)
    printf '%s:%s\n' "$(basename "$model" .gguf)" "$language" > "$output"
    ;;
  echo-chunk)
    first_sample="$(od -An -t d2 -j 44 -N 2 "$wav" | tr -d ' ')"
    data_bytes="$(od -An -t u4 -j 40 -N 4 "$wav" | tr -d ' ')"
    if [[ "$first_sample" -lt 0 ]]; then
      : > "$output"
      exit 0
    fi
    printf ' %s:%s \n' "$first_sample" "$data_bytes" > "$output"
    ;;
  stdout)
    cat "$FAKE_CLI_STDOUT_FILE"
    ;;
  output-file)
    cat "$FAKE_CLI_OUTPUT_FILE" > "$output"
    ;;
  words-per-wav)
    name="$(basename "$wav" .wav)"
    cp "$wav" "$FAKE_CLI_STDOUT_DIR/$name.seen.wav"
    cat "$FAKE_CLI_STDOUT_DIR/$name.txt"
    ;;
  oversize)
    head -c 16001 /dev/zero | tr '\0' 'a' > "$output"
    ;;
  fail)
    echo "model load failed" >&2
    exit 3
    ;;
  hang)
    if [[ -n "${FAKE_CLI_PID_FILE:-}" ]]; then
      echo "$$" > "$FAKE_CLI_PID_FILE"
    fi
    exec sleep 30
    ;;
esac
