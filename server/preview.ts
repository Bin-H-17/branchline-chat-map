import express from "express";
import helmet from "helmet";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dispatch } from "./service";
import { Store } from "./store";
import { LIMITS } from "../shared/model";

export function previewApp(store: Store, html: string, token: string) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use((req, res, next) => {
    const host = req.headers.host || "";
    if (!/^127\.0\.0\.1:\d+$/.test(host))
      return res.status(403).json({ error: "只允许本机访问" });
    if (req.headers.origin && req.headers.origin !== `http://${host}`)
      return res.status(403).json({ error: "拒绝跨来源请求" });
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.get("/", (_req, res) => {
    const nonce = randomBytes(20).toString("hex");
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
    );
    const page = html
      .replace("<script", `<script nonce="${nonce}"`)
      .replace(
        "</head>",
        `<script nonce="${nonce}">window.__BRANCHLINE_PREVIEW__=${JSON.stringify({ token })}</script></head>`,
      );
    res.type("html").send(page);
  });
  app.post(
    "/api",
    (req, res, next) => {
      if (req.headers["x-branchline-token"] !== token)
        return res.status(403).json({ error: "缺少本地访问凭据" });
      next();
    },
    express.json({ limit: LIMITS.importBytes }),
    (req, res) => {
      try {
        res.json(dispatch(store, req.body));
      } catch (e) {
        res.status(400).json({
          error:
            e instanceof Error && e.name !== "ZodError"
              ? e.message
              : "输入格式或长度不符合要求",
        });
      }
    },
  );
  app.use((_req, res) => res.status(404).json({ error: "不存在的路径" }));
  app.use(
    (
      _err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      res.status(400).json({ error: "请求过大或不是有效 JSON" });
    },
  );
  return app;
}
export function previewMain(store: Store, htmlPath: string, port: number) {
  const token = randomBytes(32).toString("hex");
  return previewApp(store, readFileSync(htmlPath, "utf8"), token).listen(
    port,
    "127.0.0.1",
    () => {
      if (port)
        process.stderr.write(`Branchline preview: http://127.0.0.1:${port}\n`);
    },
  );
}
