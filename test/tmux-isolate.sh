# 被各自测 source，不单独运行：让本进程和它启动的 crew 只碰一个临时的 tmux 服务。
# 只设 TMUX_TMPDIR 不够：在 tmux 窗口里跑时 $TMUX 优先，命令会打到用户正在用的服务，所以先 unset。
# 目录固定放 /tmp：socket 路径最长约 107 字节，TMPDIR 常常太深。
unset TMUX TMUX_PANE
source "$(dirname "${BASH_SOURCE[0]}")/test-home.sh"
TMUX_TMPDIR=$(mktemp -d /tmp/crew-tmux.XXXXXX)
export TMUX_TMPDIR
# own_tmux <会话名>：建好会话后核对它确实在临时服务里，不在就停
own_tmux() {
  local s; s=$(tmux display -p -t "$1:" '#{socket_path}')
  [[ $s == "$TMUX_TMPDIR"/* ]] || { echo "FAIL: 自测连到了别的 tmux 服务：$s"; exit 1; }
}
