import { ArrowUpRight } from "lucide-react";
import type { Board, compileContext } from "../shared/model";

type Preview = ReturnType<typeof compileContext>;
const kinds = {
  note: "想法",
  file: "文件",
  link: "网页",
  conversation: "会话",
};

// Only the compiled entries supply visible content. The local node can contain
// a rejected price, an excluded title or a question that is no longer relevant.
export function ContextPreview({
  board,
  context,
  upstream,
  demo,
  inspect,
}: {
  board: Board;
  context: Preview;
  upstream: Set<string>;
  demo?: boolean;
  inspect: (id: string) => void;
}) {
  const cropped =
    context.truncatedFields ||
    context.omittedTurns ||
    context.omittedRelations ||
    context.omitted;
  return (
    <>
      <div className="preview-meta">
        <strong>
          {context.nodeCount} 项 · {context.text.length.toLocaleString()} 字符
        </strong>
        <span>r{board.revision}</span>
      </div>
      {board.focusId && !context.focusId && (
        <p className="context-note">
          当前焦点已排除。下方只列出仍会带入的内容。
        </p>
      )}
      {!!cropped && (
        <p className="context-note">
          长度限制下省略 {context.omitted} 个节点、{context.omittedRelations}{" "}
          条关系、
          {context.omittedTurns} 轮原文，{context.truncatedFields} 处已截短。
        </p>
      )}
      {!context.nodeCount && (
        <p className="hint">当前范围内没有可带入的内容。</p>
      )}
      <div className="context-list" aria-label="下一轮带入的内容">
        {context.entries.map((entry) => {
          const focus = entry.id === context.focusId;
          const relation = focus
            ? "当前话题"
            : !board.focusId
              ? kinds[entry.kind]
              : upstream.has(entry.id)
                ? "上游"
                : "引用";
          const label = entry.summaryOnly
            ? entry.origin === "agent"
              ? "AI 摘要"
              : "仅摘要"
            : kinds[entry.kind];
          const title = entry.summaryOnly ? "" : entry.title;
          return (
            <div
              className={focus ? "preview-item current" : "preview-item"}
              key={entry.id}
            >
              <button onClick={() => inspect(entry.id)} title="查看并编辑节点">
                <small>
                  {relation}
                  {label !== relation && " · " + label}
                  {entry.attachment && " · 附件可按需读取"}
                  <ArrowUpRight size={14} />
                </small>
                {title && <strong>{title}</strong>}
                {entry.summary && <span>{entry.summary}</span>}
                {entry.summaryOnly && !entry.summary && (
                  <span>尚无摘要，未带入原文</span>
                )}
                {entry.url && <span>{entry.url}</span>}
                {entry.file && entry.file !== title && (
                  <span>{entry.file}</span>
                )}
                {entry.content && <span>{entry.content}</span>}
                {!title &&
                  !entry.summaryOnly &&
                  !entry.summary &&
                  entry.turns.length > 0 && (
                    <span>{entry.turns.at(-1)?.prompt || "查看对话"}</span>
                  )}
              </button>
              {entry.turns.length > 0 && (
                <details>
                  <summary>{entry.turns.length} 轮问答节选</summary>
                  {entry.turns.map((turn) => (
                    <div key={turn.id}>
                      {turn.prompt && (
                        <p>
                          <b>问　</b>
                          {turn.prompt}
                        </p>
                      )}
                      {turn.answer && (
                        <p>
                          <b>答　</b>
                          {turn.answer}
                        </p>
                      )}
                    </div>
                  ))}
                </details>
              )}
            </div>
          );
        })}
      </div>
      <p className="hint">
        {demo
          ? "示例只预览图谱，不会发送消息。"
          : "发送新问题时，钩子按最新保存的版本生成这份图谱。原聊天历史仍在。"}
      </p>
      <details className="preview-wire">
        <summary>预览图谱上下文</summary>
        <pre className="context-json">{context.text}</pre>
      </details>
      {!demo && (
        <p className="hint">
          {board.lastInjectedRevision === null
            ? "尚无钩子回传记录"
            : `上次钩子生成的图谱 · r${board.lastInjectedRevision}`}
        </p>
      )}
    </>
  );
}
