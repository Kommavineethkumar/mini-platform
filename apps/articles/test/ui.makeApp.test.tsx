// @vitest-environment happy-dom
// "Make an app from this…" in an open article's More menu (Labs): what Builder is handed, when the row shows, and the way back.
import { makeAppSwitch } from "@mini/kit";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { withHighlights } from "../lab/marked";
import { fakeVoice } from "../lab/voice";
import { makeAppFrom } from "../src/ui/makeAppFrom";
import { placeOf } from "../src/ui/params";
import { all, host, must, press, row, start, stop } from "./ui.setup";

const LABEL = "Make an app from this…";
const items = () => all('[role^="menuitem"]');
const item = (name: string) => items().find((m) => m.textContent?.startsWith(name));
const more = () => press("More for this article");
const sent = () => host.now.shared as { intent: string; data: Record<string, unknown> & { back: { params: unknown } } }[];
beforeEach(() => { makeAppSwitch.set(true); });
afterEach(() => { stop(); makeAppSwitch.set(false); vi.unstubAllGlobals(); });

it("sends the title and the words, and leaves out an article with none", () => {
  const p = (text: string) => ({ t: "p" as const, spans: [{ text }] });
  expect(makeAppFrom({ kind: "post", siteId: "s", id: "a", find: "words looked for" }, "Tides", [p("One."), { t: "img", src: "https://x.example/a.png", alt: "x" }, p("Two.")]))
    .toEqual({ kind: "page", title: "Tides", text: "One.\n\nTwo.", back: { view: "main", params: { site: "s", post: "a" } } });
  expect(makeAppFrom({ kind: "page", id: "b" }, "Tides", [])).toBeNull();
});

it("hands Builder the open post, with a way back that opens it again", async () => {
  await start();
  await press(row("post:tidepoolnotes:limpet"));
  await more();
  await press(must(item(LABEL)));
  expect(sent()).toHaveLength(1);
  expect(sent()[0]).toMatchObject({ intent: "make.app", data: { kind: "page", title: "The limpet that goes home", text: expect.stringMatching(/^A limpet looks like/) } });
  const params = must(sent()[0]).data.back.params;
  expect(placeOf(params)).toEqual({ tab: "new", reading: { kind: "post", siteId: "tidepoolnotes", id: "limpet" } });
  stop();
  await start({ params });
  expect(document.querySelector(".pane h1")?.textContent).toBe("The limpet that goes home");
});

it("hands over a saved page by its own way back", async () => {
  await start({ params: { page: "bread" } });
  await more();
  await press(must(item(LABEL)));
  expect(placeOf(sent()[0]?.data.back.params)).toEqual({ tab: "saved", reading: { kind: "page", id: "bread" } });
});

it("keeps a full menu to ten rows, and shows the rest in place", async () => {
  const voice = fakeVoice();
  vi.stubGlobal("speechSynthesis", voice.engine); vi.stubGlobal("SpeechSynthesisUtterance", voice.Utterance);
  await start({ width: 340, change: (s) => {
    withHighlights(s);
    const post = must(s.posts.find((p) => p.id === "limpet")), page = must(s.saved[0]);
    s.saved.push({ ...page, id: "kept", url: post.url, title: post.title });
    s.savedBlocks.kept = [{ t: "p", spans: [{ text: "A limpet looks like nothing." }] }];
    post.savedId = "kept";
  } });
  await press(row("post:tidepoolnotes:limpet"));
  await more();
  expect(items().length).toBeLessThanOrEqual(10);
  for (const name of ["Open page", "Read aloud", "Highlights", "More…"]) expect(item(name), name).toBeTruthy();
  expect(item(LABEL)).toBeUndefined();
  await press(must(item("More…")));
  expect(document.activeElement?.textContent).toContain("Back to the start");
  await press(must(item(LABEL)));
  expect(sent()[0]?.data.back.params).toEqual({ site: "tidepoolnotes", post: "limpet" });
});

it("is not there while the switch is off", async () => {
  makeAppSwitch.set(false);
  await start({ params: { page: "bread" } });
  await more();
  expect(item("Copy link")).toBeTruthy();
  expect(item(LABEL)).toBeUndefined();
  expect(item("More…")).toBeUndefined();
});

it("says so when it could not be sent", async () => {
  await start({ host: (f) => { (f.mini.intents as { send: unknown }).send = async () => { throw new Error("no"); }; } });
  await press(row("post:tidepoolnotes:limpet"));
  await more();
  await press(must(item(LABEL)));
  expect(document.body.textContent).toContain("Could not make an app from this article.");
});
