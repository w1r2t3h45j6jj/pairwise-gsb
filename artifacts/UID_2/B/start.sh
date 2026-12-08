#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "未找到 Node.js，请先安装 Node.js 18 或更高版本。" >&2
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "首次启动，正在安装依赖……"
  npm install
fi

mkdir -p data

export NODE_ENV="${NODE_ENV:-production}"
exec node server.js
