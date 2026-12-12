// @vitest-environment happy-dom
// Set up by talking, as a person meets it in Builder: hidden with the switch off, a conversation and a card with it on, edits on the
// card, and Create app opening the new project in Compose with a note that it came from the conversation.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

function host(over: Partial<Host> = {}): Host {
  return { store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, ...over };
}

async function open(over: Partial<Host> = {}) {
  await act(async () => { render(h(App, { initial: draftOf("focus"), host: host(over) }), root); });
  await vi.waitFor(() => expect(root.querySelector('[role="radiogroup"]')).toBeTruthy());
  await settle();
}

const button = (label: string) => [...root.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === label || b.getAttribute("aria-label") === label) as HTMLButtonElement | undefined;
const press = async (label: string) => {
  const b = button(label);
  if (!b) throw new Error(`no button ${label}`);
  await act(async () => { b.click(); });
  await settle();
};
const type = async (sel: string, text: string) => {
  const el = root.querySelector(sel) as HTMLInputElement;
  await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { el.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
};
const cardValue = (label: string) => [...root.querySelectorAll(".st-row")].find((r) => r.querySelector("dt")?.textContent === label)?.querySelector("dd")?.textContent ?? "";
const on = { settings: () => ({ labsSetupTalk: true }) };

describe("Set up by talking in Builder", () => {
  it("is not there with the switch off, or outside Mini", async () => {
    await open();
    expect(button("Set up by talking")).toBeUndefined();
    render(null, root);
    await open({ settings: () => ({ labsSetupTalk: false }) });
    expect(button("Set up by talking")).toBeUndefined();
  });

  it("follows the switch while Builder is open", async () => {
    let tell: (s: Record<string, unknown>) => void = () => {};
    await open({ settings: () => ({}), onSettings: (f) => { tell = f; } });
    expect(button("Set up by talking")).toBeUndefined();
    await act(async () => { tell({ labsSetupTalk: true }); });
    await settle();
    await press("Set up by talking");
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Set up by talking"]')).toBeTruthy());
    await act(async () => { tell({ labsSetupTalk: false }); });
    await settle();
    expect(root.querySelector('[aria-label="Set up by talking"]')).toBeNull();
    expect(button("Set up by talking")).toBeUndefined();
  });

  it("asks one thing at a time, fills the card, and creates the app only when asked", async () => {
    const saved = vi.spyOn(Store.prototype, "save");
    await open(on);
    await press("Set up by talking");
    await vi.waitFor(() => expect(root.querySelector('[role="log"]')).toBeTruthy());
    expect(root.querySelector('[role="log"]')!.textContent).toContain("What should it do?");
    expect(root.querySelector(".st-card")!.textContent).toContain("0 of 4");
    expect(root.querySelector('[aria-label="Running now"]')).toBeNull();

    await type("#st-in", "Track our release checklist on the Dashboard");
    expect(cardValue("Starts from")).toBe("Live widget app");
    // The app already runs beside the card, before anything is created.
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Running now"] [aria-label="Live preview"] iframe')).toBeTruthy());
    expect(root.querySelector('[role="log"]')!.textContent).toContain("What should it be called?");

    await type("#st-in", "Release board");
    expect(cardValue("Name")).toBe("Release board");
    await press("Also agent skill");
    expect(cardValue("Shows up as")).toContain("agent skill");
    expect(root.querySelector(".st-card")!.textContent).toContain("3 of 4");

    // Change the publisher by hand on the card: it counts as the answer.
    await press("Change Publisher");
    await type("#st-ed-in", "Northwind");
    expect(cardValue("Publisher")).toBe("Northwind");
    expect(root.querySelector(".st-card")!.textContent).toContain("4 of 4");
    expect(root.querySelector('[role="log"]')!.textContent).toContain("Everything is in");

    // Nothing changed in the project yet.
    expect(saved).not.toHaveBeenCalledWith(expect.objectContaining({ name: "Release board" }));
    expect(root.querySelector(".bd-org")!.textContent).not.toContain("Release board");

    await press("Create app");
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Set up by talking"]')).toBeNull());
    expect(root.querySelector(".bd-org")!.textContent).toContain("Release board");
    expect(root.querySelector('[role="radio"][aria-checked="true"]')!.textContent).toContain("Live widget app");
    expect(root.textContent).toContain("Set up in the conversation");
    await press("Looks right");
    expect(root.textContent).not.toContain("Set up in the conversation");
  });

  it("asks Mini's agent read-only for the first answer and checks what comes back", async () => {
    const ask = vi.fn(async () => JSON.stringify({ blueprint: "watch", name: "Status watch", description: "Checks our status page.", surfaces: ["main", "background", "nope"], hosts: ["status.acme.io", "not a host"], why: "it checks on a schedule" }));
    await open({ ...on, ask });
    await press("Set up by talking");
    await vi.waitFor(() => expect(root.querySelector("#st-in")).toBeTruthy());
    await type("#st-in", "Watch our status page");
    await vi.waitFor(() => expect(cardValue("Starts from")).toBe("Endpoint watchdog"));
    expect(ask).toHaveBeenCalledTimes(1);
    expect((ask.mock.calls[0] as unknown as string[])[0]).toContain("Do not call any tools");
    expect(root.querySelector(".st-card")!.textContent).toContain("Builder checked each one");
    await press("Change Sites it may reach");
    expect((root.querySelector("#st-ed-in") as HTMLInputElement).value).toBe("status.acme.io");
  });

  it("Cancel and Use the form instead leave the project as it was", async () => {
    await open(on);
    await press("Set up by talking");
    await vi.waitFor(() => expect(root.querySelector("#st-in")).toBeTruthy());
    await type("#st-in", "A pomodoro timer");
    await press("Cancel");
    expect(root.querySelector('[aria-label="Set up by talking"]')).toBeNull();
    expect(root.querySelector("#db-in")).toBeTruthy();
    expect(root.textContent).not.toContain("Set up in the conversation");
    await press("Set up by talking");
    await vi.waitFor(() => expect(root.querySelector("#st-in")).toBeTruthy());
    // A fresh talk each time.
    expect(root.querySelector(".st-card")!.textContent).toContain("0 of");
    await press("Use the form instead");
    expect(root.querySelector('[aria-label="Set up by talking"]')).toBeNull();
  });
});
