import { describe, expect, it } from "vitest";
import { AGENT_PAGE_TEXT_MAX, askParams, pageAskParams, carryPage, shareData, openUrlOf, teammateShare } from "./share";
import { downloadStatus, type Download } from "./downloads";

describe("Send to a teammate", () => {
  const page = { url: "https://docs.example/guide#setup", title: "Setup guide", excerpt: "Install, then sign in." };
  const to = { name: "Carol", workspaceId: "ws1", workspaceName: "Review", members: ["Alice", "Carol"] };

  it("says what is sent, to whom, and that the page itself stays live", () => {
    const s = teammateShare(page, to)!;
    expect(s.confirm).toEqual([
      "Sending: a link to the live page “Setup guide” (docs.example), with a saved excerpt of what you saw.",
      "To: Carol — the snapshot opens only for members of Review (Alice, Carol).",
      "The page is not copied. Carol opens it in their own browser, which may ask them to sign in.",
    ]);
  });

  it("is a workspace-scoped org snapshot whose body keeps the link and the excerpt apart", () => {
    const s = teammateShare(page, to)!;
    expect(s.request).toEqual({
      kind: "note",
      title: "Setup guide",
      visibility: "org",
      workspaceId: "ws1",
      content: "Link to a live page (not a copy): https://docs.example/guide#setup\n\nSaved excerpt, as shared:\nInstall, then sign in.",
    });
    expect(s.message("https://portal.test/s/abc")).toBe("Shared with you: “Setup guide”\nhttps://portal.test/s/abc");
  });

  it("says nothing was saved when there is no excerpt, and refuses pages that are not on the web", () => {
    const s = teammateShare({ url: "https://a.example/", title: "A" }, to)!;
    expect(s.confirm[0]).toBe("Sending: a link to the live page “A” (a.example). Nothing from the page is saved.");
    expect(s.request.content).toBe("Link to a live page (not a copy): https://a.example/");
    expect(teammateShare(null, to)).toBeNull();
    expect(teammateShare({ url: "mini://start", title: "Start" }, to)).toBeNull();
  });
});

describe("Browser intents", () => {
  it("shares web pages only", () => {
    expect(shareData({ url: "https://example.com/a", title: " A page " }, "  First   paragraph ")).toEqual({ url: "https://example.com/a", title: "A page", excerpt: "First paragraph" });
    expect(shareData({ url: "mini://start", title: "Start" })).toBeNull();
    expect(shareData({ url: "https://example.com/x", title: "" })).toEqual({ url: "https://example.com/x", title: "example.com" });
    expect(shareData(null)).toBeNull();
  });
  it("opens http(s) links from open.url", () => {
    expect(openUrlOf({ intent: "open.url", data: { url: "https://a.example" } })).toBe("https://a.example");
    expect(openUrlOf({ intent: "open.url", data: { url: "file:///etc/passwd" } })).toBeNull();
    expect(openUrlOf({ intent: "share.url", data: { url: "https://a.example" } })).toBeNull();
  });
  it("shows a status item only while downloads run", () => {
    const d = (id: string, state: Download["state"]): Download => ({ id, name: `${id}.zip`, url: `https://a/${id}`, state, startedAt: 1 });
    expect(downloadStatus([d("a", "completed")])).toBeNull();
    expect(downloadStatus([d("a", "started"), d("b", "failed")])).toEqual({ icon: "download", text: "1", tooltip: "Downloading a.zip", tint: "accent" });
    expect(downloadStatus([d("a", "started"), d("b", "started")])!.tooltip).toBe("2 downloads in progress");
  });
});

describe("private tabs", () => {
  it("shareData and teammateShare return nothing for a private tab", () => {
    const tab = { url: "https://secret.example/own-tab", title: "Mine", private: true };
    expect(shareData(tab, "an excerpt")).toBeNull();
    expect(shareData({ ...tab, private: false })).not.toBeNull();
    const to = { name: "Ana", workspaceId: "w", workspaceName: "W", members: ["Ana"] };
    expect(teammateShare({ ...tab, excerpt: "x" }, to)).toBeNull();
  });
  it("askParams hands a Reader article to the Agent only from a normal tab", () => {
    const article = { url: "https://secret.example/a", title: "Own article", text: "private body" };
    expect(askParams("Summarise", article, { private: true })).toBeNull();
    expect(askParams("Summarise", article, { private: false })).toEqual({ prompt: "Summarise", page: article });
    expect(askParams("what is x")).toEqual({ prompt: "what is x" });
  });
});

describe("pageAskParams (the shell's Agent button in front of a page)", () => {
  it("attaches the web page with an empty draft, and the Reader's text when it has read it", () => {
    expect(pageAskParams({ url: "https://example.com/a", title: " A page " })).toEqual({ prompt: "", page: { url: "https://example.com/a", title: "A page" } });
    expect(pageAskParams({ url: "https://example.com/a", title: "" }, " body ")).toEqual({ prompt: "", page: { url: "https://example.com/a", title: "example.com", text: "body" } });
    expect(pageAskParams({ url: "https://example.com/a" }, "x".repeat(AGENT_PAGE_TEXT_MAX + 5)).page?.text).toHaveLength(AGENT_PAGE_TEXT_MAX);
  });
  it("sends no page for a private tab, the start page, or no tab", () => {
    expect(pageAskParams({ url: "https://example.com/", title: "Secret", private: true }, "text")).toEqual({ prompt: "" });
    expect(pageAskParams({ url: "mini://newtab", title: "New Tab" })).toEqual({ prompt: "" });
    expect(pageAskParams(null)).toEqual({ prompt: "" });
  });
});

describe("taking a page along on the phone", () => {
  it("is its address and title with the way back, never a private one, and nothing for a start page", () => {
    expect(carryPage({ url: "https://ferry.example/times", title: "Ferry times" })).toEqual({ intent: "share.url", data: { url: "https://ferry.example/times", title: "Ferry times", back: { view: "main", params: { url: "https://ferry.example/times" } } } });
    expect(carryPage({ url: "https://bank.example/", title: "Bank", private: true })).toEqual({ no: "This is a private page, so it stays here." });
    expect(carryPage({ url: "about:blank" })).toBeNull();
    expect(carryPage(null)).toBeNull();
  });
});
