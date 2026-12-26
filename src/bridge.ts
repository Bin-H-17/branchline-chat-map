import pkg from "../package.json" with { type: "json" };
import { App, applyHostStyleVariables } from "@modelcontextprotocol/ext-apps";
import type { Board } from "../shared/model";

declare global {
  interface Window {
    __BRANCHLINE_PREVIEW__?: { token: string };
    openai?: {
      widgetState?: { boardId?: string };
      setWidgetState?: (state: { boardId: string }) => void;
    };
  }
}
export interface Bridge {
  native: boolean;
  demo?: boolean;
  call: (command: Record<string, unknown>) => Promise<any>;
  attach: (text: string) => Promise<void>;
  newChat: (text: string) => Promise<void>;
  download: (
    name: string,
    text: string,
    mime?: string,
    base64?: string,
  ) => Promise<void>;
  remember: (id: string) => void;
  initialBoard?: Board;
  remembered?: string;
}
export async function connectBridge(
  onTheme: (theme: string) => void,
  onBoard: (board: Board) => void,
): Promise<Bridge> {
  if (window.__BRANCHLINE_PREVIEW__ && window.parent === window) {
    const token = window.__BRANCHLINE_PREVIEW__.token;
    return {
      native: false,
      call: async (command) => {
        const r = await fetch("/api", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Branchline-Token": token,
          },
          body: JSON.stringify(command),
        });
        const data = await r.json();
        if (!r.ok) throw Error(data.error || "请求失败");
        return data;
      },
      attach: async () => {
        throw Error("此处为本地预览。请在 Codex 插件面板使用上下文同步。");
      },
      newChat: async () => {
        throw Error("请在 Codex 插件面板打开新会话草稿。");
      },
      download: async (name, text, mime = "application/json", base64) => {
        const data = base64
          ? Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
          : text;
        const url = URL.createObjectURL(new Blob([data], { type: mime }));
        const a = document.createElement("a");
        a.href = url;
        a.download = name.replace(/[\\/]/g, "_");
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      },
      remember: (id) => {
        try {
          localStorage.setItem("branchline-preview-board", id);
        } catch {}
      },
      remembered: localStorage.getItem("branchline-preview-board") || undefined,
    };
  }
  const app = new App(
    { name: "Branchline", version: pkg.version },
    {},
    { autoResize: false },
  );
  let initialBoard: Board | undefined;
  app.ontoolresult = (result) => {
    const b = (result._meta?.branchline as { board?: Board } | undefined)
      ?.board;
    if (b) {
      initialBoard = b;
      onBoard(b);
    }
  };
  app.onhostcontextchanged = (context) => {
    if (context.theme) onTheme(context.theme);
    if (context.styles?.variables)
      applyHostStyleVariables(context.styles.variables);
  };
  await app.connect();
  const host = app.getHostContext();
  if (host?.theme) onTheme(host.theme);
  if (host?.styles?.variables) applyHostStyleVariables(host.styles.variables);
  return {
    native: true,
    get initialBoard() {
      return initialBoard;
    },
    remembered: window.openai?.widgetState?.boardId,
    call: async (command) => {
      const r = await app.callServerTool(
        { name: "branchline_ui", arguments: { command } },
        { timeout: 15000 },
      );
      if (r.isError)
        throw Error(
          r.content
            ?.filter((c) => c.type === "text")
            .map((c) => c.text)
            .join("\n") || "操作失败",
        );
      return r._meta?.branchline;
    },
    attach: async (text) => {
      await app.updateModelContext({
        content: text ? [{ type: "text", text }] : [],
      });
    },
    newChat: async (text) => {
      const capabilities = app.getHostCapabilities();
      if (!capabilities?.experimental?.["openai/message"])
        throw Error("当前宿主不支持新会话草稿。请手动新建聊天，只复制「下一轮」预览里需要的内容。");
      const params = {
        role: "user" as const,
        content: [{ type: "text" as const, text }],
        _meta: { "openai/message": { target: "new", send: false } },
      };
      const r = await app.sendMessage(params);
      if (r.isError) throw Error("宿主不支持新会话草稿");
    },
    download: async (name, text, mime = "application/json", base64) => {
      const r = await app.downloadFile({
        contents: [
          {
            type: "resource",
            resource: {
              uri: `file:///${encodeURIComponent(name.replace(/[\\/]/g, "_"))}`,
              mimeType: mime,
              ...(base64 ? { blob: base64 } : { text }),
            },
          },
        ],
      });
      if (r.isError) throw Error("宿主未能导出文件");
    },
    remember: (id) => window.openai?.setWidgetState?.({ boardId: id }),
  };
}
