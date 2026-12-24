// "Never remember from these sites": a run that read a listed site leaves no note (agent, Dream or another tool), the
// person's own notes are unaffected, and the list matches a host or any parent domain of it.
import { describe, expect, it } from "vitest";
import { DEFAULT_MEMORY_CONFIG, MemoryEngine, WEB_HOSTS_SEEN, hostIsNever, parseNeverHosts, webHostsSeen, readMemoryConfig, remember, type DreamOp, type MemoryConfig, type MemoryContext, type Who } from "../src/core/memory";

const T0 = 1_700_000_000_000;
const ctx: MemoryContext = { workspace: "w1", project: "p1", chatId: "c1" };
const person: Who = { author: "person" };
const SHOP = "You asked Mini never to remember anything from shop.example.com, so nothing was saved.";

function kvStore() {
  const data = new Map<string, string>();
  return {
    get: async <T,>(k: string) => {
      const s = data.get(k);
      return (s === undefined ? undefined : JSON.parse(s)) as T | undefined;
    },
    set: async (k: string, v: unknown) => void data.set(k, JSON.stringify(v)),
    delete: async (k: string) => void data.delete(k),
  };
}

function make(config: MemoryConfig | (() => MemoryConfig) = DEFAULT_MEMORY_CONFIG) {
  let t = T0;
  let n = 0;
  const e = new MemoryEngine({ kv: kvStore(), person: kvStore(), config, now: () => (t += 1000), newId: () => `m_${++n}` });
  return e;
}

const listed = (...hosts: string[]): MemoryConfig => ({ ...DEFAULT_MEMORY_CONFIG, neverRememberHosts: hosts });
const agent = (web?: string[]): Who => ({ author: "agent", runId: "r1", ...(web ? { web } : {}) });
const note = (text: string) => ({ text, type: "fact" as const, scope: "workspace" as const });

describe("parseNeverHosts", () => {
  it("splits lines and commas, lowercases, strips scheme, path, port, www. and *., dedupes and drops junk", () => {
    const raw = "Shop.Example.com\nhttps://www.news.test/path?q=1, *.shop.test:8080\n\n  shop.example.com  \n-bad-.test\nbad_name.test\n[::1]";
    expect(parseNeverHosts(raw)).toEqual(["shop.example.com", "news.test", "shop.test"]);
  });
  it("keeps a Unicode name as the punycode a run reports, so it can match", () => {
    const list = parseNeverHosts("bücher.example\nhttps://Bücher.Beispiel/seite");
    expect(list).toEqual(["xn--bcher-kva.example", "xn--bcher-kva.beispiel"]);
    expect(new URL("https://bücher.example/x").hostname).toBe(list[0]);
    expect(hostIsNever(new URL("https://shop.bücher.example/x").hostname, list)).toBe(true);
    expect(hostIsNever("example", list)).toBe(false);
  });
  it("keeps a single-label host such as localhost or an intranet wiki, and matches names under it", () => {
    const list = parseNeverHosts("localhost., wiki http://intranet:8080/home");
    expect(list).toEqual(["localhost", "wiki", "intranet"]);
    expect(hostIsNever("localhost", list)).toBe(true);
    expect(hostIsNever("docs.wiki", list)).toBe(true);
    expect(hostIsNever("notwiki", list)).toBe(false);
  });
  it("caps at 100 entries and gives [] for input that is not text or a list", () => {
    const many = Array.from({ length: 150 }, (_, i) => `site${i}.test`).join("\n");
    expect(parseNeverHosts(many)).toHaveLength(100);
    expect(parseNeverHosts(undefined)).toEqual([]);
    expect(parseNeverHosts(42)).toEqual([]);
    expect(parseNeverHosts({ a: 1 })).toEqual([]);
    expect(parseNeverHosts(["A.test", 3, "b.test"])).toEqual(["a.test", "b.test"]);
  });
});

describe("readMemoryConfig", () => {
  it("is empty when the setting is unset and parsed when set", () => {
    expect(readMemoryConfig({}).neverRememberHosts).toEqual([]);
    expect(DEFAULT_MEMORY_CONFIG.neverRememberHosts).toEqual([]);
    expect(readMemoryConfig({ memoryNeverHosts: "shop.example.com, www.news.test" }).neverRememberHosts).toEqual(["shop.example.com", "news.test"]);
  });
});

describe("hostIsNever", () => {
  it("matches a host exactly, with www., and as a parent domain, but not a lookalike", () => {
    expect(hostIsNever("shop.example.com", ["shop.example.com"])).toBe(true);
    expect(hostIsNever("www.shop.example.com", ["shop.example.com"])).toBe(true);
    expect(hostIsNever("app.shop.example.com", ["shop.example.com"])).toBe(true);
    expect(hostIsNever("SHOP.example.com", ["shop.example.com"])).toBe(true);
    expect(hostIsNever("notshop.example.com", ["shop.example.com"])).toBe(false);
    expect(hostIsNever("example.com", ["shop.example.com"])).toBe(false);
    expect(hostIsNever("notexample.com", ["example.com"])).toBe(false);
    expect(hostIsNever("example.com", [])).toBe(false);
  });
});

describe("webHostsSeen", () => {
  it("drops blanks and repeats, keeps the order, and passes more than the three that a note stores", () => {
    expect(webHostsSeen(["a.test", "", "b.test", "a.test", "c.test", "d.test", "e.test"])).toEqual(["a.test", "b.test", "c.test", "d.test", "e.test"]);
    expect(webHostsSeen(new Set(["x.test"]))).toEqual(["x.test"]);
  });
  it("stops at WEB_HOSTS_SEEN", () => {
    const many = Array.from({ length: WEB_HOSTS_SEEN + 10 }, (_, i) => `site${i}.test`);
    expect(webHostsSeen(many)).toEqual(many.slice(0, WEB_HOSTS_SEEN));
    expect(WEB_HOSTS_SEEN).toBeGreaterThan(3);
  });
});

describe("save", () => {
  it("refuses an agent save from a listed site with a plain sentence and writes nothing", async () => {
    const e = make(listed("shop.example.com"));
    const r = await e.save(note("The account manager is Sam"), ctx, agent(["shop.example.com"]));
    expect(r).toMatchObject({ status: "refused", code: "declined", reason: SHOP });
    expect(await e.items(ctx)).toEqual([]);
  });

  it("refuses Dream and external saves the same way, and a subdomain or www. form", async () => {
    const e = make(listed("shop.example.com"));
    for (const [author, host] of [["dream", "shop.example.com"], ["external", "www.shop.example.com"], ["agent", "app.shop.example.com"]] as const) {
      const r = await e.save(note(`Note from ${author}`), ctx, { author, web: [host] });
      expect(r.status).toBe("refused");
      expect(r.code).toBe("declined");
      expect(r.reason).toMatch(/^You asked Mini never to remember anything from .*example\.com, so nothing was saved\.$/);
    }
    expect(await e.items(ctx)).toEqual([]);
  });

  it("still saves what the person types, whatever the list says", async () => {
    const e = make(listed("shop.example.com"));
    const r = await e.save(note("The account manager is Sam"), ctx, { ...person, web: ["shop.example.com"] });
    expect(r.status).toBe("saved");
    expect((await e.items(ctx)).map((i) => i.text)).toEqual(["The account manager is Sam"]);
  });

  it("saves as before from an unlisted site, with no site, or with a lookalike host", async () => {
    const e = make(listed("shop.example.com"));
    expect((await e.save(note("The office is in Chennai"), ctx, { ...agent(["docs.test"]), said: ["The office is in Chennai"] })).status).toBe("saved");
    expect((await e.save(note("The printer is on floor two"), ctx, agent())).status).toBe("saved");
    expect((await e.save(note("The canteen opens at noon"), ctx, { ...agent(["shop-example.com"]), said: ["The canteen opens at noon"] })).status).toBe("saved");
  });

  it("sees a listed site among several, including the fourth or later", async () => {
    const e = make(listed("shop.example.com"));
    const r = await e.save(note("The vault code rotates monthly"), ctx, agent(["a.test", "b.test", "c.test", "d.test", "shop.example.com"]));
    expect(r).toMatchObject({ status: "refused", code: "declined", reason: SHOP });
    const ok = await e.save(note("The vault tour is on Friday"), ctx, { ...agent(["a.test", "b.test", "c.test", "d.test", "e.test"]), said: ["The vault tour is on Friday"] });
    expect(ok.status).toBe("saved");
    expect(ok.item?.source.web).toEqual(["a.test", "b.test", "c.test"]);
  });

  it("refuses when the list is built from a run's sites and the listed one is read last", async () => {
    const e = make(listed("shop.example.com"));
    const read = ["a.test", "", "b.test", "a.test", "c.test", "d.test", "e.test", "shop.example.com"];
    const r = await e.save(note("The vault code rotates monthly"), ctx, agent(webHostsSeen(read)));
    expect(r).toMatchObject({ status: "refused", code: "declined", reason: SHOP });
    expect(await e.items(ctx)).toEqual([]);
  });

  it("takes a changed config on the next save", async () => {
    let cfg = DEFAULT_MEMORY_CONFIG;
    const e = make(() => cfg);
    expect((await e.save(note("First note about the shop"), ctx, { ...agent(["shop.example.com"]), said: ["First note about the shop"] })).status).toBe("saved");
    cfg = listed("shop.example.com");
    expect((await e.save(note("Second note about the shop"), ctx, agent(["shop.example.com"]))).status).toBe("refused");
    cfg = DEFAULT_MEMORY_CONFIG;
    expect((await e.save(note("Third note about the shop"), ctx, { ...agent(["shop.example.com"]), said: ["Third note about the shop"] })).status).toBe("saved");
  });
});

describe("recordTask", () => {
  it("stores no episode for a run that read a listed site", async () => {
    const e = make(listed("shop.example.com"));
    const r = await e.recordTask({ prompt: "Check my balance", outcome: "It is fine", runId: "r1", web: ["a.test", "b.test", "c.test", "shop.example.com"] }, ctx);
    expect(r.status).toBe("refused");
    expect(await e.items(ctx)).toEqual([]);
    const ok = await e.recordTask({ prompt: "Find a recipe", outcome: "Found one", runId: "r2", web: ["food.test"] }, ctx);
    expect(ok.status).toBe("saved");
  });
});

describe("the agent.memory.save action", () => {
  it("comes back as a plain-sentence error", async () => {
    const e = make(listed("shop.example.com"));
    await expect(remember(e, { text: "The account manager is Sam" }, { who: agent(["shop.example.com"]), ctx })).rejects.toThrow(SHOP);
    expect(await e.items(ctx)).toEqual([]);
  });
});

describe("the Dream pass", () => {
  /** Two notes saved while the site was not yet listed, plus one from an unlisted site. */
  async function seeded() {
    let cfg = DEFAULT_MEMORY_CONFIG;
    const e = make(() => cfg);
    const save = async (text: string, web: string[]) => {
      const r = await e.save(note(text), ctx, { ...agent(web), said: [text] });
      if (r.status !== "saved" || !r.item) throw new Error(`Expected the note to be saved, got ${r.status}.`);
      return r.item;
    };
    const a = await save("The account manager is Sam Rao", ["shop.example.com"]);
    const b = await save("The account manager is called Sam", ["shop.example.com"]);
    const c = await save("The cafeteria opens at noon", ["docs.test"]);
    const d = await save("The cafeteria opens at twelve", ["docs.test"]);
    const list = () => {
      cfg = listed("shop.example.com");
    };
    return { e, a, b, c, d, list };
  }
  const plan = (...ops: DreamOp[]) => ({ ops, pages: {} });

  it("drops a merge, a rewrite and a broader note over notes from a listed site, and changes nothing", async () => {
    const { e, a, b, list } = await seeded();
    list();
    const before = JSON.stringify(await e.items(ctx));
    const r = await e.dreamApply(
      plan(
        { op: "merge", ids: [a.id, b.id], text: "The account manager is Sam Rao" },
        { op: "rewrite", id: a.id, text: "Account manager: Sam Rao" },
        { op: "generalise", from: [a.id, b.id], text: "The shop has a named account manager", type: "fact" },
      ),
      ctx,
      { run: "d1" },
    );
    expect(r.applied).toEqual([]);
    expect(r.proposed).toEqual([]);
    expect(r.dropped).toHaveLength(3);
    expect(r.dropped.every((d) => d.why.length > 0)).toBe(true);
    expect(JSON.stringify(await e.items(ctx))).toBe(before);
  });

  it("still merges and rewrites notes from unlisted sites when a list is set", async () => {
    const { e, c, d, list } = await seeded();
    list();
    const r = await e.dreamApply(plan({ op: "merge", ids: [c.id, d.id], text: "The cafeteria opens at noon" }), ctx, { run: "d2" });
    expect(r.applied).toHaveLength(1);
    expect(r.dropped).toEqual([]);
    const texts = (await e.items(ctx)).map((i) => i.text);
    expect(texts).toContain("The cafeteria opens at noon");
  });
});
