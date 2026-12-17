// @vitest-environment happy-dom
// The run on the phone (labs.runcard): the pure wire both ends share (src/runcard.ts) and the phone's pinned cards (ui/RunCards.tsx).
// The phone only names the run and a chip from the fixed set; the Mac does the steering and stopping, and says what came of it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { RemoteCommandResult } from "../src/protocol";
import {
  OWN_WORDS, RUNCARD_STATUS, STEER_CHIPS, cardsSignature, headline, lastLine, parseRunCardDigest, parseRunCardWire, percent,
  runCardCommand, runCardItem, statusLine, stopQuestion, takeRunCardDigest, type RunCard, type RunCardDigest, type RunCardWire,
} from "../src/runcard";
import { normalizeSnapshot } from "../src/model";
import { RunCards } from "../src/ui/RunCards";

const card = (o: Partial<RunCard> = {}): RunCard => ({
  id: "run_14", title: "Fix the rail contrast", where: "Notes pane",
  steps: [{ title: "Read sidebar.css", state: "done" }, { title: "Edit the Dusk rail contrast", state: "done" }, { title: "Check contrast at 100 %", state: "now" }, { title: "Write the summary", state: "next" }],
  current: 2, done: 2, total: 4, state: "running", steer: true, ...o,
});
const digest = (o: Partial<RunCardDigest> = {}): RunCardDigest => ({ v: 1, runs: [card()], last: null, ...o });

describe("the wire", () => {
  it("reads only a Stop, or a Steer with a chip from the fixed set", () => {
    const stop = { runcard: 1, kind: "stop", run: "run_14", cmd: "c1" };
    expect(parseRunCardWire(stop)).toEqual(stop);
    expect(parseRunCardWire({ ...stop, kind: "steer", chip: "wrap" })).toEqual({ ...stop, kind: "steer", chip: "wrap" });
    expect(parseRunCardWire({ ...stop, kind: "steer", chip: "Do something else entirely" })).toBeNull();
    expect(parseRunCardWire({ ...stop, kind: "steer", text: "free words" })).toBeNull();
    expect(parseRunCardWire({ ...stop, kind: "approve" })).toBeNull();
    expect(parseRunCardWire({ ...stop, run: "../x y" })).toBeNull();
    expect(parseRunCardWire({ ...stop, cmd: "" })).toBeNull();
    expect(parseRunCardWire({ ...stop, runcard: 2 })).toBeNull();
  });

  it("goes as a core focus that opens nothing, over the existing link", () => {
    const w: RunCardWire = { runcard: 1, kind: "stop", run: "run_14", cmd: "c1" };
    expect(runCardCommand(w)).toEqual({ op: "focus_app", appId: "core", viewId: "runcard", openIfClosed: false, target: "host", params: w });
  });

  it("has three chips that only skip, slow down or wrap up", () => {
    expect(STEER_CHIPS.map((c) => c.label)).toEqual(["Skip this step", "Slower, ask me first", "Wrap up now"]);
    expect(OWN_WORDS).toBe("Open Mini to steer in your own words.");
  });

  it("reads the Mac's cards out of its status items, so the top bar never shows them", () => {
    const d = digest({ last: { cmd: "c1", run: "run_14", state: "approval", say: "" } });
    const other = { appId: "dev.mini.notes", text: "2" };
    expect(takeRunCardDigest([other, runCardItem(d)])).toEqual({ digest: d, rest: [other] });
    const snap = normalizeSnapshot({ shell: { statusItems: [other, { appId: RUNCARD_STATUS, runcard: d }] } });
    expect(snap.runcard).toEqual(d);
    expect(snap.shell.statusItems).toEqual([other]);
    expect(normalizeSnapshot({}).runcard).toBeNull();
  });

  it("reads a digest defensively: bad cards dropped, words cleaned, private cards keep no words", () => {
    expect(parseRunCardDigest({ v: 2 })).toBeNull();
    const d = parseRunCardDigest({ v: 1, runs: [
      { id: "run_1", title: "a‮b", where: "Notes", steps: [{ title: "x", state: "now" }, { title: "y", state: "weird" }], current: 0, done: 9, total: 3, state: "odd", steer: true },
      { id: "bad id", title: "nope" },
      { id: "run_2", title: "secret", private: true, steps: [{ title: "secret step", state: "now" }], current: 0, done: 0, total: 1 },
    ], last: { cmd: "c1", run: "run_1", state: "approved", say: "" } });
    expect(d?.runs).toHaveLength(2);
    expect(d?.runs[0]).toMatchObject({ title: "a b", steps: [{ title: "x", state: "now" }], current: 0, done: 3, total: 3, state: "running" });
    expect(d?.runs[1]).toMatchObject({ title: "", steps: [{ title: "", state: "now" }], private: true });
    expect(d?.last).toBeNull();
  });

  it("says where the run is in plain words", () => {
    expect(percent(card())).toBe(50);
    expect(percent(card({ total: 0, done: 0 }))).toBe(0);
    expect(headline(card())).toBe("Check contrast at 100 %");
    expect(headline(card({ steps: [], current: -1 }))).toBe("Fix the rail contrast");
    expect(headline(card({ steps: [], current: -1, title: "", private: true }))).toBe("A private run");
    expect(statusLine(card())).toBe("Step 3 of 4");
    expect(statusLine(card({ state: "waiting" }))).toBe("Step 3 of 4 · Waiting for your approval on the Mac");
    expect(statusLine(card({ total: 0 }))).toBe("Working");
    expect(stopQuestion(card())).toBe("Stop “Fix the rail contrast”?");
    expect(stopQuestion(card({ title: "" }))).toBe("Stop this run?");
    expect(lastLine({ cmd: "c", run: "r", state: "approval", say: "" })).toContain("nothing was approved here");
  });

  it("changes its signature only when a step changes", () => {
    const a = cardsSignature([card()]);
    expect(cardsSignature([card()])).toBe(a);
    expect(cardsSignature([card({ current: 3, done: 3 })])).not.toBe(a);
  });
});

describe("the pinned cards", () => {
  let root: HTMLElement;
  let sent: RunCardWire[];
  let answer: RemoteCommandResult | Promise<RemoteCommandResult>;
  let n: number;
  const send = async (p: RunCardWire) => { sent.push(p); return answer; };
  const btn = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
  const press = (label: string) => act(() => { btn(label)?.click(); });

  beforeEach(() => {
    root = document.createElement("div");
    document.body.append(root);
    sent = [];
    n = 0;
    answer = { ok: true, status: "ok" } as RemoteCommandResult;
  });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });

  async function show(d: RunCardDigest | null, online = true) {
    await act(async () => { render(<RunCards digest={d} online={online} send={send} newId={() => `c${++n}`} />, root); });
  }

  it("shows nothing while the lab is off on the Mac, or with no run", async () => {
    await show(null);
    expect(root.innerHTML).toBe("");
    await show(digest({ runs: [] }));
    expect(root.innerHTML).toBe("");
  });

  it("names the pane, lists the plan with the current step marked, and shows progress", async () => {
    await show(digest());
    expect(root.querySelector(".rc-where")?.textContent).toBe("Agent · Notes pane");
    expect(root.querySelector(".rc-title")?.textContent).toBe("Check contrast at 100 %");
    expect(root.querySelector("[role=progressbar]")?.getAttribute("aria-valuenow")).toBe("50");
    expect(root.querySelector("[aria-current=step]")?.textContent).toContain("Check contrast at 100 %");
    expect(root.querySelectorAll(".rc-step")).toHaveLength(4);
  });

  it("stops only on the second press, and Keep running sends nothing", async () => {
    await show(digest());
    press("Stop");
    expect(sent).toEqual([]);
    expect(root.querySelector("[role=alertdialog]")?.textContent).toContain("Stop “Fix the rail contrast”?");
    expect(root.querySelector("[role=alertdialog]")?.textContent).toContain("Edits so far stay on the Mac.");
    press("Keep running");
    expect(sent).toEqual([]);
    press("Stop");
    await act(async () => { btn("Stop run")?.click(); });
    expect(sent).toEqual([{ runcard: 1, kind: "stop", run: "run_14", cmd: "c1" }]);
    await show(digest({ runs: [card({ state: "stopping" })], last: { cmd: "c1", run: "run_14", state: "stopping", say: "" } }));
    expect(root.querySelector(".rc-last")?.textContent).toBe("Stopping. Edits so far stay on the Mac.");
    expect(btn("Stop")).toBeUndefined();
  });

  it("steers with a chip only, says how to steer in other words, and says when the Mac needs an approval", async () => {
    await show(digest());
    press("Steer");
    expect(root.textContent).toContain(OWN_WORDS);
    expect(root.querySelector("textarea, input")).toBeNull();
    await act(async () => { btn("Wrap up now")?.click(); });
    expect(sent).toEqual([{ runcard: 1, kind: "steer", run: "run_14", chip: "wrap", cmd: "c1" }]);
    // Someone else's press is not this phone's answer.
    await show(digest({ last: { cmd: "other", run: "run_14", state: "steered", say: "" } }));
    expect(root.querySelector(".rc-last")?.textContent).not.toContain("Sent to the run");
    await show(digest({ last: { cmd: "c1", run: "run_14", state: "approval", say: "" } }));
    expect(root.querySelector(".rc-last")?.textContent).toContain("needs your approval");
    expect(root.querySelector(".rc-last")?.className).toContain("st-approval");
    expect(btn("Allow")).toBeUndefined();
    expect(btn("Allow once")).toBeUndefined();
  });

  it("offers no Steer on a run that takes no chips, and nothing works offline", async () => {
    await show(digest({ runs: [card({ steer: false })] }), false);
    expect(btn("Steer")).toBeUndefined();
    expect(btn("Stop")?.disabled).toBe(true);
  });

  it.each(["accepted", "refused", "rejected"] as const)("keeps feedback for the latest chip when the older transport reply is %s", async (older) => {
    let settleOlder!: (result: RemoteCommandResult) => void;
    let rejectOlder!: (error: Error) => void;
    answer = new Promise<RemoteCommandResult>((resolve, reject) => { settleOlder = resolve; rejectOlder = reject; });
    await show(digest());
    press("Steer");
    press("Skip this step");
    expect(root.querySelector(".rc-last")?.textContent).toBe("Sending to the Mac…");

    answer = { ok: false, error: { code: "refused", message: "The run cannot wrap up yet." } } as RemoteCommandResult;
    press("Steer");
    await act(async () => { btn("Wrap up now")?.click(); });
    expect(sent).toEqual([
      { runcard: 1, kind: "steer", run: "run_14", chip: "skip", cmd: "c1" },
      { runcard: 1, kind: "steer", run: "run_14", chip: "wrap", cmd: "c2" },
    ]);
    expect(root.querySelector(".rc-last")?.textContent).toBe("The run cannot wrap up yet.");

    await act(async () => {
      if (older === "rejected") rejectOlder(new Error("Older transport disconnected"));
      else if (older === "refused") settleOlder({ ok: false, error: { code: "refused", message: "Older chip was refused." } } as RemoteCommandResult);
      else settleOlder({ ok: true, status: "ok" } as RemoteCommandResult);
    });
    expect(root.querySelector(".rc-last")?.textContent).toBe("The run cannot wrap up yet.");
    await show(digest({ last: { cmd: "c1", run: "run_14", state: "steered", say: "Older chip sent." } }));
    expect(root.querySelector(".rc-last")?.textContent).toBe("The run cannot wrap up yet.");
  });

  it("closes an open Steer panel when the run no longer takes chips and does not reopen it", async () => {
    await show(digest());
    press("Steer");
    expect(btn("Wrap up now")).toBeDefined();

    await show(digest({ runs: [card({ steer: false })] }));
    expect(btn("Wrap up now")).toBeUndefined();
    expect(btn("Steer")).toBeUndefined();
    expect(btn("Stop")).toBeDefined();
    expect(sent).toEqual([]);

    await show(digest());
    expect(btn("Wrap up now")).toBeUndefined();
    press("Steer");
    await act(async () => { btn("Wrap up now")?.click(); });
    expect(sent).toEqual([{ runcard: 1, kind: "steer", run: "run_14", chip: "wrap", cmd: "c1" }]);
  });

  it.each(["Steer", "Stop"])("closes the %s panel when the run starts stopping", async (panel) => {
    await show(digest());
    press(panel);
    expect(root.querySelector(".rc-panel")).not.toBeNull();

    await show(digest({ runs: [card({ state: "stopping" })] }));
    expect(root.querySelector(".rc-panel")).toBeNull();
    expect(btn("Steer")).toBeUndefined();
    expect(btn("Stop")).toBeUndefined();
    expect(sent).toEqual([]);

    await show(digest());
    expect(root.querySelector(".rc-panel")).toBeNull();
    expect(btn(panel)).toBeDefined();
  });

  it.each(["the older press", "another run"])("keeps the latest host answer when the next digest describes %s", async (other) => {
    await show(digest());
    press("Steer");
    await act(async () => { btn("Skip this step")?.click(); });
    press("Steer");
    await act(async () => { btn("Wrap up now")?.click(); });
    const status = () => root.querySelector(".rc-last")?.textContent;
    const latest = { cmd: "c2", run: "run_14", state: "approval", say: "Open the Mac to review wrap-up." } as const;
    const superseding = other === "the older press"
      ? { cmd: "c1", run: "run_14", state: "steered", say: "The older chip was sent." } as const
      : { cmd: "other", run: "run_15", state: "steered", say: "A different run changed." } as const;
    await show(digest({ last: latest }));
    expect(status()).toBe(latest.say);
    await show(digest({ last: superseding }));
    expect(status()).toBe(latest.say);
    expect(root.querySelector(".rc-last")?.className).toContain("st-approval");

    const clarified = { ...latest, state: "denied", say: "Wrap-up was declined on the Mac." } as const;
    await show(digest({ last: clarified }));
    await show(digest({ last: superseding }));
    expect(status()).toBe(clarified.say);
    expect(root.querySelector(".rc-last")?.className).toContain("st-denied");

    press("Steer");
    await act(async () => { btn("Slower, ask me first")?.click(); });
    expect(sent.map((p) => p.cmd)).toEqual(["c1", "c2", "c3"]);
    expect(status()).toBe("");
    await show(digest({ last: latest }));
    expect(status()).toBe("");
  });

  it.each(["the host clears the answer", "the card becomes private"])("does not revive a remembered host answer after %s", async (boundary) => {
    const latest = { cmd: "c1", run: "run_14", state: "approval", say: "Review the chip on the Mac." } as const;
    const other = { cmd: "other", run: "run_15", state: "steered", say: "A different run changed." } as const;
    await show(digest());
    press("Steer");
    await act(async () => { btn("Wrap up now")?.click(); });
    await show(digest({ last: latest }));
    expect(root.querySelector(".rc-last")?.textContent).toBe(latest.say);
    await show(boundary === "the host clears the answer" ? digest() : digest({ runs: [card({ private: true })], last: other }));
    expect(root.querySelector(".rc-last")?.textContent).toBe("");
    await show(digest({ last: other }));
    expect(root.querySelector(".rc-last")?.textContent).toBe("");
  });

  it("says when the Mac refused the command", async () => {
    answer = { ok: false, error: { code: "forbidden", message: "This command is outside your paired access scope." } } as RemoteCommandResult;
    await show(digest());
    press("Steer");
    await act(async () => { btn("Skip this step")?.click(); });
    expect(root.querySelector(".rc-last")?.textContent).toBe("This command is outside your paired access scope.");
  });
});
