// @vitest-environment happy-dom
// The ready-made Site visits used by one person and by a team: a visit that is planned, what was found there, and what somebody fixed
// and somebody else looks at.
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { makeReady } from "../src/core/ready";
import type { AppDraft, Draft } from "../src/core/types";
import { office } from "./office";
import { desk } from "./readyDesk";
import { drawn } from "./readyHands";

const wait = (what: () => void) => vi.waitFor(what, { timeout: 6000, interval: 10 });
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-"); };
const draft = async (): Promise<Draft> => {
  const { html, header } = await makeReady("visits");
  return { ...withApp(draftOf("focus"), { html, header, turns: [], head: -1, snapshots: {} } as unknown as AppDraft), name: "Site visits" } as Draft;
};
type Person = ReturnType<ReturnType<typeof office>["person"]>;

/** What a person does in the app, by the words they read. */
function hands(p: Person) {
  const all = <T extends HTMLElement = HTMLElement>(at: string) => [...p.win.document.querySelectorAll(at)] as unknown as T[];
  const up = (d: Element | null) => (d as unknown as { open: boolean } | null)?.open === true;
  /** What can be pressed now: with a dialog open, only what is in it. */
  const seen = (el: HTMLElement) => !el.closest("[hidden]") && up(el.closest("dialog")) === all("dialog").some(up) && (!el.closest("dialog") || up(el.closest("dialog")));
  const buttons = () => all("button").filter(seen);
  const self = {
    text: () => all("main > :not([hidden])").filter((el) => el.tagName !== "NAV").map((el) => (el.id === "record" || el.dataset.tab !== undefined || el.tagName === "HEADER" ? el.textContent : "")).join(" ").replace(/\s+/g, " ").trim(),
    press: (words: string) => wait(() => { const el = buttons().find((b) => b.textContent?.trim().startsWith(words)); if (!el) throw new Error(`Nothing to press: ${words}. There is: ${buttons().map((b) => b.textContent?.trim()).join(" | ")}`); el.click(); }),
    names: () => all("#record-quick button:not(.mk-pin)").map((b) => b.textContent),
    asks: () => all("dialog [name]").map((x) => x.getAttribute("name")),
    fill: (values: Record<string, string>) => {
      for (const [name, value] of Object.entries(values)) {
        const el = all<HTMLSelectElement>(`dialog [name="${name}"]`)[0];
        if (!el) throw new Error(`No field ${name}`);
        el.value = el.tagName === "SELECT" ? ([...el.options].find((o) => o.textContent === value)?.value ?? value) : value;
      }
      const form = all("dialog form")[0] as unknown as { dispatchEvent(e: unknown): void };
      form.dispatchEvent(new p.win.Event("submit", { bubbles: true, cancelable: true }));
    },
    tick: () => { const box = all<HTMLInputElement>("input.tick").filter(seen)[0]; if (!box) throw new Error("Nothing to tick"); box.click(); },
  };
  return self;
}
const alone = async () => {
  const h = hands(office(await draft()).person("Me", "member", { team: false }));
  // Its records are there: until then nothing listens to a press.
  await wait(() => expect(h.text()).toContain("Screw the stair rail"));
  return h;
};
const place = async (h: ReturnType<typeof hands>) => { await h.press("Places"); await h.press("New place"); h.fill({ place: "Harbour House" }); await wait(() => expect(h.text()).toContain("No visit yet")); };

describe("Site visits for one person", { timeout: 30_000 }, () => {
  it("plans a visit, which then is the next one, and takes no day to come for a visit that was made", async () => {
    const h = await alone();
    await place(h);
    await h.press("Visits"); await h.press("New visit");
    // The app names a visit itself, so the form does not ask for one.
    expect(h.asks()).toEqual(["place", "date", "by", "result", "whatISaw", "photos"]);
    h.fill({ place: "Harbour House", date: day(3), by: "Ben" });
    expect(h.text()).not.toContain("Planned");
    h.fill({ result: "Planned" });
    await wait(() => expect(h.text()).toMatch(/Planned1.*Harbour House, .*Ben/));
    await h.press("Places"); await h.press("Harbour House");
    await wait(() => expect(h.text()).toMatch(/Next visit[^·]* · Ben/));
  });
  it("keeps what has to be fixed when the visit it was found on is removed, and knows the place", async () => {
    const h = await alone();
    await place(h);
    await h.press("Harbour House"); await h.press("Add visit"); h.fill({ result: "Something to fix" });
    await h.press("Harbour House, "); await h.press("Add repair");
    h.fill({ what: "Fasten the rail" });
    await wait(() => expect(h.text()).toMatch(/Fasten the rail.*Harbour House/));
    await h.press("Edit"); await h.press("Remove");
    await h.press("To fix");
    await wait(() => expect(h.text()).toMatch(/1 to fix.*Fasten the rail.*Harbour House/));
  });
  it("calls a place fine again only when all that was found there is done, also after a later visit", async () => {
    const h = await alone();
    await place(h);
    await h.press("Harbour House"); await h.press("Add visit"); h.fill({ result: "Not safe" });
    await h.press("Harbour House, "); await h.press("Add repair"); h.fill({ what: "Fasten the rail" });
    await h.press("Visits"); await h.press("New visit"); h.fill({ place: "Harbour House", result: "All fine" });
    await h.press("Places");
    await wait(() => expect(h.text()).toMatch(/1 to fix.*Not safe/));
    await h.press("To fix"); h.tick(); await h.press("Places");
    await wait(() => expect(h.text()).toMatch(/Harbour HouseLast visit.*All fine/));
  });
  it("needs nobody to look at it when nobody else is there", async () => {
    const h = await alone();
    await place(h);
    await h.press("To fix"); await h.press("New repair"); h.fill({ what: "Oil the gate", place: "Harbour House" });
    await wait(() => expect(h.text()).toContain("Oil the gate"));
    h.tick();
    await wait(() => expect(h.text()).toContain("Nothing to fix"));
    expect(h.text()).not.toContain("to check");
  });
});

describe("Site visits in a team", () => {
  it("waits for somebody to sign it off, who can send it back", async () => {
    const o = office(await draft()), ana = o.person("Ana"), ben = o.person("Ben");
    const bar = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
    await bar(ana, "Only you"); ana.press("Share"); await bar(ana, "Share this app"); ana.press("Share with Sales"); await bar(ana, "Shared with Sales");
    await bar(ben, "Ana shares"); ben.press("Open the shared records"); await bar(ben, "Shared with");
    const a = hands(ana), b = hands(ben);
    await place(a);
    await a.press("To fix"); await a.press("New repair"); a.fill({ what: "Oil the gate", place: "Harbour House", who: "Ben" });
    await b.press("To fix");
    await wait(() => expect(b.text()).toContain("Oil the gate"));
    await b.press("Oil the gate"); expect(b.names()).toEqual(["Fixed"]); await b.press("Fixed");
    await wait(() => expect(a.text()).toMatch(/0 to fix · 1 to check.*To check1Oil the gate/));
    await a.press("Oil the gate"); expect(a.names()).toEqual(["Sign off", "Send back"]); await a.press("Send back");
    await wait(() => expect(b.text()).toMatch(/1 to fix.*Oil the gate.*Sent back/));
    await b.press("Fixed");
    await wait(() => expect(a.names()).toEqual(["Sign off", "Send back"]));
    await a.press("Sign off");
    await wait(() => expect(b.text()).toMatch(/0 to fix.*Done · Harbour House.*Checked byAna/));
    expect(b.names()).toEqual([]);
  }, 30_000);
});

it("a planned visit that nobody made waits no longer once somebody was there, and a visit has the name its place has now", () => desk("visits", async (by) => {
  const place = by.kept.places?.add({ place: "Old hall", checkEvery: 30 }).id as string;
  by.kept.visits?.add({ place, date: day(-20), result: "Planned", name: "Old hall, then" });
  const row = () => by.rows().find((x) => x.includes("hall"));
  await by.press("Places");
  expect(row()).toContain("20 days late");
  by.kept.visits?.add({ place, date: day(-5), result: "All fine", name: "Old hall, then" });
  by.kept.places?.update(place, { place: "New hall" });
  await drawn();
  expect(row()).not.toContain("late");
  await by.press("Visits");
  expect(by.rows().filter((x) => x.includes("New hall"))).toHaveLength(2);
  // One that is planned after that is the next one.
  by.kept.visits?.add({ place, date: day(1), result: "Planned", name: "New hall, tomorrow" });
  await by.press("Places");
  expect(row()).toContain("Tomorrow");
}));
