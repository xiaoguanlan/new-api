# 本地开发启动说明

本文档说明如何在本地同时启动 New API 的 Go 后端与 React 前端开发服务器，以及数据库、Redis 的连接配置。

## 前置要求

| 组件        | 版本要求    | 说明                                  |
| --------- | ------- | ----------------------------------- |
| Go        | ≥ 1.25  | 编译后端，`main.go` 中 `go:embed` 需要 `web/dist` |
| Bun       | 最新稳定版   | 前端包管理器与开发服务器                        |
| MySQL     | ≥ 5.7.8 | 主数据库，本机 `127.0.0.1:3306`             |
| Redis     | 5.0+    | 可选，本机 `127.0.0.1:6379`               |

> 不配置 `SQL_DSN` 时后端会退化为本地 SQLite（`one-api.db`）；不配置 `REDIS_CONN_STRING` 时使用进程内内存缓存。

## 一、环境变量配置

复制 `.env.example` 为仓库根目录的 `.env`（`.gitignore` 已忽略该文件），并填写本机连接信息。当前开发环境使用如下配置：

```dotenv
PORT=3000

# 主数据库：本机 MySQL，库名 new-api
SQL_DSN=root:admin123@tcp(127.0.0.1:3306)/new-api?charset=utf8mb4&parseTime=true&loc=Local

# 本机 Redis；有密码时写 redis://:密码@127.0.0.1:6379/0，无密码时写 redis://127.0.0.1:6379/0
REDIS_CONN_STRING=redis://:123456@127.0.0.1:6379/0

# 本地 HTTP 开发：允许 5173 开发服务器代理到 3000 时刷新/登出正常工作
SESSION_COOKIE_SECURE=false

# 本地调试：Gin debug 模式 + GORM SQL 日志 + 详细日志输出
DEBUG=true
GIN_MODE=debug
```

### 关键变量说明

| 变量                      | 作用                                                                       |
| ----------------------- | ------------------------------------------------------------------------ |
| `SQL_DSN`               | 主数据库连接串。以 `postgres://` / `postgresql://` 开头按 PostgreSQL 解析，`clickhouse://`、`tcp://`、`http(s)://` 按 ClickHouse 解析，其余按 MySQL 解析；未设置时使用 SQLite |
| `LOG_SQL_DSN`           | 日志库连接串，未设置时与主库共用                                                         |
| `REDIS_CONN_STRING`     | Redis 连接串，未设置则不启用 Redis；启用后内存缓存自动开启                                       |
| `PORT`                  | 后端监听端口，默认 `3000`；也可用 `./new-api --port=3000`                           |
| `DEBUG`                 | 值为 `true` 时开启详细日志：GORM 打印每条 SQL、日志内容不再截断、Redis 操作输出等。生产环境务必不要开启 |
| `GIN_MODE`              | 值为 `debug` 时 Gin 保持 debug 模式（打印路由注册、请求日志等）；其他值强制 `release`      |

### MySQL 注意事项

- DSN 格式为 `user:password@tcp(host:port)/dbname?参数`，与 PostgreSQL 的 URL 形式不同。
- 代码会自动补 `parseTime=true`，但**字符集需要显式指定** `charset=utf8mb4`。
- 启动时会校验 `new-api` 库的默认字符集/排序规则（`checkMySQLChineseSupport`）。若库默认字符集不是 `utf8mb4`/`utf8`/`gbk`/`big5`/`gb18030` 之一，后端会 **panic 退出**。修正方式：

  ```sql
  ALTER DATABASE `new-api` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  ```

- 库不存在时需先创建：`CREATE DATABASE \`new-api\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`，表结构与数据由后端启动时的 AutoMigrate 自动建立。

## 二、一键启动前后端

```bash
bash scripts/start-dev.sh
```

脚本会依次：编译后端 → 启动后端并轮询 `/api/status` 等待就绪 → 检查前端依赖 → 启动前端开发服务器。按 `Ctrl+C` 同时停止前后端。

| 地址                          | 说明                                     |
| --------------------------- | -------------------------------------- |
| http://localhost:5173       | 前端开发服务器（HMR），`/api`、`/v1`、`/mj`、`/pg` 代理到 3000 |
| http://localhost:3000       | 后端；同时提供 `web/dist` 静态产物，可直接使用           |
| `logs/dev-backend.log`      | 后端日志                                   |

自定义端口：

```bash
API_PORT=3001 WEB_PORT=5174 bash scripts/start-dev.sh
```

## 三、停止

在运行 `start-dev.sh` 的终端按 `Ctrl+C` 即可同时停止前后端。

若启动脚本已被关闭、或进程残留在后台，用端口查找并结束：

```bash
bash scripts/stop-dev.sh
API_PORT=3001 WEB_PORT=5174 bash scripts/stop-dev.sh   # 端口不一致时同步传入
```

脚本按 `netstat` 找到占用 5173 / 3000 的进程并结束（先前端后后端）。

## 四、分开启动

后端：

```bash
go build -o new-api.exe .   # Linux/macOS 去掉 .exe
./new-api.exe
```

前端（`web/` 目录，代理目标默认 `http://localhost:3000`）：

```bash
cd web
bun install
bun run dev -- --host 0.0.0.0 --port 5173
```

也可以使用仓库根目录的 `makefile`：`make start-api`（后端）、`make dev-web`（前端）。

## 五、验证启动结果

```bash
curl -s http://localhost:3000/api/status
```

后端日志中应出现：

```
[SYS] ... | using MySQL as database
[SYS] ... | database migration started
[SYS] ... | New API ... started
```

Redis 启用时会输出 `memory cache enabled`；若显示 `REDIS_CONN_STRING not set, Redis is not enabled`，说明未启用 Redis。

## 六、常见问题

| 现象                                              | 原因与处理                                                            |
| ----------------------------------------------- | ---------------------------------------------------------------- |
| `failed to initialize database`                 | MySQL 未启动、账号密码错误或库不存在，检查 `.env` 中的 `SQL_DSN`                     |
| 启动即 panic：字符集不支持中文                              | 按上文 `ALTER DATABASE` 将库默认字符集改为 `utf8mb4`                           |
| `Redis ping test failed: NOAUTH Authentication required` | Redis 配置了 `requirepass` 但连接串没带密码，按 `redis://:密码@127.0.0.1:6379/0` 填写；用 `redis-cli -a 密码 ping` 验证 |
| 页面进入安装向导                                        | 库中无 root 用户，属全新库，按向导创建管理员账号后即可正常使用                               |
| 端口被占用                                           | 使用 `API_PORT` / `WEB_PORT` 换端口，或先停止占用进程（`netstat -ano \| grep :3000`） |
| 前端能打开但接口 404/跨域                                 | 确认前端代理目标与后端端口一致，默认均为 `3000`                                      |
