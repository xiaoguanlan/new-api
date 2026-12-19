#!/usr/bin/env bash
# 停止 scripts/start-dev.sh 启动的前后端进程（按端口查找并结束）
#
# 用法：
#   bash scripts/stop-dev.sh
#   API_PORT=3001 WEB_PORT=5174 bash scripts/stop-dev.sh

set -uo pipefail

API_PORT="${API_PORT:-3000}"
WEB_PORT="${WEB_PORT:-5173}"

stop_port() {
  local port="$1" label="$2" pid
  local pids
  pids="$(netstat -ano 2>/dev/null | grep LISTENING | grep ":$port " | awk '{print $NF}' | sort -u)"

  if [ -z "$pids" ]; then
    echo "端口 $port（$label）未被占用"
    return
  fi

  for pid in $pids; do
    echo "停止 $label（端口 $port，pid $pid）..."
    if command -v taskkill >/dev/null 2>&1; then
      taskkill //PID "$pid" //T //F >/dev/null 2>&1 || echo "  无法停止 pid $pid，请手动处理"
    else
      kill "$pid" 2>/dev/null || echo "  无法停止 pid $pid，请手动处理"
    fi
  done
}

stop_port "$WEB_PORT" "前端"
stop_port "$API_PORT" "后端"

echo "完成"
