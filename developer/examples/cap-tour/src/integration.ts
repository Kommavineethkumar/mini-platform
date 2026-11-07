// Snippets for the "Integrating with Mini" page. They run in a view (after `await mini.ready()`), and they are type-checked
// with the rest of the example app. Each region is shown on the page exactly as written here.
import { mini } from "@mini/sdk";

export function demo() {
  // region sidebar
  // Publish what the person may want to jump back to. Mini draws the sidebar; you only send entries.
  void mini.sidebar.set([
    { id: "plan", kind: "item", title: "Plan the launch", subtitle: "Edited 2 min ago", lastActiveAt: Date.now(), actions: [{ id: "archive", label: "Archive" }] },
  ]);
  // A click arrives as a command; the first listener that returns a value answers it.
  mini.sidebar.on("activate", ({ id }) => { mini.ui.setTitle(`Opened ${id}`); return { opened: true }; });
  mini.sidebar.on("action", ({ id, action }) => ({ done: action === "archive" && id.length > 0 }));
  // endregion

  // region island
  // Live activity in the top band. Use a short state word and keep the text to a few words.
  mini.ui.island("working", "Syncing 3 of 8", 3 / 8);
  mini.ui.island("done", "Sync finished");
  mini.ui.island("rest", ""); // clears the entry
  // endregion

  // region status
  // At most one small item in the top band's right side (new: needs a host that has notify/status).
  void mini.status.set({ icon: "download", text: "2", tooltip: "2 downloads running", progress: 0.4, menu: [{ id: "cancel", label: "Cancel all" }] });
  mini.status.onClick(() => mini.ui.openView({ view: "main" }));
  mini.status.onMenu((id) => { if (id === "cancel") void mini.status.clear(); });
  // endregion

  // region intents
  // Hand a link to whichever app handles share.url. You never learn which apps are installed.
  void mini.intents.send({ intent: "share.url", data: { url: "https://example.com/post", title: "A good read" } }).then((r) => {
    if (r.ok) mini.ui.toast("Sent");
    else if (r.status !== "cancelled") mini.ui.toast(r.error?.message ?? "Nothing could take that.");
  });
  // Receive: a view named by a manifest intents[].view gets the data here, at open and on later hand-offs.
  mini.on("intent", ({ intent, data }) => { if (intent === "create.note") mini.ui.setTitle(String((data as { text?: string }).text ?? "")); });
  // endregion

  // region windows
  // Open this view in its own native window (new). In `mini serve` it is a browser pop-up.
  mini.ui.openView({ view: "main", slot: "window", params: { from: "toolbar" } });
  // endregion

  // region visibility
  // Hidden frames stay alive but quiet: stop timers and animation, refresh when you come back.
  let timer: number | undefined;
  const start = () => { timer ??= window.setInterval(() => void mini.cap("storage.kv", "get", { key: "tick" }), 5000); };
  const stop = () => { if (timer !== undefined) { clearInterval(timer); timer = undefined; } };
  mini.on("visibility", (visible) => (visible ? start() : stop()));
  // endregion

  // region lifecycle
  // `lifecycle` (new) tells you when the shell keeps the frame "active", puts it away "hidden", or is about to
  // drop it ("discarding"). On "discarding" you have about 300 ms to save; the view reloads from storage later.
  mini.on("lifecycle", ({ state }) => {
    if (state === "discarding") void mini.kv.set("draft", document.title);
  });
  // endregion
}
