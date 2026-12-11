// A service written as one plain script: no build, no node_modules. `mini app pack .` zips this folder as it is.
// Mini runs this file in its own sandbox (QuickJS) when a `background` trigger in manifest.json fires, an agent calls an
// action or you press it in the palette. A service from outside Mini does nothing until the person turns it on in Settings, Running.
//
// Keep it to one file with no `import` lines: the host loads it as it is. Only `ctx.cap(...)` reaches the outside world, and only
// for capabilities declared in manifest.json. When the script outgrows one file, start a project with `mini app new --kind service`
// instead: it adds TypeScript, a test and a bundler.

/** @type {Record<string, (input: any, ctx: { cap(capability: string, op: string, args?: unknown): Promise<any>; log(...args: unknown[]): void }) => unknown>} */
export default {
  async "__NS__.run.v1"(_input, ctx) {
    const cur = await ctx.cap("storage.kv", "get", { key: "runs" });
    const runs = (cur?.value ?? 0) + 1;
    await ctx.cap("storage.kv", "set", { key: "runs", value: runs });
    ctx.log("ran", runs);
    return { runs, at: Date.now() };
  },
};
