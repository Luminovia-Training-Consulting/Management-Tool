#!/usr/bin/env bash
set -euo pipefail

DATABASE_PATH="${DATABASE_PATH:-/data/luminovia.db}"
FILES_DIR="${FILES_DIR:-/data/files}"
SNAPSHOT_DIR="${SNAPSHOT_DIR:-$(mktemp -d)}"
SNAPSHOT_FILE="${SNAPSHOT_DIR}/luminovia.db"

cleanup() {
  rm -rf "$SNAPSHOT_DIR"
}
trap cleanup EXIT

: "${RESTIC_REPOSITORY:?RESTIC_REPOSITORY must be set}"

mkdir -p "$SNAPSHOT_DIR"

sqlite3 "$DATABASE_PATH" "VACUUM INTO '${SNAPSHOT_FILE}'"

TARGETS=("$SNAPSHOT_FILE")
if [ -d "$FILES_DIR" ]; then
  TARGETS+=("$FILES_DIR")
fi

restic backup "${TARGETS[@]}" --tag nightly
restic forget --prune --keep-daily 14 --keep-weekly 4 --keep-monthly 6
