# 枝序 · 会话图谱

[English](README.md) · [离线试用](https://github.com/Bin-H-17/branchline-chat-map/releases/download/v0.4.0/Demo.html) · [21 秒演示](https://github.com/Bin-H-17/branchline-chat-map/releases/download/v0.4.0/branchline-040.mp4) · [下载插件](https://github.com/Bin-H-17/branchline-chat-map/releases/download/v0.4.0/branchline-0.4.0-plugin.zip)

枝序把一段 Codex 聊天画成一张可编辑的图。聊到一半想追问，点「从这里聊」。旁支还能再分叉，点「返回」就能一步步走回原话题。

![地铁降噪分支引用了耳机预算。右栏显示下一轮将带入的三项内容](artifacts/screenshots/solarized-light.png)

## 试一次分支切换

下载上方的 `Demo.html`，用浏览器打开。示例使用合成对话，所有改动只保留到刷新为止。

1. 点「改预算」，把 200 换成 300，保存。右侧「下一轮」会显示新金额。
2. 点「聊跑步」。预算只连在地铁降噪这条分支上，现在已从预览中消失。
3. 用「切换分支」进入「佩戴稳固性」。点两次「返回」，先回跑步，再回地铁，300 元还在。

## 在 Codex 中使用

1. 准备 Node.js 22.13 或更高版本，以及支持插件面板和钩子的 Codex 桌面版。桌面集成在 Windows 上测试。
2. 将插件 ZIP 解压到固定目录，在其中运行 `node Install.mjs`。Windows 也可以双击 `Install.cmd`。
3. 在 Codex「设置 → Hooks」或 CLI 的 `/hooks` 中审阅枝序。信任三个钩子后，启用插件的聊天会在本机记录提问、最终答复和中断状态。重新打开 Codex 加载插件。
4. 在一段聊天里说「把当前聊天同步到枝序并打开」。在原输入框继续提问，每轮讨论会长出一个节点。同一轮里的补充消息归在一起。

## 选好下一轮的内容

**浏览和切换**　点节点查看问答，拖动卡片调整布局，放大镜能搜标题和摘要。这些操作都保留当前焦点。点「从这里聊」或「切换分支」改变话题，点「返回」逐步回退。「全图」恢复整张图的范围。

**编辑和引用**　有焦点时，枝序带上当前话题、上游讨论及直接引用。点「想法」可给当前话题加一条约束。打开旁支节点，点「把摘要引用到当前分支」就能带回一条结论。

**共用还是分开**　两套方案引用同一条预算，改一次就会更新两边引用的摘要。要比较两个预算，给每套方案各建一个预算节点。若预览里还有旧答复，选回分岔点再问。[同题切换方案的实测](docs/ACCEPTANCE.md#同题切换方案)

**摘要和原文**　手改过的标题与摘要由你维护。单轮会话有 AI 摘要时默认只带摘要，取消「仅带摘要」可恢复路径上的问答节选。

**检查和关闭**　点「下一轮」核对实际选用的摘要、问答节选和引用。点其中一项就能改，保存后回到预览。新一轮用发送时最新保存的图谱，超出长度的部分会标明。关闭「带入图谱」停止追加图谱内容。Codex 仍能看到已有聊天历史，钩子仍会保存公开问答。要停止记录，请在 Codex 停用钩子。

每段 Codex 聊天都有独立图谱。要在同一张图里开多层分支，直接切换图中的话题即可。

## 数据与升级

图谱保存在本地 SQLite 数据库中。安装目录下的 `plugins/branchline/runtime.local.json` 记录数据位置。迁移前请备份数据目录。在原插件源目录解压新版并重新运行安装器，即可沿用原数据。如果更换插件源目录，先运行 `codex plugin marketplace remove branchline-local` 解除旧登记，再在新位置运行 `node Install.mjs --data "<原数据目录>"`。

卸载命令为 `codex plugin remove branchline@branchline-local`。卸载后数据目录仍保留。[数据处理与安全说明](SECURITY.md)

## 从源码构建

```sh
npm ci
npm run build
npm test
npm run audit:ignore
npm run package
npm run audit:release
```

源码包和插件包写入 `release/`。本地预览时，将 `BRANCHLINE_DATA_DIR` 设为单独的空目录，运行 `npm start`，然后访问 `http://127.0.0.1:4318`。保留预览进程，在另一个终端运行 `npm run test:e2e` 可验证浏览器交互。需要指定 Chromium 程序时，设置 `BRANCHLINE_BROWSER`。

[设计与数据流](docs/NATIVE_DESIGN.md) · [验收记录](docs/ACCEPTANCE.md) · [组件与设计参考](CREDITS.md)

## 许可证

枝序代码使用 [MIT 许可证](LICENSE)。随包分发的库、图标、字体和配色保留各自的[许可与署名](THIRD_PARTY_NOTICES.txt)。

This product includes software developed by the Colorsublime.com.
