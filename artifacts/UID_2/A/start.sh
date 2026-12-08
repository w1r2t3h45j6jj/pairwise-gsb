#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if [ ! -d node_modules ]; then
  echo "首次启动，正在安装依赖..."
  npm install
fi

exec node server.js
