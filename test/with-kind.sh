#!/usr/bin/env bash
# 旧的机制自测不关心任务类型：它们通过这里调用 crew，spawn 没写 --kind 就补一个带理由的（守门者类型固定，不补）。类型本身的规则由 kinds.sh 直接调 bin/crew 测。
if [[ ${1:-} == spawn && " $* " != *" --kind "* && " $* " != *" --judge "* ]]; then set -- "$@" --kind edit --why 自测; fi
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/bin/crew" "$@"
