// @vitest-environment happy-dom
// The person's own words from Voice in the message box's dictation (ui/dictationWords.ts, Shades.tsx useDictation, DictationFixed.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { DictationFixed } from "../src/ui/DictationFixed";
import { DictationWords } from "../src/ui/dictationWords";
import * as engine from "@mini/sdk/dictation";
import { useDictation } from "../src/ui/Shades";
import type { RecognitionCtor } from "../src/ui/shadesModel";

const SHARED = { v: 1, fixes: [{ from: "Pria", to: "Priya" }], team: [], terms: ["GitHub"], snippets: [{ say: "my home address", text: "12 Lake Road" }], style: "tidy" };
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)); };

function rig(answer: unknown = SHARED, up = true) {
  const on: Record<string, (v: unknown) => void> = {}, call = vi.fn(async () => answer), openView = vi.fn();
  const status = { state: up ? "up" : "absent" };
  const consume = vi.fn(() => ({ status, on: (n: string, f: (v: unknown) => void) => { on[n] = f; return () => {}; }, call, close() {} }));
  const words = new DictationWords({ link: { consume }, ui: { openView } } as never, async () => engine);
  return { words, on, call, consume, openView, status };
}
class Rec {
  static last: Rec;
  lang = "en-US"; continuous = false; interimResults = false;
  onresult: ((e: unknown) => void) | null = null; onend: (() => void) | null = null; onerror: ((e: unknown) => void) | null = null;
  constructor() { Rec.last = this; }
  start() {} stop() { this.onend?.(); } abort() { this.onend?.(); }
  hear(text: string, isFinal: boolean) { this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] }); }
}
let root: HTMLDivElement | null = null;
afterEach(() => { if (root) { render(null, root); root.remove(); root = null; } });

async function box(words: DictationWords | undefined) {
  let text = "", d!: ReturnType<typeof useDictation>;
  root = document.createElement("div"); document.body.append(root);
  function Box() { d = useDictation((t) => { text = t; draw(); }, Rec as unknown as RecognitionCtor, undefined, words); return <DictationFixed fixed={d.fixed} text={text} words={words} onUndo={() => { text = d.fixed?.plain ?? ""; draw(); }} />; }
  const draw = () => root && render(<Box />, root);
  await act(async () => { draw(); });
  await act(async () => { d.begin(""); await flush(); });
  return { get text() { return text; }, set: (t: string) => act(async () => { text = t; draw(); }), hear: (t: string, f: boolean) => act(async () => { Rec.last.hear(t, f); }), end: () => act(async () => { Rec.last.onend?.(); }) };
}

it("spells names while listening, writes snippets, and gives the exact words back", async () => {
  const r = rig(), b = await box(r.words);
  await b.hear("ask pria to send it to my home address", false);
  expect(b.text).toContain("Priya"); expect(b.text).toContain("my home address"); // a guess never writes a snippet
  await b.hear("ask pria to send it to my home address", true);
  await b.end();
  expect(b.text).toMatch(/^Ask Priya to send it to 12 Lake Road\.?$/);
  expect(root?.textContent).toMatch(/Your dictation changed .*1 word.*snippet/);
  const undo = [...document.querySelectorAll("button")].find((x) => x.textContent === "Undo");
  await act(async () => { undo?.click(); });
  expect(b.text.toLowerCase()).toContain("pria to send it to my home address");
  expect(root?.textContent).toBe("");
});

it("takes the line away once the person edits the box, and opens Voice's page", async () => {
  const r = rig(), b = await box(r.words);
  await b.hear("ask pria", true); await b.end();
  [...document.querySelectorAll("button")].find((x) => x.textContent === "Words and snippets")?.click();
  expect(r.openView).toHaveBeenCalledWith({ app: "dev.mini.voice", view: "main", params: { page: "words" } });
  await b.set("something else"); expect(root?.textContent).toBe("");
});

it("leaves dictation as it was without Voice, with a damaged answer, and without a link", async () => {
  for (const words of [rig(SHARED, false).words, rig({ v: 9 }).words, undefined]) {
    const b = await box(words);
    await b.hear("ask pria", true); await b.end();
    expect(b.text.toLowerCase()).toContain("ask pria"); expect(root?.textContent).toBe("");
    root && render(null, root); root?.remove();
  }
});

it("asks for the words only once somebody dictates, and again when Voice says they changed", async () => {
  const r = rig(); expect(r.consume).not.toHaveBeenCalled();
  r.words.ready(); await flush(); expect(r.call).toHaveBeenCalledTimes(1);
  r.on.state?.({ v: 1, n: 2 }); await flush(); expect(r.call).toHaveBeenCalledTimes(2);
  r.on.status?.({ state: "absent" }); expect(r.words.live("ask pria", "")).toEqual({ settled: "ask pria", guess: "" });
});
