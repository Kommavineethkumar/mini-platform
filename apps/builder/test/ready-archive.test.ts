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
    expect(all("[data-archiver]")[0]?.previousElementSibling?.id).toBe("editor-remove");
    await press("Archive");
    expect(text()).not.toContain("Speaker set");
    expect(all("#record")[0]?.hidden).toBe(true);
    // The search says that it has one more.
    const box = all("input[type=search]").find((x) => !x.closest("[hidden]")) as HTMLInputElement;
    const look = async (words: string) => { box.value = words; (box as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event("input", { bubbles: true })); await drawn(); };
    const archived = () => all("button").find((b) => b.textContent === "Archived: 1");
    expect(archived()).toBeUndefined();
    await look("speaker");
    expect(archived()?.hidden).toBe(false);
    await look("");
    await press("Undo");
    await press("Equipment");
    expect(text()).toContain("Speaker set");
  } finally { await close(); }
});

it("has no Archive on a new record", async () => {
  const { html } = await makeReady("equipment");
  const { win, close } = await openApp(html, {});
  try {
    const all = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLElement[];
    all("button").find((b) => b.id === "add")?.click();
    await drawn();
    expect(all("dialog[open]")).toHaveLength(1);
    expect(all("[data-archiver]")[0]?.hidden).toBe(true);
  } finally { await close(); }
});

it("says in a summary what is archived and not counted, and counts it when asked", async () => {
  const { html } = await makeReady("stock");
  const { win, close } = await openApp(html, {});
  try {
    const all = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLElement[];
    const press = async (words: string) => { const el = all("button, [role=tab]").find((b) => !b.closest("[hidden]") && b.textContent?.trim().startsWith(words)); if (!el) throw new Error(`Nothing to press: ${words}`); el.click(); await drawn(); };
    const items = () => all("#worth .result").find((x) => x.textContent?.startsWith("Items"))?.querySelector("strong")?.textContent;
    await press("Worth");
    const before = Number(items());
    expect(before).toBeGreaterThan(2);
    expect(all("#worth")[0]?.textContent).not.toContain("archived");
    await press("Stock");
    const names = () => all("#all .open").length;
    expect(names()).toBe(before);
    all("#all .open")[0]?.click();
    await drawn();
    await press("Edit");
    await press("Archive");
    await press("Worth");
    expect([items(), all("#worth .toolbar")[0]?.textContent]).toEqual([String(before - 1), "1 archived item not counted here.Count it"]);
    await press("Count it");
    expect([items(), all("#worth .toolbar")[0]?.textContent]).toEqual([String(before), "1 archived item counted here.Leave it out"]);
    // Only the summary: the list is as it was.
    await press("Stock");
    expect(names()).toBe(before - 1);
    await press("Worth");
    expect(items()).toBe(String(before));
    await press("Leave it out");
    expect(items()).toBe(String(before - 1));
  } finally { await close(); }
});
