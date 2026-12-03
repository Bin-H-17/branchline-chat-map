import { Store } from "./store";
import { freshNode } from "../shared/model";
export function seedDemo(store: Store) {
  if (store.list().length) return;
  let b = store.create("示例 · 让聊天长成一张地图");
  const topics = [
    [
      "起点：给对话一个总览",
      "我想一边和 Agent 交流，一边看见讨论的整体结构。",
      "每轮讨论成为节点，资料与结论在同一张图中连接。",
      40,
      220,
    ],
    [
      "形态：留在熟悉的侧边栏",
      "希望它和终端、侧边聊天一样，固定在 Codex 旁边。",
      "通过官方会话面板入口打开，随时缩放、移动和整理。",
      370,
      90,
    ],
    [
      "上下文：由我来调整关系",
      "拖动与连接节点后，下一轮能理解我的新思路吗？",
      "选中讨论分支，将节点与关系组织为下一轮的参考上下文。",
      370,
      340,
    ],
    [
      "稳定：关闭之后依然在",
      "我不想重新登录后，整理好的结构就消失。",
      "图谱独立存到本地数据库；检查点让结构可以回溯。",
      700,
      90,
    ],
    [
      "继续探索",
      "把有价值的文件和链接也挂在讨论上。",
      "从一个话题长出多个方向，原始对话始终可以回看。",
      700,
      340,
    ],
  ] as const;
  topics.forEach(([title, prompt, answer, x, y], i) => {
    const id = `demo-${i}`,
      t = `turn-${i}`;
    b.turns.push({
      id: t,
      prompt,
      answer,
      status: "complete",
      createdAt: new Date().toISOString(),
    });
    const n = freshNode(id, title, "conversation");
    Object.assign(n, { x, y, summary: answer, turnIds: [t], origin: "agent" });
    b.nodes.push(n);
  });
  for (const [source, target] of [
    ["demo-0", "demo-1"],
    ["demo-0", "demo-2"],
    ["demo-1", "demo-3"],
    ["demo-2", "demo-4"],
  ])
    b.edges.push({ id: crypto.randomUUID(), source, target, kind: "context" });
  const file = freshNode("demo-file", "设计笔记.md", "file");
  Object.assign(file, {
    x: 1030,
    y: 245,
    fileName: "设计笔记.md",
    content:
      "# 交互原则\n保留完整对话，先整理，再继续。\n每一次编辑都可以保存为检查点。",
    summary: "讨论框架与验收思路",
  });
  b.nodes.push(file);
  const link = freshNode("demo-link", "MCP Apps · 官方规范", "link");
  Object.assign(link, {
    x: 1030,
    y: 455,
    url: "https://modelcontextprotocol.io/docs/extensions/apps",
    summary: "开放的交互式 Agent 界面协议",
  });
  b.nodes.push(link);
  for (const target of ["demo-file", "demo-link"])
    b.edges.push({
      id: crypto.randomUUID(),
      source: "demo-4",
      target,
      kind: "reference",
    });
  b = store.save(b);
  store.checkpoint(b.id, "最初的讨论结构");
}
