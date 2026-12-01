# 用 Docker Compose 部署局域网站点

需要一台局域网内可达的 Docker 服务器、Docker Compose v2，以及与浏览器访问地址匹配的 HTTPS 证书。首次拉取容器镜像需要互联网。示例命令在包含多人版 `compose.yaml` 的目录中运行，源码检出时为 `multiplayer/`。

## 准备运行目录

按[首页的构建步骤](../README.md#自己搭建)生成 `public/` 和 `engine/pkg/`。构建机与服务器分开时，复制这两个目录以及 `server/`、`compose.yaml`、`nginx.conf.template`、`.env.example`。网页与引擎在容器内以只读目录挂载。

```sh
cp .env.example .env
mkdir -p private/art/assets private/certs
install -d -m 0700 data
```

把站点证书链存为 `private/certs/cert.pem`，对应的私钥存为 `private/certs/key.pem`。证书的 SAN 须包含实际访问的 DNS 名称或 IP。使用私有 CA 时，在每台玩家设备上信任该 CA 的公开根证书。

编辑 `.env`。示例中的 `192.0.2.10` 和 `192.0.2.0/24` 是文档示例值，须替换。

| 配置 | 填写方式 |
|---|---|
| `ROOM_BIND_IP` | 服务器的局域网 IPv4 地址，Docker 在此地址监听。 |
| `ROOM_LAN_CIDR` | 允许访问的客户端网段，使用 CIDR 写法。 |
| `ROOM_HTTPS_PORT` | 浏览器访问端口，默认 8445。 |
| `ROOM_UID`、`ROOM_GID` | 写入存档的用户、组 ID。用 `id -u`、`id -g` 查看创建 `data/` 的服务器用户。 |
| `ROOM_ART_DIR`、`ROOM_CERT_DIR` | 服务器上素材站点根目录和证书目录。已有素材或证书时可指定绝对路径。 |

## 挂载游戏素材

已有上游静态站点时，将 `ROOM_ART_DIR` 指向同时含有 `assets/` 和 `wb-art-list.json` 的目录。首次导入请按上游说明，从你拥有的游戏提取美术和音效，再使用上游打包器生成这两个产物。将它们放入 `private/art/` 或配置的目录。空素材目录可用于测试房间流程，完整立绘和音效需要导入素材。[上游导入流程](https://github.com/tfriedel/spire-mentor/blob/7d6d9e97d5a21e307c4afcd0b2d3eca1c4fecbbb/docs/bring-your-own-game.md) · [静态素材打包器与参数](https://github.com/tfriedel/spire-mentor/blob/7d6d9e97d5a21e307c4afcd0b2d3eca1c4fecbbb/sts2-pycli/scripts/art_to_dist.py)

## 启动与检查

```sh
docker compose config --quiet
docker compose up -d
docker compose ps
```

在同一局域网的设备访问 `https://<证书对应的地址>:<端口>/`。首页应显示「创建房间」和「加入房间」。用两个独立浏览器加入同一个房间并准备后，应进入涅奥场景。接入了素材时，可访问同站点的 `/wb-art-list.json` 检查素材清单。

| 现象 | 检查 |
|---|---|
| 浏览器报告证书错误 | 访问地址是否在证书 SAN 内，设备是否信任签发链。 |
| 首页返回 403 | `ROOM_LAN_CIDR` 是否含客户端源地址。修改后用 `docker compose up -d` 应用。 |
| 能打开首页但建房失败 | 运行 `docker compose logs game`，检查引擎产物和 `data/` 的写权限。 |
| 有游戏界面却缺图片 | 检查 `ROOM_ART_DIR/assets/` 的层级，以及同站点下素材 URL 是否可访问。 |

## 备份和升级

数据库目录 `data/` 包含座位凭据。备份运行中的 SQLite 时可用服务器上的 `sqlite3 data/rooms.sqlite ".backup 'rooms-backup.sqlite'"`。也可以先停止 `game` 服务，备份整个 `data/` 目录，完成后再启动。

保存数据库时一并保留对应的 `engine/pkg/` 及服务版本。房间按引擎指纹重放，重新编译也可能改变指纹。更新前给进行中的对局留好旧版本，更新文件后运行 `docker compose up -d --force-recreate`。恢复旧局时使用与备份匹配的引擎、服务和数据库，玩家仍用原浏览器和原站点地址打开原房间链接。
