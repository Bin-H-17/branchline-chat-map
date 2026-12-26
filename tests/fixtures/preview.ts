import { test as base } from "@playwright/test";
import { once } from "node:events";
import { seedDemo } from "../../server/demo";
import { previewMain } from "../../server/preview";
import { Store } from "../../server/store";
import { createTempDirs } from "./temp";

// No shared port, remembered map or previously edited demo database.
export const test = base.extend({
  baseURL: async ({}, use) => {
    let cleanup!: () => void;
    const temp = createTempDirs((dispose) => {
      cleanup = dispose;
    });
    const store = new Store(temp());
    try {
      seedDemo(store);
      const server = previewMain(store, "dist/ui.html", 0);
      try {
        await once(server, "listening");
        const address = server.address();
        if (!address || typeof address === "string")
          throw Error("Missing preview address");
        await use("http://127.0.0.1:" + address.port);
      } finally {
        if (server.listening) {
          const closed = once(server, "close");
          server.close();
          server.closeAllConnections();
          await closed;
        }
      }
    } finally {
      store.close();
      cleanup();
    }
  },
});
export { expect } from "@playwright/test";
