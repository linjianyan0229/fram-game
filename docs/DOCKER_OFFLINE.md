## 创世界 · 海岛牧场

- `fram-game-docker-linux-amd64-*.zip`：完整离线部署包，含 Web、API、PostgreSQL 16 三个 Linux x86-64 镜像和 Compose 配置。无需从源码构建。
- `fram-game-web-*.zip`：静态前端，解压后通过 HTTP 服务访问。联机时需将 `/api` 与 `/ws` 反代至 API。
- `fram-game-api-*.tar.gz`：Node.js 22+ 后端，解压后执行 `npm ci --omit=dev`，设置 `NODE_ENV=production`、`DATABASE_URL`、`JWT_SECRET`、`CORS_ORIGINS` 后运行 `npm run start:server`。需 PostgreSQL 16。
- `SHA256SUMS`：以上三个文件的 SHA-256 校验值。

### 离线 Docker 启动

解压 Docker ZIP，在解压目录执行（需要 Docker 和 Compose v2）：

```sh
docker load -i images.tar
cp .env.example .env
```

编辑 `.env`，将 `POSTGRES_PASSWORD` 和 `JWT_SECRET` 分别替换为不同的随机值（可分别用 `openssl rand -hex 32` 生成）。已有部署请保留原配置并先备份数据，默认使用 `create_world_pgdata` 卷。

```sh
docker compose up -d --no-build --pull never --wait
docker compose ps
```

打开 http://127.0.0.1:8088/ 。默认只监听本机；公网部署请先配置 HTTPS、WSS 和 `CORS_ORIGINS`。
