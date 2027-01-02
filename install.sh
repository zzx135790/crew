#!/usr/bin/env bash
# 安装 crew 和可选技能。只建软链接，指向这个目录：更新就是在这里 git pull，不用重装。
# 用法：./install.sh [技能名…]              不写名字就是装 crew（命令和主控技能）；all 是全部
#       ./install.sh --list                 有哪些技能，装在哪
#       ./install.sh --uninstall [技能名…]  移除指向本目录的链接；不写名字就是全部移除。协作目录和里面的记录不动
#       ./install.sh --force [技能名…]      指向别处的旧链接也替换（真实文件或目录始终不动）
set -euo pipefail
REPO="$(cd "$(dirname "$0")" && pwd)"
MODE=install; NAMES=()
for a in "$@"; do
  case "$a" in
    --force) MODE=force ;;
    --uninstall) MODE=uninstall ;;
    --list) MODE=list ;;
    -*) echo "未知参数: $a"; exit 2 ;;
    *) NAMES+=("$a") ;;
  esac
done

OPTIONAL=(); for f in "$REPO"/skills/*/SKILL.md; do [[ -e $f ]] && OPTIONAL+=("$(basename "$(dirname "$f")")"); done
if [[ " ${NAMES[*]-} " == *" all "* ]]; then NAMES=(crew "${OPTIONAL[@]}"); fi
for n in ${NAMES[@]+"${NAMES[@]}"}; do
  [[ " crew ${OPTIONAL[*]} " == *" $n "* ]] || { echo "没有技能 ${n}。有：crew ${OPTIONAL[*]}"; exit 2; }
done

# 技能目录：~/.agents/skills 总是装（agy 等平台读这里）；Claude、Codex 只在装了对应平台时装
DIRS=("$HOME/.agents/skills"); for p in .claude .codex; do [[ -d $HOME/$p ]] && DIRS+=("$HOME/$p/skills"); done
source_of() { if [[ $1 == crew ]]; then echo "$REPO"; else echo "$REPO/skills/$1"; fi; }
links_of() { if [[ $1 == crew ]]; then echo "$HOME/.local/bin/crew"; fi; for d in "${DIRS[@]}"; do echo "$d/$1"; done; }
ours() { [[ -L $1 ]] && case "$(readlink "$1")" in "$REPO"|"$REPO/bin/crew"|"$REPO/skills/"*) true ;; *) false ;; esac; }

if [[ $MODE == list ]]; then
  for n in crew "${OPTIONAL[@]}"; do
    on=(); while read -r dst; do if ours "$dst"; then on+=("$dst"); fi; done < <(links_of "$n")
    echo "${n}：$(if (( ${#on[@]} )); then echo "已装 ${on[*]}"; else echo 没装; fi)"
  done
  exit 0
fi

if [[ $MODE == uninstall ]]; then
  all=()
  if (( ${#NAMES[@]} )); then while read -r dst; do all+=("$dst"); done < <(for n in "${NAMES[@]}"; do links_of "$n"; done)
  else all=("$HOME/.local/bin/crew"); for d in "${DIRS[@]}"; do all+=("$d"/*); done; fi   # 以后改名、删掉的技能留下的断链接也一起清
  # 名字和指向的技能对得上才是这个脚本装的；用户另起名字建的链接不动
  for dst in "${all[@]}"; do if ours "$dst" && [[ $(basename "$dst") == crew || $(basename "$dst") == "$(basename "$(readlink "$dst")")" ]]; then rm "$dst"; echo "已删除 $dst"; fi; done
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

(( ${#NAMES[@]} )) || NAMES=(crew)
chmod +x "$REPO/bin/crew"
for n in "${NAMES[@]}"; do
  while read -r dst; do
    if [[ $dst == "$HOME/.local/bin/crew" ]]; then src=$REPO/bin/crew; else src=$(source_of "$n"); fi
    mkdir -p "$(dirname "$dst")"
    if [[ -L $dst ]]; then
      if [[ $(readlink "$dst") == "$src" ]]; then echo "已存在 $dst"; continue; fi
      if [[ $MODE != force ]]; then echo "跳过 $dst：它指向 $(readlink "$dst")；要替换请加 --force"; continue; fi
      rm "$dst"
    elif [[ -e $dst ]]; then
      echo "跳过 $dst：这是真实的文件或目录，不会覆盖；确认没用后自己删掉再装"; continue
    fi
    ln -s "$src" "$dst"; echo "已链接 $dst -> $src"
  done < <(links_of "$n")
done

[[ " ${NAMES[*]} " == *" crew-research "* ]] && echo "crew-research 装好不会自动生效：要用的项目各自运行 crew method crew-research"
if [[ " ${NAMES[*]} " == *" crew "* ]]; then
  case ":$PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *) echo "注意：~/.local/bin 不在 PATH 里，把这一行加到 shell 配置：export PATH=\"\$HOME/.local/bin:\$PATH\"" ;;
  esac
  echo "装好了。检查：crew help；自测：npm test（不消耗模型额度）。可选技能：./install.sh --list"
fi
