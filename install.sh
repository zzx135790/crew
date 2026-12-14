#!/usr/bin/env bash
# 安装 crew：把命令链接到 ~/.local/bin，把技能链接到各平台的技能目录。
# 用法：./install.sh            安装（已存在的同名文件或指向别处的链接会跳过并提示）
#       ./install.sh --force    指向别处的旧链接也替换（真实文件或目录始终不动）
#       ./install.sh --uninstall 删除指向本目录的链接
set -euo pipefail
REPO="$(cd "$(dirname "$0")" && pwd)"
MODE=install
case "${1:-}" in
  --force) MODE=force ;;
  --uninstall) MODE=uninstall ;;
  "") ;;
  *) echo "未知参数: $1"; exit 2 ;;
esac

# 命令和技能的链接位置。~/.agents/skills 总是装（agy 等平台读这里）；Claude、Codex 只在装了对应平台时装。
LINKS=("$HOME/.local/bin/crew=$REPO/bin/crew" "$HOME/.agents/skills/crew=$REPO")
[[ -d $HOME/.claude ]] && LINKS+=("$HOME/.claude/skills/crew=$REPO")
[[ -d $HOME/.codex ]] && LINKS+=("$HOME/.codex/skills/crew=$REPO")

if [[ $MODE == uninstall ]]; then
  for pair in "${LINKS[@]}"; do
    dst=${pair%%=*}; src=${pair#*=}
    if [[ -L $dst && $(readlink "$dst") == "$src" ]]; then rm "$dst"; echo "已删除 $dst"; fi
  done
  exit 0
fi

missing=()
command -v tmux >/dev/null || missing+=(tmux)
command -v git >/dev/null || missing+=(git)
if command -v node >/dev/null; then
  major=$(node -p 'process.versions.node.split(".")[0]')
  (( major >= 18 )) || missing+=("node>=18（现在是 $(node --version)）")
else
  missing+=("node>=18")
fi
if (( ${#missing[@]} )); then echo "缺少依赖：${missing[*]}。装好后再运行。"; exit 1; fi

chmod +x "$REPO/bin/crew" "$REPO/test/mechanics.sh"
for pair in "${LINKS[@]}"; do
  dst=${pair%%=*}; src=${pair#*=}
  mkdir -p "$(dirname "$dst")"
  if [[ -L $dst ]]; then
    if [[ $(readlink "$dst") == "$src" ]]; then echo "已存在 $dst"; continue; fi
    if [[ $MODE != force ]]; then echo "跳过 $dst：它指向 $(readlink "$dst")；要替换请加 --force"; continue; fi
    rm "$dst"
  elif [[ -e $dst ]]; then
    echo "跳过 $dst：这是真实的文件或目录，不会覆盖；确认没用后自己删掉再装"; continue
  fi
  ln -s "$src" "$dst"; echo "已链接 $dst -> $src"
done

case ":$PATH:" in
  *":$HOME/.local/bin:"*) ;;
  *) echo "注意：~/.local/bin 不在 PATH 里，把这一行加到 shell 配置：export PATH=\"\$HOME/.local/bin:\$PATH\"" ;;
esac
echo "装好了。检查：crew help；自测：npm test（不消耗模型额度）"
