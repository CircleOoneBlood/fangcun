#!/bin/sh
set -eu
fangcun_project=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
export FANGCUN_PROJECT="$fangcun_project"
export LD_LIBRARY_PATH="$fangcun_project/app/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
mkdir -p "$fangcun_project/.logs"
cd "$fangcun_project"
exec "$fangcun_project/app/bin/fangcun" "$@" >>"$fangcun_project/.logs/desktop.log" 2>&1
