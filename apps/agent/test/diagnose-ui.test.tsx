// @vitest-environment happy-dom
// The "What went wrong?" sheet (src/ui/Diagnose.tsx): what is sent and what it costs first, one button at a time, then the answer.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiagnoseSheet } from "../src/ui/Diagnose";
import type { DiagnoseState } from "../src/ui/uiState";

const root = document.createElement("div");
document.body.append(root);
afterEach(async () => { await act(() => render(null, root)); });

const model = { key: "p::haiku", label: "p · Haiku", rates: "$1 in / $5 out per million tokens", usd: 0.012 };
const sends = { system: "THE-QUESTION", user: '{"request":"THE-DIGEST"}', approxTokens: 900, dropped: { instructionLike: 1, copiedFromTools: 0, secrets: 0 }, shortened: false };
const answer = { cause: "A file could not be read.", why: "One step failed.", todo: "Check the file.", steps: [] };
const base: DiagnoseState = { runId: "r1", convId: "c1", title: "Notes", phase: "ready", on: true, options: [], capUsd: 0.25, room: "fits", model, sends };

const actions = { ask: vi.fn(), turnOn: vi.fn(), pick: vi.fn(), stop: vi.fn(), close: vi.fn(), again: vi.fn(), toComposer: vi.fn(), toStudio: vi.fn() };
const c = { diagnoseAct: (f: (a: typeof actions) => unknown) => f(actions) };
const draw = async (d: Partial<DiagnoseState>, o: { conv?: string; composer?: boolean } = {}) => {
  for (const f of Object.values(actions)) f.mockClear();
  await act(async () => { render(<DiagnoseSheet c={c as never} s={{ diagnose: { ...base, ...d }, actions: [], conv: { id: o.conv ?? "c1" } } as never} composer={o.composer ?? true} />, root); });
};
const words = () => document.body.textContent ?? "";
const button = (t: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === t);
const press = async (t: string) => { const b = button(t); if (!b) throw new Error(`no button ${t}`); await act(async () => { b.click(); }); };
const primary = () => [...document.querySelectorAll(".btn.primary")].map((b) => b.textContent);

describe("before asking", () => {
  it("says what is sent, holds the exact text one press away, and has one button with the model and price", async () => {
    await draw({});
    expect(words()).toContain("It does not send what the steps were given or what they returned");
    const more = document.querySelector("details");
    expect(more?.open).toBe(false);
    expect(more?.textContent).toContain("THE-DIGEST");
    expect(more?.textContent).toContain("THE-QUESTION");
    expect(more?.textContent).toContain("Left out: 1 instruction-like sentence.");
    expect(primary()).toEqual(["Ask p · Haiku for about $0.01"]);
    await press("Ask p · Haiku for about $0.01");
    expect(actions.ask).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("says a bot's instructions go with it", async () => {
    await draw({ bot: { id: "c1", name: "Digest" } });
    expect(words()).toContain("with this bot's instructions");
  });

  it("while it is off: the preview is there, nothing can be asked, and Turn on is the one button", async () => {
    await draw({ on: false, options: [model, { ...model, key: "p::nano", label: "p · Nano", usd: 0.0008 }] });
    expect(words()).toContain("See exactly what is sent");
    expect(words()).toContain("at most $0.25 a day");
    expect(primary()).toEqual(["Turn on"]);
    expect(button("Ask p · Haiku for about $0.01")).toBeUndefined();
    await press("Turn on");
    expect(actions.turnOn).toHaveBeenCalledTimes(1);
    expect(actions.ask).not.toHaveBeenCalled();
  });

  it("does not leave a held Enter on the button that spends once it is on", async () => {
    await draw({ on: false });
    button("Turn on")?.focus();
    await draw({ on: true });
    expect(document.activeElement).not.toBe(document.querySelector(".btn.primary"));
    expect(document.querySelector("[role=dialog]")?.contains(document.activeElement)).toBe(true);
  });

  it("at the day's limit offers Run anyway with its price, and past twice it offers nothing", async () => {
    await draw({ room: "over" });
    expect(primary()).toEqual(["Run anyway for about $0.01"]);
    await press("Run anyway for about $0.01");
    expect(actions.ask).toHaveBeenCalledExactlyOnceWith(true);
    for (const room of ["none", "off", "unknown"] as const) {
      await draw({ room });
      expect(primary(), room).toEqual([]);
    }
  });

  it("says a refusal as skipped in a status, and an unreadable answer as an alert that is not asked again by itself", async () => {
    await draw({ note: "refused" });
    expect(document.querySelector('[role="status"]')?.textContent).toMatch(/^Skipped\./);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    await draw({ note: "unreadable" });
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Mini does not ask again by itself");
  });

  it("says a problem with the model as it comes, in a line that is already there", async () => {
    await draw({ on: false });
    const line = [...document.querySelectorAll('[role="status"]')].find((x) => x.textContent === "");
    expect(line).toBeDefined();
    await draw({ on: false, problem: "explicit_not_found" });
    expect(line?.isConnected).toBe(true);
    expect(line?.textContent).toBe("The model you chose is not available right now.");
    expect(line?.classList.contains("sr-only")).toBe(false);
    await draw({ on: false, model: undefined, problem: "none_known" });
    expect(document.querySelector('[role="status"]')?.textContent).toContain("Add one in Settings › Agent › Models.");
  });

  it("says why there is nothing to ask", async () => {
    await draw({ phase: "unavailable", none: "gone", sends: undefined });
    expect(words()).toContain("This run is no longer kept");
    expect(primary()).toEqual([]);
  });

  it("can be stopped while it asks", async () => {
    await draw({ phase: "asking" });
    expect(document.querySelector('[role="status"]')?.textContent).toContain("Asking p · Haiku");
    await press("Stop");
    expect(actions.stop).toHaveBeenCalled();
  });
});

describe("the answer", () => {
  it("is plain text: markup and links in it are only words", async () => {
    await draw({ phase: "answered", answer: { ...answer, cause: "<img src=x onerror=alert(1)> [x](https://evil.example)" }, answeredBy: "p · Haiku", answeredUsd: 0.002 });
    expect(document.querySelector("[role=dialog] img")).toBeNull();
    expect(document.querySelector("[role=dialog] a")).toBeNull();
    for (const t of ["What likely went wrong", "One step failed.", "Check the file.", "It can be wrong."]) expect(words()).toContain(t);
  });

  it("offers a chat's message for the box of that chat, and only Copy elsewhere", async () => {
    const d = { phase: "answered" as const, answer: { ...answer, prompt: "Read notes.md instead." } };
    await draw(d);
    expect(words()).toContain("Nothing is sent until you send it. It does not undo what the run already did.");
    await press("Put it in the message box");
    expect(actions.toComposer).toHaveBeenCalledTimes(1);
    await draw(d, { conv: "other" });
    expect(button("Put it in the message box")).toBeUndefined();
    expect(primary()).toEqual(["Copy"]);
    await draw(d, { composer: false });
    expect(button("Put it in the message box")).toBeUndefined();
  });

  it("shows a bot's change before and after, and only opens the settings", async () => {
    await draw({ phase: "answered", bot: { id: "c1", name: "Digest" }, answer, change: { before: "Send a daily note.", after: "Send a weekly note." } });
    expect(document.querySelector('[aria-label="Now"]')?.textContent).toBe("Send a daily note.");
    expect(document.querySelector('[aria-label="With the change"]')?.textContent).toBe("Send a weekly note.");
    expect(primary()).toEqual(["Open it in the bot's settings"]);
    await press("Open it in the bot's settings");
    expect(actions.toStudio).toHaveBeenCalledTimes(1);
  });

  it("says when a change was not offered because it does not fit", async () => {
    await draw({ phase: "answered", bot: { id: "c1", name: "Digest" }, answer, unfit: "unfit" });
    expect(words()).toContain("does not fit them as they are now, so it is not offered");
    expect(primary()).toEqual([]);
  });
});
