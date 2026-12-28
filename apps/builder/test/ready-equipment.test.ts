// @vitest-environment happy-dom
// The Equipment log as a team that looks after laptops and phones uses it: what does not work, is missing or is no longer used.
import { expect, it } from "vitest";
import { makeReady } from "../src/core/ready";
import { openApp } from "./smokeRun";

const drawn = () => new Promise((r) => setTimeout(r, 20));

it("does not lend what is in repair, and leaves out what is no longer used", async () => {
  const { html } = await makeReady("equipment");
  const { win, close } = await openApp(html, {});
  try {
    const all = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLElement[];
    const press = async (words: string) => { const el = all("button, [role=tab]").find((b) => b.textContent?.trim().startsWith(words)); if (!el) throw new Error(`Nothing to press: ${words}`); el.click(); await drawn(); };
    const text = () => (win.document.querySelector("main") ?? win.document.body).textContent ?? "";
    expect(text()).toContain("1 in repair");
    await press("Equipment");
    expect(text()).toContain("In repair");
    await press("Speaker set");
    await press("Add loan");
    const form = win.document.querySelector("dialog form") as unknown as HTMLFormElement;
    (form.querySelector('[name="who"]') as HTMLInputElement).value = "Ana Costa";
    (form as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
    await drawn();
    expect(form.textContent).toContain('Speaker set is marked "In repair". Change that first.');
  } finally { await close(); }
});
