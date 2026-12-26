import type { Bridge } from "./bridge";
import {
  applyOperation,
  freshBoard,
  freshNode,
  validateBoard,
  type Board,
} from "../shared/model";

function sampleBoard(): Board {
  const board = freshBoard("demo", "通勤耳机怎么选");
  board.theme = "paper";
  board.focusId = "metro";

  function topic(
    id: string,
    title: string,
    x: number,
    y: number,
    prompt: string,
    answer: string,
    summary: string,
  ) {
    const turn = `turn-${id}`;
    board.turns.push({
      id: turn,
      prompt,
      answer,
      status: "complete",
      createdAt: board.updatedAt,
    });
    board.nodes.push({
      ...freshNode(id, title, "conversation"),
      x,
      y,
      summary,
      turnIds: [turn],
      origin: "agent",
    });
  }

  topic(
    "needs",
    "一副耳机，两种场景",
    40,
    170,
    "每天坐地铁，周末偶尔跑步。想买一副耳机，先看什么？",
    "先按每天的通勤体验筛一遍，再看哪些候选也适合跑步。你在车上通常听什么？",
    "选一副通勤耳机，兼顾周末跑步。",
  );
  topic(
    "metro",
    "地铁降噪",
    350,
    70,
    "主要听播客，车一开就听不清人声。怎么试降噪？",
    "选一段熟悉的播客，保持音量不变，开关降噪各听一次。留意原先被车厢低鸣盖住的词能不能听清。",
    "在地铁上保持播客音量不变，开关降噪，比较人声清晰度。",
  );
  topic(
    "running",
    "跑步防水",
    350,
    270,
    "跑步时出汗多，挑耳机要看哪些说明？",
    "先找说明书里对运动出汗的适用说明，再单独查充电盒的防护范围。",
    "跑步时要防汗，耳机和充电盒的防护等级分开核对。",
  );
  topic(
    "fit",
    "佩戴稳固性",
    660,
    270,
    "如果都能防汗，怎么判断哪副更适合跑步？",
    "试戴时小跑几步，左右转头。记下哪副需要反复扶正，哪副戴久了有压迫感。",
    "试戴耳机时小跑、转头，检查是否松动或压耳。",
  );
  board.nodes.push({
    ...freshNode("budget", "采购预算"),
    x: 660,
    y: 70,
    color: "amber",
    summary: "预算上限 200 元。",
  });
  board.edges = [
    { id: "commute", source: "needs", target: "metro", kind: "context" },
    { id: "sport", source: "needs", target: "running", kind: "context" },
    { id: "comfort", source: "running", target: "fit", kind: "context" },
    { id: "limit", source: "metro", target: "budget", kind: "reference" },
  ];
  return validateBoard(board);
}

// Demo.html keeps one isolated map for the lifetime of this connection.
export async function connectBridge(
  _onTheme: (theme: string) => void,
  _onBoard: (board: Board) => void,
): Promise<Bridge> {
  let board = sampleBoard();
  const unavailable = async () => {
    throw Error("离线示例只在本页生效。请在 Codex 插件中使用此功能。");
  };
  return {
    demo: true,
    native: false,
    initialBoard: structuredClone(board),
    remember: () => {},
    attach: unavailable,
    newChat: unavailable,
    download: unavailable,
    async call({
      action,
      id,
      query = "",
      offset = 0,
      afterRevision,
      revision,
      operation,
    }) {
      if (action === "list") {
        const match =
          !offset &&
          board.title.toLowerCase().includes(String(query).toLowerCase());
        const { id, title, updatedAt: updated, revision, nodes } = board;
        return {
          boards: match
            ? [{ id, title, updated, revision, nodeCount: nodes.length }]
            : [],
          nextOffset: null,
        };
      }
      if (action !== "get" && action !== "mutate") return unavailable();
      if (id !== board.id) throw Error("本页只有一张示例图谱。");
      if (action === "mutate") {
        if (revision !== board.revision) throw Error("示例已更新，请重试。");
        board = applyOperation(board, operation);
        board.revision++;
        board.updatedAt = new Date().toISOString();
      } else if (afterRevision === board.revision) {
        return { unchanged: true };
      }
      return { board: structuredClone(board) };
    },
  };
}
