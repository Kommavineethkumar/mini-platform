// Checks run in the host. net.fetch only reaches the hosts listed in manifest.json.
import { defineWorker } from "@mini/sdk/worker";

const DEFAULTS = [{ name: "Example", url: "https://example.com/" }];

async function endpoints(ctx) {
  const r = await ctx.cap("storage.kv", "get", { key: "endpoints" });
  return r?.value ?? DEFAULTS;
}

async function probe(ctx, ep) {
  const t0 = Date.now();
  try {
    const res = await ctx.cap("net.fetch", "request", { method: "GET", url: ep.url });
    return { ...ep, ok: res.status >= 200 && res.status < 400, status: res.status, ms: Date.now() - t0 };
  } catch (e) {
    return { ...ep, ok: false, status: 0, ms: Date.now() - t0, error: String(e?.message ?? e) };
  }
}

export default defineWorker({
  async "watch.check.v1"(_input, ctx) {
    const results = [];
    for (const ep of await endpoints(ctx)) results.push(await probe(ctx, ep));
    await ctx.cap("storage.kv", "set", { key: "last", value: { results, at: Date.now() } });
    const down = results.filter((r) => !r.ok);
    // Throwing makes the run an error: that is what the top-bar alert in manifest.json waits for.
    if (down.length) throw new Error(down.length + " endpoint" + (down.length === 1 ? "" : "s") + " down: " + down.map((r) => r.name).join(", "));
    return { ok: true, checked: results.length };
  },
  async "watch.status.v1"(_input, ctx) {
    const r = await ctx.cap("storage.kv", "get", { key: "last" });
    return r?.value ?? { results: [], at: 0 };
  },
  async "watch.add.v1"(input, ctx) {
    const name = String(input?.name ?? "").trim().slice(0, 40);
    const url = String(input?.url ?? "").trim();
    if (!name || !/^https:\/\//.test(url)) throw new Error("A name and an https:// address are required");
    const list = await endpoints(ctx);
    list.push({ name, url });
    await ctx.cap("storage.kv", "set", { key: "endpoints", value: list.slice(0, 20) });
    return { count: list.length };
  },
});
