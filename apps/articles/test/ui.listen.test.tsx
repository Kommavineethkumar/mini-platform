// @vitest-environment happy-dom
// Reading aloud over a stand-in voice: the order, the bar, when it stops, and what it says when it cannot.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { fakeVoice, VOICES } from "../lab/voice";
import { all, button, host, key, must, press, row, settle, start, stop } from "./ui.setup";

let v = fakeVoice();
const voice = (o?: Parameters<typeof fakeVoice>[0]) => { v = fakeVoice(o); vi.stubGlobal("speechSynthesis", v.engine); vi.stubGlobal("SpeechSynthesisUtterance", v.Utterance); Object.assign(window, { speechSynthesis: v.engine }); };
beforeEach(() => voice());
afterEach(() => { stop(); vi.unstubAllGlobals(); Reflect.deleteProperty(window, "speechSynthesis"); vi.useRealTimers(); });

const said = () => v.engine.said.map((s) => s.text);
const last = () => said().at(-1) ?? "";
const done = async () => { await act(async () => { v.engine.finish(); }); await settle(); };
const where = () => document.querySelector(".listen-where")?.textContent;
const listen = async (id = "post:smallrepairs:chair") => { await press(row(id)); await settle(20); await key("l", must(document.querySelector(".pane .scroll"))); };

it("reads the title and then each paragraph, and of a picture only its caption", async () => {
  await start(); await listen("post:tidepoolnotes:limpet");
  expect(where()).toBe("Paragraph 1 of 18");
  for (let i = 0; i < 80 && document.querySelector(".listen"); i++) await done();
  const text = said().join(" ");
  expect(said()[0]).toBe("The limpet that goes home");
  expect(text).toMatch(/A limpet looks like .* Picture: The rock at low water.* Where they go A limpet grazes\. .* a pencil, because ink runs a tide table, read twice once for the time once for how high I check on Silver/);
  expect(text).not.toMatch(/21:10|Farthest|https?:|A low sun over dark rocks/); // the table, an address, the picture's own description
  expect(document.querySelector(".listen")).toBeNull();
  expect(document.querySelector('[role="status"].sr-only')?.textContent).toBe("That was the whole article");
  expect(v.engine.said.every((s) => s.voice?.name === "Ada")).toBe(true);
});
it("does not read code, and leaves the article's own nodes alone", async () => {
  await start(); await press(row("post:slowcompiler:second"));
  const before = must(document.querySelector(".art")).outerHTML;
  await key("l");
  for (let i = 0; i < 80 && document.querySelector(".listen"); i++) { expect(must(document.querySelector(".art")).outerHTML).toBe(before); await done(); }
  expect(said().join(" ")).not.toContain("drop_cac");
  expect(said().length).toBeGreaterThan(4);
});
it("pauses and goes on from the sentence, skips both ways and stops", async () => {
  await start(); await listen();
  await done();
  const sentence = last();
  await press("Pause");
  expect(v.engine.speaking).toBe(false);
  await press("Play");
  expect(last()).toBe(sentence);
  await press("Next paragraph");
  expect(where()).toBe("Paragraph 3 of 11");
  await press("Previous paragraph"); await press("Previous paragraph");
  expect(last()).toBe("A wobbly chair is telling you something");
  expect(button("Previous paragraph").hasAttribute("disabled")).toBe(true);
  await key("l"); // pauses
  const before = said().length;
  await press("Next paragraph");
  expect([where(), said().length]).toEqual(["Paragraph 2 of 11", before]); // paused, it only moves
  await press("Stop reading aloud");
  expect([document.querySelector(".listen"), v.engine.speaking]).toEqual([null, false]);
});
it("takes another speed at once, and keeps it", async () => {
  await start(); await listen();
  await press("Speed, 1×"); await press(must(all('[role="menuitem"]').find((m) => m.textContent === "1.5×")));
  expect(v.engine.said.at(-1)).toMatchObject({ rate: 1.5, text: "A wobbly chair is telling you something" });
  await press("Stop reading aloud"); await key("l");
  expect(v.engine.said.at(-1)?.rate).toBe(1.5);
  expect(await (host.now.mini.kv as { get: (k: string) => Promise<unknown> }).get("view:speed")).toBe(1.5);
});
it("stops when the article is left or another one opens, and pauses when Articles is not on screen", async () => {
  await start(); await listen();
  await act(async () => { host.now.emit("visibility", false); }); await settle();
  expect([v.engine.speaking, !!button("Play")]).toEqual([false, true]);
  await press("Play");
  await press(must(document.querySelector<HTMLElement>(".next-go")));
  expect([v.engine.speaking, document.querySelector(".listen")]).toEqual([false, null]);
  await key("l");
  expect(v.engine.speaking).toBe(true);
  await press("Back");
  expect(v.engine.speaking).toBe(false);
  const n = said().length;
  await act(async () => { v.engine.finish(); }); await settle();
  expect(said()).toHaveLength(n);
});
it("reads Tamil with a Tamil voice, and says when the device has none or only one that sends the words away", async () => {
  await start(); await listen("post:mazhai:kudai");
  expect(v.engine.said[0]?.voice?.name).toBe("Mala");
  stop();
  voice({ voices: VOICES.map((x) => (x.lang === "ta-IN" ? { ...x, localService: false } : x)) });
  await start(); await listen("post:mazhai:kudai");
  expect(document.body.textContent).toContain("This device has no voice for Tamil. You can add one in the device's own settings, where its voices are.");
  expect([said(), document.querySelector(".listen")]).toEqual([[], null]);
});
it("does not offer it where nothing can speak, and the key says so", async () => {
  vi.stubGlobal("speechSynthesis", undefined); Object.assign(window, { speechSynthesis: undefined });
  await start(); await listen();
  expect(document.body.textContent).toContain("This device has no voice that reads aloud.");
  await press("More for this article");
  expect(all('[role="menuitem"]').some((m) => m.textContent?.startsWith("Read aloud"))).toBe(false);
});
it("is in the menu, and stops at a voice that fails, with a way to go on", async () => {
  await start(); await press(row("post:smallrepairs:chair"));
  await press("More for this article"); await press(must(all('[role="menuitem"]').find((m) => m.textContent?.startsWith("Read aloud"))));
  await act(async () => { v.engine.fail(); }); await settle();
  expect(where()).toBe("The voice did not speak. Press Play to try again.");
  await press("Play");
  expect([where(), v.engine.speaking]).toEqual(["Paragraph 1 of 11", true]);
});
it("goes on when an engine never says that it is done", async () => {
  await start(); await listen();
  Object.defineProperty(v.engine, "speaking", { get: () => false });
  await settle(5300);
  expect(where()).toBe("Paragraph 2 of 11");
}, 12_000);
it("H keeps the paragraph being read", async () => {
  await start(); await listen(); await press("Next paragraph"); await key("h", must(document.querySelector(".pane .scroll")));
  expect(host.now.calls.find(([a]) => a === "articles.highlight.add.v1")?.[1]).toMatchObject({ highlight: { text: expect.stringMatching(/^Everyone reaches for the glue\./) } });
});
