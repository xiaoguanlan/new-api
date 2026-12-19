#!/usr/bin/env bash
# 本地开发一键启动：Go 后端 (:3000) + web 前端开发服务器 (:5173)
#
# 用法：
#   bash scripts/start-dev.sh          # 编译后端并启动前后端
#   API_PORT=3001 WEB_PORT=5174 bash scripts/start-dev.sh
#
# 数据库 / Redis 配置来自仓库根目录的 .env，后端启动时自行读取。
# 按 Ctrl+C 同时停止前后端。

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

API_PORT="${API_PORT:-3000}"
WEB_PORT="${WEB_PORT:-5173}"
LOG_FILE="$ROOT_DIR/logs/dev-backend.log"

case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) BIN="new-api.exe" ;;
  *) BIN="new-api" ;;
esac

command -v go >/dev/null 2>&1 || { echo "错误：未找到 go，请先安装 Go 1.25+" >&2; exit 1; }
command -v bun >/dev/null 2>&1 || { echo "错误：未找到 bun，请先安装 Bun" >&2; exit 1; }

if [ ! -f .env ]; then
  echo "错误：缺少 .env，请参考 docs/local-development.md 配置数据库与 Redis" >&2
  exit 1
fi

port_in_use() {
  netstat -ano 2>/dev/null | grep LISTENING | grep -q ":$1 "
}

if port_in_use "$API_PORT"; then
  echo "错误：端口 $API_PORT 已被占用，请先停止占用进程或设置 API_PORT" >&2
  exit 1
fi
if port_in_use "$WEB_PORT"; then
  echo "错误：端口 $WEB_PORT 已被占用，请先停止占用进程或设置 WEB_PORT" >&2
  exit 1
fi

backend_pid=""
frontend_pid=""

cleanup() {
  echo
  echo "==> 正在停止..."
  if [ -n "$frontend_pid" ]; then
    kill "$frontend_pid" 2>/dev/null || true
  fi
  if [ -n "$backend_pid" ]; then
    kill "$backend_pid" 2>/dev/null || true
    if command -v taskkill >/dev/null 2>&1; then
      taskkill //PID "$backend_pid" //T //F >/dev/null 2>&1 || true
    fi
  fi
  wait 2>/dev/null || true
  echo "==> 已停止"
}
trap cleanup EXIT INT TERM

mkdir -p logs

echo "==> 编译后端..."
go build -o "$BIN" .

echo "==> 启动后端 http://localhost:$API_PORT （日志：logs/dev-backend.log）"
"./$BIN" >"$LOG_FILE" 2>&1 &
backend_pid=$!

for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:$API_PORT/api/status" >/dev/null 2>&1; then
    echo "==> 后端就绪"
    break
  fi
  if ! kill -0 "$backend_pid" 2>/dev/null; then
    echo "错误：后端进程已退出，日志末尾：" >&2
    tail -n 30 "$LOG_FILE" >&2
    exit 1
  fi
  sleep 1
done

if ! curl -fsS "http://127.0.0.1:$API_PORT/api/status" >/dev/null 2>&1; then
  echo "错误：后端 60 秒内未就绪，日志末尾：" >&2
  tail -n 30 "$LOG_FILE" >&2
  exit 1
fi

if [ ! -d web/node_modules ]; then
  echo "==> 安装前端依赖..."
  (cd web && bun install)
fi

echo "==> 启动前端 http://localhost:$WEB_PORT （API 代理到 :$API_PORT）"
cd web
bun run dev -- --host 0.0.0.0 --port "$WEB_PORT" &
frontend_pid=$!

wait "$frontend_pid" || true
