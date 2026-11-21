import { describe, expect, it } from "vitest";
import { MAX_ATTACHMENT_TEXT, MAX_ATTACHMENTS, MAX_PREFILL, hasLaunch, mergeAttachments, parseLaunch } from "../src/core/launch";

describe("parseLaunch", () => {
  it("reads the Browser hand-off (B4): prompt prefills, page becomes a page attachment with its URL and title", () => {
    const l = parseLaunch({ prompt: 'Summarise "Calm"', page: { url: "https://a.example/post", title: "Calm", text: "Body text." } });
    expect(l.prefill).toBe('Summarise "Calm"');
    expect(l.send).toBe(false);
    expect(l.attachments).toEqual([{ kind: "page", label: "Calm", text: "Title: Calm\nURL: https://a.example/post\n\nBody text.", url: "https://a.example/post", excerpt: "Body text." }]);
  });

  it.each(["intent", "params"])("keeps the URL alongside page text from %s attachments", (delivery) => {
    const data = { prompt: "Summarise", attachments: [{ kind: "page", title: "Article", url: "https://example.org/exact?ref=browser", text: "Selected passage" }] };
    const l = parseLaunch(delivery === "intent" ? { intent: "ask.agent", data } : data);
    expect(l.attachments).toEqual([{ kind: "page", label: "Article", text: "URL: https://example.org/exact?ref=browser\n\nSelected passage", url: "https://example.org/exact?ref=browser", excerpt: "Selected passage" }]);
    expect(l.send).toBe(false);
  });

  it("keeps a page URL when only the URL is shared or the body is truncated", () => {
    const parse = (text?: string) => parseLaunch({ intent: "ask.agent", data: { attachments: [{ kind: "page", url: "https://example.org/page", text }] } }).attachments[0];
    expect(parse()?.text).toBe("URL: https://example.org/page");
    const long = parse("x".repeat(MAX_ATTACHMENT_TEXT));
    expect(long.text).toHaveLength(MAX_ATTACHMENT_TEXT);
    expect(long.text).toContain("URL: https://example.org/page");
    expect(long.text).toContain("xxx");
  });

  it("reads the Terminal hand-off (SA8): prefill plus terminal attachments, not sent", () => {
    const l = parseLaunch({ prefill: "Why did this fail?", attachments: [{ kind: "terminal", label: "zsh · ~/proj", text: "$ make\nerror: x" }], source: "terminal" });
    expect(l).toMatchObject({ prefill: "Why did this fail?", send: false, source: "terminal" });
    expect(l.attachments).toEqual([{ kind: "terminal", label: "zsh · ~/proj", text: "$ make\nerror: x" }]);
  });

  it("falls back to the page host for the label and to default labels per kind", () => {
    expect(parseLaunch({ page: { url: "https://news.example/a", text: "x" } }).attachments[0].label).toBe("news.example");
    expect(parseLaunch({ attachments: [{ kind: "terminal", text: "out" }] }).attachments[0].label).toBe("Terminal output");
    expect(parseLaunch({ page: { text: "just text" } }).attachments[0].label).toBe("This page");
  });

  it("sends when asked to (send: true) and for the palette, which the person already submitted", () => {
    expect(parseLaunch({ prompt: "hi", send: true }).send).toBe(true);
    expect(parseLaunch({ prompt: "hi", source: "palette" }).send).toBe(true);
    expect(parseLaunch({ source: "palette" }).send).toBe(false);
    expect(parseLaunch({ prompt: "hi", send: "yes" }).send).toBe(false);
  });

  it("treats everything as untrusted: bad shapes are dropped, unknown kinds become text, sizes are bounded", () => {
    expect(hasLaunch(parseLaunch(undefined))).toBe(false);
    expect(hasLaunch(parseLaunch("nope"))).toBe(false);
    expect(hasLaunch(parseLaunch({ prefill: 7, attachments: "x", page: 3 }))).toBe(false);
    const l = parseLaunch({
      prefill: "p".repeat(MAX_PREFILL + 50),
      attachments: [null, 4, { kind: "weird", label: "  a\n\nb  ", text: "t".repeat(MAX_ATTACHMENT_TEXT + 10) }, { kind: "file", text: "   " }, ...Array.from({ length: 10 }, (_, i) => ({ kind: "text", label: `n${i}`, text: "x" }))],
    });
    expect(l.prefill).toHaveLength(MAX_PREFILL);
    expect(l.attachments).toHaveLength(MAX_ATTACHMENTS);
    expect(l.attachments[0]).toMatchObject({ kind: "text", label: "a b" });
    expect(l.attachments[0].text).toHaveLength(MAX_ATTACHMENT_TEXT);
  });

  it("accepts text as another name for the prompt", () => {
    expect(parseLaunch({ text: "ask" }).prefill).toBe("ask");
    expect(parseLaunch({ prefill: "a", prompt: "b" }).prefill).toBe("a");
  });
});

describe("mergeAttachments", () => {
  it("replaces a chip with the same kind and label instead of stacking, keeps the others", () => {
    const a = { kind: "page" as const, label: "Calm", text: "old" };
    const t = { kind: "terminal" as const, label: "zsh", text: "t" };
    expect(mergeAttachments([a, t], [{ ...a, text: "new" }])).toEqual([t, { ...a, text: "new" }]);
  });
});
