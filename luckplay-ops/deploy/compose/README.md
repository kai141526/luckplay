# Luckplay 本地开发（Windows 原生）与 Linux 生产原生部署说明

本目录以 **「本地 Windows 原生外装 MySQL/Redis/Nginx 开发 + 生产 Linux 原生服务器部署（MySQL 推荐云 RDS 或内网原生安装）」** 为主路径；`docker-compose.yml` 仅作为可选容器化参考保留。

## 方式 A（推荐主路径）：本地原生 MySQL 8 + Redis 7 + Nginx（Windows / Linux 通用）
1. **MySQL 8（强制 UTC+0，外装原生）**
   - 参考必配参数片段：[my.cnf.snippet](my.cnf.snippet)（核心：`default-time-zone = '+00:00'`、`utf8mb4`、`STRICT_TRANS_TABLES`）。
   - 初始化本地库（严禁连接 dev/prod）：
     ```sql
     CREATE DATABASE IF NOT EXISTS luckplay_local CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
     SET GLOBAL time_zone = '+00:00';
     ```
2. **Redis 7（纯内存 RAM-only，禁 RDB/AOF）**
   - 参考配置片段：[redis-ram-only.conf](redis-ram-only.conf)（核心：`save ""`、`appendonly no`）。
3. **Nginx Zone 1 反代**
   - Windows 本机原生 Nginx：使用 [../edge/local-windows-nginx.conf](../edge/local-windows-nginx.conf)（无需 `njs` 模块）。
   - Linux 生产服务器原生 Nginx：安装 `nginx-module-njs` 后使用 [../edge/nginx.conf](../edge/nginx.conf)（上游默认 `127.0.0.1:9999`，生产 5-Zone 改为 Zone 2 内网/WireGuard IP）。
4. **NATS JetStream** *(Phase 1 `S1.3` 起用到)*
   - 无需 Docker，直接下载官方单二进制 `nats-server.exe -js`（Windows）或 `nats-server -js`（Linux `systemd`）启动。
5. **启动 Go 服务与前端**
   - Core Server：`cd luckplay-core-server && go run ./cmd/server`（公共 `:9999` + 内网 Admin `:9443`）
   - External Hub：`cd luckplay-external-hub && go run ./cmd/hub`（对外 Webhook/Mock `:18711` + 内部 S2S `:18712` + 盲发模拟 `:8444`）
   - Web：`cd luckplay-web && npm run dev`
   - Admin：`cd luckplay-admin && npm run dev`
   - Linux 交叉编译产物：`GOOS=linux GOARCH=amd64 go build ./cmd/server`（纯静态单二进制，已内嵌 `time/tzdata`）。

## 方式 B（可选参考）：Docker Compose
```bash
cp .env.example .env
docker compose up -d
```

## 探活验证脚本
服务启动后运行：
```powershell
.\probe-local.ps1
```
如需连同 Zone 1 Nginx 边缘防伪造头一起验证：
```powershell
.\probe-local.ps1 -EdgeBaseUrl http://127.0.0.1:8088
```
