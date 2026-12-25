// The hard rule of `kept.items` (developer/kept-items.md): another app's kept things are never returned by Notes' own
// actions, and never stored or indexed by Notes. Notes' worker does not ask providers at all; only its panel does.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { fakeHost, replying } from "./kept-contract";

const README = "https://github.com/mini/mini/blob/main/README.md";
const AGENT_ABOUT = { sections: [{ id: "memory", label: "Memory about this", total: 1, items: [{ id: "m_1", source: "memory", title: "Prefers metric units", open: { view: "memory" } }] }] };
const AGENT_LIST = { sources: [{ id: "memory", label: "Memory", private: true }], items: AGENT_ABOUT.sections[0]?.items ?? [] };

/** A worker ctx whose `actions.invoke` and `ctx.invoke` would serve a kept.items provider, if anything asked. */
function withProvider() {
  const made = fakeCtx();
  const host = fakeHost([replying({ appId: "dev.mini.agent", appName: "Agent", ns: "agent" }, { about: AGENT_ABOUT, list: AGENT_LIST })]);
  const kv = made.ctx.cap.bind(made.ctx);
  const cap = vi.fn(async (capability: string, op: string, args: unknown) => {
    if (capability === "actions.invoke" && op === "list") return host.deps.catalog() as never;
    if (capability === "actions.invoke" && op === "invoke") return host.deps.invoke((args as { action: string }).action, (args as { input: unknown }).input) as never;
    return kv(capability, op, args as never);
  });
  const invoke = vi.fn(async (action: string, input: unknown) => ((await host.deps.invoke(action, input)) as { output: unknown }).output as never);
  Object.assign(made.ctx, { cap, invoke });
  return { ...made, cap, invoke, host };
}

async function seed(ctx: ReturnType<typeof fakeCtx>["ctx"]) {
  await worker["notes.create.v1"]({ text: `Mini README\n${README}\n\nAn excerpt`, url: README, sourceTitle: "Mini README", app: "Browser" } as never, ctx);
  await worker["notes.create.v1"]({ text: "Prefers metric units?\nkm and kg", pinned: true } as never, ctx);
}

describe("Notes' own actions stay Notes-only when a kept.items provider is installed", () => {
  it("notes.about.v1, notes.list.v1 and notes.search.v1 answer the same, and never ask the provider", async () => {
    const plain = fakeCtx();
    const rich = withProvider();
    // Same ids and times on both sides, so the answers can be compared whole.
    let n = 0;
    const now = vi.spyOn(Date, "now").mockImplementation(() => 1_700_000_000_000 + n++);
    const rnd = vi.spyOn(Math, "random").mockReturnValue(0.42);
    await seed(plain.ctx);
    n = 0;
    await seed(rich.ctx);
    const ask = async (ctx: ReturnType<typeof fakeCtx>["ctx"]) => [
      await worker["notes.about.v1"]({ url: README, title: "Mini README" } as never, ctx),
      await worker["notes.about.v1"]({ chatId: "chat_1" } as never, ctx),
      await worker["notes.list.v1"]({} as never, ctx),
      await worker["notes.search.v1"]({ query: "metric" } as never, ctx),
    ];
    const a = await ask(plain.ctx);
    const b = await ask(rich.ctx);
    now.mockRestore(); rnd.mockRestore();
    expect(b).toEqual(a);
    expect(JSON.stringify(b)).not.toContain("m_1");
    expect(rich.invoke).not.toHaveBeenCalled();
    expect(rich.cap.mock.calls.filter(([c]) => c === "actions.invoke")).toEqual([]);
    expect(rich.host.calls).toEqual([]);
    // And nothing of the provider's was written.
    expect(JSON.stringify([...rich.store.values()])).not.toContain("Memory about this");
  });

  it("the worker's code does not reach the kept client: only views import src/kept", () => {
    const src = new URL("../src/", import.meta.url);
    const workerSrc = readFileSync(new URL("worker.ts", src), "utf8");
    expect(workerSrc).not.toMatch(/kept\//);
    expect(workerSrc).not.toMatch(/@mini\/sdk\/kept|actions\.invoke/);
    // The kept modules are imported by views alone.
    const importers = (dir: URL, out: string[] = []): string[] => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const u = new URL(e.name + (e.isDirectory() ? "/" : ""), dir);
        if (e.isDirectory()) importers(u, out);
        else if (/\.tsx?$/.test(e.name) && !u.pathname.includes("/src/kept/") && /from "\.\.?\/(\.\.\/)?kept\//.test(readFileSync(u, "utf8"))) out.push(u.pathname.replace(/^.*\/src\//, ""));
      }
      return out;
    };
    // The panel, the lists beside a note (gather/, support/) and the sources rail of the main view (shelf/), which hold rows in the view's memory only.
    expect(importers(src).sort()).toEqual(["about/AboutPanel.tsx", "about/sources.ts", "gather/useGather.ts", "shelf/model.ts", "shelf/useShelf.ts", "support/askReader.ts", "support/useSupport.ts"]);
    expect(workerSrc).not.toMatch(/(?:shelf|gather|support)\//);
  });
});
