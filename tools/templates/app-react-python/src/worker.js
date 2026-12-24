// What Mini's agent, schedules and other apps can do with this app while its screen is closed. Each action asks the same server.
const HELPER = { id: "server", command: "python3", args: ["${appDir}/server/app.py", "--port", "${port}", "--data", "${dataDir}"] };
async function server(ctx, method, path, body) {
  await ctx.cap("host.service", "start", HELPER); // does nothing when it already runs
  const r = await ctx.cap("host.service", "request", { id: HELPER.id, method, path, ...(body === undefined ? {} : { body }) });
  if (r.status >= 400) throw new Error(r.body?.error ?? `The server answered ${r.status}.`);
  return r.body;
}

export default {
  "__NS__.items.list.v1": (input, ctx) => server(ctx, "GET", `/items?q=${encodeURIComponent(input.q ?? "")}`),
};
