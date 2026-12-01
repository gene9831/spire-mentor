# 开发、验证与同步上游

仓库包含上游的提交历史，多人适配从 `7d6d9e97d5a21e307c4afcd0b2d3eca1c4fecbbb` 开始。克隆本 fork 后即可获取配套引擎、场景和房间代码。构建命令见[多人版首页](../README.md#自己搭建)。

| 目录（相对仓库根目录） | 职责 |
|---|---|
| `multiplayer/server/` | 校验座位凭据、序列化房间操作、SQLite 持久化与重放。 |
| `multiplayer/engine/` | 将各座位的私人状态接入同一场战斗，提供 WASM 接口，协调选路、宝箱与营火。 |
| `sts2-rs/crates/` | 共用的对局与战斗规则、多人候选池、供网页使用的状态。 |
| `multiplayer/ui/`、`sts2-pycli/web/src/components/` | 联机大厅、队伍交互，以及单人和多人共用的地图和战斗等场景。 |
| `multiplayer/test/` | 房间、玩法和浏览器验收。 |

## 本地运行

构建完成后，在 `multiplayer/` 的两个终端分别执行以下命令。Node 读取本地 WASM 包。Vite 将浏览器请求代理到同一台机器的房间服务。

```sh
ROOM_DB="$PWD/data/rooms.sqlite" PORT=3000 node server/index.cjs
```

```sh
node ui/preview.mjs
```

打开 <http://127.0.0.1:4173/>。已有私有素材站点时，为第二条命令设置 `ART_ORIGIN` 为该站点的源地址。使用私有 CA 时，通过 `NODE_EXTRA_CA_CERTS` 指定公开根证书。第一次构建后，已缓存依赖的机器可分别执行 `python3 prepare-display.py`、`./build-engine.sh` 和 `./build-ui.sh` 离线重建。显示数据脚本只补缺失文件，会保留自行导入的同版本数据。

## 运行测试

在 `multiplayer/` 中执行。Rust 用例使用 cargo-nextest 的独立测试进程。修改共用引擎、网页或上游子项目时，同时运行对应的上游检查。[上游贡献指南](../../CONTRIBUTING.md#local-gates)

```sh
cargo nextest run --locked --offline --manifest-path engine/Cargo.toml
node --test test/*.test.cjs ui/connection.test.mjs
../sts2-pycli/web/node_modules/.bin/tsc -p ui/tsconfig.json
```

GitHub Actions 的 [multiplayer 工作流](../../.github/workflows/multiplayer.yml) 会从源码构建，并运行上述三项检查。

整幕浏览器验收会检查游戏进度、页面运行错误和外部请求，需要本机已安装的 Chrome 及可读取的游戏素材。在 Bash 或 Zsh 中将 `SITE` 设为已挂载素材的部署地址。使用下方的预览地址时，请先按「本地运行」设置 `ART_ORIGIN`。测试会新建房间，由每个独立浏览器座位点击或按键完成操作。

```sh
SITE=http://127.0.0.1:4173
node test/play-act.cjs 2 SPIRE18 /tmp/spire-run-2.json
node test/act-browser.cjs "$SITE" /tmp/spire-run-2.json ui
```

三人用 `LANPARTY`，四人用 `SPIRE18`。成功时所有座位刷新后仍在第二幕地图。另可用 `node test/scenes.cjs "$SITE"` 检查桌面和触屏场景，此项需要该站点能提供已导入的素材。

## 与上游同步

日常开发将 `origin` 指向维护者自己的 GitHub fork，`upstream` 指向原项目。首次从自己的 fork 克隆后可这样配置。在仓库根目录执行。

```sh
git remote add upstream https://github.com/tfriedel/spire-mentor.git
git fetch upstream
git log --oneline HEAD..upstream/main
```

已有 `upstream` 时从 `git fetch` 开始。在集成分支合并上游后，重点检查玩家状态、奖励候选池、共享战斗动作和网页选项索引，再复验普通单人入口与多人整幕。游戏版本发生变化时，同时更新显示数据和对应版本的原版记录。
