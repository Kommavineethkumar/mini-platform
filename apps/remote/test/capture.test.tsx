// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { RemoteCommandResult } from "../src/protocol";
import type { SayDigest, SayWire } from "../src/sayland";
import { Capture } from "../src/ui/Capture";
import { queueKey, readQueue, useSayLand } from "../src/ui/sayLandQueue";
import { readResults, speechKind, type ResultListLike } from "../src/ui/speech";

const NOW = new Date(2026, 11, 9, 10, 0);
const digest = (patch: Partial<SayDigest> = {}): SayDigest => ({
  v: 1,
  rooms: [
    { id: "rm_plan0001", name: "Weekly plan", words: ["contrast"] },
    { id: "rm_ferry001", name: "Ferry research", words: ["fare"] },
    { id: "rm_trip0001", name: "Ferry booking", words: ["fare"] },
  ],
  current: "rm_plan0001",
  results: [],
  ...patch,
});

let root: HTMLElement;
let sent: SayWire[];
let say: ReturnType<typeof vi.fn>;
let reply: RemoteCommandResult;
/** When set, a capture is not answered until it is let go: the Mac is slow. */
let hold: Promise<void> | null = null;
const send = async (p: SayWire) => { sent.push(p); if (hold && p.kind === "capture") await hold; return reply; };

function Harness({ d, online, speech = {} }: { d: SayDigest | null; online: boolean; speech?: unknown }) {
  const land = useSayLand({ sessionId: "rs_test", digest: d, online, send, say, now: () => NOW.getTime() });
  return <Capture land={land} say={say} now={() => NOW} speech={speech} />;
}

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function show(props: Parameters<typeof Harness>[0]) { await act(async () => { render(<Harness {...props} />, root); }); await flush(); }
const q = <T extends Element = HTMLElement>(sel: string) => root.querySelector(sel) as T | null;
const buttons = () => [...root.querySelectorAll("button")];
const button = (text: string) => buttons().find((b) => b.textContent?.trim() === text) ?? null;
async function type(text: string) {
  const ta = q<HTMLTextAreaElement>("textarea");
  if (!ta) throw new Error("no textarea");
  await act(async () => { ta.value = text; ta.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function press(b: Element | null) { if (!b) throw new Error("no button"); await act(async () => { (b as HTMLElement).click(); }); await flush(); }

beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  sent = [];
  say = vi.fn();
  reply = { ok: true, status: "ok" };
  localStorage.clear();
  hold = null;
});
afterEach(() => { render(null, root); root.remove(); });

describe("Capture on the phone", () => {
  it("types when the phone cannot recognise speech itself, and says so", async () => {
    await show({ d: digest(), online: true });
    expect(q("#sl-hint")?.textContent).toBe("Your keyboard's mic works too.");
    expect(q("textarea")?.getAttribute("aria-describedby")).toBe("sl-hint");
    expect(button("Speak")).toBeNull();
    // Online is the calm state: no status line at all.
    expect(q('.sl [role="status"]')).toBeNull();
  });

  it("an amber Where chip keeps Send asleep until the person chooses; then it lands as an Agent draft", async () => {
    await show({ d: digest(), online: true });
    await type("Compare the two ferry fares");
    const where = q(".sl-chip.unsure");
    expect(where?.textContent).toBe("Where: choose");
    expect(q<HTMLButtonElement>(".sl-send")?.disabled).toBe(true);
    expect(q(".sl-why")?.textContent).toBe("Not sure about where. Choose to go on.");
    // The choices for the open chip are already showing.
    await press(button("Ferry research"));
    expect(q(".sl-chip.unsure")).toBeNull();
    expect(q(".sl-why")?.textContent).toBe("Will land in Ferry research › the Agent, as a draft it will not send, because you chose it.");
    expect(q<HTMLButtonElement>(".sl-send")?.disabled).toBe(false);
    await press(q(".sl-send"));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ sayland: 1, kind: "capture", line: "Compare the two ferry fares", room: "rm_ferry001", roomName: "Ferry research", to: "agent" });
    expect(q(".sl-item")?.textContent).toContain("Sent to your computer.");
    expect(q<HTMLTextAreaElement>("textarea")?.value).toBe("");
    const id = sent[0]?.id ?? "";
    await show({ d: digest({ results: [{ id, state: "landed", roomName: "Ferry research", to: "agent" }] }), online: true });
    expect(q(".sl-item")?.textContent).toContain("In the Agent in Ferry research, as a draft. Nothing was sent.");
    // Undo asks the Mac to take it back.
    await press(button("Undo"));
    expect(sent[1]).toEqual({ sayland: 1, kind: "undo", id });
  });

  it("Undo while the capture is still on its way stays undone, and your computer is told to take it back", async () => {
    let letGo: () => void = () => {};
    hold = new Promise<void>((r) => { letGo = r; });
    await show({ d: digest(), online: true });
    await type("Weekly plan: review the Dusk contrast on Friday");
    await press(q(".sl-send"));
    expect(sent).toHaveLength(1);
    const id = sent[0]?.id ?? "";
    expect(readQueue("rs_test").map((x) => x.state)).toEqual(["waiting"]);
    await press(button("Undo"));
    expect(readQueue("rs_test").map((x) => x.state)).toEqual(["undone"]);
    letGo();
    await flush();
    await flush();
    // The Mac's late "ok" does not bring it back as sent.
    expect(readQueue("rs_test").map((x) => x.state)).toEqual(["undone"]);
    expect(sent[1]).toEqual({ sayland: 1, kind: "undo", id });
  });

  it("one the computer took, though its answer never came, is taken back there too, once", async () => {
    reply = { ok: false, error: { code: "timeout", message: "The connection broke off before your computer answered." } };
    await show({ d: digest(), online: true });
    await type("Weekly plan: call the venue");
    await press(q(".sl-send"));
    const id = sent[0]?.id ?? "";
    await press(button("Undo"));
    expect(q(".sl-item")?.textContent).toContain("Taken back.");
    reply = { ok: true, status: "ok" };
    const landed = { id, state: "landed" as const, roomName: "Weekly plan", to: "notes" as const };
    await show({ d: digest({ results: [landed] }), online: false });
    expect(sent).toHaveLength(1);
    await show({ d: digest({ results: [landed] }), online: true });
    await show({ d: digest({ results: [landed] }), online: true });
    expect(sent.slice(1)).toEqual([{ sayland: 1, kind: "undo", id }]);
    expect(q(".sl-item")?.textContent).toContain("Taken back.");
    // The computer could not: the phone does not go on saying that it is taken back.
    await show({ d: digest({ results: [{ ...landed, reason: "Could not take it back: open Weekly plan on your computer first." }] }), online: true });
    expect(q(".sl-item")?.textContent).toContain("Landed in Weekly plan › Notes. Could not take it back: open Weekly plan on your computer first.");
    expect(sent).toHaveLength(2);
  });

  it("a phone with no room left does not say that a capture is saved, and sends it all the same", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new DOMException("full", "QuotaExceededError"); } });
    try {
      await show({ d: digest(), online: false });
      await type("Weekly plan: call the venue");
      await press(q(".sl-send"));
      expect(say).toHaveBeenCalledWith("Waiting on this page. It lands in Weekly plan when your computer is reachable.", "info");
      expect(q(".sl-item")?.textContent).toContain("This phone has no room to save it, so keep this page open.");
      await show({ d: digest(), online: true });
      expect(sent).toHaveLength(1);
    } finally { vi.unstubAllGlobals(); }
  });

  it("offline, a capture waits on the phone and says so, and goes once the link is back", async () => {
    await show({ d: digest(), online: false });
    expect(q('.sl [role="status"]')?.textContent).toBe("Offline: captures wait here");
    await type("Weekly plan: review the Dusk contrast on Friday");
    expect(q(".sl-why")?.textContent).toBe("Will land in Weekly plan › Notes, because you said “weekly plan”.");
    await press(q(".sl-send"));
    expect(sent).toHaveLength(0);
    expect(q(".sl-item")?.textContent).toContain("Saved on this phone. It lands in Weekly plan when your computer is reachable.");
    expect(say).toHaveBeenCalledWith("Saved on this phone. It lands in Weekly plan when your computer is reachable.", "info");
    expect(readQueue("rs_test").map((x) => x.state)).toEqual(["waiting"]);
    await show({ d: digest(), online: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: "capture", line: "Review the Dusk contrast on Friday (Fri, Dec 11)", room: "rm_plan0001", to: "notes" });
    expect(readQueue("rs_test").map((x) => x.state)).toEqual(["sent"]);
  });

  it("with the lab off on your computer nothing is sent, and the tab says how to turn it on", async () => {
    await show({ d: null, online: true });
    expect(q(".sl-note")?.textContent).toContain("Settings › Advanced › Labs");
    await type("buy milk");
    expect(q(".sl-chip.unsure")).toBeNull(); // no Rooms known: it lands in what is open
    await press(q(".sl-send"));
    expect(sent).toHaveLength(0);
    expect(readQueue("rs_test")[0]?.state).toBe("waiting");
  });

  it("a waiting capture taken back never leaves the phone; a refused send keeps it waiting with why", async () => {
    reply = { ok: false, error: { code: "forbidden", message: "This phone may only control selected apps." } };
    await show({ d: digest(), online: true });
    await type("Weekly plan: call the venue");
    await press(q(".sl-send"));
    expect(sent).toHaveLength(1);
    expect(q(".sl-item")?.textContent).toContain("This phone may only control selected apps.");
    await press(button("Undo"));
    expect(q(".sl-item")?.textContent).toContain("Taken back.");
    expect(sent).toHaveLength(1);
    await press(button("Clear"));
    expect(q(".sl-item")).toBeNull();
    expect(JSON.parse(localStorage.getItem(queueKey("rs_test")) ?? "[]")).toEqual([]);
  });
});

describe("speech on the phone", () => {
  class FakeRec {
    static instances: FakeRec[] = [];
    static available = vi.fn(async () => "available");
    lang = ""; continuous = true; interimResults = false; maxAlternatives = 1;
    // As in a browser, an accessor on the prototype (so `"processLocally" in prototype` holds).
    private local = false;
    get processLocally() { return this.local; }
    set processLocally(v: boolean) { this.local = v; }
    onresult: ((e: { results: ResultListLike }) => void) | null = null;
    onerror: ((e: { error?: string }) => void) | null = null;
    onend: (() => void) | null = null;
    start() { FakeRec.instances.push(this); }
    stop() { this.onend?.(); }
    abort() {}
  }
  beforeEach(() => { FakeRec.instances = []; FakeRec.available.mockResolvedValue("available"); });

  it("is used only when the browser says it recognises on this phone", async () => {
    expect(await speechKind({}, "en-US")).toBe("typing");
    expect(await speechKind({ SpeechRecognition: class { start() {} } }, "en-US")).toBe("typing");
    expect(await speechKind({ webkitSpeechRecognition: FakeRec }, "en-US")).toBe("device");
    expect(FakeRec.available).toHaveBeenCalledWith({ langs: ["en-US"], processLocally: true });
    FakeRec.available.mockResolvedValue("downloadable");
    expect(await speechKind({ SpeechRecognition: FakeRec }, "en-US")).toBe("typing");
  });

  it("reads results; an unsure final result offers its other transcripts", () => {
    const list = (final: boolean, alts: [string, number][]) => ({ length: 2, 0: { length: 1, isFinal: true, 0: { transcript: "add to the", confidence: 0.9 } }, 1: { length: alts.length, isFinal: final, ...Object.fromEntries(alts.map(([t, c], i) => [i, { transcript: t, confidence: c }])) } }) as unknown as ResultListLike;
    expect(readResults(list(false, [["weekly plan", 0.4], ["weekly plant", 0.3]]))).toEqual({ text: "add to the weekly plan", alts: [], final: false });
    expect(readResults(list(true, [["weekly plan", 0.4], ["weekly plant", 0.3]]))).toEqual({ text: "add to the weekly plan", alts: ["add to the weekly plant"], final: true });
    expect(readResults(list(true, [["weekly plan", 0.9], ["weekly plant", 0.3]])).alts).toEqual([]);
  });

  it("listens on the phone, shows what it heard, and an unsure word becomes a chip to settle", async () => {
    await show({ d: digest(), online: true, speech: { SpeechRecognition: FakeRec } });
    expect(q("#sl-hint")).toBeNull();
    await press(button("Speak"));
    const rec = FakeRec.instances[0];
    if (!rec) throw new Error("not listening");
    expect(rec).toMatchObject({ processLocally: true, interimResults: true, maxAlternatives: 3, continuous: false });
    expect(button("Done")?.getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      rec.onresult?.({ results: { length: 1, 0: { length: 2, isFinal: true, 0: { transcript: "weekly plan: book the venue", confidence: 0.5 }, 1: { transcript: "ferry research: book the venue", confidence: 0.3 } } } as unknown as ResultListLike });
    });
    expect(q<HTMLTextAreaElement>("textarea")?.value).toBe("weekly plan: book the venue");
    expect(q(".sl-chip.unsure")?.textContent).toBe("Heard: choose");
    expect(q<HTMLButtonElement>(".sl-send")?.disabled).toBe(true);
    await press(button("Done"));
    expect(button("Speak")).not.toBeNull();
    await press(button("ferry research: book the venue"));
    expect(q(".sl-why")?.textContent).toBe("Will land in Ferry research › Notes, because you said “ferry research”.");
  });

  it("a pasted link is offered to open on the computer, whole, and says when it opened", async () => {
    const LINK = `https://ferry.example/times?ask=today&${"a".repeat(600)}`;
    await show({ d: digest({ can: ["open"] }), online: true });
    expect(q("#sl-hint")?.textContent).toBe("Your keyboard's mic works too. Paste a link to open it on your computer.");
    await type(LINK);
    expect(q<HTMLTextAreaElement>("textarea")?.value).toBe(LINK);
    expect(q(".sl-why")?.textContent).toBe("Opens ferry.example in the Browser on your computer.");
    await press(button("Open on your computer"));
    expect(sent).toEqual([expect.objectContaining({ kind: "capture", to: "browser", line: LINK, room: null })]);
    const id = sent[0]?.id ?? "";
    await show({ d: digest({ can: ["open"], results: [{ id, state: "landed", roomName: "", to: "browser" }] }), online: true });
    expect(q(".sl-state")?.textContent).toBe("Opened in the Browser on your computer.");
    // There is nothing to take back once a page is open.
    expect(button("Undo")).toBeNull();
    // The person can keep it as a line instead.
    await type(LINK);
    await press(q(".sl-chip"));
    await press(button("A line in Notes"));
    expect(button("Send to your computer")).not.toBeNull();
  });

  it("a computer that does not say it can open a link is offered none; a link too long to send is refused, not cut", async () => {
    await show({ d: digest(), online: true });
    await type("https://ferry.example/times");
    expect(button("Open on your computer")).toBeNull();
    expect(button("Send to your computer")).not.toBeNull();
    await type(`https://ferry.example/${"a".repeat(2100)}`);
    expect(q<HTMLTextAreaElement>("textarea")?.value).toBe("");
    expect(say).toHaveBeenCalledWith("That link is too long to send.", "info");
    await type("x".repeat(900));
    expect(q<HTMLTextAreaElement>("textarea")?.value).toHaveLength(400);
  });
});

describe("two tabs of one phone", () => {
  let two: HTMLElement;
  const inTab = async (tab: HTMLElement, fn: () => Promise<void>) => { const was = root; root = tab; try { await fn(); } finally { root = was; } };
  const capture = async (words: string) => { await type(`Weekly plan: ${words}`); await press(q(".sl-send")); };
  const lines = () => readQueue("rs_test").map((x) => [x.line, x.state]);
  beforeEach(() => { two = document.createElement("div"); document.body.append(two); });
  afterEach(() => { act(() => render(null, two)); two.remove(); });

  it("a thought caught in one is not lost when the other writes its own down", async () => {
    await show({ d: digest(), online: false });
    await inTab(two, async () => { await show({ d: digest(), online: false }); await capture("review the contrast"); });
    await capture("book the room");
    expect(lines()).toEqual([["Review the contrast", "waiting"], ["Book the room", "waiting"]]);
    // The one it learned of is sent from here as well as its own.
    await show({ d: digest(), online: true });
    expect(sent.map((s) => s.kind === "capture" && s.line)).toEqual(expect.arrayContaining(["Review the contrast", "Book the room"]));
  });

  it("one that was cleared, or taken back, in the other tab stays so", async () => {
    await show({ d: digest(), online: false });
    await capture("review the contrast");
    await inTab(two, async () => { await show({ d: digest(), online: false }); await press(button("Undo")); await press(button("Clear")); });
    expect(lines()).toEqual([]);
    await show({ d: digest(), online: true });
    await capture("book the room");
    expect(lines().map(([l]) => l)).toEqual(["Book the room"]);
    expect(sent.some((s) => s.kind === "capture" && s.line === "Review the contrast")).toBe(false);
  });
});
