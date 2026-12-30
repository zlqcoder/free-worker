#!/bin/sh
set -eu
command -v node >/dev/null || { echo 'Node.js 20+ required https://nodejs.org/'; exit 1; }
exec node "$(dirname "$0")/setup.mjs" "$@"
