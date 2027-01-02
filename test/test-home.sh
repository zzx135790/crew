#!/usr/bin/env bash
# 测试进程在第一次加载 crew 前使用自己的 HOME，避免读到调用者的配置与会话。
# 被各个 shell 入口 source。调用方负责在自己的 cleanup 中删除 TEST_HOME。
TEST_HOME=$(mktemp -d /tmp/crew-home.XXXXXX)
export TEST_HOME
export HOME=$TEST_HOME
export XDG_CONFIG_HOME=$TEST_HOME/.config
export XDG_CACHE_HOME=$TEST_HOME/.cache
export CLAUDE_CONFIG_DIR=$TEST_HOME/.claude
export CODEX_HOME=$TEST_HOME/.codex
mkdir -p "$XDG_CONFIG_HOME" "$CLAUDE_CONFIG_DIR" "$CODEX_HOME"
unset CREW_DIR CREW_TASK CREW_INSTANCE CREW_HANDOFF
unset CLAUDE_CODE_SESSION_ID CODEX_THREAD_ID ANTIGRAVITY_CONVERSATION_ID
