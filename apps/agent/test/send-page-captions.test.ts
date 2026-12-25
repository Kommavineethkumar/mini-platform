// @vitest-environment happy-dom
// "Sum up this video": the starter for a video tab reads that tab's captions (browser.page.transcript.v1) instead of the page, and
// sends them as the message's own attachment. A video with no captions, or whose captions cannot be read, sends nothing and says so
// on the line under the box. A Browser that does not have the action yet, or a tab that turns out not to hold a video, gets the
// ordinary page read and the ordinary request.
import { afterEach, describe, expect, it, vi } from "vitest";
import { PAGE_SUMMARY_PROMPT, VIDEO_SUMMARY_PROMPT } from "../src/ui/composerAdd";
import { Controller } from "../src/ui/controller";

type Invoke = (action: string, input: unknown) => Promise<unknown>;
const action = (id: string) => ({ id, sideEffect: "none" });
const READ = action("browser.read.v1");
const TRANSCRIPT = action("browser.page.transcript.v1");
const ok = (output: unknown) => ({ status: "ok", output, invocation: "i" });
const denied = (code: string) => ({ status: "denied", error: { code, message: "no" }, invocation: "i" });
const captions = (extra: Record<string, unknown> = {}) => ok({ tabId: "t1", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", title: "Morning news", available: true, videoId: "dQw4w9WgXcQ", language: "en", auto: false, languages: ["en"], durationSeconds: 95, text: "[0:00] Hello\n[0:31] Second", truncated: false, coveredSeconds: 61, injection: { flagged: false, reasons: [] }, untrusted: { source: "youtube.com", notice: "n", fields: ["title", "text"] }, ...extra });
const none = (reason: string) => ok({ tabId: "t1", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", title: "Morning news", available: false, reason, hint: "fixed words", injection: { flagged: false, reasons: [] }, untrusted: { source: "youtube.com", notice: "n", fields: ["title", "text"] } });
const pageRead = ok({ tabId: "t1", title: "Morning news", text: "Body of the page" });

const controllers: Controller[] = [];
afterEach(async () => { for (const c of controllers.splice(0)) await c.dispose(); });

function start(invoke: Invoke, actions = [READ, TRANSCRIPT]) {
  const kv = new Map<string, unknown>();
  const inv = vi.fn(invoke);
  const mini = {
    context: { workspace: "w" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView: vi.fn() },
    invoke: inv,
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
  c.set({ actions: actions as never });
  controllers.push(c);
  const send = vi.spyOn(c, "send").mockResolvedValue(true);
  return { c, inv, send };
}

const tab = { id: "t1", title: "Morning news" };
const asked = { read: "captions" as const, text: VIDEO_SUMMARY_PROMPT };
type Sent = { attachments: { kind: string; label: string; text: string; refId?: string }[] };
const chipOf = (send: { mock: { calls: unknown[][] } }) => ((send.mock.calls[0] ?? [])[1] as Sent).attachments[0];

describe("Controller.sendPage reading captions", () => {
  it("reads the captions of exactly that tab and sends them as the message's own attachment", async () => {
    const { c, inv, send } = start(async () => captions());
    expect(await c.sendPage(tab, asked)).toBe(true);
    expect(inv.mock.calls).toEqual([["browser.page.transcript.v1", { tabId: "t1" }]]);
    expect(send.mock.calls[0]?.[0]).toBe("Summarise this video from its captions");
    const chip = chipOf(send);
    expect(chip).toMatchObject({ kind: "page", label: "Morning news", refId: "t1" });
    expect(chip.text).toContain("[0:00] Hello\n[0:31] Second");
    expect(chip.text).not.toContain("machine");
    expect(c.state.error).toBeUndefined();
    expect(c.state.attaching).toBeUndefined();
  });

  it("says when the words were written by a machine, and how far a cut text reaches", async () => {
    const { c, send } = start(async () => captions({ auto: true, truncated: true, coveredSeconds: 5400 }));
    await c.sendPage(tab, asked);
    const text = chipOf(send).text;
    expect(text).toContain("machine");
    expect(text).toContain("90 minutes");
    expect(text).toContain("[0:00] Hello");
  });

  it.each([
    ["no_captions", "Could not read “Morning news”: it has no captions."],
    ["unavailable", "Could not read “Morning news”: its captions could not be read right now."],
    ["loading", "Could not read “Morning news”: the page is still loading."],
  ])("sends nothing for %s and says why on the line under the box", async (reason, words) => {
    const { c, send, inv } = start(async () => none(reason));
    expect(await c.sendPage(tab, asked)).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    expect(inv).toHaveBeenCalledTimes(1);
    expect(c.state.error).toBe(words);
    expect(c.state.attaching).toBeUndefined();
  });

  it("reads the page the ordinary way when the tab turns out to hold no video", async () => {
    const { c, inv, send } = start(async (a) => (a === "browser.page.transcript.v1" ? none("not_a_video") : pageRead));
    expect(await c.sendPage(tab, asked)).toBe(true);
    expect(inv.mock.calls.map((x) => x[0])).toEqual(["browser.page.transcript.v1", "browser.read.v1"]);
    expect(send.mock.calls[0]?.[0]).toBe(PAGE_SUMMARY_PROMPT);
    expect(chipOf(send).text).toBe("Body of the page");
  });

  it("keeps a team prefix on the request when it falls back to the page", async () => {
    const { c, send } = start(async (a) => (a === "browser.page.transcript.v1" ? none("not_a_video") : pageRead));
    await c.sendPage(tab, { read: "captions", text: `team: ${VIDEO_SUMMARY_PROMPT}` });
    expect(send.mock.calls[0]?.[0]).toBe(`team: ${PAGE_SUMMARY_PROMPT}`);
  });

  it("uses the ordinary page read and request when the Browser has no captions action yet", async () => {
    const { c, inv, send } = start(async () => pageRead, [READ]);
    expect(await c.sendPage(tab, asked)).toBe(true);
    expect(inv.mock.calls).toEqual([["browser.read.v1", { tabId: "t1" }]]);
    expect(send.mock.calls[0]?.[0]).toBe(PAGE_SUMMARY_PROMPT);
  });

  it.each([
    ["not_found", "Could not read “Morning news”: it was closed."],
    ["request_denied", "Could not read “Morning news”: it was not shared."],
  ])("names the tab when the Browser refuses (%s), as a page read does", async (code, words) => {
    const { c, send } = start(async () => denied(code));
    expect(await c.sendPage(tab, asked)).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    expect(c.state.error).toBe(words);
  });

  it("refuses captions that came from another tab", async () => {
    const { c, send } = start(async () => captions({ tabId: "other" }));
    expect(await c.sendPage(tab, asked)).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    expect(c.state.error).toBe("Could not read “Morning news”: it could not be read.");
  });

  it("is the same call as before for a page starter with no `read`", async () => {
    const { c, inv } = start(async () => pageRead);
    await c.sendPage(tab);
    expect(inv.mock.calls).toEqual([["browser.read.v1", { tabId: "t1" }]]);
  });
});
