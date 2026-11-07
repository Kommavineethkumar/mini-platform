// View-side snippets for the "Capabilities guide". They run in a view after `await mini.ready()` and are type-checked
// with the rest of the example app (the host-only capabilities, such as terminals and web pages, need a desktop Mini to run).
import { mini } from "@mini/sdk";

export async function demo(root: HTMLElement) {
  // region pty
  // host.pty: a real terminal. Spawn it, then connect the data socket.
  const session = await mini.pty.spawn({ cols: 80, rows: 24 });
  const conn = mini.pty.connect(session.id);
  conn.onData((chunk) => console.log(chunk)); // output arrives as it is produced
  conn.send("echo hello\n");
  // endregion

  // region webview
  // host.webview: a native page placed over your view's rectangle (desktop). Elsewhere the SDK falls back to an iframe.
  const page = await mini.webview.create({ url: "https://example.com", bounds: await mini.ui.rect() });
  await page.navigate("https://example.com/docs");
  await page.close();
  // endregion

  // region vault
  // vault: metadata only. Listing and filling raise a request each time, so be ready to wait for the person.
  const logins = await mini.vault.list({ site: "example.com" });
  if (logins[0]) await mini.vault.fill({ webviewId: page.id, itemId: logins[0].id });
  // endregion

  // region activity
  // activity.read: what has happened, newest first.
  const recent = await mini.activity.list({ limit: 10 });
  mini.ui.toast(`${recent.length} recent events`);
  // endregion

  // region views
  // shell.views: open another app's view and hand it work. The person approves this capability at install.
  mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt: "Summarise my notes", send: true } });
  // endregion

  // region service
  // host.service: a helper that keeps running while your app is used. The command must be one the manifest lists.
  const started = await mini.cap<{ service: { id: string; port: number; proxy: string } }>("host.service", "start", { id: "lsp", command: "my-language-server", args: ["--port", "${port}"] });
  const res = await fetch(`${mini.hostUrl}${started.service.proxy}/health`, { headers: { Authorization: "Bearer <your app token>" } });
  console.log(res.status);
  // endregion

  // region schedule
  // schedule: ask the host to run one of your own worker actions on a timer. Call it from your view (the app itself).
  await mini.cap("schedule", "set", { id: "morning", action: "captour.kv.v1", daily: "08:30", weekdays: true, tzOffsetMinutes: -new Date().getTimezoneOffset() });
  const { schedules } = await mini.cap<{ schedules: { id: string; describe: string; nextAt: number | null }[] }>("schedule", "list");
  console.log(schedules.map((s) => `${s.id}: ${s.describe}`));
  mini.on("schedule.fired", (e) => console.log("ran", e));
  // endregion

  // region model
  // model: stream a completion from the person's own model. Keys never reach your code.
  let text = "";
  for await (const chunk of mini.model.complete({ messages: [{ role: "user", content: "Give me three names for a water tracker" }], maxTokens: 120 })) {
    if (chunk.type === "text") { text += chunk.text; root.textContent = text; }
    else if (chunk.type === "error") throw new Error(chunk.message ?? "The model could not answer.");
  }
  // endregion

  // region handler
  // A handler: "ui" action is answered here, by the view. A Mini window mounts a hidden instance if none is open; with no window at all the call fails with timeout after 30 seconds.
  mini.handle<{ title: string }, { title: string }>("captour.title.v1", ({ title }) => {
    mini.ui.setTitle(title);
    return { title };
  });
  // endregion
}
