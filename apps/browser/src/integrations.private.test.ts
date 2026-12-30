// Private state never travels in a hand-off (Prompt 3, Task 11). The hand-off payloads here are built by the real
// `sharePageAction` and `buildPacket`; only the host calls and the page read are stand-ins.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

const PRIVATE_URL = "https://private.example/diary?token=PRIVATE-URL-MARKER";
const PRIVATE_TITLE = "PRIVATE-TITLE-MARKER";
const PRIVATE_TEXT = "PRIVATE-TEXT-MARKER";
const OWN = { profile: "PRIVATE-PROFILE-MARKER", wvId: 987654, engine: "PRIVATE-ENGINE-MARKER", cookie: "PRIVATE-COOKIE-MARKER" };

const tabs = signal<{ tabs: Array<Record<string, unknown>> }>({ tabs: [] });
const send = vi.fn(), openView = vi.fn(), call = vi.fn(), evalIn = vi.fn(), quietToast = vi.fn();
vi.mock("./mini", () => ({ mini: { intents: { send }, ui: { openView }, call } }));
vi.mock("./pages", () => ({ evalIn, pages: signal({}) }));
vi.mock("./state", () => ({ tabs }));
vi.mock("./live", () => ({ quietToast }));
const { sharePageAction } = await import("./integrations");
const { buildPacket, packetShare } = await import("./core/share");

const ACTIONS = ["askPage", "askSelection", "notePage", "noteSelection", "sendSelection", "editor", "recipe", "makeApp", "speak"] as const;
const everythingSent = () => JSON.stringify([send.mock.calls, openView.mock.calls, call.mock.calls]);

beforeEach(() => {
  vi.resetAllMocks();
  send.mockResolvedValue({ ok: true });
  evalIn.mockResolvedValue(PRIVATE_TEXT);
  tabs.value = { tabs: [
    { id: "pub", url: "https://public.example/post", title: "Public post", ...OWN },
    { id: "priv", url: PRIVATE_URL, title: PRIVATE_TITLE, private: true, ...OWN },
  ] };
});

describe("a private tab", () => {
  it.each(ACTIONS)("hands nothing to another app and reads nothing from the page: %s", async (action) => {
    await sharePageAction("priv", action, PRIVATE_TEXT);
    expect(send).not.toHaveBeenCalled();
    expect(openView).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
    expect(evalIn).not.toHaveBeenCalled();
    expect(quietToast).toHaveBeenCalledWith("Private pages are not shared with other apps.");
  });
});

describe("a public tab's hand-off", () => {
  it("to the Agent carries exactly the prompt and one page attachment (url, title, text), none of the tab's own state", async () => {
    await sharePageAction("pub", "askPage");
    expect(send).toHaveBeenCalledTimes(1);
    const sent = send.mock.calls[0][0];
    expect(sent).toEqual({ beside: true, intent: "ask.agent", data: { prompt: "Help me understand Public post", attachments: [{ kind: "page", title: "Public post", url: "https://public.example/post", text: PRIVATE_TEXT }] } });
    expect(Object.keys(sent.data).sort()).toEqual(["attachments", "prompt"]);
    expect(Object.keys(sent.data.attachments[0]).sort()).toEqual(["kind", "text", "title", "url"]);
    for (const marker of Object.values(OWN)) expect(everythingSent()).not.toContain(String(marker));
  });

  it.each([["notePage", ["app", "prefer", "text", "title", "url"]], ["noteSelection", ["app", "prefer", "selection", "title", "url"]]] as const)(
    "to Notes' capture sheet carries exactly the page's address, title and the text read, none of the tab's own state: %s", async (action, keys) => {
      await sharePageAction("pub", action, "a chosen passage");
      expect(send).not.toHaveBeenCalled();
      expect(call).not.toHaveBeenCalled();
      expect(openView).toHaveBeenCalledTimes(1);
      const opened = openView.mock.calls[0][0];
      expect(opened).toMatchObject({ app: "dev.mini.notes", view: "capture", slot: "pane" });
      expect(Object.keys(opened.params).sort()).toEqual(["capture", "kinFrom", "kinPage"]);
      expect(Object.keys(opened.params.capture).sort()).toEqual(keys);
      expect(opened.params.kinFrom).toBe("pub");
      for (const marker of Object.values(OWN)) expect(everythingSent()).not.toContain(String(marker));
    });

  it("to the Editor carries exactly the draft's text, title and source URL", async () => {
    await sharePageAction("pub", "editor", "const x = 1;");
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.editor", view: "main", slot: "pane", params: { draft: { text: "const x = 1;", title: "Public post", sourceUrl: "https://public.example/post" } } });
    for (const marker of Object.values(OWN)) expect(everythingSent()).not.toContain(String(marker));
  });
});

describe("a public tab handed to Recipes", () => {
  it("carries exactly its address and title: nothing is read from the page, and none of the tab's own state goes", async () => {
    await sharePageAction("pub", "recipe", PRIVATE_TEXT);
    expect(openView.mock.calls).toEqual([[{ app: "dev.mini.recipes", view: "main", slot: "pane", params: { forThing: { kind: "page", url: "https://public.example/post", title: "Public post" } } }]]);
    expect(evalIn).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    for (const marker of [PRIVATE_TEXT, ...Object.values(OWN)]) expect(everythingSent()).not.toContain(String(marker));
  });
});

describe("a pack of pages", () => {
  it("leaves a private page out of the pack and out of the message that carries it, with only a label in the left-out list", () => {
    const candidates = [
      { url: "https://public.example/post", title: "Public post", private: false },
      { url: PRIVATE_URL, title: PRIVATE_TITLE, note: PRIVATE_TEXT, excerpt: PRIVATE_TEXT, private: true },
    ];
    const { packet, excluded } = buildPacket(candidates, { title: "Notes", revision: 1, excerpts: true });
    expect(packet.entries.map((e) => e.url)).toEqual(["https://public.example/post"]);
    expect(excluded.map((e) => e.reason)).toEqual(["private"]);
    const plan = packetShare(candidates, { projectId: "p1", projectName: "Project" }, { title: "Notes", revision: 1, excerpts: true });
    const wire = JSON.stringify(plan) + plan?.message("https://portal.example/s/1");
    for (const marker of [PRIVATE_URL, "PRIVATE-URL-MARKER", PRIVATE_TITLE, PRIVATE_TEXT]) expect(wire).not.toContain(marker);
  });
});
