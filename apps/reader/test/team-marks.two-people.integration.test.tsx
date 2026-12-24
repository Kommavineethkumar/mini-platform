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

it.skipIf(!process.env.MINI_E2E_BINARY)("a highlight, its note and a reply reach the others, on the page and in the reading view, what came while away is new, forged ones do not, a viewer only reads, and stopping takes them back", async () => {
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

    let ben = await open(b, "Copy of the plan.pdf");
    const vic = await open(v, "p.pdf");
    for (const p of [ben, vic]) { await p.says("Asha shared 1 highlight in this document"); await p.press("Show"); await p.says("Asha"); }
    expect(ben.root.querySelector(".team-card .study-quote")?.textContent).toBe(LINES[0]);
    expect(ben.all(".mark[data-peer-hue]")).toHaveLength(1);
    // The same highlight in the reading view, from the words of Ben's own file: washed, with a mark that opens the card.
    const turn = () => act(async () => { ben.root.querySelector(".reader")?.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true, cancelable: true })); });
    await turn();
    await until("Asha's words in Ben's reading view", () => ben.all(".reflow .team-words").map((e) => e.textContent).join() === LINES[0]);
    await ben.press(/^Open the highlight by Asha: /);
    await until("her card open", () => !!ben.root.querySelector(".team-card[data-focused]"));
    await turn();
    expect(ben.all(".note-new")).toEqual([]); // there the first time: not new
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

    // What came while Ben's Reader was closed is new to him when he opens the file again, and only on this computer.
    const known = JSON.stringify(look.entries().map((e) => e.id).sort());
    await new Promise((r) => setTimeout(r, 500));
    await ben.leave();
    await asha.highlight(1);
    await until("Asha's second highlight on the Portal", () => look.entries().length === JSON.parse(known).length + 1);
    ben = await open(b, "Copy of the plan.pdf");
    await until("one new from Asha", () => ben.said().includes("1 new from Asha."));
    await ben.press("More");
    await act(async () => { ben.all('[role="menuitem"]').find((r) => r.textContent?.includes("(1 new)"))?.click(); });
    await ben.press("Show next");
    expect(document.activeElement?.querySelector(".study-quote")?.textContent).toBe(LINES[1]);
    expect(document.activeElement?.querySelector(".note-new")).toBeTruthy();
    expect(look.entries().filter((e) => e.by === t.of("Ben").id).map((e) => e.id.split(":")[0])).toEqual(["reply"]); // his looking left nothing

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
    expect(asha.all(".study-card")).toHaveLength(2);
    look.close();
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 120_000);
