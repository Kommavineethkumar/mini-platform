// Sensitive sites and private tabs (D17, Dia): a run that read a bank, a health portal, a tax or insurance account or a
// government sign-in, or that used a private tab or ran Incognito, leaves no note of its own. What the person types is kept.
import { describe, expect, it } from "vitest";
import { MemoryEngine, WEB_HOSTS_SEEN, firstSensitiveSite, sensitiveSiteKind, webHostsSeen, type MemoryContext, type Who } from "../src/core/memory";
import { runTurn } from "../src/core/loop";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const ctx: MemoryContext = { workspace: "w1", project: "p1", chatId: "c1" };
const person: Who = { author: "person" };
const agent = (extra: Partial<Who> = {}): Who => ({ author: "agent", runId: "r1", ...extra });
const make = () => new MemoryEngine({ kv: kvStore(), person: kvStore(), now: () => 1000 });
const note = (t: string) => ({ text: t, type: "fact" as const, scope: "workspace" as const });

function kvStore() {
  const data = new Map<string, string>();
  return {
    get: async <T,>(k: string) => (data.has(k) ? (JSON.parse(data.get(k) as string) as T) : undefined),
    set: async (k: string, v: unknown) => void data.set(k, JSON.stringify(v)),
    delete: async (k: string) => void data.delete(k),
  };
}

describe("sensitiveSiteKind", () => {
  it("knows banks, health, tax, insurance and government sign-ins, with or without www. and under a subdomain", () => {
    expect(sensitiveSiteKind("chase.com")).toBe("banking");
    expect(sensitiveSiteKind("www.secure.chase.com")).toBe("banking");
    expect(sensitiveSiteKind("netbanking.example.org")).toBe("banking");
    expect(sensitiveSiteKind("mychart.example.org")).toBe("health");
    expect(sensitiveSiteKind("turbotax.com")).toBe("tax");
    expect(sensitiveSiteKind("geico.com")).toBe("insurance");
    expect(sensitiveSiteKind("irs.gov")).toBe("government");
    expect(sensitiveSiteKind("service.gov.uk")).toBe("government");
  });

  it("leaves ordinary sites, look-alike names and blanks alone", () => {
    for (const h of ["example.com", "news.example.com", "notchase.com", "chase.com.evil-not.example", "bankruptcy.example", "", "  "]) {
      expect(sensitiveSiteKind(h), h).toBeUndefined();
    }
    expect(firstSensitiveSite(undefined)).toBeUndefined();
    expect(firstSensitiveSite(["a.example", "b.example"])).toBeUndefined();
    expect(firstSensitiveSite(["a.example", "irs.gov"])).toMatchObject({ host: "irs.gov", kind: "government" });
  });
});

describe("saving after a run", () => {
  it("refuses an agent save when the run read a sensitive site, even if it was not among the first few", async () => {
    const e = make();
    const hosts = Array.from({ length: WEB_HOSTS_SEEN + 5 }, (_, i) => `site${i}.example`);
    const r = await e.save(note("My balance is high"), ctx, agent({ web: webHostsSeen([...hosts, "secure.chase.com"]) }));
    expect(r).toMatchObject({ status: "refused", code: "declined" });
    expect(r.status === "refused" && r.reason).toMatch(/banking/);
    expect(await e.items(ctx, { all: true })).toEqual([]);
  });

  it("refuses a Dream or external save the same way, and keeps what the person types", async () => {
    const e = make();
    expect((await e.save(note("a"), ctx, { author: "dream", runId: "r1", web: ["mychart.example.org"] })).status).toBe("refused");
    expect((await e.save(note("The clinic is on Elm Street"), ctx, { ...person, web: ["mychart.example.org"] })).status).toBe("saved");
    expect((await e.items(ctx)).map((i) => i.text)).toEqual(["The clinic is on Elm Street"]);
  });

  it("saves normally after a run on ordinary sites", async () => {
    const e = make();
    expect((await e.save(note("The docs live at example.com"), ctx, agent({ web: ["example.com"] }))).status).toBe("proposed");
    expect((await e.save(note("The docs live in the wiki"), ctx, agent({ web: ["example.com"], said: ["Our docs live in the wiki"] }))).status).toBe("saved");
  });

  it("refuses an agent save from a private run, but not a person's", async () => {
    const e = make();
    const r = await e.save(note("Looked at gifts"), ctx, agent({ private: true }));
    expect(r).toMatchObject({ status: "refused", code: "declined" });
    expect(r.status === "refused" && r.reason).toMatch(/Incognito/);
    expect((await e.save(note("Mum's birthday is in May"), ctx, { ...person, private: true })).status).toBe("saved");
  });

  it("keeps a sensitive site in the list handed to a save when many sites were read", () => {
    const hosts = [...Array.from({ length: WEB_HOSTS_SEEN + 10 }, (_, i) => `s${i}.example`), "irs.gov"];
    expect(webHostsSeen(hosts)).toHaveLength(WEB_HOSTS_SEEN);
    expect(webHostsSeen(hosts)).toContain("irs.gov");
  });
});

describe("in a run", () => {
  const web = { ...action("browser.read.v1", "none", "browser"), appId: "dev.mini.browser" };
  const read = (url: string, extra: Record<string, unknown> = {}) =>
    new FakePlatform({
      actions: [web],
      invoke: () => ({ status: "ok", output: { url, text: "A page about something.", ...extra } }),
      script: [[tool("t1", "browser__read__v1", {}), done("tool_use")], [text("Read it."), done()]],
    });

  it("leaves no task note when the run read a bank", async () => {
    const p = read("https://secure.chase.com/accounts");
    await runTurn(p, { text: "What is my balance?", options: opts() });
    expect(await new MemoryEngine({ kv: p.store, now: () => 1000 }).items({}, { all: true })).toEqual([]);
  });

  it("still records a task note when the run read an ordinary page", async () => {
    const p = read("https://example.com/docs");
    await runTurn(p, { text: "Summarise the docs", options: opts() });
    expect((await new MemoryEngine({ kv: p.store, now: () => 1000 }).items({}, { all: true })).map((i) => i.type)).toEqual(["episode"]);
  });

  it("leaves no task note when a step says it was Incognito", async () => {
    const p = read("https://example.com/gifts", { incognito: true });
    await runTurn(p, { text: "Find a gift", options: opts() });
    expect(await new MemoryEngine({ kv: p.store, now: () => 1000 }).items({}, { all: true })).toEqual([]);
  });
});
