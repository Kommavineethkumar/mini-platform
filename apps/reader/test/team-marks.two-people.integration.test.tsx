// @vitest-environment happy-dom
// Team highlights between three people, each with their own Mini and one Portal between them: tools/e2e/two-people.ts. The
// PDF is the same file under another name on each computer; only the drawing of its pages is a stand-in (team-kit.tsx).
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import { LINES, openReader, type Page } from "./team-kit";

const APP = "dev.mini.reader", SPACE = "team-highlights";
const pages: Page[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); vi.doUnmock("../src/pdf"); vi.doUnmock("../src/view/PageScroller"); });

it.skipIf(!process.env.MINI_E2E_BINARY)("a highlight, its note and a reply reach the others, forged ones do not, a viewer only reads, and stopping takes them back", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const [a, b, v] = await Promise.all(["Asha", "Ben", "Vic"].map((n) => t.of(n).mini(APP, { labsTeamMarks: true })));
    if (!a || !b || !v) throw new Error("nobody");
    const open = async (m: object, path: string) => { const p = await openReader(m, path); pages.push(p); return p; };
    const asha = await open(a, "plan.pdf");
    // What the space holds, asked of the Portal as Ben: nothing before Asha agrees.
    const look = await b.collab.room<{ quote?: string; note?: string }>(SPACE, { presenceMs: 0, notifySetConfirmation: true });
    await asha.highlight(0);
    await new Promise((r) => setTimeout(r, 1500));
    expect(look.entries()).toEqual([]);

    await asha.press("More");
    await asha.press("Share highlights with Launch…");
    await act(async () => { asha.root.querySelectorAll<HTMLInputElement>('.mini-dialog input[type="radio"]')[1]?.click(); });
    await asha.press("Share highlights");
    await asha.says("Shared with Launch.");
    await until("Asha's highlight on the Portal", () => look.entries().length === 2);
    expect(JSON.stringify(look.entries())).not.toContain("plan.pdf");

    const ben = await open(b, "Copy of the plan.pdf"), vic = await open(v, "p.pdf");
    for (const p of [ben, vic]) { await p.says("Asha shared 1 highlight in this document"); await p.press("Show"); await p.says("Asha"); }
    expect(ben.root.querySelector(".team-card .study-quote")?.textContent).toBe(LINES[0]);
    expect(ben.all(".mark[data-peer-hue]")).toHaveLength(1);
    expect(vic.button(/^Reply to/)).toBeUndefined();
    await vic.says("You can look at your teammates' highlights here");
    expect(look.entries().every((e) => e.by === t.of("Asha").id)).toBe(true); // looking left nothing

    // A note written later, and a reply to it.
    await act(async () => { asha.root.querySelector<HTMLElement>(".study-card")?.focus(); });
    await asha.type(asha.root.querySelector(".study-card textarea"), "Is this firm?");
    for (const p of [ben, vic]) await p.says("Is this firm?");
    await ben.press("Reply to Asha's highlight");
    await ben.type(ben.root.querySelector(".team-write textarea"), "Dana says yes");
    await ben.press("Send");
    for (const p of [asha, vic]) await p.says("Dana says yes");
    expect(asha.button("Remove your reply")).toBeUndefined();

    // Ben writes in Asha's name, straight to the Portal: nobody is shown it.
    const real = look.entries().find((e) => e.id.startsWith("mark:"));
    if (!real) throw new Error("no highlight");
    await look.update(real.id.replace(/x[a-z0-9]{10}$/, `x${"0".repeat(10)}`), { ...real.value, quote: "Forged words" });
    await until("the forged entry on the Portal", () => look.entries().some((e) => e.value.quote === "Forged words"));
    await new Promise((r) => setTimeout(r, 1200));
    for (const p of [asha, vic]) expect(p.root.textContent).not.toContain("Forged words");

    await asha.press("Stop sharing…");
    await asha.press("Stop sharing");
    await asha.says("Only you see your highlights.");
    for (const p of [ben, vic]) await until("gone", () => !p.all(".team-card").length && !p.all(".mark[data-peer-hue]").length);
    // Ben's own reply to it goes with it, taken away by his Reader; Asha still has her highlight.
    await until("nothing of Asha's or to her left", () => !look.entries().some((e) => e.by === t.of("Asha").id || e.id.startsWith("reply:")));
    expect(asha.all(".study-card")).toHaveLength(1);
    look.close();
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 120_000);
