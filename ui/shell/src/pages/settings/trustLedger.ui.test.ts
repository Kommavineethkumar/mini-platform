// @vitest-environment happy-dom
// "Add a line" in the Trust ledger (TRUST-SPEC.md 6.8, TRUST-HOST.md Part 2): offered only by a host that makes lines, every
// field typed out, the host's sentence typed back before the confirm (which reads the sentence) can be pressed. Harness lines
// (TRUST-HOST.md Part 3): struck by ending the agent, after this turn or now, never restored; and a static Pi row.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api, HostError } from "../../api/client";
import { TrustLedger } from "./TrustLedger";

const SENTENCE = "Allow the agent to send mail to northwind.example for 7 days";
let root: HTMLElement;
let preview: ReturnType<typeof vi.fn>;
let create: ReturnType<typeof vi.fn>;
let supported = true;
let lines: HostTrustLine[] = [];
let revoke: ReturnType<typeof vi.fn>;

beforeEach(() => {
  supported = true;
  lines = [];
  vi.spyOn(api, "trust").mockImplementation(async () => ({ lines }));
  revoke = vi.fn(async () => ({ line: {} }) as never);
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => supported);
  preview = vi.fn(async () => ({ sentence: SENTENCE, expiresAt: Date.now() + 7 * 86_400_000 }));
  create = vi.fn(async () => ({ line: {} }) as never);
  vi.spyOn(api, "previewTrustLine").mockImplementation(preview as never);
  vi.spyOn(api, "createTrustLine").mockImplementation(create as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async () => { act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: () => {} }), root); }); await flush(); await flush(); };
const button = (t: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const field = (label: string) => {
  const l = [...root.querySelectorAll("label")].find((x) => x.textContent?.trim() === label)!;
  return root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${l.getAttribute("for")}`)!;
};
const type = (label: string, value: string) => act(() => { const el = field(label) as HTMLInputElement; el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });

describe("Add a line", () => {
  it("is hidden when the host has no lines endpoint", async () => {
    supported = false;
    await mount();
    expect(button("Add a line")).toBeUndefined();
  });

  it("previews the host's sentence and makes the line only after it is typed back", async () => {
    await mount();
    act(() => { button("Add a line")!.click(); });
    const sheet = root.querySelector("fieldset.tl-add")!;
    expect(sheet).toBeTruthy();
    type("Action", "mail.send.v1");
    expect((field("Kind") as HTMLSelectElement).value).toBe("send");
    await flush(350);
    expect(preview).not.toHaveBeenCalled(); // a send needs a place first
    expect(root.textContent).toContain("Name the place it covers");
    type("Place", "northwind.example");
    await flush(350);
    expect(preview).toHaveBeenCalledWith({ who: "agent", action: "mail.send.v1", where: "northwind.example", kind: "send", risk: "medium", expiresInMs: 30 * 86_400_000 });
    act(() => { [...sheet.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === "7 days")!.click(); });
    await flush(350);
    expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ expiresInMs: 7 * 86_400_000 }));
    expect(sheet.querySelector(".tl-add-sentence")?.textContent).toContain(SENTENCE);
    const confirm = button(SENTENCE)!;
    expect(confirm.disabled).toBe(true);
    type("Type the sentence above to confirm", SENTENCE.slice(0, -1));
    expect(button(SENTENCE)!.disabled).toBe(true);
    type("Type the sentence above to confirm", SENTENCE);
    expect(button(SENTENCE)!.disabled).toBe(false);
    await act(async () => { button(SENTENCE)!.click(); await Promise.resolve(); });
    await flush();
    expect(create).toHaveBeenCalledWith({ who: "agent", action: "mail.send.v1", where: "northwind.example", kind: "send", risk: "medium", expiresInMs: 7 * 86_400_000, confirm: SENTENCE });
    expect(root.querySelector("fieldset.tl-add")).toBeNull();
    expect(root.querySelector('[role="status"]')?.textContent).toBe(`Made: ${SENTENCE}.`);
  });

  it("says a refusal in plain words", async () => {
    create.mockImplementation(async () => { throw new HostError(400, { code: "invalid_input" as never, message: "x", detail: { reason: "confirm_mismatch" } }); });
    await mount();
    act(() => { button("Add a line")!.click(); });
    type("Action", "notes.*");
    await flush(350);
    type("Type the sentence above to confirm", SENTENCE);
    await act(async () => { button(SENTENCE)!.click(); await Promise.resolve(); });
    await flush();
    expect(root.textContent).toContain("The sentence you typed is not the one shown");
  });

  it("shows the host's sentence after a confirm_mismatch so it can be typed again", async () => {
    const NEW = "Allow the agent to do anything in Notes until 9 March";
    create.mockImplementationOnce(async () => { throw new HostError(400, { code: "invalid_input" as never, message: "x", detail: { reason: "confirm_mismatch", sentence: NEW } }); });
    await mount();
    act(() => { button("Add a line")!.click(); });
    type("Action", "notes.*");
    await flush(350);
    type("Type the sentence above to confirm", SENTENCE);
    await act(async () => { button(SENTENCE)!.click(); await Promise.resolve(); });
    await flush();
    const sheet = root.querySelector("fieldset.tl-add")!;
    expect(sheet.querySelector(".tl-add-sentence")?.textContent).toContain(NEW);
    expect(root.textContent).toContain("now the one shown");
    expect(field("Type the sentence above to confirm").value).toBe("");
    expect(button(NEW)!.disabled).toBe(true);
    type("Type the sentence above to confirm", NEW);
    await act(async () => { button(NEW)!.click(); await Promise.resolve(); });
    await flush();
    expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ action: "notes.*", confirm: NEW }));
    expect(root.querySelector("fieldset.tl-add")).toBeNull();
  });

  it("hides the button if the preview turns out to be missing", async () => {
    preview.mockImplementation(async () => null);
    await mount();
    act(() => { button("Add a line")!.click(); });
    type("Action", "notes.*");
    await flush(350);
    expect(button("Add a line")).toBeUndefined();
    expect(root.querySelector('[role="status"]')?.textContent).toContain("can't make lines here yet");
  });
});

describe("harness lines (TRUST-HOST.md Part 3)", () => {
  const harness = (o: Partial<HostTrustLine> = {}): HostTrustLine => ({
    id: "harness:ag1:1", ref: { store: "harness", id: "ag1:1" }, source: "harness", decision: "allow",
    who: { kind: "harness", name: "Claude Code", harness: "claude" }, kind: "edit", action: "editor.write.v1", where: "~/Projects/mini-docs",
    whereLabel: "~/Projects/mini-docs", scope: { kind: "session", label: "This conversation" }, risk: "medium", givenAt: Date.now() - 60_000,
    expiresAt: null, endsWith: "session", revocable: "end-session", status: "active", ...o,
  });
  const row = () => root.querySelector("li.tl-row:not(.static)") as HTMLElement;

  it("shows the conversation scope and its end, with no amber banner", async () => {
    lines = [harness()];
    await mount();
    const r = row();
    expect(r.querySelector(".tl-sentence")?.textContent).toBe("Let Claude Code edit (editor.write) in ~/Projects/mini-docs");
    const chips = [...r.querySelectorAll(".tl-chip")].map((c) => c.textContent);
    expect(chips).toContain("This conversation");
    expect(chips).toContain("Ends with the conversation");
    expect(root.querySelector(".tl-banner")).toBeNull();
    expect(root.querySelector('section[aria-label="Claude Code"]')).toBeTruthy();
  });

  it("offers End after this turn (focused) and End now on Strike, and sends the choice", async () => {
    lines = [harness()];
    await mount();
    act(() => { button("Strike")!.click(); });
    const group = root.querySelector('[role="group"][aria-label="End the agent"]')!;
    expect([...group.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["End after this turn", "End now", "Cancel"]);
    expect(document.activeElement?.textContent?.trim()).toBe("End after this turn");
    expect(revoke).not.toHaveBeenCalled();
    await act(async () => { button("End after this turn")!.click(); await Promise.resolve(); });
    await flush();
    expect(revoke).toHaveBeenCalledWith("harness:ag1:1", { when: "after_turn" });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Struck: Let Claude Code edit (editor.write) in ~/Projects/mini-docs. Mini ends Claude Code after this turn. Claude Code will ask again.");
  });

  it("ends now when asked, and Cancel keeps the line", async () => {
    lines = [harness()];
    await mount();
    act(() => { button("Strike")!.click(); });
    act(() => { button("Cancel")!.click(); });
    expect(root.querySelector('[aria-label="End the agent"]')).toBeNull();
    expect(button("Strike")).toBeTruthy();
    act(() => { button("Strike")!.click(); });
    await act(async () => { button("End now")!.click(); await Promise.resolve(); });
    await flush();
    expect(revoke).toHaveBeenCalledWith("harness:ag1:1", { when: "now" });
    expect(root.querySelector('[role="status"]')?.textContent).toContain("Mini ended Claude Code.");
  });

  it("has no Restore once struck", async () => {
    lines = [harness({ status: "revoked", revokedAt: Date.now() - 60_000 })];
    await mount();
    expect(button("Restore")).toBeUndefined();
    expect(row().textContent).toContain("It will ask again.");
  });

  it("strikes other lines in one press, with no body", async () => {
    lines = [harness({ id: "rule:a", ref: { store: "rule", id: "a" }, source: "you", who: { kind: "agent", name: "Agent" }, scope: { kind: "everywhere", label: "Everywhere" }, expiresAt: Date.now() + 40 * 86_400_000, endsWith: undefined, revocable: "now" })];
    await mount();
    await act(async () => { button("Strike")!.click(); await Promise.resolve(); });
    await flush();
    expect(revoke).toHaveBeenCalledWith("rule:a");
  });

  it("shows a static Pi row with nothing to strike", async () => {
    await mount();
    const pi = root.querySelector('section[aria-label="Pi"]')!;
    expect(pi.textContent).toContain("Pi runs without tools. Nothing to allow.");
    expect(pi.querySelector("button")).toBeNull();
  });
});

describe("a vouch record (Labs Stain)", () => {
  const vouch = (o: Partial<HostTrustLine> = {}): HostTrustLine => ({
    id: "vouch:req_1", ref: { store: "vouch", id: "req_1" }, source: "vouch", decision: "allow",
    who: { kind: "agent", name: "the agent" }, kind: "send", action: "mail.send.v1", where: "claims.example",
    whereLabel: "claims.example", scope: { kind: "once", label: "This send only" }, risk: "high", givenAt: Date.now() - 60_000,
    expiresAt: Date.now() + 86_400_000, endsWith: "time", revocable: "now", status: "active",
    vouch: { from: ["harbourferries.example"], to: "claims.example", count: 1, of: 2 }, ...o,
  });
  const row = () => root.querySelector("li.tl-row:not(.static)") as HTMLElement;

  it("reads as a vouch for one send, with Forget and no Strike", async () => {
    lines = [vouch()];
    await mount();
    const r = row();
    expect(r.querySelector(".tl-sentence")?.textContent).toBe("Vouched by you from harbourferries.example: the agent's send to claims.example");
    expect([...r.querySelectorAll(".tl-chip")].map((c) => c.textContent)).toContain("This send only");
    expect(button("Strike")).toBeUndefined();
    await act(async () => { (button("Forget") as HTMLButtonElement).click(); await Promise.resolve(); });
    await flush();
    expect(revoke).toHaveBeenCalledWith("vouch:req_1");
  });

  it("reads a wash as washed by you, with its own chip", async () => {
    lines = [vouch({ vouch: { from: ["harbourferries.example"], to: "claims.example", washed: { count: 2, of: 2 } } })];
    await mount();
    const r = row();
    expect(r.querySelector(".tl-sentence")?.textContent).toBe("Washed by you from harbourferries.example: the agent's send to claims.example");
    const chips = [...r.querySelectorAll(".tl-chip")].map((c) => c.textContent);
    expect(chips).toContain("Wash");
    expect(chips).toContain("This send only");
    expect(button("Forget")).toBeDefined();
    expect(button("Strike")).toBeUndefined();
  });

  it("has nothing to restore once forgotten", async () => {
    lines = [vouch({ status: "revoked", revokedAt: Date.now() - 60_000 })];
    await mount();
    expect(button("Restore")).toBeUndefined();
    expect(button("Forget")).toBeUndefined();
    expect(row().textContent).toContain("Forgotten. The next send asks again.");
  });
});
