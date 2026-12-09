import { describe, expect, it } from "vitest";
import { addSeam, contentOfIntent, contentsLine, makeSeam, pairKey, pairLine, SEAM_CAP, seamPairs, type Seam } from "./seams";

const browser = { app: "dev.mini.browser", item: "b1" };
const notes = { app: "dev.mini.notes", item: "n1" };
const agent = { app: "dev.mini.agent" };
const seam = (from: Seam["from"], to: Seam["to"], at: number, kind: Seam["kind"] = "share", content: Seam["content"] = "link"): Seam => makeSeam({ from, to, kind, content }, at)!;

describe("seams model", () => {
  it("makes an entry from its five parts and copies nothing else", () => {
    const s = makeSeam({ from: { ...browser, text: "secret" }, to: notes, kind: "paste", content: "text", url: "https://x.invalid" } as never, 5);
    expect(s).toEqual({ from: browser, to: notes, kind: "paste", content: "text", at: 5 });
    expect(JSON.stringify(s)).not.toContain("secret");
    expect(JSON.stringify(s)).not.toContain("x.invalid");
  });

  it("refuses a crossing that is not one", () => {
    expect(makeSeam({ from: browser, to: browser, kind: "drop", content: "link" }, 1)).toBeNull(); // same pane
    expect(makeSeam({ from: { app: "" }, to: notes, kind: "drop", content: "link" }, 1)).toBeNull();
    expect(makeSeam({ from: browser, to: notes, kind: "copy", content: "link" }, 1)).toBeNull();
    expect(makeSeam({ from: browser, to: notes, kind: "drop", content: "video" }, 1)).toBeNull();
    expect(makeSeam({ from: browser, to: notes, kind: "drop", content: "link" }, Number.NaN)).toBeNull();
    // Two panes of the same app are two ends.
    expect(makeSeam({ from: browser, to: { app: browser.app, item: "b2" }, kind: "drop", content: "link" }, 1)).not.toBeNull();
  });

  it("keeps the latest entries up to the cap, without changing the old log", () => {
    let log: Seam[] = [];
    for (let i = 0; i < SEAM_CAP + 5; i++) log = addSeam(log, seam(browser, notes, i));
    expect(log).toHaveLength(SEAM_CAP);
    expect(log[0]!.at).toBe(5);
    expect(log.at(-1)!.at).toBe(SEAM_CAP + 4);
    const before = log;
    const after = addSeam(before, seam(notes, browser, 999), 3);
    expect(before).toHaveLength(SEAM_CAP);
    expect(after.map((s) => s.at)).toEqual([SEAM_CAP + 3, SEAM_CAP + 4, 999]);
  });

  it("folds the log into one row per pair, either way round, latest first", () => {
    const log = [seam(browser, notes, 1), seam(browser, agent, 2, "share", "text"), seam(notes, browser, 3, "paste", "text"), seam(browser, notes, 4, "drop", "file")];
    const pairs = seamPairs(log);
    expect(pairs.map((p) => p.key)).toEqual([pairKey(browser, notes), pairKey(browser, agent)]);
    const bn = pairs[0]!;
    expect(pairKey(notes, browser)).toBe(bn.key);
    expect(bn).toMatchObject({ count: 3, aToB: 2, bToA: 1, lastAt: 4, kinds: { share: 1, paste: 1, drop: 1 }, contents: { link: 1, text: 1, file: 1 } });
    expect(bn.a).toEqual(browser);
    expect(seamPairs([])).toEqual([]);
  });

  it("reads what kind of thing an intent carries from its shape only", () => {
    expect(contentOfIntent("share.url", { url: "https://a.invalid", title: "A" })).toBe("link");
    expect(contentOfIntent("share.url", { url: "file:///tmp/a.pdf" })).toBe("file");
    expect(contentOfIntent("share.file", { name: "a" })).toBe("file");
    expect(contentOfIntent("create.note", { name: "report.pdf" })).toBe("file");
    expect(contentOfIntent("ask.agent", { prompt: "hi", attachments: [{ kind: "image", mediaType: "image/png", data: "" }] })).toBe("image");
    expect(contentOfIntent("share.image", {})).toBe("image");
    expect(contentOfIntent("create.task", { title: "Call back" })).toBe("text");
    expect(contentOfIntent("share.text", { text: "x", url: "javascript:void 0" })).toBe("text");
  });

  it("says a pair in words", () => {
    const names: Record<string, string> = { "dev.mini.browser": "Browser", "dev.mini.notes": "Notes" };
    const nameOf = (a: string) => names[a] ?? a;
    const [one] = seamPairs([seam(browser, notes, 1), seam(browser, notes, 2), seam(browser, notes, 3, "share", "file")]);
    expect(pairLine(one!, nameOf)).toBe("Browser → Notes: 2 links, 1 file");
    const [back] = seamPairs([seam(notes, browser, 1, "paste", "text")]);
    expect(pairLine(back!, nameOf)).toBe("Notes → Browser: 1 piece of text");
    const [both] = seamPairs([seam(notes, browser, 1, "paste", "image"), seam(browser, notes, 2, "share", "image")]);
    expect(pairLine(both!, nameOf)).toBe("Browser ↔ Notes: 2 pictures");
    expect(contentsLine({ contents: {} })).toBe("");
  });
});
