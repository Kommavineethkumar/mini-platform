// @vitest-environment happy-dom
// Days away over a real Portal: what a person just shared can be changed at once, in the same window. Skips itself without
// MINI_E2E_BINARY (tools/e2e/two-people.ts).
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { AwayValue } from "../src/away";

const APP = "dev.mini.schedule";

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha shares days away and changes them straight away, and is not told that somebody else did", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP], project: "Launch" });
  let end = () => {};
  const dialog = () => document.querySelector<HTMLElement>('.mini-dialog[role="dialog"]');
  const press = async (text: string) => (await until(`“${text}”`, () => [...document.querySelectorAll<HTMLButtonElement>('button, [role="menuitem"]')].find((b) => (b.getAttribute("aria-label")?.startsWith(text) || b.textContent?.trim().startsWith(text)) && !b.disabled))).click();
  const words = async (text: string) => {
    const input = await until("the words", () => { const l = [...(dialog()?.querySelectorAll("label") ?? [])].find((x) => x.textContent?.startsWith("A few words")); return l && document.getElementById(l.getAttribute("for") ?? "") as HTMLInputElement | null; });
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
  };
  const closed = () => until("the dialog to close", () => !dialog());
  try {
    const ma = await t.of("Asha").mini(APP), mb = await t.of("Ben").mini(APP);
    vi.resetModules();
    vi.doMock("@mini/sdk", async (load) => ({ ...await load<object>(), mini: ma }));
    const { render, h } = await import("preact");
    const { App } = await import("../src/App");
    const root = document.body.appendChild(document.createElement("div"));
    render(h(App, {}), root);
    end = () => { render(null, root); root.remove(); };
    const forBen = await mb.collab.room<AwayValue>("schedule-away");
    await press("More");
    await press("Say you are away");
    await words("Back soon");
    await press("Share with everyone");
    await closed();
    await until("Ben to have it", () => forBen.entries().length === 1);
    await press("More");
    await press("Your days away");
    await press("Change ");
    await words("Back tomorrow");
    await press("Save for everyone");
    await closed();
    await until("Ben to have the change", () => forBen.entries()[0]?.value.words === "Back tomorrow");
    expect(forBen.entries()).toHaveLength(1);
  } finally {
    end();
    vi.doUnmock("@mini/sdk");
    await t.end();
  }
}, 60_000);
