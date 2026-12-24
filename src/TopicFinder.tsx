import { useEffect, useMemo, useRef, useState } from "react";
import { Focus, Search, X } from "lucide-react";
import type { Board, GraphNode } from "../shared/model";

type Props = {
  board: Board;
  busy: boolean;
  inspect: (node: GraphNode) => void;
  discuss: (id: string) => void;
  close: () => void;
};

export function TopicFinder({ board, busy, inspect, discuss, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(30);
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    input.current?.focus();
    return () => el.close();
  }, []);

  const rows = useMemo(() => {
    const byId = new Map(board.nodes.map((node) => [node.id, node]));
    const parents = new Map<string, string[]>();
    const branches = new Set<string>();
    for (const edge of board.edges) {
      if (edge.kind !== "context") continue;
      branches.add(edge.source);
      const list = parents.get(edge.target) ?? [];
      list.push(byId.get(edge.source)!.title || "未命名节点");
      parents.set(edge.target, list);
    }
    return board.nodes
      .map((node, index) => {
        const path = parents.get(node.id) ?? [];
        const label =
          node.id === board.focusId
            ? "当前"
            : node.id === board.returnId
              ? "上次"
              : node.kind === "file"
                ? "文件"
                : node.kind === "link"
                  ? "链接"
                  : !path.length
                    ? "起点"
                    : branches.has(node.id)
                      ? "讨论"
                      : "枝头";
        const title = node.title || "未命名节点";
        return {
          node,
          title,
          index,
          label,
          path: path.join(" · "),
          key: (title + "\n" + node.summary).toLowerCase(),
        };
      })
      .reverse();
  }, [board]);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = rows.filter((row) =>
    terms.every((term) => row.key.includes(term)),
  );
  return (
    <dialog
      className="dialog topic-finder"
      ref={dialog}
      aria-label="查找话题"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="dialog-heading">
        <h2>查找话题</h2>
        <button aria-label="关闭话题查找" onClick={close}>
          <X size={17} />
        </button>
      </div>
      <div className="search-input">
        <Search size={16} />
        <input
          ref={input}
          aria-label="搜索标题或摘要"
          placeholder="输入标题或摘要中的词"
          maxLength={160}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(30);
            results.current?.scrollTo(0, 0);
          }}
        />
      </div>
      <p className="finder-hint" role="status">
        {matches.length} 个结果 · 点标题查看，焦点保持不变
      </p>
      <div className="finder-results" ref={results}>
        {!matches.length && (
          <p className="hint">没有匹配的话题，试试更短的词。</p>
        )}
        {matches.slice(0, limit).map(({ node, index, title, label, path }) => (
          <div className="finder-row" key={node.id}>
            <button
              className="finder-inspect"
              disabled={busy}
              onClick={() => inspect(node)}
              aria-label={`查看 · ${title} · ${index + 1}`}
            >
              <small>
                <b>{label}</b> #{index + 1} · {path || "本图"}
              </small>
              <strong>{title}</strong>
              {node.summary && <span>{node.summary}</span>}
            </button>
            {node.id === board.focusId ? (
              <span className="current-topic">
                <Focus size={13} />
                {node.included ? "当前" : "当前 · 已排除"}
              </span>
            ) : (
              <button
                className="finder-go"
                disabled={busy || !node.included}
                aria-label={`从这里聊 · ${title} · ${index + 1}`}
                onClick={() => discuss(node.id)}
              >
                {node.included ? "从这里聊" : "已排除"}
              </button>
            )}
          </div>
        ))}
        {matches.length > limit && (
          <button className="wide" onClick={() => setLimit(limit + 30)}>
            更多结果
          </button>
        )}
      </div>
    </dialog>
  );
}
