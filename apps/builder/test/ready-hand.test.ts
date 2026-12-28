// @vitest-environment happy-dom
// The order by hand and the pins in a ready-made app (core/app/hand.ts, core/ready/app.txt), as a person uses them in its lists.
import { expect, it } from "vitest";
import { makeReady } from "../src/core/ready";
import { openApp } from "./smokeRun";

const drawn = () => new Promise((r) => setTimeout(r, 60));

it("orders a list by hand and pins from the record's page", async () => {
  const { html } = await makeReady("equipment");
  const { win, close } = await openApp(html, {});
  try {
    const all = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLElement[];
    const press = async (words: string, at = "button, [role=tab]") => { const el = all(at).find((b) => b.textContent?.trim().startsWith(words)); if (!el) throw new Error(`Nothing to press: ${words}`); el.click(); await drawn(); };
    await press("Equipment");
    const list = all("ul").find((u) => !u.closest("[hidden]") && u.querySelector('[data-key^="open "]')) as HTMLElement, box = `#${list.closest("[id$=-list]")?.id}`;
    const rows = () => all(`${box} li`).map((n) => n.querySelector('[data-key^="open "]')?.getAttribute("data-key"));
    const first = rows();
    expect(first.length).toBeGreaterThan(3);
    expect(all(".mk-grip")).toHaveLength(0);
    await press("By hand", '[data-key="order items"]');
    expect(all(`${box} .mk-grip`)).toHaveLength(first.length);
    // Examples can be put in order too, so that a person can try it before there is anything of their own.
    const before = rows(), last = before.at(-1) as string, grip = all(`${box} .mk-grip`).at(-1) as HTMLElement;
    grip.click();
    await press("Move to the top", ".mk-put button");
    const group = all(`${box} ul`)[0] as HTMLElement;
    expect(rows().filter((x) => x !== last)).toEqual(before.filter((x) => x !== last));
    expect(rows().indexOf(last)).toBeLessThanOrEqual(before.indexOf(last));
    expect(group.querySelector(".mk-pinned")).toBeNull();
    // The page of a record has the pin, and the list then starts with it.
    (all(`${box} [data-key="${last}"]`)[0] as HTMLElement).click();
    await drawn();
    await press("Pin", "#record-quick .mk-pin");
    expect(all("#record-quick .mk-pin")[0]?.textContent).toBe("Pinned");
    await press("Equipment");
    expect(rows()[0]).toBe(last);
    expect(all(`${box} li`)[0]?.querySelector(".mk-pinned")).not.toBeNull();
  } finally { await close(); }
});
