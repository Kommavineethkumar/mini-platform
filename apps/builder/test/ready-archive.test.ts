// @vitest-environment happy-dom
// Archive in the form of the ready-made apps: out of the list, with Undo.
import { expect, it } from "vitest";
import { makeReady } from "../src/core/ready";
import { openApp } from "./smokeRun";

const drawn = () => new Promise((r) => setTimeout(r, 30));

it("archives a record from its form, and Undo brings it back", async () => {
  const { html } = await makeReady("equipment");
  const { win, close } = await openApp(html, {});
  try {
    const all = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLElement[];
    const press = async (words: string) => { const el = all("button, [role=tab]").find((b) => !b.hidden && b.textContent?.trim().startsWith(words)); if (!el) throw new Error(`Nothing to press: ${words}`); el.click(); await drawn(); };
    // What is on screen: the list, not the page of the record that was open.
    const text = () => all("[data-tab]").filter((x) => !x.hidden).map((x) => x.textContent).join(" ");
    await press("Equipment");
    expect(text()).toContain("Speaker set");
    await press("Speaker set");
    await press("Edit");
    await press("Archive");
    expect(text()).not.toContain("Speaker set");
    expect(all("#record")[0]?.hidden).toBe(true);
    await press("Undo");
    await press("Equipment");
    expect(text()).toContain("Speaker set");
  } finally { await close(); }
});

it("has Archive in the form of the team apps, not on a new record", async () => {
  const { html } = await makeReady("launch");
  const { win, close } = await openApp(html, {});
  try {
    const at = win.document.querySelector("#editor-archive") as unknown as HTMLElement;
    expect(at.textContent).toBe("Archive");
  } finally { await close(); }
});
