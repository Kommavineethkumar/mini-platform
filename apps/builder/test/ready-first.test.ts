// @vitest-environment happy-dom
// The first thing a person writes in a ready-made app for a team is theirs and is kept, whatever example the form offers beside it.
import { expect, it } from "vitest";
import { makeReady, READY } from "../src/core/ready";
import { openApp } from "./smokeRun";

type Row = Record<string, unknown> & { demo?: boolean };
const drawn = () => new Promise((r) => setTimeout(r, 20));

const TEAMS = (await Promise.all(READY.map(async (r) => ({ id: r.id, html: (await makeReady(r.id)).html }))))
  .filter(({ html }) => html.includes("\nconst PARTS =") && html.includes("Added to the examples") && html.includes('id="new"'));

// New entry in Branch stock is a list of the items that are there, and On call and Notices have forms of their own.
it.each(TEAMS.filter(({ id }) => !["branches", "oncall", "notices"].includes(id)).map((a) => [a.id, a.html] as const))("%s", { timeout: 60_000 }, async (_id, html) => {
  const { win, close } = await openApp(html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS ="), { "app:me": JSON.stringify("Tom Reed") });
  try {
    const doc = win.document, kept = (win as unknown as { kept: Record<string, { all(): Row[] }> }).kept;
    (doc.getElementById("new") as unknown as HTMLElement).click();
    await drawn();
    for (let i = 0; i < 4; i++) {
      const open = doc.querySelector("dialog[open]");
      const form = open?.querySelector("form");
      if (!open || !form) break;
      for (const el of [...open.querySelectorAll("input, textarea, select")] as unknown as HTMLInputElement[]) {
        if (el.closest("[hidden]") || el.value) continue;
        if (el.tagName === "SELECT") { const some = [...(el as unknown as HTMLSelectElement).options].find((o) => o.value); if (some) { el.value = some.value; el.dispatchEvent(new win.Event("change", { bubbles: true }) as unknown as Event); } }
        else if (el.type === "date") el.value = "2027-01-04";
        else if (el.type === "datetime-local") el.value = "2027-01-04T09:00";
        else if (el.type === "text" || el.tagName === "TEXTAREA") el.value = "Quokka";
      }
      form.dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
      await drawn();
    }
    const mine = Object.values(kept).flatMap((t) => t.all()).filter((r) => JSON.stringify(r).includes("Quokka"));
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.filter((r) => r.demo)).toEqual([]);
  } finally { await close(); }
});
