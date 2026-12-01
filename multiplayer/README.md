# spire-mentor 局域网多人模式

在局域网里用浏览器和朋友玩《杀戮尖塔 2》。2–4 名玩家共享地图、遭遇和战斗，各自管理角色、手牌、金币、遗物与奖励。游戏运行在自托管服务器上，部署完成后断开互联网也能玩，所有设备需保持与服务器连通。

本仓库在 Spire Mentor 的 Git 历史上维护多人分支。独立的房间服务和部署配置在 `multiplayer/`，引擎和共享场景的修改直接位于上游子项目。网页复用上游的地图、战斗、事件、营火、商店和选牌场景。房间服务在服务器上运行 Rust/WASM 引擎，用 SQLite 保存已确认的操作。[上游 Spire Mentor](https://github.com/tfriedel/spire-mentor/tree/7d6d9e97d5a21e307c4afcd0b2d3eca1c4fecbbb)

## 自己搭建

1. 在构建机安装 Git、Python 3、Node.js 22.23 或 24、npm 和 rustup。在仓库根目录执行以下命令。首次构建需要联网，Rust 版本和 WASM 编译目标由仓库固定。

   ```sh
   cd multiplayer
   cargo install wasm-bindgen-cli --version 0.2.120 --locked
   ./scripts/build.sh
   ```

2. 构建会生成网页 `public/` 和服务端引擎 `engine/pkg/`。准备局域网 HTTPS 证书，挂载从自己游戏中导出的美术与音效，再用 Docker Compose 启动服务。[Docker 部署与存档](docs/deployment.md)

## 和朋友开局

1. 各自打开同一局域网站点。一人创建房间，把邀请链接或六位房间码发给队友。
2. 先让所有人加入并选择角色，再点「准备」。至少两人且已入座玩家全都准备后，对局立即开始。
3. 玩家可任意交错或连续出牌，各自完成自己的选牌。所有还能行动的玩家都结束后才轮到敌人。地图和共享事件收齐票后从玩家的票中抽取结果，收齐前可以改票。
4. 续玩时用原浏览器打开原房间链接。缺席玩家的座位会保留，需要该座位投票时须等其重连。清除站点数据会丢失座位凭据。同一电脑模拟多人时，请使用独立的浏览器配置文件。

## 支持范围

普通模式，进阶 0。引擎以 v0.111.0 为目标，规则参照 Steam v0.111.1。双人、三人和四人均已用独立浏览器从建房打完第一幕首领，结算后刷新并进入第二幕地图。第二、三幕完整通关及所有卡牌组合仍缺少同等覆盖。部分牌在战斗外的预览会显示动态数值占位符。网页使用模拟器的解锁范围，Steam 存档与成就独立。[规则对照与验收范围](docs/compatibility.md) · [开发与复验](docs/development.md)

## 许可与素材

本项目新增代码采用 MIT 许可证。Spire Mentor 的版权与来源声明保留在仓库根目录。《杀戮尖塔 2》及其游戏素材属于 Mega Crit，本仓库发布联机适配源码。玩家可从自己拥有的游戏安装目录导入素材。[项目许可证](LICENSE) · [上游许可证](../LICENSE) · [上游来源声明](../NOTICE) · [上游素材导入说明](https://github.com/tfriedel/spire-mentor/blob/7d6d9e97d5a21e307c4afcd0b2d3eca1c4fecbbb/docs/bring-your-own-game.md)
