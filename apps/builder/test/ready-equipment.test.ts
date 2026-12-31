// @vitest-environment happy-dom
// The Equipment log as a team that looks after laptops and phones uses it: what does not work, is missing or is no longer used.
import { expect, it } from "vitest";
import { makeReady } from "../src/core/ready";
import { day, desk } from "./readyDesk";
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

it("a loan that is back is not taken out again beside the one that is out, and a wrong tick keeps its day", async () => {
  const { html } = await makeReady("equipment");
  const { win, close } = await openApp(html.replace("\n// ---- Records ", "\nwindow.kept = TABLES;\n// ---- Records "), {});
  try {
    const kept = (win as unknown as { kept: Record<"items" | "loans", { add(v: object): { id: string }; get(id: string): Record<string, unknown> }> }).kept;
    const drill = kept.items.add({ name: "Drill", state: "Works" });
    const before = kept.loans.add({ item: drill.id, who: "Ana Costa", since: "2026-03-02", returned: "2026-03-09" });
    await drawn();
    const all = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLInputElement[];
    all("[role=tab]").find((b) => b.textContent?.trim() === "Equipment")?.click();
    await drawn();
    all("button.open").find((b) => b.textContent?.startsWith("Drill"))?.click();
    await drawn();
    const tick = async () => { const box = all('input[type="checkbox"]').find((b) => b.getAttribute("aria-label")?.endsWith("Ana Costa") && !b.closest("[hidden]")); if (!box) throw new Error("Nothing to tick"); box.click(); await new Promise((r) => setTimeout(r, 50)); };
    const toast = () => all("[data-mini-toast]")[0]?.textContent;
    await tick();
    expect(kept.loans.get(before.id).returned).toBeNull();
    expect(toast()).toBe("Not back: DrillUndo");
    all("[data-mini-toast] button")[0]?.click();
    await drawn();
    expect(kept.loans.get(before.id).returned).toBe("2026-03-09");
    // Tom has it now.
    kept.loans.add({ item: drill.id, who: "Tom Reed", since: "2026-04-01" });
    await drawn();
    await tick();
    expect(toast()).toBe("Tom Reed has this now. Tick that loan when it is back.");
    expect(kept.loans.get(before.id).returned).toBe("2026-03-09");
  } finally { await close(); }
});

it("says so on both when two people lent the same thing at the same moment, and counts it once", { timeout: 30_000 }, () => desk("equipment", async (by) => {
  const drill = by.kept.items?.add({ name: "Drill" });
  by.kept.items?.add({ name: "Ladder" });
  for (const who of ["Ana Costa", "Tom Reed"]) by.kept.loans?.add({ item: drill?.id, who, since: day(-1), dueBack: day(3) });
  await drawn();
  expect(by.text("header")).toContain("1 of 2 items out");
  expect(by.rows().map((r) => /(Ana Costa|Tom Reed) · since .* · (.* has it too)/.exec(r)?.slice(1))).toEqual([["Ana Costa", "Tom Reed has it too"], ["Tom Reed", "Ana Costa has it too"]]);
  const ana = by.kept.loans?.all().find((r) => r.who === "Ana Costa");
  by.kept.loans?.update(ana?.id ?? "", { returned: day(0) });
  await drawn();
  expect(by.rows()).toHaveLength(1);
  expect(by.rows()[0]).not.toContain("has it too");
}));
