#!/bin/sh
set -e
DATA_PATH="${DATA_DIR:-/data}"
mkdir -p "$DATA_PATH"
chown -R node:node "$DATA_PATH"
exec runuser -u node -- "$@"
