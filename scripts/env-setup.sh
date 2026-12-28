#!/usr/bin/env bash
set -euo pipefail

# Allow non-interactive shells that source ~/.bashrc via BASH_ENV to run exports
if [ -f "$HOME/.bashrc" ]; then
  sed -i '/case \$- in/,/esac/d' "$HOME/.bashrc" 2>/dev/null || true
fi

export BUN_INSTALL="$HOME/.bun"
export PATH="$HOME/.bun/bin:$PATH"

need_bun_install=1
if command -v bun >/dev/null 2>&1; then
  bun_ver="$(bun --version)"
  bun_major="$(printf '%s' "$bun_ver" | cut -d. -f1)"
  bun_minor="$(printf '%s' "$bun_ver" | cut -d. -f2)"
  if [ "$bun_major" -gt 1 ] || { [ "$bun_major" -eq 1 ] && [ "$bun_minor" -ge 3 ]; }; then
    need_bun_install=0
  fi
fi

if [ "$need_bun_install" -eq 1 ]; then
  if ! command -v unzip >/dev/null 2>&1; then
    echo "error: unzip is required to install Bun" >&2
    exit 1
  fi
  curl -fsSL https://bun.sh/install | BUN_INSTALL="$HOME/.bun" bash
  export PATH="$HOME/.bun/bin:$PATH"
fi

if [ -f "$HOME/.bashrc" ] || touch "$HOME/.bashrc"; then
  grep -qxF 'export BUN_INSTALL="$HOME/.bun"' "$HOME/.bashrc" || echo 'export BUN_INSTALL="$HOME/.bun"' >> "$HOME/.bashrc"
  grep -qxF 'export PATH="$HOME/.bun/bin:$PATH"' "$HOME/.bashrc" || echo 'export PATH="$HOME/.bun/bin:$PATH"' >> "$HOME/.bashrc"
fi

mkdir -p .data/files

if [ -f bun.lock ]; then
  bun install --frozen-lockfile
else
  bun install
fi

if ! bunx playwright install chromium; then
  if [ -x /usr/bin/google-chrome ]; then
    echo "warning: Playwright Chromium download failed; falling back to /usr/bin/google-chrome" >&2
  else
    echo "error: Playwright Chromium install failed and /usr/bin/google-chrome is not available" >&2
    exit 1
  fi
fi

bun --bun nuxt prepare
