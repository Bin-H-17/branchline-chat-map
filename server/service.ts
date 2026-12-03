import { z } from "zod";
import {
  ID,
  OperationSchema,
  BoardSchema,
  compileContext,
} from "../shared/model";
import { Store } from "./store";

export const Command = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("list"),
    query: z.string().max(160).optional(),
    offset: z.number().int().min(0).max(1_000_000).optional(),
  }),
  z.object({
    action: z.literal("get"),
    id: ID,
    afterRevision: z.number().int().nonnegative().optional(),
  }),
  z.object({ action: z.literal("create"), title: z.string().min(1).max(160) }),
  z.object({
    action: z.literal("mutate"),
    id: ID,
    revision: z.number().int().nonnegative(),
    operation: OperationSchema,
  }),
  z.object({ action: z.literal("context"), id: ID }),
  z.object({ action: z.literal("history"), id: ID }),
  z.object({
    action: z.literal("checkpoint"),
    id: ID,
    title: z.string().max(160),
  }),
  z.object({
    action: z.literal("restore"),
    id: ID,
    snapshotId: ID,
    revision: z.number().int().nonnegative(),
  }),
  z.object({ action: z.literal("import"), board: BoardSchema }),
]);
export function dispatch(
  store: Store,
  input: unknown,
): Record<string, unknown> {
  const cmd = Command.parse(input);
  switch (cmd.action) {
    case "list": {
      const boards = store.list(cmd.query, cmd.offset);
      return {
        boards,
        nextOffset: boards.length === 200 ? (cmd.offset || 0) + 200 : null,
      };
    }
    case "get":
      if (
        cmd.afterRevision !== undefined &&
        store.revision(cmd.id) === cmd.afterRevision
      )
        return { unchanged: true };
      return { board: store.get(cmd.id) };
    case "create":
      return { board: store.create(cmd.title) };
    case "mutate":
      return { board: store.mutate(cmd.id, cmd.revision, cmd.operation) };
    case "context":
      return { context: compileContext(store.get(cmd.id)) };
    case "history":
      return { history: store.history(cmd.id) };
    case "checkpoint":
      return { snapshotId: store.checkpoint(cmd.id, cmd.title) };
    case "restore":
      return { board: store.restore(cmd.id, cmd.snapshotId, cmd.revision) };
    case "import":
      return { board: store.importBoard(cmd.board) };
  }
}
