// What Mini's agent, schedules and other apps can do with this app while its screen is closed. Each action asks the same server.
const HELPER = { id: "server", command: "__COMMAND__", args: ["${appDir}/server/__SERVER__", "--port", "${port}", "--data", "${dataDir}"] };
async function server(ctx, method, path, body) {
  // Does nothing when it already runs. The first time, Mini may still be downloading __COMMAND__ for it: ask again until it is there.
  for (let tries = 0; ; tries++) {
    try { await ctx.cap("host.service", "start", { ...HELPER, readyTimeoutMs: 10_000 }); break; }
    catch (e) { if (e?.detail?.reason !== "getting_ready" || tries >= 1) throw e; }
  }
  const r = await ctx.cap("host.service", "request", { id: HELPER.id, method, path, ...(body === undefined ? {} : { body }) });
  // 400 is a mistake in what was asked, so whoever called can mend it. Without the code it reads as a fault of this app.
  if (r.status >= 400) throw Object.assign(new Error(r.body?.error ?? `The server answered ${r.status}.`), r.status === 400 && { code: "invalid_input" });
  return r.body;
}

export default {
  "__NS__.items.list.v1": (input, ctx) => server(ctx, "GET", `/items?q=${encodeURIComponent(input.q ?? "")}`),
};
