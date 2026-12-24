# 枝序 · 会话图谱

[English](README.md)

枝序把 Codex 聊天画成一张可编辑的图。你可以从任意节点继续追问，带着旁支的结论回到原话题。每段聊天有自己的图谱。

![Solarized Light 配色下的示例图，五个话题连接到设计笔记和参考网页](artifacts/screenshots/solarized-light.png)

## 第一次使用

1. 安装 Node.js 22.13 或更高版本，使用支持插件面板与钩子的 Codex 桌面版。当前桌面集成已在 Windows 验证。
2. 从[发布页](https://github.com/Bin-H-17/branchline-chat-map/releases/tag/v0.3.0)下载 `branchline-0.3.0-plugin.zip`，解压到固定目录。在目录里运行 `node Install.mjs`，Windows 也可以双击 `Install.cmd`。
3. 在 Codex 的「设置 → Hooks」里审阅并信任枝序的三个钩子，即可启用自动记录。CLI 也可输入 `/hooks`。三个钩子分别记录提问、保存最终答复、标记中断。重新打开 Codex 加载插件。
4. 在一段聊天里说「把当前聊天同步到枝序并打开」。点击节点能看到原始问答，继续提问会长出新节点。

可以先加一条采购预算，打开「下一轮带入图谱」，然后问 Codex 预算是多少。修改节点里的金额再问一次，就能看到编辑对下一轮的影响。

## 整理讨论

例如，讨论通勤耳机时，你从「降噪」跳到「预算」，追问了两轮。点「返回」就回到刚才的降噪话题。再点一次，可以继续最新的预算讨论。

用放大镜搜索当前图谱的标题和摘要。结果列出上游标题，方便区分同名话题。点标题只查看，点「从这里聊」才切换。每张图记住上次离开的话题，重开后仍可返回。

单击节点查看原文，拖动节点调整布局。点「从这里聊」，下一次提问就从这个节点分叉，聊天窗口保持不变。「切换分支」可以回到上游或进入子分支。「全图」恢复整张图的范围。

有焦点时，枝序带入上游讨论和直接引用的资料。想借用旁支的一个结论，可以打开那边的会话节点，点「把摘要引用到当前分支」。引用随摘要更新，原始问答留在原处。手改会话摘要后，枝序会保留你的版本，自动勾选「仅带摘要」。取消勾选后，讨论路径上的节点可再次带入原文节选。

预览展示当前能放进预算的内容。下一次提问会增加一个节点，实际选入的内容可能变化。切换焦点只调整枝序补充的材料，Codex 仍保留已有聊天历史。

每段聊天单独保存图谱和回传开关。关闭「下一轮带入图谱」后，枝序继续记录公开问答和摘要。聊天里已有的内容仍在历史中。要停止采集，可在 Codex 停用钩子。检查点可以还原图谱结构，导出的 JSON 包含问答和附件。

## 数据与升级

图谱保存在本地 SQLite 数据库中。安装目录下的 `plugins/branchline/runtime.local.json` 记录数据位置。迁移前请备份数据目录。在原插件源目录解压新版并重新运行安装器，即可沿用原数据。如果更换插件源目录，先运行 `codex plugin marketplace remove branchline-local` 解除旧登记，再在新位置运行 `node Install.mjs --data "<原数据目录>"`。

卸载命令为 `codex plugin remove branchline@branchline-local`。卸载后数据目录仍保留。[数据处理与安全说明](SECURITY.md)

## 从源码构建

```sh
npm ci
npm run build
npm test
npm run package
npm run audit:release
```

源码包和插件包写入 `release/`。本地预览时，将 `BRANCHLINE_DATA_DIR` 设为单独的空目录，运行 `npm start`，然后访问 `http://127.0.0.1:4318`。保留预览进程，在另一个终端运行 `npm run test:e2e` 可验证浏览器交互。需要指定 Chromium 程序时，设置 `BRANCHLINE_BROWSER`。

[设计与数据流](docs/NATIVE_DESIGN.md) · [验收记录](docs/ACCEPTANCE.md) · [组件与设计参考](CREDITS.md)

## 许可证

枝序代码使用 [MIT 许可证](LICENSE)。随包分发的库、图标、字体和配色保留各自的[许可与署名](THIRD_PARTY_NOTICES.txt)。
