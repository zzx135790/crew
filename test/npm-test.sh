#!/usr/bin/env bash
# npm test 的唯一入口。先隔离 HOME，再加载任何依赖 os.homedir() 的 Node 模块。
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
source "$HERE/test-home.sh"
cleanup() { rm -rf "$TEST_HOME"; }
trap cleanup EXIT
unset TMUX TMUX_PANE TMUX_TMPDIR
node --test "$HERE"/*.test.mjs || exit $?
"$HERE/run.sh"
