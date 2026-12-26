// @vitest-environment happy-dom
// What waits for Ben, in his widget: the real worker over the copy his own page left on his computer, a real Portal and a real Mini
// for each person. tools/e2e/two-people.ts.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { askId } from "../src/askHelp";
import { dayString, plusDays } from "../src/days";
import { answerId, handoverId, ROOM as HANDS, type HandValue } from "../src/handover";
import { helpId, ROOM as WAY, type RoomValue, wayKey } from "../src/openBlockers";

const APP = "dev.mini.checkin";
const pages: { leave(): Promise<void> }[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** Check-ins as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini) {
  vi.resetModules();
  const told = new Set<(p: Record<string, unknown>) => void>();
  // The shell hands a press on the widget over; nothing else of `mini` is pretended.
  const led = new Proxy(mini, { get: (of, name) => name === "onViewParams" ? (go: (p: Record<string, unknown>) => void) => { told.add(go); return () => { told.delete(go); }; } : Reflect.get(of, name) });
  vi.doMock("@mini/sdk", async importOriginal => ({ ...await importOriginal<object>(), mini: led }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(App, {}), root); });
  const page = {
    root,
    leave: async () => { await act(async () => { render(null, root); }); root.remove(); },
    open: async (waits: string) => { await act(async () => { for (const go of told) go({ waits }); }); },
    press: async (want: RegExp) => { const b = await until(`button ${want}`, () => [...root.querySelectorAll<HTMLElement>("button")].find(x => want.test(x.getAttribute("aria-label") ?? x.textContent?.trim() ?? ""))); await act(async () => { b.click(); }); },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch(e => { throw new Error(`${e.message}\n${root.textContent}`); }),
  };
  pages.push(page);
  return page;
}
interface Line { title: string; subtitle: string; open: { params?: { waits: string } } }

it.skipIf(!process.env.MINI_E2E_BINARY)("Ben's widget says what Asha waits for, leads to the line, and stops once he has answered", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), [a, b] = await Promise.all([asha.mini(APP), ben.mini(APP)]);
    const widget = async () => { const w = await b.call("checkin.widget.latest.v1", {}) as { items?: Line[]; glance?: { text: string } }; return { lines: (w.items ?? []).filter(i => i.open.params), glance: w.glance?.text }; };
    const posted = await a.portal.request(asha.account, "POST", `projects/${t.project}/updates`, { health: "at_risk", body: "## Completed\nNone\n\n## Up next\n- Ship\n\n## Blockers\n- Waiting on API keys", syncProjectHealth: false }) as { update: { id: string } };
    const key = wayKey(asha.id, "waiting on api keys"), way = await a.collab.room<RoomValue>(WAY, { scope: "team" }), hands = await a.collab.room<HandValue>(HANDS, { scope: "team" });
    await way.update(askId(key, ben.id), { kind: "ask", who: asha.id, words: "waiting on api keys", name: "Asha", to: ben.id, toName: "Ben", on: posted.update.id });
    // Ben has not looked yet, so this computer knows of nothing and says nothing.
    expect((await widget()).lines).toEqual([]);

    const pb = await pageOf(b);
    await pb.says("Asha needs you");
    await hands.update(handoverId(asha.id), { kind: "handover", name: "Asha", back: plusDays(dayString(Date.now()), 3), lines: [{ id: "l1", text: "Book the room", to: { id: ben.id, name: "Ben" }, n: 1 }] });
    await pb.says("Asha hands you 1 thing");
    const both = await until("both in the widget", async () => { const w = await widget(); return w.lines.length === 2 ? w : null; });
    expect(both.lines.map(l => [l.title.replace(/ until .*/, ""), l.subtitle])).toEqual([["Asha needs you", "Waiting on API keys"], ["Asha hands you 1 thing", "Book the room"]]);
    expect(both.glance).toBe("2 things wait for you");

    await pb.open(both.lines[1]?.open.params?.waits ?? "");
    await until("the focus on its answer", () => document.activeElement?.getAttribute("aria-label") === "I have it: “Book the room”");
    await pb.press(/^I have it: “Book the room”/);
    await until("Asha has the answer", () => hands.get(answerId("l1", ben.id))?.by === ben.id);
    expect((await until("one left", async () => { const w = await widget(); return w.lines.length === 1 ? w : null; })).glance).toBe("Asha needs you");

    // Ben answers with no network. It has not reached Asha, and still he is not asked again.
    await ben.offline();
    await pb.press(/^On it: “Waiting on API keys”/);
    await until("it waits on Ben’s computer", () => way.get(helpId(key, ben.id)) === undefined && /Asha sees that you are on it/.test(pb.root.textContent ?? ""));
    await ben.online();
    await until("Asha has that one too", () => way.get(helpId(key, ben.id))?.by === ben.id);
    await until("nothing left", async () => (await widget()).lines.length === 0);
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);
