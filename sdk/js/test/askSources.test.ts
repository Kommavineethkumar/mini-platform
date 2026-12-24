// "Ask about these": what Notes and Canvas hand to the Agent. One attachment for each place, inside what the Agent takes, and plain
// words for what was left out. The Agent's own reader is run on it in apps/agent/test/ask-set.test.ts.
import { describe, expect, it, vi } from "vitest";
import { AGENT_OFF, ASK_LIMITS, NO_AGENT, askSources, openAsk, parseAskedIn, type AskSource } from "../src/askSources";

const askedIn = { app: "notes", id: "n_1", title: "Quay" } as const;
const page = (n: number, ...quotes: string[]): AskSource => ({ from: { kind: "page", url: `https://a.example/${n}`, title: `Page ${n}` }, quotes: quotes.map((text) => ({ text })) });
const pdf = (path: string, ...quotes: { text: string; page?: number }[]): AskSource => ({ from: { kind: "document", path, title: "Tides" }, quotes });

describe("askSources", () => {
  it("makes one attachment for each place, with every quote and its page", () => {
    const ask = askSources({ askedIn, sources: [page(1, "one", "two"), pdf("papers/tides.pdf", { text: "highest", page: 2 }, { text: "wall", page: 3 }), page(1, "two", "three")] });
    expect(ask).toEqual({ count: 2, left: "", params: { source: "sources", askedIn, attachments: [
      { kind: "page", title: "Page 1", text: "“one”\n\n“two”\n\n“three”", part: "quotes", from: { kind: "page", url: "https://a.example/1", title: "Page 1", quote: "one" } },
      { kind: "file", title: "Tides", text: "[Page 2]\n“highest”\n\n[Page 3]\n“wall”", part: "quotes", from: { kind: "document", path: "papers/tides.pdf", page: 2, title: "Tides", quote: "highest" } },
    ] } });
  });
  it("sends a PDF with no words kept, and leaves a page with none out, in words", () => {
    const ask = askSources({ askedIn, sources: [page(1), pdf("a.pdf")] });
    expect(ask?.params.attachments).toEqual([{ kind: "file", title: "Tides", text: "Tides", part: "bare", from: { kind: "document", path: "a.pdf", title: "Tides" } }]);
    expect(ask?.left).toBe("1 page has no words kept here, so it was left out.");
    expect(askSources({ askedIn, sources: [page(1), page(2)] })).toBeNull();
    expect(askSources({ askedIn, sources: [] })).toBeNull();
  });
  it("takes six, one fewer beside the person's own words, and says how many did not fit", () => {
    const sources = Array.from({ length: 9 }, (_, i) => page(i, "x"));
    const six = askSources({ askedIn, sources });
    expect([six?.count, six?.left]).toEqual([6, "3 sources did not fit: a question takes 6."]);
    const own = askSources({ askedIn: { app: "canvas", title: "Board" }, sources: sources.slice(0, 6), own: { title: "Canvas", text: "- mine" } });
    expect(own?.params.attachments.map((a) => a.title)).toEqual(["Canvas", "Page 0", "Page 1", "Page 2", "Page 3", "Page 4"]);
    expect([own?.params.attachments[0]?.part, own?.left]).toEqual([undefined, "1 source did not fit: a question takes 5."]);
  });
  it("keeps whole quotes only, and drops what an address must not carry", () => {
    const ask = askSources({ askedIn, sources: [{ from: { kind: "page", url: "https://a.example/x?token=s3cret#top" }, quotes: [{ text: "a".repeat(20_000) }, { text: "b".repeat(20_000) }] }] });
    expect(ask?.left).toBe("1 quote did not fit.");
    expect(ask?.params.attachments[0]?.text.length).toBeLessThanOrEqual(ASK_LIMITS.text);
    expect(JSON.stringify(ask)).not.toContain("s3cret");
  });
  it("reads where they were gathered, and nothing else", () => {
    expect(parseAskedIn({ app: "notes", id: "n_1", title: " Quay\nwalls ", text: "x" })).toEqual({ app: "notes", id: "n_1", title: "Quay walls" });
    expect(parseAskedIn({ app: "notes", id: "a b" })).toEqual({ app: "notes", title: "" });
    expect(parseAskedIn({ app: "canvas", id: "x", title: "B" })).toEqual({ app: "canvas", title: "B" });
    for (const bad of [null, "notes", {}, { app: "browser", title: "x" }]) expect(parseAskedIn(bad)).toBeNull();
  });
});

describe("openAsk", () => {
  const ask = { params: { source: "sources" as const, askedIn, attachments: [] } };
  const host = (apps: unknown) => ({ request: vi.fn(async () => { if (apps instanceof Error) throw apps; return apps; }), ui: { openView: vi.fn() } });
  it("opens the Agent beside, or says why not", async () => {
    const h = host([{ id: "dev.mini.agent" }]);
    expect(await openAsk(h, ask)).toEqual({ ok: true });
    expect(h.ui.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: ask.params });
    expect(await openAsk(host([]), ask)).toEqual({ ok: false, message: NO_AGENT });
    expect(await openAsk(host([{ id: "dev.mini.agent", enabled: false }]), ask)).toEqual({ ok: false, message: AGENT_OFF });
    expect(await openAsk(host(new Error("offline")), ask)).toEqual({ ok: true });
  });
});
