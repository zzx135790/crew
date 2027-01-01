#!/usr/bin/env bash
# 证明没有实验总表的项目不受影响：旧版本和当前版本各跑一遍同样的命令，比较每条命令的输出、退出码和协作目录里的全部文件。
# 用法：test/same-without-table.sh <旧版本提交>
# 只归一化每次运行必然不同的东西：目录名、tmux 窗格和窗口号、时间、随机编号、提交号。crew help 单独比较并打印差异。
OLD=${1:?用法：test/same-without-table.sh <旧版本提交>}
source "$(dirname "$0")/setup.sh"
cleanup() { for v in old new; do tmux kill-session -t "$S-$v" 2>/dev/null || true; done; rm -rf "$TMUX_TMPDIR" "$TEST_HOME"; if [[ -z ${KEEP:-} ]]; then rm -rf "$T"; else echo "保留 $T"; fi; }
mkdir -p "$T/old/pkg" "$T/new/pkg"
git -C "$PKG" archive "$OLD" | tar -x -C "$T/old/pkg"
echo 必读材料 > "$T/extra.md"
tar -C "$PKG" --exclude=.git --exclude=node_modules -cf - . | tar -x -C "$T/new/pkg"

scenario() {   # scenario <old|new>
  local v=$1 W=$T/$1 crew=$T/$1/pkg/bin/crew
  export GIT_AUTHOR_DATE='2026-01-01T00:00:00Z' GIT_COMMITTER_DATE='2026-01-01T00:00:00Z'
  new_repo "$W/repo"; open_coord "$S-$v" "$W"
  r() { local who=$1 c=0; shift; echo "\$ [$who] crew $*"; if [[ $who == coord ]]; then "$crew" "$@" 2>&1 || c=$?; else CREW_TASK=$who "$crew" "$@" 2>&1 || c=$?; fi; echo "→ $c"; }
  export TMUX_PANE=$P
  r coord init "$W/crew" --repo "$W/repo" --agent other
  export CREW_DIR=$W/crew
  fill_project '- 不下载'
  echo '数据清单' > "$CREW_DIR/DATA.md"
  r coord new T1 改代码; r coord spawn T1 codex --kind edit --why 自测   # 卡没填：拒绝
  fill_card T1; printf '\n## 必读（可选）\n- %s\n' "$T/extra.md" >> "$CREW_DIR/tasks/T1.md"
  r coord spawn T1 codex --kind edit --why 自测 --gpu 0
  r coord new T2 只读; fill_card T2; r coord spawn T2 claude --kind edit --readonly
  r T1 done; fill_report T1 第一轮结论; r T1 done                         # 报告没填：拒绝；填好：通过
  r coord status; r coord reopen T1 补一处; r T1 done
  r T2 ask 范围问题; r T2 ask --user 要不要做 --consent 同意做
  r coord decide 同意做 --for Q1
  r coord rebrief T2; r coord lead T2
  r coord close T1; r coord close T1                       # 第二次：已经关闭
  r coord close T2 --keep-window                           # 没交付就关闭
  r coord spawn T1 codex --allow U1                        # 接续，带授权
  r coord new D1 议题 --discuss; fill_topic D1; r coord discuss D1 --members claude,codex
  r coord close D1; r coord status; r coord close T1
  local out; out=$(r coord 不存在的命令); head -n 1 <<<"$out"   # 后面跟着整份 help，另外比较
}
norm() {   # 目录名 old/new 等长，换掉后其余逐字比较
  sed -E "s#$T/(old|new)#<W>#g; s#$T/#<T>/#g; s#$S-(old|new)#<S>#g; s/%[0-9]+/%N/g; s/@[0-9]+/@N/g;
    s/CREW_INSTANCE=[a-f0-9]{20}/CREW_INSTANCE=<instance>/g;
    s/\"(instance|tag)\": \"[a-f0-9]{20}\"/\"\1\": \"<id>\"/g;
    s/\"(pid|server)\": \"[0-9]+\"/\"\1\": \"<pid>\"/g;
    s/\"session\": \"[$][0-9]+\"/\"session\": \"<session>\"/g;
    s/\"command\": \"[a-f0-9]{16}\"/\"command\": \"<startup>\"/g;
    s/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/<uuid>/g; s/\b[0-9a-f]{40}\b/<sha40>/g; s/\b[0-9a-f]{64}\b/<sha64>/g;
    s/[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z/<time>/g; s/[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}(:[0-9]{2})?/<time>/g;
    s/\b[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}\b/<time>/g; s/\b1[0-9]{12}(-[0-9a-f]{6}|-)?/<ms>/g"
}
for v in old new; do (scenario "$v") > "$T/$v.raw" 2>&1 & done
fail=0; for j in $(jobs -p); do wait "$j" || fail=1; done
[[ $fail == 0 ]] || { for v in old new; do tail -n 5 "$T/$v.raw"; done; echo "FAIL: 场景没跑完"; exit 1; }
for v in old new; do
  norm < "$T/$v.raw" > "$T/$v.out"
  # 协作目录的文件清单和内容；投递日志的先后受后台投递影响，排序后比
  (cd "$T/$v/crew" && find . -type f -not -path './worktrees/*' | norm | sort | sed 's/^/文件 /'
    find . -type f -not -path './worktrees/*' -not -name log.jsonl | sort | while read -r f; do echo "=== $f"; cat "$f"; done | norm
    echo '=== log.jsonl（排序）'; norm < log.jsonl | sort) > "$T/$v.files"
done
grep -c '^\$ ' "$T/new.out" | sed 's/^/比较的命令数：/'; grep -c '^文件 ' "$T/new.files" | sed 's/^/比较的文件数：/'
diff "$T/old.out" "$T/new.out" > "$T/out.diff" || fail=1
diff "$T/old.files" "$T/new.files" > "$T/files.diff" || fail=1
echo "crew help 的差异（单独列出）："
diff <("$T/old/pkg/bin/crew" help) <("$T/new/pkg/bin/crew" help) || true
[[ $fail == 0 ]] || { cat "$T/out.diff" "$T/files.diff" | head -60; echo "FAIL: 输出有变化"; exit 1; }
echo "same-without-table: 命令输出和文件逐字相同"
