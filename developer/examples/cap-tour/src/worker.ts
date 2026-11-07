import { defineWorker } from "@mini/sdk/worker";

export type Actions = {
  "captour.kv.v1": { input: Record<string, never>; output: { count: number } };
  "captour.fs.v1": { input: { text: string }; output: { path: string; content: string; entries: string[] } };
  "captour.process.v1": { input: { word: string }; output: { stdout: string; code: number } };
  "captour.fetch.v1": { input: { url: string }; output: { status: number; role?: string } };
  "captour.model.v1": { input: { question: string }; output: { answer: string } };
  "captour.notify.v1": { input: { text: string }; output: { shown: boolean } };
  "captour.sidebar.v1": { input: { title: string }; output: { ids: string[] } };
  "captour.invoke.v1": { input: Record<string, never>; output: { count: number } };
  "captour.receive.v1": { input: { text: string; title?: string }; output: { saved: boolean; length: number } };
};

export default defineWorker<Actions>({
  // region kv
  // storage.kv: get returns { value }, never the bare value.
  async "captour.kv.v1"(_input, ctx) {
    const cur = await ctx.cap<{ value?: number | null }>("storage.kv", "get", { key: "count" });
    const count = (cur.value ?? 0) + 1;
    await ctx.cap("storage.kv", "set", { key: "count", value: count });
    return { count };
  },
  // endregion

  // region fs
  // host.fs: paths must stay inside the roots the manifest declared. A relative path starts at the first root,
  // so with roots ["${workspace}"] "captour.txt" is a file in the workspace's folder.
  async "captour.fs.v1"(input, ctx) {
    const path = "captour.txt";
    await ctx.cap("host.fs", "write", { path, content: input.text });
    const read = await ctx.cap<{ content: string }>("host.fs", "read", { path });
    const list = await ctx.cap<{ entries: { name: string }[] }>("host.fs", "list", { path: "." });
    return { path, content: read.content, entries: list.entries.map((e) => e.name) };
  },
  // endregion

  // region process
  // host.process: only commands listed in the manifest. A timeout is a normal result, not an error.
  async "captour.process.v1"(input, ctx) {
    const r = await ctx.cap<{ code: number; stdout: string; timedOut: boolean }>("host.process", "run", { command: "echo", args: [input.word], timeoutMs: 5000 });
    return { stdout: r.stdout.trim(), code: r.code };
  },
  // endregion

  // region fetch
  // net.fetch: the host performs the request; only hosts from the manifest are reachable.
  async "captour.fetch.v1"(input, ctx) {
    const r = await ctx.cap<{ status: number; body?: string }>("net.fetch", "request", { method: "GET", url: input.url, headers: { accept: "application/json" } });
    let role: string | undefined;
    try { role = JSON.parse(r.body ?? "{}").role; } catch { /* not JSON */ }
    return { status: r.status, role };
  },
  // endregion

  // region model
  // model.complete streams: from a worker the result is an array of chunks.
  async "captour.model.v1"(input, ctx) {
    const chunks = await ctx.cap<{ type: string; text?: string; message?: string }[]>("model", "complete", { messages: [{ role: "user", content: input.question }], maxTokens: 200 });
    const failed = chunks.find((c) => c.type === "error");
    if (failed) throw new Error(failed.message ?? "The model could not answer.");
    return { answer: chunks.filter((c) => c.type === "text").map((c) => c.text).join("") };
  },
  // endregion

  // region notify
  // notify: toast, island and badge only emit events; the shell draws them.
  async "captour.notify.v1"(input, ctx) {
    await ctx.cap("notify", "toast", { text: input.text });
    await ctx.cap("notify", "badge", { count: 1 });
    return { shown: true };
  },
  // endregion

  // region sidebar
  // shell.sidebar: publish entries; Mini draws them.
  async "captour.sidebar.v1"(input, ctx) {
    await ctx.cap("shell.sidebar", "set", { entries: [{ id: "tour-1", kind: "item", title: input.title, subtitle: "From the capability tour", lastActiveAt: Date.now() }] });
    const list = await ctx.cap<{ entries: { id: string }[] }>("shell.sidebar", "list", {});
    return { ids: list.entries.map((e) => e.id) };
  },
  // endregion

  // region invoke
  // ctx.invoke: another action, through the same dispatcher (rules and approvals apply). At run time it resolves to the
  // action's output, and rejects with the error code when the call is denied. (The SDK types it as InvokeResponse; see the FAQ.)
  async "captour.invoke.v1"(_input, ctx) {
    const out = (await ctx.invoke("captour.kv.v1", {})) as unknown as { count: number };
    return { count: out.count };
  },
  // endregion

  // region receive
  // An intent handler is an ordinary action. The manifest's "intents" entry points at it, and "map" renames the
  // sender's data into this input. Validate it anyway: it comes from another app.
  async "captour.receive.v1"(input, ctx) {
    if (typeof input?.text !== "string" || !input.text.trim()) throw new Error('"text" must be some text');
    await ctx.cap("storage.kv", "set", { key: "received", value: { text: input.text, title: input.title ?? null, at: Date.now() } });
    return { saved: true, length: input.text.length };
  },
  // endregion
});
