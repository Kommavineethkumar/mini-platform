// @vitest-environment happy-dom
// A name Voice gets wrong is corrected once: after Fix and send again it offers to remember it, and from then on the words are right
// before they are sent. Nothing is kept without a yes, and nothing at all where it is not known whose it would be.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { setOverlayHold, setOverlayReady } from "@mini/kit";
import { emptyVoiceSession } from "@mini/sdk/voice-session";
import { VoiceController, type Platform } from "../src/controller";
import { speechProviders } from "../src/core/providers";
import { DEFAULTS } from "../src/core/settings";
import { applyFixes, FIXES_KEY, FIXES_MAX, fixFrom, readFixes, withFix, type WordFix } from "../src/core/wordFixes";
import { createHost } from "../src/platform/host";
import { HistoryList } from "../src/ui/LiveBits";
import { useWordFixes } from "../src/ui/useWordFixes";
import { WordFixSettings } from "../src/ui/WordFixList";

const sdk = vi.hoisted(() => ({ context: { workspace: "local:mine" }, kv: new Map<string, unknown>(), broken: false }));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; }, on: () => () => {},
  kv: { get: async (k: string) => sdk.kv.get(k), set: async (k: string, v: unknown) => { if (sdk.broken) throw new Error("full"); sdk.kv.set(k, v); }, delete: async (k: string) => { if (sdk.broken) throw new Error("full"); sdk.kv.delete(k); } },
} }));

const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };
const flush = async (n = 80) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const fix = (from: string, to: string): WordFix => ({ from, to });

describe("making the corrections", () => {
  it("changes whole words, however they were capitalised, and leaves the rest alone", () => {
    const list = [fix("pria", "Priya"), fix("mini max", "MiniMax")];
    expect(applyFixes("Email Pria, then pria's team. Priapus stays.", list)).toBe("Email Priya, then Priya's team. Priapus stays.");
    expect(applyFixes("the Mini  Max plan", list)).toBe("the MiniMax plan");
    expect(applyFixes("Zoë and Zo", [fix("Zo", "Jo")])).toBe("Zoë and Jo");
    expect(applyFixes("Email Pria", [])).toBe("Email Pria");
  });
  it("makes each once, the longest first, and takes what was written as plain words", () => {
    expect(applyFixes("a b", [fix("a", "b"), fix("b", "c")])).toBe("b c");
    expect(applyFixes("new york times", [fix("new york", "York"), fix("new york times", "NYT")])).toBe("NYT");
    expect(applyFixes("cost (usd) $& 1", [fix("(usd)", "$&")])).toBe("cost $& $& 1");
  });
  it("finds a name in a language written without spaces", () => { expect(applyFixes("田中産に送って", [fix("田中産", "田中さん")])).toBe("田中さんに送って"); });
});

describe("what a correction says", () => {
  it("is the one word or name that changed", () => {
    expect(fixFrom("Email Pria about it.", "Email Priya about it.")).toEqual(fix("Pria", "Priya"));
    expect(fixFrom("Call Mini Max, please", "Call MiniMax, please")).toEqual(fix("Mini Max", "MiniMax"));
  });
  it("is nothing when the person said something else, or changed a number, capitals or a comma", () => {
    // A vowel sign at the end of a word is part of it.
    expect(fixFrom("कल प्रीय को फ़ोन करो", "कल प्रिया को फ़ोन करो")).toEqual(fix("प्रीय", "प्रिया"));
    expect(fixFrom("कल राम आएगा", "कल रामी, आएगा")).toEqual(fix("राम", "रामी"));
    for (const [a, b] of [["Email Pria", "Book a table for two people tonight"], ["Email Pria", "Phone Priya"], ["At 3 today", "At 4 today"], ["call pria", "Call Pria."], ["Email Pria", "Email Pria"], ["Email Pria", "Email"], ["Pria and Sam and Bo", "Priya and Sam and Beau and them"]] as const) expect(fixFrom(a, b)).toBeNull();
  });
});

describe("the list", () => {
  it("holds each heard word once, follows a correction of a correction, and has an end", () => {
    const one = must(withFix([], fix(" Pria ", "Priya")));
    expect(one).toEqual([fix("Pria", "Priya")]);
    expect(withFix(one, fix("pria", "Preeya"))).toEqual([fix("pria", "Preeya")]);
    expect(withFix(one, fix("Priya", "Preeya"))).toEqual([fix("Priya", "Preeya"), fix("Pria", "Preeya")]);
    expect(withFix(one, fix("x", " "))).toBeNull();
    const full = Array.from({ length: FIXES_MAX }, (_, i) => fix(`w${i}`, `x${i}`));
    expect(withFix(full, fix("new", "one"))).toBeNull();
    expect(readFixes([null, { from: "a" }, fix("a", "b"), fix("A", "c"), "x"])).toEqual([fix("a", "b")]);
    expect(readFixes("nope")).toEqual([]);
  });
});

describe("before the words are sent", () => {
  async function hear(wordFixes?: () => Promise<WordFix[]>) {
    const sent: string[] = [];
    const ctl = new VoiceController({
      settings: () => ({ ...DEFAULTS, speakReplies: false }), now: () => 5_000, sleep: (ms: number) => new Promise((r) => setTimeout(r, Math.min(ms, 5))), after: () => () => {}, navigatorLanguage: () => "en-US",
      speechProviders: async () => speechProviders([{ provider: "oa", kind: "openai", id: "gpt-5" }] as never), webSpeech: null, canRecord: () => true,
      startRecording: async () => ({ stop: async () => ({ durationMs: 2_000, peak: 0.5 }), cancel() {} }), startMeter: async () => null, transcribe: async () => "Email Pria",
      listRuns: async () => (sent.length ? [{ id: "r1", status: "running" }] : []), handOff: (l: { params: { prompt: string } }) => { sent.push(l.params.prompt); }, notify: () => {}, tts: null, ...(wordFixes ? { wordFixes } : {}),
    } as unknown as Platform);
    await ctl.start("button"); await flush(); await ctl.stop();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    return sent[0];
  }
  it("they are right, and go out as heard when the list cannot be read or takes too long", async () => {
    expect(await hear(async () => [fix("Pria", "Priya")])).toBe("Email Priya");
    expect(await hear(async () => { throw new Error("busy"); })).toBe("Email Pria");
    expect(await hear(() => new Promise(() => {}))).toBe("Email Pria");
    expect(await hear()).toBe("Email Pria");
  });
  it("the list is not even read in a team's workspace while it is not known who is signed in", async () => {
    const get = vi.fn(async () => [fix("Pria", "Priya")]);
    const at = (workspace: string) => createHost({ kv: { get }, context: { workspace } } as unknown as Mini, () => DEFAULTS).platform;
    expect(await at("acct/ws_team").wordFixes?.()).toEqual([]);
    expect(get).not.toHaveBeenCalled();
    expect(await at("local:mine").wordFixes?.()).toEqual([fix("Pria", "Priya")]);
  });
});

describe("on screen", () => {
  let root: HTMLDivElement | null = null;
  const mount = async (node: preact.ComponentChild) => { const el = root ?? document.body.appendChild(document.createElement("div")); root = el; await act(async () => { render(node, el); await flush(); }); return el; };
  afterEach(async () => {
    const el = root; if (el) { await act(() => render(null, el)); el.remove(); root = null; }
    document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null);
    sdk.kv.clear(); sdk.broken = false; sdk.context = { workspace: "local:mine" };
  });
  const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === words);
  const press = async (b: HTMLElement | null | undefined) => { await act(async () => { must(b).click(); await flush(); }); };
  const type = async (box: HTMLInputElement | HTMLTextAreaElement | null, text: string) => { const b = must(box); await act(() => { b.value = text; b.dispatchEvent(new Event("input", { bubbles: true })); }); };

  const Recent = () => {
    const fixes = useWordFixes();
    return <HistoryList s={{ ...emptyVoiceSession(), history: [{ id: "h1", text: "Email Pria", at: 1, agent: "done", reply: "" }] }} call={vi.fn() as never} pill={() => null} onOpenAgent={vi.fn()} fix={{ who: "Mini", send: async () => ({ sent: true }) }} onKeepFix={fixes?.add} />;
  };
  const correct = async (to: string) => {
    const el = await mount(<Recent />);
    await press(el.querySelector<HTMLElement>("button[aria-haspopup]"));
    await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Fix and send again"));
    await type(el.querySelector("textarea"), to);
    await press(button("Send"));
    return el;
  };

  it("offers to remember a corrected name, and keeps it only on a yes", async () => {
    const el = await correct("Email Priya");
    expect(must(el.querySelector(".fix-offer p")).textContent).toBe("Always write “Priya” when Voice hears “Pria”?");
    expect(sdk.kv.has(FIXES_KEY)).toBe(false);
    sdk.broken = true;
    await press(button("Always do this"));
    expect(must(el.querySelector(".fix-offer [role=alert]")).textContent).toMatch(/could not be saved/);
    sdk.broken = false;
    await press(button("Always do this"));
    expect(sdk.kv.get(FIXES_KEY)).toEqual([fix("Pria", "Priya")]);
    expect(el.querySelector(".fix-offer")).toBeNull();
    expect(must(el.querySelector(".hist-status")).textContent).toMatch(/Priya.*Voice settings/);
    await vi.waitFor(() => expect(document.activeElement).toBe(el.querySelector(".hist-more button")));
  });
  it("goes away on Not now, and is not there after another kind of change or where nobody is known to be signed in", async () => {
    const el = await correct("Email Priya");
    await press(button("Not now"));
    expect([el.querySelector(".fix-offer"), sdk.kv.size]).toEqual([null, 0]);
    expect((await correct("Something else")).querySelector(".fix-offer")).toBeNull();
    await act(() => { render(null, el); });
    sdk.context = { workspace: "acct/ws_team" };
    expect((await correct("Email Priya")).querySelector(".fix-offer")).toBeNull();
  });

  const Settings = () => { const fixes = useWordFixes(); return fixes ? <WordFixSettings fixes={fixes} /> : null; };
  it("lists them in Settings, where one is added, and removed with a way back", async () => {
    const el = await mount(<Settings />);
    const box = (name: string) => el.querySelector<HTMLInputElement>(`[aria-label="${name}"]`);
    expect(el.querySelector("ul")).toBeNull();
    expect(button("Add")?.disabled).toBe(true);
    await type(box("When Voice hears"), "Pria"); await type(box("Write this instead"), "Priya");
    await press(button("Add"));
    expect(must(el.querySelector("li")).textContent).toBe("Pria becomes Priya");
    expect([box("When Voice hears")?.value, document.activeElement]).toEqual(["", box("When Voice hears")]);
    await press(el.querySelector<HTMLElement>('[aria-label="Remove “Pria”"]'));
    expect([el.querySelector("li"), sdk.kv.has(FIXES_KEY)]).toEqual([null, false]);
    await press(button("Undo"));
    expect(sdk.kv.get(FIXES_KEY)).toEqual([fix("Pria", "Priya")]);
    sdk.broken = true;
    await press(el.querySelector<HTMLElement>('[aria-label="Remove “Pria”"]'));
    expect(must(el.querySelector(".fix-said")).textContent).toMatch(/could not be saved/);
    expect(el.querySelector("li")).not.toBeNull();
  });
  it("is not in Settings in a team's workspace while it is not known who is signed in", async () => {
    sdk.context = { workspace: "acct/ws_team" };
    expect((await mount(<Settings />)).textContent).toBe("");
  });
});
