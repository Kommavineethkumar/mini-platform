// @vitest-environment happy-dom
// "Add a line" in the Trust ledger (TRUST-SPEC.md 6.8, TRUST-HOST.md Part 2): offered only by a host that makes lines, every
// field typed out, the host's sentence typed back before the confirm (which reads the sentence) can be pressed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, HostError } from "../../api/client";
import { TrustLedger } from "./TrustLedger";

const SENTENCE = "Allow the agent to send mail to northwind.example for 7 days";
let root: HTMLElement;
let preview: ReturnType<typeof vi.fn>;
let create: ReturnType<typeof vi.fn>;
let supported = true;

beforeEach(() => {
  supported = true;
  vi.spyOn(api, "trust").mockImplementation(async () => ({ lines: [] }));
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
