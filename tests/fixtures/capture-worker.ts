import { Store } from "../../server/store";
const store = new Store(process.argv[2]);
try {
  store.capture({
    session_id: "cold-start",
    turn_id: process.argv[3],
    hook_event_name: "UserPromptSubmit",
    prompt: `Cold start ${process.argv[3]}`,
  });
  process.stdout.write("captured");
} finally {
  store.close();
}
