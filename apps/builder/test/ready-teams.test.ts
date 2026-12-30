// @vitest-environment happy-dom
// The ready-made apps made for a team, used as their plans say under DONE WHEN, and what holds for all of them.
import type { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { quickPlans } from "../src/core/app/quickActs";
import { readTables } from "../src/core/app/records";
import { findReady, makeReady, READY } from "../src/core/ready";
import { composePage } from "../src/core/ready/made";
import access from "../src/core/ready/pages/access";
import articles from "../src/core/ready/pages/articles";
import branches from "../src/core/ready/pages/branches";
import campaigns from "../src/core/ready/pages/campaigns";
import clientwork from "../src/core/ready/pages/clientwork";
import clienttrips from "../src/core/ready/pages/clienttrips";
import courses from "../src/core/ready/pages/courses";
import daily from "../src/core/ready/pages/daily";
import frontdesk from "../src/core/ready/pages/frontdesk";
import { endsByStart } from "../src/core/app/ends";
import garage from "../src/core/ready/pages/garage";
import helpers from "../src/core/ready/pages/helpers";
import homes from "../src/core/ready/pages/homes";
import hotel from "../src/core/ready/pages/hotel";
import incident from "../src/core/ready/pages/incident";
import interviews from "../src/core/ready/pages/interviews";
import jobs from "../src/core/ready/pages/jobs";
import launch from "../src/core/ready/pages/launch";
import legal from "../src/core/ready/pages/legal";
import machines, { WORDS } from "../src/core/ready/pages/machines";
import oncall from "../src/core/ready/pages/oncall";
import purchases from "../src/core/ready/pages/purchases";
import research from "../src/core/ready/pages/research";
import rooms from "../src/core/ready/pages/rooms";
import roadmap from "../src/core/ready/pages/roadmap";
import roomsPage from "../src/core/ready/pages/rooms.html?raw";
import runsheet from "../src/core/ready/pages/runsheet";
import samples from "../src/core/ready/pages/samples";
import shifts from "../src/core/ready/pages/shifts";
import signoffs from "../src/core/ready/pages/signoffs";
import sitelog from "../src/core/ready/pages/sitelog";
import starters from "../src/core/ready/pages/starters";
import support from "../src/core/ready/pages/support";
import { TEAMS } from "../src/core/ready/teams";
import { openApp } from "./smokeRun";

const day = (n: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d.toLocaleDateString("sv"); };
/** Runs a page and hands it over; what `as` finds wrong fails the test. The run that presses everything (smokeRun.ts) stays out of it. */
async function use(page: Parameters<typeof composePage>[0], as: (by: ReturnType<typeof hands>) => Promise<void>, seed: Record<string, string> = {}) {
  // `mini.can`, `mini.links` and whose times `mini.ends` goes by are asked of the window here, so that a test can say what somebody may do.
  const { win, close } = await openApp(composePage(page).html.replace("mini.can?.(", "window.can?.(").replaceAll("mini.links?.(", "window.links?.(").replaceAll("mini.ends?.(", `((name, end, start) => (${endsByStart})(mini.table(name), end, start, (id) => window.written?.(name, id)))(`), seed);
  try { await as(hands(win)); } finally { await close(); }
}
/** A page draws again a moment after its records changed. */
const drawn = () => new Promise((r) => setTimeout(r, 20));
const hands = (win: Window) => {
  const shown = (el: Element) => !el.closest("[hidden]") && (!el.closest("dialog") || (el.closest("dialog") as HTMLDialogElement).open);
  const every = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLInputElement[];
  const tell = (el: HTMLElement, type: string) => (el as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true }));
  const all = (at: string) => every(at).filter(shown).map((el) => (el.textContent ?? "").trim());
  /** Presses what is on the screen by its words, or by the name it has for a screen reader. */
  const press = async (words: string) => {
    const el = every("button, input[type=checkbox]").find((b) => shown(b) && (b.textContent?.trim() === words || b.getAttribute("aria-label") === words));
    if (!el) throw new Error(`Nothing to press: ${words}`);
    el.click();
    await drawn();
  };
  const type = (name: string, value: string) => {
    const el = every(`[name="${name}"]`).find(shown) ?? every(`#${name}`).find(shown);
    if (!el) throw new Error(`Nothing to type in: ${name}`);
    el.value = value; tell(el, "input"); tell(el, "change");
  };
  return {
    win, all, press, type, text: (at: string) => all(at).join("|"),
    /** Fills in the open form and sends it. */
    async fill(values: Record<string, string>) { for (const [k, v] of Object.entries(values)) type(k, v); const f = every("dialog form").find(shown); if (f) tell(f, "submit"); await drawn(); },
    async send(at: string) { tell(every(at)[0] as HTMLElement, "submit"); await drawn(); },
  };
};

type Kept = { add(v: object): { id: string }; update(id: string, v: object): void; all(): Array<Record<string, unknown>>; get(id: string): Record<string, unknown> | null };
/** Mini's own window around a record is closed to the page, so the test keeps it as it is made. */
function askedBy(win: unknown) {
  const windows: ShadowRoot[] = [], page = (win as { Element: typeof Element }).Element.prototype, attach = page.attachShadow;
  page.attachShadow = function (how) { const made = attach.call(this, how); windows.push(made); return made; };
  const open = (about: string) => windows.map((w) => w.querySelector("dialog[open]")).find((d) => d?.textContent?.includes(about));
  return {
    says: (about: string) => open(about)?.textContent ?? "",
    press: (about: string, label: string) => ([...(open(about)?.querySelectorAll("button") ?? [])].find((b) => b.textContent === label) as HTMLElement).click(),
  };
}

describe("the ready-made apps for a team", () => {
  it("are found by the words people use for them", () => {
    for (const [words, id] of [["onboarding", "starters"], ["tenant", "homes"], ["hotel", "hotel"], ["housekeeping", "hotel"], ["lost property", "hotel"], ["landlord", "homes"], ["property manager", "homes"], ["readiness", "launch"], ["outage", "incident"], ["run sheet", "runsheet"], ["conference", "runsheet"], ["event planner", "runsheet"], ["caterer", "runsheet"], ["offboarding", "access"], ["permissions", "access"], ["purchase", "purchases"], ["nda", "legal"], ["negotiation", "legal"], ["month end", "purchases"], ["scorecard", "interviews"], ["stocktake", "branches"], ["takings", "daily"], ["swap", "shifts"], ["campaign", "campaigns"], ["training", "courses"], ["workshop sign up", "courses"], ["certification", "courses"], ["helpdesk", "support"], ["saved answers", "support"], ["agency", "signoffs"], ["revision", "signoffs"], ["volunteering", "helpers"], ["who can help", "helpers"], ["school fair", "helpers"], ["sign up sheet", "helpers"], ["on call", "oncall"], ["standby", "oncall"], ["shift handover", "oncall"], ["reception", "frontdesk"], ["clinic", "frontdesk"], ["opening checklist", "frontdesk"], ["accountant", "clientwork"], ["tax return", "clientwork"], ["bookkeeper", "clientwork"], ["technician", "jobs"], ["mechanic", "garage"], ["garage", "garage"], ["car repair", "garage"], ["number plate", "garage"], ["field service", "jobs"], ["plumber", "jobs"], ["van", "jobs"], ["meeting rooms", "rooms"], ["room booking", "rooms"], ["double booked", "rooms"], ["user interviews", "research"], ["usability", "research"], ["roadmap", "roadmap"], ["what to build", "research"], ["backlog", "roadmap"], ["changelog", "roadmap"], ["product team", "roadmap"], ["travel agency", "clienttrips"], ["passport", "clienttrips"], ["itinerary", "clienttrips"], ["construction", "sitelog"], ["foreman", "sitelog"], ["landscaping", "sitelog"], ["proofread", "articles"], ["magazine", "articles"], ["newsroom", "articles"], ["lab samples", "samples"], ["laboratory", "samples"], ["specimen", "samples"], ["equipment booking", "machines"], ["microscope", "machines"], ["3d printer", "machines"], ["makerspace", "machines"]] as const) expect(findReady(words)[0]?.id, words).toBe(id);
    expect(READY.filter((r) => TEAMS.includes(r))).toHaveLength(TEAMS.length);
  });
  it.each(TEAMS.map((t) => t.id))("%s keeps its records in tables a team can share, with a place for who uses it", async (id) => {
    const { html } = await makeReady(id);
    expect(html).toContain("data-mini-tables");
    expect(html).toContain("data-mini-team");
    expect(html).not.toMatch(/\/\*together\*\/|<!--together-->|^\/\/together$/m);
  });

  it("asks every area, and wants a reason for a go that is not ready", { timeout: 60_000 }, async () => {
    await use(launch, async (by) => {
      await by.press("New launch");
      await by.fill({ name: "New website", day: day(10) });
      expect(by.text("#launch-name")).toBe("New website");
      expect(by.text("#examples")).toBe("");
      expect(by.text("#verdict")).toBe("0 of 7 ready");
      expect(by.text("#days-number")).toBe("10");
      await by.press("Ready: Price and terms");
      await by.press("Not ready: The announcement");
      await by.fill({ "say-text": "" });
      expect(by.text("#say-error")).toMatch(/Write what is missing/);
      await by.fill({ "say-text": "The picture is missing", "say-who": "Tom Reed" });
      expect(by.text("#verdict")).toBe("1 of 7 ready");
      expect(by.text(".missing")).toBe("The picture is missing");
      await by.press("Go");
      expect(by.text("#say-hint")).toMatch(/^6 areas are not ready/);
      await by.fill({ "say-text": "We go with the old picture" });
      expect(by.text("#verdict")).toBe("Go");
      expect(by.text("#why")).toMatch(/Decided by Tom Reed.*We go with the old picture/);
      await by.press("New launch");
      expect(by.text("#editor-why")).toBe("It starts with the areas of New website.");
    });
  });

  it("gives somebody new the usual steps, and moves them with the first day", { timeout: 60_000 }, async () => {
    await use(starters, async (by) => {
      await by.press("Somebody new");
      await by.fill({ name: "Sam Lee", start: day(7), buddy: "Tom Reed" });
      expect(by.text("#one-name")).toBe("Sam Lee");
      expect(by.all("#everybody strong")).toEqual(["Sam Lee"]);
      expect(by.all("#path .step")).toHaveLength(12);
      const lunch = () => by.all("#path .step").find((x) => x.includes("Lunch with the team")) ?? "";
      expect(lunch()).toContain("Tom Reed");
      const first = lunch();
      await by.press("Done: Tell the team who is coming");
      await by.press("Change");
      await by.fill({ start: day(9), buddy: "Ana Costa" });
      expect(lunch()).not.toBe(first);
      expect(lunch()).toContain("Ana Costa");
      expect(by.text("#one-day")).toBe("Starts in 9 days");
      await by.press("To do");
      expect(by.text("#todo-name")).toBe("11 steps to do");
      await by.press("The usual list");
      expect(by.all("#usual .step")).toHaveLength(12);
    });
  });
  it("takes a contract from the first question to its last day to cancel, with a yes for each draft", { timeout: 60_000 }, async () => {
    await use(legal, async (by) => {
      const stage = () => by.text("#one-stage"), next = () => by.text("#verdict");
      await by.press("Ask for a contract");
      await by.fill({ contract: "Coffee for the office", other: "Bluebird Roasters", brief: "No more than a year" });
      expect(by.text("#examples")).toBe("");
      expect(stage()).toBe("To draft");
      expect(by.text("#one-where")).toMatch(/Tom Reed asks/);
      await by.press("I look after it: Coffee for the office. Nobody has it yet");
      await by.press("Add a draft");
      await by.fill({ note: "The usual text" });
      expect(by.text("#editor .form-error")).toBe("Add the document or a link.");
      await by.fill({ page: "https://example.com/coffee-1" });
      expect(stage()).toBe("To check \u00b7 Draft 1");
      await by.press("Ask for a yes");
      await by.fill({ who: "Priya Rao, Tom Reed, priya rao", about: "The price" });
      expect(by.text("#verdict h3")).toBe("Waits for Priya Rao, Tom Reed");
      // Nobody is asked twice about one draft.
      await by.press("Add somebody"); await by.fill({ who: "tom reed" });
      expect(by.text("#editor .form-error")).toBe("tom reed is asked already.");
      await by.press("Cancel"); expect(by.text("#verdict h3")).toBe("Waits for Priya Rao, Tom Reed");
      expect(by.text("#verdict")).toContain("Add a draft");
      await by.press("Not yet: Tom Reed, Coffee for the office");
      await by.fill({});
      expect(by.text("#editor .form-error")).toBe("Write what has to change.");
      await by.fill({ said: "Six months are enough" });
      expect(stage()).toMatch(/^To change/);
      expect(next()).toMatch(/Tom Reed: Six months are enough/);
      // What somebody said last counts.
      await by.press("Yes after all: Tom Reed, Coffee for the office");
      expect(stage()).toMatch(/^Waits for a yes/);
      await by.press("Yes: Priya Rao, Coffee for the office");
      expect(by.text("#yes")).toMatch(/Priya Rao.*written down by Tom Reed/);
      expect(stage()).toMatch(/^To send/);
      await by.press("It is sent");
      await by.fill({});
      expect(stage()).toMatch(/^With them/);
      await by.press("They want changes");
      await by.fill({ said: "Tuesdays only" });
      expect(next()).toMatch(/Bluebird Roasters wants changes[\s\S]*Tuesdays only/);
      // Another draft needs its own yes, also when the other company wrote it.
      await by.press("They sent one");
      await by.fill({ page: "https://example.com/coffee-2" });
      expect(stage()).toBe("To check \u00b7 Draft 2");
      await by.press("Ask the same people again");
      expect(stage()).toMatch(/^Waits for a yes/);
      await by.press("Undo");
      await by.press("Ask the same people again");
      await by.press("Yes: Priya Rao, Coffee for the office");
      await by.press("Yes: Tom Reed, Coffee for the office");
      expect(stage()).toBe("To sign \u00b7 Draft 2");
      await by.press("It is signed");
      await by.fill({ goesOn: "Goes on until somebody cancels" });
      expect(by.text("#editor .form-error")).toBe("Choose the last day.");
      await by.fill({ ends: day(100), notice: "60", signedBy: "Lena Moss" });
      expect(by.text("#list-name")).toBe("1 signed contract");
      expect(stage()).toBe("Keep or cancel");
      expect(next()).toMatch(/Without a word it goes on [\s\S]*Signed .* by Lena Moss/);
      await by.press("Cancel it");
      await by.press("Copy the notice");
      expect((by.win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value).toMatch(/We cancel the contract "Coffee for the office", signed on .*\d{4}/);
      await by.press("Close");
      await by.press("They were told");
      expect(next()).toMatch(/^Ends [\s\S]*We told them/);
      await by.press("Add a promise");
      await by.fill({ duty: "Give back the machine", due: day(12) });
      await by.press("To do");
      expect(by.text("#todo")).toMatch(/^What we promised.*Give back the machine.*Coffee for the office/);
      await by.press("Done: Give back the machine");
      expect(by.text("#todo-name")).toBe("Nothing to do");
      await by.press("Signed");
      await by.press("Copy");
      const record = (by.win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value;
      expect(record).toMatch(/Draft 1: First draft[\s\S]*Priya Rao: yes, .*written down by Tom Reed[\s\S]*Draft 2: From Bluebird Roasters[\s\S]*Tom Reed: yes[\s\S]*Signed/);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("works out from the notice which contract has to be decided on, and moves it on when it went on", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(legal).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS ="), { "app:me": JSON.stringify("Ana Costa") });
    try {
      const { contracts } = (win as unknown as { kept: { contracts: { add(v: object): { id: string }; get(id: string): Record<string, unknown> } } }).kept, by = hands(win);
      const goesOn = "Goes on until somebody cancels", signed = (contract: string, v: object) => contracts.add({ contract, other: "Old Mill Rooms", signedOn: day(-300), who: "Ana Costa", goesOn, ...v }).id;
      signed("Cleaning", { ends: day(200), notice: 30 });
      signed("Alarm", { ends: day(45), notice: 30 });
      const rent = signed("Rent", { ends: day(-2), notice: 30, plan: "Keep" });
      signed("Van", { ends: day(-10), goesOn: "Ends on its last day" });
      signed("Secrets", { goesOn: "Has no last day" });
      signed("Printer", { ends: day(20), notice: 30, plan: "Cancel" });
      await drawn();
      await by.press("Signed");
      const groups: Record<string, string[]> = {}; let at = "";
      for (const li of win.document.querySelectorAll("#everything li")) if (li.classList.contains("part")) { at = li.textContent ?? ""; groups[at] = []; } else groups[at]?.push(li.querySelector("strong")?.textContent ?? "");
      expect(groups).toEqual({ "Tell them we cancel": ["Printer"], "Keep or cancel": ["Alarm"], "It went on": ["Rent"], Running: ["Cleaning", "Secrets"], Over: ["Van"] });
      (win.document.querySelector(`[data-key="open ${rent}"]`) as unknown as HTMLElement).click();
      await drawn();
      await by.press("It went on");
      await by.fill({});
      const next = new Date(`${day(-2)}T12:00`); next.setFullYear(next.getFullYear() + 1);
      expect(contracts.get(rent)).toMatchObject({ ends: next.toLocaleDateString("sv"), plan: "Not decided" });
      expect(by.text("#one-stage")).toBe("Running");
    } finally { await close(); }
  });
  it("asks for a new yes when one person said yes to a draft while another put a different text in it", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(legal).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS ="), { "app:me": JSON.stringify("Ana Costa") });
    try {
      type Rows = { add(v: object): { id: string }; all(): Array<Record<string, string> & { id: string }>; update(id: string, v: object): void };
      const { drafts, answers } = (win as unknown as { kept: Record<"drafts" | "answers", Rows> }).kept, by = hands(win), stage = () => by.text("#one-stage");
      await by.press("Ask for a contract");
      await by.fill({ contract: "Office lease", other: "Hill Estates" });
      await by.press("Add a draft");
      await by.fill({ page: "https://example.com/lease" });
      await by.press("Ask for a yes");
      await by.fill({ who: "Ana Costa" });
      await by.press("Yes: Ana Costa, Office lease");
      expect(stage()).toMatch(/^To send/);
      const draft = drafts.all().find((d) => d.page === "https://example.com/lease") as { id: string };
      drafts.update(draft.id, { note: "Only the date" }); await drawn();
      expect(stage()).toMatch(/^To send/);
      drafts.update(draft.id, { page: "https://example.com/another-lease" }); await drawn();
      expect(stage()).toMatch(/^Waits for a yes/);
      expect(by.text("#yes")).toContain("said yes before the text changed");
      await by.press("Yes: Ana Costa, Office lease");
      expect(stage()).toMatch(/^To send/);
      // One that was written down before a yes knew its text still counts.
      const own = answers.all().filter((x) => x.read);
      for (const x of own) answers.update(x.id, { read: "" });
      await drawn();
      expect(stage()).toMatch(/^To send/);
    } finally { await close(); }
  });
  it("lets somebody who may only add ask for a contract and answer for themselves, and nothing else of the desk", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(legal).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS =").replace("mini.can?.(", "window.can?.("), { "app:me": JSON.stringify("Tom Reed") });
    try {
      const { contracts, drafts, asks, answers } = (win as unknown as { kept: Record<string, { add(v: object): { id: string }; all(): Array<Record<string, unknown>> }> }).kept as Record<"contracts" | "drafts" | "asks" | "answers", { add(v: object): { id: string }; all(): Array<Record<string, unknown>> }>, by = hands(win);
      const contract = contracts.add({ contract: "Rent", other: "Old Mill Rooms", who: "Ana Costa" }).id, draft = drafts.add({ contract, what: "First draft", page: "https://example.com/rent" }).id;
      for (const who of ["Tom Reed", "Lena Moss"]) asks.add({ draft, who });
      const locked = new Set([contracts, drafts, asks].flatMap((t) => t.all().map((r) => String(r.id))));
      (win as unknown as { can: unknown }).can = (what: string, _table: string, id?: string) => what === "add" || (!!id && !locked.has(id));
      await drawn();
      expect(by.all("#verdict button")).toEqual([]);
      expect(by.all("#yes button")).toEqual(["Yes", "Not yet"]);
      await by.press("Yes: Tom Reed, Rent");
      expect(answers.all().map((a) => [a.who, a.yes])).toEqual([["Tom Reed", true]]);
      expect(by.text("#verdict")).toMatch(/^Waits for Lena Moss/);
      await by.press("Ask for a contract");
      expect([...win.document.querySelectorAll("#editor-fields .label")].filter((l) => !(l as unknown as HTMLElement).hidden).map((l) => l.textContent).join("|")).not.toMatch(/looks after it/);
      await by.fill({ contract: "Van for a day", other: "City Cars" });
      expect(by.text("#one-name")).toBe("Van for a day");
      expect(by.all("#verdict button, #one-acts .take")).toEqual([]);
    } finally { await close(); }
  });
  it("lets somebody take what nobody has with one press", { timeout: 60_000 }, async () => {
    const seed = { "app:me": JSON.stringify("Tom Reed") };
    await use(starters, async (by) => {
      await by.press("Somebody new");
      await by.fill({ name: "Mina Park", start: day(5) });
      // The laptop is for two weeks before the first day: that is today for somebody who comes in five days, and not late.
      expect(by.text("#everybody")).toMatch(/Mina ParkStarts in 5 days$/);
      expect(by.all("#path .bad")).toEqual([]);
      await by.press("Take it: Order the laptop and what goes with it. Nobody has it yet");
      expect(by.text("#path")).toMatch(/Order the laptop and what goes with itTRTom ReedToday/);
      await by.press("Be the buddy: Mina Park. Nobody has it yet");
      expect(by.text("#one-pair")).toMatch(/Tom Reed, buddy/);
      expect(by.text("#path")).not.toMatch(/No buddy yet/);
      await by.press("Undo");
      expect(by.text("#one-pair")).toMatch(/Be the buddy/);
    }, seed);
    await use(launch, async (by) => {
      await by.press("New launch");
      await by.fill({ name: "New website", day: day(10) });
      await by.press("Take it: Price and terms. Nobody has it yet");
      await by.press("Only mine");
      expect(by.all("#areas h3")).toEqual(["Price and terms"]);
    }, seed);
  });
  it("offers nothing to change to somebody who may only look", { timeout: 60_000 }, async () => {
    for (const [page, tabs] of [[homes, ["Homes", "Inspections", "Requests"]], [garage, ["Bookings", "Cars", "In the workshop"]], [hotel, ["Requests (4)", "Lost and found", "Rooms"]], [launch, ["All launches", "Check"]], [starters, ["To do", "Arriving"]], [incident, ["Past", "Now"]], [oncall, ["Shifts", "Handed over", "Now"]], [clientwork, ["Deadlines", "Clients", "To do"]], [jobs, ["Next days", "Left to do", "Finished", "Today"]], [clienttrips, ["Next 7 days", "Trips", "To do"]], [runsheet, ["All events", "Before", "After", "The day"]], [access, ["Who has what", "Requests"]], [purchases, ["Month end", "Spent", "Requests"]], [courses, ["After", "All courses", "People", "Dates"]], [campaigns, ["Calendar", "To do", "Pictures", "Campaigns", "Pieces"]], [legal, ["To do", "Signed", "Under way"]], [interviews, ["To do", "Jobs", "Candidates"]], [support, ["Trends", "Saved answers", "Requests"]], [helpers, ["Who helped", "Help wanted"]], [signoffs, ["To do", "Clients", "Work"]], [research, ["Findings", "What to build", "Interviews"]], [branches, ["Running low", "On the way", "History", "Stock"]], [daily, ["One branch", "Last 8 weeks", "Week"]], [shifts, ["Needs somebody (2)", "My shifts", "Week"]], [frontdesk, ["Last 7 days", "Messages (3)", "Today"]], [rooms, ["Week", "To get ready (2)", "Day"]], [roadmap, ["Roadmap", "Releases", "To tell", "Requests"]], [sitelog, ["Diary", "Materials (3)", "Hours", "Sites"]], [articles, ["Release days", "To do", "Pictures", "Articles"]], [samples, ["To measure (5)", "To check (1)", "What we measure", "Samples"]], [machines, ["Week", "To see to (2)", "Day"]]] as const) {
      await use(page, async (by) => {
        (by.win as unknown as { can: unknown }).can = (what: string, table: string) => { expect(["add", "edit"]).toContain(what); expect(composePage(page).html).toContain(`"${table}":{"one"`); return false; };
        for (const tab of tabs) await by.press(tab);
        const left = [...by.win.document.querySelectorAll("main button, main input")].filter((el) => !el.closest("[hidden], [data-mini-needs]") && !(el as unknown as HTMLButtonElement).disabled).map((el) => (el.getAttribute("aria-label") || el.textContent || "").trim());
        expect(left.filter((x) => /^(Change|Set a|Say what|Make an|They|Take|Keep|Approve|Send back|It is|Ask|Be the|Done|Ready|Not ready|Go$|No go|Add|New|Move|I can|Put me|Same again|Plan it|Lead it|Write|Edit|Hand (it|over)|Correct|Read, it|Something|Give it|Plan the next|Out|Earlier|Later|Vote|Decide|It is out|They know|Open it again|I ask|I build|Look after|Take over|\d+ min)/.test(x))).toEqual([]);
      }, { "app:me": JSON.stringify("Tom Reed") });
    }
  });
  it("takes what a tenant asks for to the day they know it is fixed, and holds a move-out against the move-in", { timeout: 60_000 }, async () => {
    await use(homes, async (by) => {
      const say = async (values: Record<string, string>) => { for (const [k, v] of Object.entries(values)) by.type(`say-${k}`, v); await by.send("#say-form"); };
      await by.press("New request");
      // A home that is not ours yet comes first, and the examples go.
      await by.fill({ home: "Lake Road 3", tenant: "Kim Vale", reach: "kim@example.com", rooms: "Hall, Kitchen", owner: "Lena Moss" });
      await by.fill({ what: "The bell is broken" });
      expect(by.text("#examples")).toBe("");
      expect(by.text("#requests")).toMatch(/Nobody has it yetThe bell is broken/);
      await by.press("Give it to somebody"); await by.fill({ who: "Ana Costa" });
      expect(by.text("#request .verdict")).toMatch(/Agree a visitCall Kim Vale . kim@example\.com/);
      await by.press("The visit is agreed");
      await say({ day: day(-1) });
      expect(by.text("#say-error")).toMatch(/That day is over/);
      await say({ day: day(1), when: "9 to 12", who: "Moss Plumbing" });
      expect(by.text("#request .verdict h3")).toBe("Moss Plumbing comes tomorrow");
      await by.press("Copy for the tenant");
      expect((by.win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value).toMatch(/^Hello Kim,\n\nYou told us about this: The bell is broken\.\nMoss Plumbing comes on .*9 to 12\./);
      await by.press("Close");
      await by.press("It is fixed"); await say({ text: "" });
      expect(by.text("#say-error")).toBe("Write what was done.");
      await say({ text: "New button", cost: "25" });
      // Fixed is not done: the tenant has to know.
      expect(by.text("#requests .part")).toBe("Tell the tenant");
      await by.press("Kim Vale knows");
      expect(by.text("#requests .part")).toBe("Done");
      expect(by.all("#request .story li")).toHaveLength(4);
      await by.press("Undo");
      expect(by.text("#requests .part")).toBe("Tell the tenant");
      expect(by.all("#request .story li")).toHaveLength(3);
      await by.press("Kim Vale knows");

      await by.press("Inspections"); await by.press("Plan an inspection");
      await by.fill({ kind: "Move-in", day: day(-200) });
      await by.press("Hall: Good"); await by.press("Kitchen: Good"); await by.press("Finish it"); await say({ text: "Two keys", who: "Kim Vale" });
      await by.press("Plan an inspection"); await by.fill({ kind: "Move-out", day: day(0) });
      await by.press("Hall: Good"); await by.press("Kitchen: Damaged");
      expect(by.text("#check .rooms .bad")).toBe("Worse than the move-in: Good");
      await by.press("Make it a request: Kitchen"); await by.fill({});
      expect(by.text("#check .rooms")).toMatch(/Request: Nobody has it yet/);

      // Its owner reads what was done and how it was found, and nothing about who lives there.
      await by.press("Homes"); await by.press("Copy for the owner");
      const words = (by.win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value;
      expect(words).toMatch(/The bell is broken: done on .* cost 25/);
      expect(words).toMatch(/Last inspection: Move-in/);
      expect(words).not.toMatch(/Kim/);
    }, { "app:me": JSON.stringify("Priya Nair") });
  });
  it("keeps a workshop's parts from the shelf as Field jobs does, so Branch stock takes them off", () => {
    const tables = (page: Parameters<typeof composePage>[0]) => JSON.parse(/data-mini-tables[^>]*>([\s\S]*?)<\/script>/.exec(composePage(page).html)?.[1] ?? "{}") as Record<string, { one: string; fields: Record<string, string> }>;
    const [ours, theirs] = [tables(garage).parts, tables(jobs).parts];
    expect(ours?.one).toBe(theirs?.one);
    expect(ours?.fields).toEqual(theirs?.fields);
    expect(tables(garage).orders?.one).not.toBe("part");
  });
  it("takes a car in, does more work only with a yes, and hands it back with what is due next", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(garage).html.replace("const LOOKS =", "window.kept = TABLES;\nconst LOOKS ="), { "app:me": JSON.stringify("Tom Reed") });
    try {
      const by = hands(win), say = async (values: Record<string, string>) => { for (const [k, v] of Object.entries(values)) by.type(`say-${k}`, v); await by.send("#say-form"); };
      const copied = async () => { await by.press("Copy for the customer"); const said = (win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value; await by.press("Close"); return said; };
      // The window an owner is picked in is Mini's own: a customer of another app, or only a name.
      let root: ShadowRoot | undefined;
      const attach = win.Element.prototype.attachShadow;
      win.Element.prototype.attachShadow = function (this: unknown, init: never) { const made = attach.call(this as never, init); root = made as unknown as ShadowRoot; return made; };
      const owner = async (name: string) => {
        await by.press("Whose car is it?: none chosen");
        const field = root?.querySelector("input") as HTMLInputElement;
        field.value = name; field.dispatchEvent(new win.Event("input", { bubbles: true }) as unknown as Event);
        (root?.querySelector("[role=option]") as HTMLElement).click();
        await new Promise((r) => setTimeout(r, 30));
      };
      await by.press("Book a car");
      await say({ plate: " - " });
      expect(by.text("#say-error")).toMatch(/Type the number plate/);
      await say({ plate: "LK 42" });
      await owner("Kim Vale");
      await by.fill({ reach: "kim@example.com" });
      expect(by.text("#editor-name")).toBe("Book LK 42");
      await by.fill({ what: "The horn is broken", hours: "2", price: "50", day: day(0) });
      expect(by.text("#examples")).toBe("");
      expect(by.text("#jobs")).toMatch(/Comes today.*LK 42/);
      await by.press("The car is here");
      await by.fill({ km: "61200", keys: "Hook 2", came: "Dent in the back door" });
      expect(by.text("#jobs .part")).toBe("Nobody has it yet");
      expect(by.text("#job .facts")).toMatch(/Dent in the back door/);
      await by.press("I do it: The horn is broken. Nobody has it yet");
      expect(by.text("#jobs .part")).toBe("In work");

      // More work is asked for before it counts.
      await by.press("I found something"); await by.fill({ what: "New horn", price: "40", why: "The old one is rusty" });
      expect(by.text("#jobs .part")).toBe("Ask the customer");
      expect(by.all("#job button")).not.toContain("It is ready");
      expect(await copied()).toMatch(/^Hello Kim Vale,\n\nWe looked at LK 42 and found something else:\n- New horn: 40\. The old one is rusty\n\nWith what we agreed before, it comes to 90\.\nMay we do it\?/);
      await by.press("I asked: New horn");
      expect(by.text("#jobs .part")).toBe("Waits for a yes");
      expect(by.text("#job .facts")).toMatch(/Agreed50/);
      await by.press("Yes: New horn"); await say({ text: "by phone" });
      expect(by.text("#job .facts")).toMatch(/Agreed90/);
      expect(by.text("#job .verdict")).toContain("Not done yet: New horn");
      await by.press("Undo");
      expect(by.text("#job .facts")).toMatch(/Agreed50/);
      await by.press("Yes: New horn"); await say({});
      await by.press("I found something"); await by.fill({ what: "New wipers", price: "25" });
      await by.press("No: New wipers"); await say({});
      await by.press("Order one"); await by.fill({ what: "Horn", due: day(-1) });
      expect(by.text("#jobs .part")).toBe("A part is late");
      await by.press("It is here: Horn");
      expect(by.text("#jobs .part")).toBe("In work");
      await by.press("Done: New horn");

      await by.press("It is ready");
      const box = win.document.querySelector("#say-looks input") as unknown as HTMLInputElement; box.checked = true;
      await say({});
      expect(by.text("#jobs .part")).toBe("Tell the customer");
      expect(by.text("#job .verdict .bad")).toBe("Not looked at: Lights and brakes tried, Driven a short way, Clean inside");
      expect(await copied()).toMatch(/LK 42 is ready\.\n\nWhat we did:\n- The horn is broken: 50\n- New horn: 40\nTogether: 90\n\nLeft for another time:\n- New wipers/);
      await by.press("Kim Vale knows");
      await by.press("Hand it back"); await say({ next: "Yearly service", day: "" });
      expect(by.text("#say-error")).toMatch(/Say when it is due/);
      await say({ day: day(20) });
      expect(by.text("#jobs .part")).toBe("Handed back");
      const kept = (win as unknown as { kept: Record<"cars" | "parts", { all(): Record<string, unknown>[] }> }).kept;
      expect(kept.cars.all().map((c) => [c.plate, c.next, c.due])).toEqual([["LK 42", "Yearly service", day(20)]]);
      await by.press("Undo");
      expect(by.text("#jobs .part")).toBe("Ready to collect");
      expect(kept.cars.all().map((c) => [c.next || "", c.due || ""])).toEqual([["", ""]]);
      await by.press("Hand it back"); await say({ next: "Yearly service", day: day(20) });

      // Due soon and not booked: somebody calls. The no from last time is there.
      await by.press("Cars");
      expect(by.text("#cars-sum")).toBe("1 car · 1 to call");
      expect(by.text("#car")).toMatch(/They said no last timeNew wipers/);
      // The same plate written in another way is the same car.
      await by.press("Bookings");
      await by.press("How much fits in a day?"); await say({ hours: "3" });
      await by.press("Book a car: Tomorrow"); await say({ plate: "lk-42" });
      expect(by.text("#editor-why")).toBe("Kim Vale");
      await by.fill({ hours: "4" });
      expect(by.text("#days .bad")).toBe("1 h too much");
      expect(by.text("#days")).toContain("Yearly service");
      await by.press("Cars");
      expect(by.text("#cars-sum")).toBe("1 car");
      expect(kept.cars.all()).toHaveLength(1);
    } finally { await close(); }
  });
  it("takes a piece from the first draft to a yes for exactly that draft, and counts what it brought", { timeout: 60_000 }, async () => {
    await use(campaigns, async (by) => {
      await by.press("Campaigns"); await by.press("Add a campaign");
      await by.fill({ campaign: "Winter menu", starts: day(4), ends: day(1), goal: "300", unit: "bookings" });
      expect(by.text("#editor-fields .form-error")).toMatch(/ends before it starts/);
      await by.fill({ ends: day(20) });
      expect(by.text("#examples")).toBe("");
      await by.press("New piece");
      await by.fill({ piece: "The menu is here", day: day(0), asks: "Ana Costa", also: "Lena Moss" });
      expect(by.text("#one-stage")).toBe("To make");
      await by.press("Write the first draft");
      await by.fill({ what: "First draft" });
      expect(by.text("#editor-fields .form-error")).toMatch(/Write the words, or add/);
      await by.fill({ words: "Soup is back." });
      expect(by.text("#one-stage")).toBe("To say yes to \u00b7 Draft 1");
      expect(by.text("#verdict h3")).toBe("Ana Costa and Lena Moss have to say yes");
      await by.press("Change something");
      expect(by.text("#say-hint")).toMatch(/are asked\. If they told you/);
      await by.fill({ "say-text": "", "say-who": "Ana Costa" });
      expect(by.text("#say-error")).toMatch(/what should change/);
      await by.fill({ "say-text": "Say which soup" });
      expect(by.text("#one-stage")).toBe("To change \u00b7 Draft 1");
      // The next draft starts from the last one, and nobody has said yes to it.
      await by.press("New draft");
      expect((by.win.document.querySelector("#editor [name=words]") as unknown as HTMLTextAreaElement).value).toBe("Soup is back.");
      await by.fill({ words: "Pumpkin soup is back." });
      expect(by.text("#before")).toMatch(/Draft 1: First draft.*Ana Costa wants a change: Say which soup/);
      for (const who of ["Ana", "Lena Moss"]) { await by.press("It can go out"); await by.fill({ "say-who": who }); }
      expect(by.text("#one-stage")).toBe("Ready to go out \u00b7 Draft 2");
      // Another word in it, and the yes is asked for again.
      await by.press("Change With the changes");
      await by.fill({ words: "Pumpkin soup is back!" });
      expect(by.text("#one-stage")).toBe("To say yes to \u00b7 Draft 2");
      expect(by.text("#verdict")).toMatch(/Ana and Lena Moss said yes before it was changed/);
      for (const who of ["Ana Costa", "Lena Moss"]) { await by.press("It can go out"); await by.fill({ "say-who": who }); }
      await by.press("Copy the words");
      expect((by.win.document.getElementById("copy-text") as unknown as HTMLTextAreaElement).value).toBe("Pumpkin soup is back!");
      await by.press("Close");
      await by.press("It is out");
      await by.press("Write what it brought");
      await by.fill({ got: "120" });
      expect(by.text("#verdict h3")).toBe("It brought 120 bookings");
      await by.press("Campaigns");
      expect(by.text("#campaigns .panel")).toMatch(/120 of 300 bookings.*Newsletter 120/);
      await by.press("Same again: Winter menu");
      await by.fill({ campaign: "Spring menu", starts: day(34) });
      expect(by.text("#everything")).toMatch(/^To make\|?.*The menu is here/);
      await by.press("Campaigns"); await by.press("Copy Spring menu as text");
      expect((by.win.document.getElementById("copy-text") as unknown as HTMLTextAreaElement).value).toMatch(/^Spring menu\n.*0 of 300 bookings\n\n- .*Newsletter \u00b7 The menu is here \u00b7 to make \u00b7 Tom Reed$/);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("lets nobody call an article out with one press in Mini's own lists", () => {
    const plans = quickPlans(readTables(composePage(articles).html).tables);
    expect(plans.articles).toBeUndefined();
    expect(plans.issues).toBeUndefined();
    expect(plans.fixes?.word).toBe("Done");
  });
  it("takes an article from its first words to the last read, and marks every word that changed", { timeout: 60_000 }, async () => {
    await use(articles, async (by) => {
      await by.press("Release days"); await by.press("Add a release day");
      await by.fill({ issue: "Issue 1", day: day(1), room: "8" });
      await by.press("Add an article");
      await by.fill({ article: "The ferry", writer: "Tom Reed", editor: "Lena Moss", reader: "Ana Costa", due: day(0) });
      expect(by.text("#one-stage")).toBe("To write");
      await by.press("Write the text"); await by.fill({ words: "The ferry leave at nine. It is blue." });
      await by.press("Hand it in");
      expect(by.text("#one-stage")).toBe("To edit \u00b7 Version 1 \u00b7 8 words");
      // The day for the first text is met, and with it goes what would call it late.
      expect(by.text("#one-where")).toMatch(/Due tomorrow/i);
      await by.press("Edit the text"); await by.fill({ words: "The ferry leaves at nine. It is blue.", by: "Lena Moss" });
      expect(by.text("#text del")).toBe("leave"); expect(by.text("#text ins")).toBe("leaves");
      expect(by.all("#verdict button")[0]).toBe("Edited, hand it on");
      await by.press("Edited, hand it on");
      expect(by.text("#verdict h3")).toBe("Ana Costa reads it last");
      await by.press("Read, it is ready");
      expect(by.text("#one-stage")).toMatch(/^Ready/);
      // Read is exactly the text that was read.
      await by.press("Correct the text"); await by.fill({ words: "The ferry leaves at nine. It is green, and it is slow.", by: "Lena Moss" });
      expect(by.text("#verdict")).toMatch(/Ana Costa reads it last.*read it once more|Ana Costa reads it last.*read once more/);
      await by.press("Undo");
      expect(by.text("#one-stage")).toMatch(/^Ready/);
      await by.press("Release days");
      expect(by.text("#days")).toMatch(/1 of 1 ready.*8 of 8 words/);
      expect(by.text("#days .bad")).toBe("");
    }, { "app:me": JSON.stringify("Ana Costa") });
  });
  it("sends an article back with a reason, and lets the rest of an issue come out without it", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(articles).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS ="), { "app:me": JSON.stringify("Lena Moss") });
    try {
      const { issues, articles: a, versions, steps, pictures } = (win as unknown as { kept: Record<"issues" | "articles" | "versions" | "steps" | "pictures", Kept> }).kept, by = hands(win);
      const one = issues.add({ issue: "Issue 9", day: day(0), close: day(-2), lead: "Lena Moss" }).id, two = issues.add({ issue: "Issue 10", day: day(7) }).id;
      const first = a.add({ article: "Bread", issue: one, writer: "Tom Reed", editor: "Lena Moss", place: 1 }).id, second = a.add({ article: "Ferry", issue: one, writer: "Tom Reed", editor: "Lena Moss", place: 2 }).id;
      for (const article of [first, second]) { versions.add({ article, words: "Once there was flour.", by: "Tom Reed", what: "First text" }); steps.add({ article, who: "Tom Reed", step: "Handed in" }); }
      pictures.add({ name: "The oven", article: first, page: "https://example.com/oven", who: "Lena Moss", may: "Asked" });
      await drawn();
      await by.press("Release days"); await by.press("Ferry"); // Without a last reader, the editor's word is the last one.
      await by.press("Send it back"); await by.fill({});
      expect(by.text("#say-error")).toBe("Write what should change.");
      await by.fill({ "say-text": "Where is the ferry?" });
      expect(by.text("#verdict")).toMatch(/Tom Reed changes it.*Where is the ferry\?/);
      await by.press("Release days"); await by.press("Bread");
      expect(by.text("#verdict .bad")).toBe("The oven: nobody has said yet that you may use it.");
      await by.press("Edited, it is ready"); await by.press("They said yes");
      expect(by.text("#one-stage")).toMatch(/^Ready/); expect(by.text("#verdict .bad")).toBe("");
      await by.press("To do");
      expect(by.text("#todo")).toMatch(/^Bring it outIssue 9.*Change itFerry/);
      await by.press("Release days"); await by.press("Out, without the 1 not ready");
      expect(issues.get(one)).toMatchObject({ published: true, day: day(0) });
      expect(a.get(first)).toMatchObject({ issue: one, published: true }); expect(a.get(second)).toMatchObject({ issue: two });
      await by.press("Undo");
      expect(issues.get(one)?.published).toBe(false); expect(a.get(first)?.published).toBe(false); expect(a.get(second)).toMatchObject({ issue: one, place: 2 });
      await by.press("Out, without the 1 not ready"); await by.press("Plan the one after Issue 9");
      expect((win.document.querySelector('[name="issue"]') as unknown as HTMLInputElement).value).toBe("Issue 10");
    } finally { await close(); }
  });
  it("keeps two versions of a text that were written at the same time, and says what is not in the newer one", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(articles).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS ="), { "app:me": JSON.stringify("Lena Moss") });
    try {
      const { articles: a, versions, steps } = (win as unknown as { kept: Record<"articles" | "versions" | "steps", Kept> }).kept, by = hands(win), wait = () => new Promise((r) => setTimeout(r, 5));
      const article = a.add({ article: "Bread", writer: "Tom Reed", editor: "Lena Moss" }).id, base = versions.add({ article, words: "Flour comes on Mondays. Marta waits.", by: "Tom Reed", what: "First text" }).id;
      await wait(); steps.add({ article, who: "Tom Reed", step: "Handed in" });
      await wait(); versions.add({ article, base, words: "Flour comes on Mondays. Marta never waits.", by: "Tom Reed", what: "Edited" });
      await wait(); versions.add({ article, base, words: "Flour comes every Monday. Marta waits.", by: "Ana Costa", what: "Edited" });
      await drawn();
      expect(by.text("#text h3.bad")).toBe("Tom Reed changed the text at the same time");
      expect(by.all("#text .verdict ins")).toEqual(["never"]);
      await by.press("To do"); expect(by.text("#todo")).toMatch(/Put two versions togetherBread/);
      await by.press("Bread"); await by.press("Put it in"); await by.fill({ words: "Flour comes every Monday. Marta never waits." });
      expect(by.text("#text h3.bad")).toBe(""); expect(versions.all()).toHaveLength(4);
      expect(by.text("#one-stage")).toMatch(/^To edit \u00b7 Version 4/);
    } finally { await close(); }
  });
  it("says when a picture may not be used on the day, and lets whoever may only add say yes", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(campaigns).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS =").replace("mini.can?.(", "window.can?.("), { "app:me": JSON.stringify("Ana Costa") });
    try {
      type Kept = { add(v: object): { id: string }; update(id: string, v: object): void; all(): Array<Record<string, unknown>>; get(id: string): Record<string, unknown> | null };
      const { campaigns: c, pieces, drafts, pictures, answers } = (win as unknown as { kept: Record<"campaigns" | "pieces" | "drafts" | "pictures" | "answers", Kept> }).kept, by = hands(win);
      const summer = c.add({ campaign: "Summer", goal: 50 }).id, beach = pictures.add({ name: "The beach", page: "https://example.com/beach", until: day(3) }).id;
      const post = pieces.add({ piece: "Sun", campaign: summer, channel: "Instagram", day: day(5), who: "Tom Reed", asks: "Ana Costa" }).id;
      drafts.add({ piece: post, what: "First draft", picture: beach, words: "Hello" });
      (win as unknown as { can: unknown }).can = (what: string) => what === "add";
      await drawn();
      expect(by.text("#verdict .bad")).toMatch(/^The beach may be used until/);
      await by.press("It can go out"); await by.fill({});
      expect(answers.all().map((a) => a.who)).toEqual(["Ana Costa"]);
      expect(by.text("#one-stage")).toBe("Ready to go out \u00b7 Draft 1");
      await by.press("Undo");
      expect(by.text("#one-stage")).toBe("To say yes to \u00b7 Draft 1");
      // Another file with the same name is another draft. An answer from before the size was noted goes by the name.
      const banner = (size: number) => [{ id: `banner00${size}`, name: "banner.png", type: "image/png", size }], draft = drafts.all()[0]!.id as string;
      drafts.update(draft, { files: banner(10) });
      await drawn();
      await by.press("It can go out"); await by.fill({});
      expect(by.text("#one-stage")).toBe("Ready to go out \u00b7 Draft 1");
      drafts.update(draft, { files: banner(11) });
      await drawn();
      expect(by.text("#one-stage")).toBe("To say yes to \u00b7 Draft 1");
      expect(by.text("#verdict")).toContain("Ana Costa said yes before it was changed");
      const said = answers.all().at(-1)!;
      answers.update(said.id as string, { seen: String(said.seen).split(".")[0] });
      await drawn();
      expect(by.text("#one-stage")).toBe("Ready to go out \u00b7 Draft 1");
      drafts.update(draft, { files: [] }); answers.update(said.id as string, { answer: "Change it", seen: "" });
      await drawn();
      // Out, and the picture may not be used any more: whoever made it takes it down.
      (win as unknown as { can: unknown }).can = () => true;
      pieces.update(post, { done: true, day: day(-9) }); pictures.update(beach, { until: day(-1) });
      await drawn();
      expect(by.text("#verdict")).toMatch(/It is out.*without the yes that was asked for/);
      await by.press("To do");
      expect(by.text("#todo")).toMatch(/^Take it down, or ask for longerSunInstagram/);
      await by.press("Sun"); await by.press("It is taken down");
      expect(by.text("#one-stage")).toBe("Taken down \u00b7 Draft 1");
      await by.press("To do");
      expect(by.text("#todo-name")).toBe("Nothing to do");
    } finally { await close(); }
  });
  it("takes a yes for a draft from the inbox, for the words it was asked for and no others", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(campaigns).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS =").replaceAll("mini.links?.(", "window.links?.("), { "app:me": JSON.stringify("Tom Reed") });
    try {
      type Kept = { add(v: object): { id: string }; update(id: string, v: object): void };
      const { campaigns: c, pieces, drafts } = (win as unknown as { kept: Record<"campaigns" | "pieces" | "drafts", Kept> }).kept, by = hands(win);
      let approval: object | null = null, now = 0;
      (win as unknown as { links: unknown }).links = () => ({ task: null, approval, approve: () => { now++; } });
      const post = pieces.add({ piece: "Sun", campaign: c.add({ campaign: "Summer" }).id, who: "Tom Reed", asks: "Ana Costa", also: "Lena Moss" }).id;
      const d = drafts.add({ piece: post, what: "First draft", words: "Hello" }).id;
      const again = async () => { await drawn(); await by.press("To do"); await by.press("Pieces"); };
      await again(); await by.press("Ask in the inbox");
      expect(now).toBe(1);
      approval = { state: "asked", by: "Tom Reed", to: ["Ana Costa", "Lena Moss"] };
      await again();
      expect(by.text("#verdict")).toMatch(/Asked in the inbox/);
      expect(by.text("#verdict")).not.toContain("Ask in the inbox");
      approval = { state: "changes", by: "Ana Costa", note: "Say good morning" };
      await again();
      expect(by.text("#one-stage")).toBe("To change \u00b7 Draft 1");
      expect(by.text("#draft")).toMatch(/Ana Costa.*wants a change.*Say good morning/);
      approval = { state: "approved", by: "Lena Moss", to: ["Ana Costa", "Lena Moss"] };
      await again();
      expect(by.text("#one-stage")).toBe("Ready to go out \u00b7 Draft 1");
      // Other words: that yes was not for them, and it can't be asked for again under the same draft.
      drafts.update(d, { words: "Good morning" });
      await again();
      expect(by.text("#one-stage")).toBe("To say yes to \u00b7 Draft 1");
      expect(by.text("#verdict")).toMatch(/Ana Costa and Lena Moss said yes before it was changed/);
      expect(by.text("#verdict")).not.toContain("inbox");
    } finally { await close(); }
  });
  it("takes what a customer asks for through an idea and a release to telling them", { timeout: 60_000 }, async () => {
    await use(roadmap, async (by) => {
      const pick = async (name: string, words: string) => {
        const el = [...by.win.document.querySelectorAll("select")].find((x) => x.getAttribute("aria-label") === name && !x.closest("[hidden]")) as unknown as HTMLSelectElement;
        el.value = [...el.options].find((o) => o.textContent?.startsWith(words))?.value ?? "none";
        (el as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new by.win.Event("change"));
        await new Promise((r) => setTimeout(r, 20));
      };
      await by.press("Write down a request");
      await by.fill({ what: "Export to Excel", customer: "Lund Plumbing" });
      expect(by.text("#sort-name")).toBe("1 to sort");
      await by.press("New idea: Export to Excel");
      await by.fill({});
      expect(by.text("#sort-name")).toBe("Nothing to sort");
      // The idea whose words fit is offered; one that shares a single word is not.
      await by.press("Write down a request");
      await by.fill({ what: "An Excel export of my invoices", customer: "Harbor Bakery", times: "3" });
      await by.press("Goes with Export to Excel: An Excel export of my invoices");
      await by.press("Write down a request");
      await by.fill({ what: "Send an invoice again", customer: "Casa Verde" });
      expect(by.all("#sort button").filter((x) => x.startsWith("Goes with "))).toEqual([]);
      await by.press("New idea: Send an invoice again");
      await by.fill({});
      await by.press("Roadmap");
      expect(by.text("#ideas")).toMatch(/Export to Excel4 ask for it.*Send an invoice again1 asks for it/);
      await by.press("Releases");
      await by.press("Plan a release");
      await by.fill({ name: "January", day: day(10) });
      await pick("Put in an idea", "Export to Excel");
      await pick("Put in an idea", "Send an invoice again");
      await by.press("Done: Export to Excel");
      expect(by.text("#release")).toMatch(/1 of 2 finished/);
      await by.press("It is out");
      expect(by.text("#release")).toMatch(/Live since today.*Tell 2 customers.*What was in itExport to Excel/);
      expect(by.text("#release .list")).not.toMatch(/Send an invoice again/);
      await by.press("Undo");
      expect(by.text("#release")).toMatch(/1 of 2 finished/);
      await by.press("It is out");
      await by.press("To tell");
      expect(by.all("#tell strong")).toEqual(["Lund Plumbing", "Harbor Bakery"]);
      await by.press("Told: Lund Plumbing, Export to Excel");
      await by.press("Told: Harbor Bakery, An Excel export of my invoices");
      expect(by.text("#tell-name")).toBe("Nobody to tell");
      // Not now asks only why, and the customer is told once more when it comes after all.
      await by.press("Roadmap");
      await by.press("Open Send an invoice again");
      await by.press("Not now: Send an invoice again");
      expect(by.all("#editor .label")).toHaveLength(1);
      await by.fill({ reason: "Two people ask in a year" });
      await by.press("To tell");
      expect(by.text("#tell")).toMatch(/Casa Verde.*Not now: Two people ask in a year/);
      await by.press("Copy a message to Casa Verde: Send an invoice again");
      const words = (by.win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value;
      expect(words).toMatch(/^Hello Casa Verde,[\s\S]*we will not do it for now/);
      expect(words).not.toMatch(/Two people/);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  /** A page whose `mini.records("idea")` is played by the test: `found(rows, state)` is what the other app answers. */
  const looking = (page: Parameters<typeof use>[0]) => ({ ...page, html: page.html.replaceAll('mini.records("idea")', "(window.other ??= { watch(f) { window.found = f; }, choose() { window.looked = true; }, show(x) { window.shown = x; } })").replace("const TABLES = {", "const TABLES = window.kept = {") });
  type Looking = { found(rows: unknown[], info: unknown): void; looked?: boolean; shown?: { ref: string }; kept: Record<string, { all(): Array<Record<string, unknown>>; add(v: object): { id: string } }> };
  it("takes over what was decided to build in another app, once, and opens it there", { timeout: 60_000 }, async () => {
    await use(looking(roadmap), async (by) => {
      const win = by.win as unknown as Looking, items = () => win.kept.items.all().filter((i) => !i.demo);
      const found = async (rows: unknown[], state = "ready") => { win.found(rows, { state, sources: [{ appName: "User research" }] }); await drawn(); };
      const idea = (name: string, decision: string, more: object = {}) => ({ ref: `local.research/ideas/${name}`, name, appName: "User research", values: { idea: name, decision, finding: "People forget", size: "Not known", decidedBy: "Mira Olsen", done: false, ...more } });
      const all = [idea("A message", "Build it", { size: "Small", who: "Sam Lee" }), idea("A poster", "Later"), idea("A sign", "Build it"), idea("A bell", "Build it", { done: true }), idea("A map", "Build it")];
      await by.press("Roadmap");
      expect(by.text("#decided")).toBe("");
      await found([], "choose");
      expect(by.text("#decided")).toContain("Do you decide what to build in User research?");
      await by.press("Look there");
      expect(win.looked).toBe(true);
      win.kept.items.add({ title: "a sign ", stage: "Later" });
      await found(all);
      expect(by.all("#decided strong")).toEqual(["A message", "A sign", "A map"]);
      expect(by.text("#decided")).toMatch(/People forget \u00b7 decided by Mira Olsen \u00b7 User research/);
      await by.press("Take over: A message");
      expect(items().find((i) => i.title === "A message")).toMatchObject({ stage: "New", why: "People forget", who: "Sam Lee", size: "Small", from: "local.research/ideas/A message" });
      await by.press("Undo");
      expect(by.all("#decided strong")).toEqual(["A message", "A sign", "A map"]);
      await by.press("Take over: A message");
      // The same idea was here under its name: it is that one, with its place on the roadmap.
      await by.press("Take over: A sign");
      expect(items().filter((i) => /sign/i.test(String(i.title)))).toEqual([expect.objectContaining({ stage: "Later", from: "local.research/ideas/A sign" })]);
      await by.press("Leave it: A map");
      expect(by.text("#decided")).toBe("");
      await by.press("Open A message");
      await by.press("A message in User research: Build it");
      expect(win.shown?.ref).toBe("local.research/ideas/A message");
      // Decided again there: it says so here.
      await found([idea("A message", "Not now")]);
      expect(by.text("#one")).toMatch(/Decided in User researchNow: Not now/);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("says where an idea stands on the roadmap of another app", { timeout: 60_000 }, async () => {
    await use(looking(research), async (by) => {
      const win = by.win as unknown as Looking, { kept } = win;
      const found = async (rows: unknown[], state = "ready") => { win.found(rows, { state, sources: [{ appName: "Product roadmap" }] }); await drawn(); };
      const s = kept.studies.add({ ask: "What next?" }), f = kept.findings.add({ what: "It is slow", study: s.id }), t = kept.talks.add({ who: "Noor", study: s.id });
      kept.notes.add({ said: "I wait", talk: t.id, finding: f.id });
      const open = kept.ideas.add({ idea: "A cache", finding: f.id, decision: "Open" });
      await by.press("What to build");
      await found([], "choose");
      // Nothing is decided yet, so there is nothing to follow.
      expect(by.text("#plan")).toBe("");
      await by.press("Decide: A cache");
      await by.press("Build it");
      await by.fill({ "say-text": "It is quick" });
      expect(by.text("#plan")).toContain("Do you plan in Product roadmap?");
      await by.press("Look there");
      expect(win.looked).toBe(true);
      const plan = (stage: string, release: string | null = null) => ({ ref: "local.roadmap/items/1", name: "A cache", appName: "Product roadmap", values: { title: "A cache", stage, release, from: `local.research/ideas/${open.id}` } });
      await found([{ ref: "local.roadmap/items/2", name: "A cache", appName: "Product roadmap", values: { stage: "Now", from: null } }]);
      expect(by.text("#build")).not.toContain("Product roadmap");
      await found([plan("Next", "Spring release")]);
      expect(by.text("#plan")).toBe("");
      expect(by.text("#build")).toContain("Product roadmap: Next, Spring release");
      await by.press("A cache in Product roadmap: Next");
      expect(win.shown?.ref).toBe("local.roadmap/items/1");
      await found([plan("Live", "Spring release")]);
      await by.press("It is out: A cache");
      expect(by.text("#build")).toMatch(/Tell Noor: they asked for it\./);
      // "No, thanks" is kept.
      await found([], "choose");
      await by.press("Open it again: A cache");
      expect(by.text("#plan")).toBe("");
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("sorts a request again when its idea is removed, and tells a customer each answer", { timeout: 60_000 }, async () => {
    await use({ ...roadmap, html: roadmap.html.replace("redraw();\n</script>", "window.kept = TABLES;\nredraw();\n</script>") }, async (by) => {
      const { items, asks } = (by.win as unknown as { kept: Record<"items" | "asks", { all(): Record<string, string>[]; add(v: object): { id: string }; update(id: string, v: object): void }> }).kept;
      const idea = items.add({ title: "Dark look", stage: "Not now", reason: "Later" }), one = asks.add({ what: "A dark screen", customer: "Lumen Dental", item: idea.id, told: "Not now" });
      await new Promise((r) => setTimeout(r, 20));
      await by.press("To tell");
      expect(by.text("#tell-name")).toBe("Nobody to tell");
      items.update(idea.id, { stage: "Live" });
      await new Promise((r) => setTimeout(r, 20));
      expect(by.all("#tell strong")).toEqual(["Lumen Dental"]);
      await by.press("Requests");
      await by.press("Open the idea Dark look");
      await by.press("Change");
      const asking = askedBy(by.win);
      await by.press("Remove");
      // The request stays and is sorted again: that is said first.
      expect(asking.says("Dark look")).toMatch(/1 request.*Stay, with “.+” empty\..*A dark screen/);
      expect(asks.all()[0]?.item).toBe(idea.id);
      asking.press("Dark look", "Remove");
      await new Promise((r) => setTimeout(r, 20));
      expect(asks.all().map((a) => a.id)).toEqual([one.id]);
      await by.press("Requests");
      expect(by.text("#sort-name")).toBe("1 to sort");
      await by.press("Undo");
      expect(by.text("#sort-name")).toBe("Nothing to sort");
    });
  });
  it("signs people up for a course, gives a free place on, and asks who came and what they thought", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(courses).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS =").replace("mini.can?.(", "window.can?.("), { "app:me": JSON.stringify("Tom Reed") });
    try {
      type Row = Record<string, unknown> & { id: string };
      type Kept = { add(v: object): Row; update(id: string, v: object): void; all(): Row[] };
      const by = hands(win), kept = (win as unknown as { kept: Record<"courses" | "sessions" | "signups" | "feedback" | "wishes", Kept> }).kept, own = (t: keyof typeof kept) => kept[t].all().filter((r) => !r.demo);
      await by.press("New date");
      await by.fill({ course: "First aid", months: "24", lead: "Mira Olsen", before: "Wear trousers" });
      await by.fill({ at: `${day(7)}T09:00`, until: "08:00", places: "1" });
      expect(by.text("#editor-fields .form-error")).toMatch(/ends before it starts/);
      await by.fill({ until: "12:00" });
      expect(by.text("#examples")).toBe("");
      await by.press(by.win.document.querySelector("#days .top > button")?.getAttribute("aria-label") ?? "");
      expect(by.text("#yours")).toMatch(/You are signed up forFirst aid.*Nobody else.*Mira Olsen teaches it.*Before you come: Wear trousers/);
      await by.press("Add a name"); await by.fill({ who: "Sam Lee" });
      expect(by.text("#days")).toMatch(/Full1 on the waiting list.*On the waiting list, in this orderSLSam Lee/);
      await by.press("I can't come");
      expect(by.text("#days")).toMatch(/Tom Reedcan't come/);
      expect(by.text("#yours")).toBe("");
      await by.press("Undo");
      expect(by.text("#yours")).toMatch(/You are signed up for/);
      // Called off: both wait for the next date, and are put on it with one press.
      await by.press("Call it off");
      expect(by.text("#yours")).toMatch(/^Called offFirst aid/);
      expect(by.text("#days")).toMatch(/Tell Tom Reed and Sam Lee/);
      await by.press("Copy a message");
      expect((by.win.document.getElementById("copy-text") as unknown as HTMLTextAreaElement).value).toMatch(/is called off.*\n\nFor: Tom Reed and Sam Lee$/s);
      await by.press("Close");
      await by.press("All courses");
      expect(by.text("#courses")).toMatch(/No date plannedTom Reed and Sam Lee wait for a date/);
      await by.press("Plan a date of First aid"); await by.fill({ at: `${day(9)}T09:00`, until: "12:00", places: "5" });
      await by.press("Put them on the list");
      expect(by.text("#yours")).toMatch(/You are signed up forFirst aid.*With Sam Lee/);
      expect(by.text("#days")).not.toContain("wait for a date.");
      // Two days later: who came, what they thought, and what should change.
      const held = own("sessions").find((s) => !s.off) as Row;
      kept.sessions.update(held.id, { at: `${day(-2)}T09:00` });
      await drawn();
      await by.press("After");
      await by.press("First aid");
      await by.press("Everybody came");
      expect(by.text("#over .sub")).toMatch(/2 people came/);
      await by.press("Somebody else came"); await by.fill({ who: "Lena Moss" });
      expect(by.text("#over .sub")).toMatch(/3 people came/);
      await by.press(by.win.document.querySelector("#ask button")?.getAttribute("aria-label") ?? "");
      await by.fill({ useful: "Useful", better: "A longer break" });
      expect(by.text("#ask-box")).toBe("");
      expect(by.text("#over")).toMatch(/useful to 1 of 1.*To change: A longer break/);
      await by.press("All courses");
      expect(by.text("#courses")).toMatch(/Given 1 time \u00b7 3 people came.*What should changeA longer breakTom Reed/);
      await by.press("Done: A longer break");
      expect(by.text("#courses")).not.toContain("What should change");
      expect(own("feedback")).toHaveLength(1);
      // Two years later it runs out, for whoever is not on the next date.
      kept.sessions.update(held.id, { at: `${day(-710)}T09:00` });
      await drawn();
      await by.press("People");
      expect(by.text("#due")).toMatch(/Lena Moss.*good until/);
      await by.press("Lena Moss waits for a date of First aid");
      expect(by.text("#due")).toContain("Waits for a date");
      await by.press("Sam Lee does not need First aid again");
      expect(by.text("#due")).not.toContain("Sam Lee");
      kept.sessions.add({ course: held.course, title: "First aid", at: `${day(12)}T09:00`, places: 4 });
      await drawn();
      expect(by.text("#due")).toMatch(/Tom Reed.*Sign up for/);
    } finally { await close(); }
  });
  it("lets whoever may only add sign up for a course and say that they can't come, and says when a room is taken twice", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(courses).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS =").replace("mini.can?.(", "window.can?.("), { "app:me": JSON.stringify("Noor Haddad") });
    try {
      type Kept = { add(v: object): { id: string }; all(): Array<Record<string, unknown>> };
      const by = hands(win), { courses: c, sessions, signups } = (win as unknown as { kept: Record<"courses" | "sessions" | "signups", Kept> }).kept;
      const aid = c.add({ course: "First aid" }).id, sums = c.add({ course: "Sums" }).id;
      const one = sessions.add({ course: aid, title: "First aid", at: `${day(5)}T09:00`, places: 2, where: "Big room", trainer: "Ben Ortiz" }).id;
      sessions.add({ course: sums, title: "Sums", at: `${day(5)}T10:00`, places: 2, where: "big room", trainer: "Priya Nair" });
      signups.add({ session: one, title: "First aid", who: "Noor Haddad", state: "Coming", came: "Not said", since: "2026-01-01T09:00" });
      (win as unknown as { can: unknown }).can = (what: string) => what === "add";
      await drawn();
      expect(by.text("#days")).toMatch(/Big room is taken at that time: Sums.*You are at First aid then/);
      await by.press("I can't come");
      expect(by.text("#yours")).toBe("");
      expect(signups.all().filter((n) => !n.demo).map((n) => n.state)).toEqual(["Coming", "Can't come"]);
      await by.press(by.win.document.querySelector("#days .top > button")?.getAttribute("aria-label") ?? "");
      expect(by.text("#yours")).toMatch(/You are signed up for/);
      // Whoever teaches a date is not asked to sign up for it, and reads on the others that they teach then.
      sessions.add({ course: sums, title: "Sums", at: `${day(6)}T09:00`, places: 2, trainer: "Noor Haddad" });
      sessions.add({ course: aid, title: "First aid", at: `${day(6)}T09:30`, places: 2 });
      await drawn();
      const [taught, other] = [...by.win.document.querySelectorAll("#days .date-row")].slice(-2);
      expect(taught?.textContent).toMatch(/with you/);
      expect(taught?.querySelector(".top > button")).toBeNull();
      expect(other?.textContent).toMatch(/You teach Sums then/);
    } finally { await close(); }
  });
  it("asks everybody again when a date of a course moves, and keeps their place meanwhile", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(courses).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS ="), { "app:me": JSON.stringify("Tom Reed") });
    try {
      const by = hands(win), { courses: c, sessions, signups } = (win as unknown as { kept: Record<"courses" | "sessions" | "signups", { add(v: object): { id: string }; update(id: string, v: object): void }> }).kept;
      const aid = c.add({ course: "First aid" }).id, one = sessions.add({ course: aid, title: "First aid", at: `${day(6)}T09:00`, until: "12:00", places: 3, where: "Big room", trainer: "Ben Ortiz" }).id;
      signups.add({ session: one, title: "First aid", who: "Ana Costa", state: "Coming", came: "Not said", since: "2026-01-01" });
      await drawn();
      await by.press(win.document.querySelector("#days .top > button")?.getAttribute("aria-label") ?? "");
      expect(by.text("#yours")).not.toContain("has moved");
      sessions.update(one, { note: "Bring a pen" });
      await drawn();
      expect(by.text("#yours")).not.toContain("has moved");
      sessions.update(one, { at: `${day(8)}T13:00`, until: "16:00" });
      await drawn();
      expect(by.text("#yours")).toMatch(/This has moved\. You signed up for .*9:00.*Big room\./);
      expect(by.text("#days .places")).toMatch(/1 place free.*1 to ask again/);
      await by.press("That suits me too");
      expect(by.text("#yours")).not.toContain("has moved");
      expect(by.text("#days .places")).not.toContain("ask again");
      // Somebody without Mini: whoever plans writes to them, and says it for them.
      if (!win.document.querySelector("#days .more")) await by.press(win.document.querySelector("#days .date-row h3 button, #days .date-row .press")?.textContent ?? "");
      await by.press("Add a name");
      await by.fill({ who: "Sam Lee" });
      await by.press("Change");
      await by.fill({ where: "Small room" });
      // Whoever moves a date they come to has said that it suits them.
      expect(by.text("#yours")).not.toContain("has moved");
      expect(by.text("#days .changed")).toMatch(/^Sam Lee signed up before this moved/);
      await by.press("Copy a message");
      expect((win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value).toMatch(/^First aid has moved\. It is now .*Small room\. Can you still come\? .*tell Ben Ortiz\.\n\nFor: Sam Lee$/s);
      await by.press("Close");
      await by.press("Sam Lee still comes");
      expect(by.text("#days .changed")).toBe("");
    } finally { await close(); }
  });
  it("says until when on the reader's clock too, when a teammate planned it in another time zone", { timeout: 60_000 }, async () => {
    // Planned in India for 14:30 to 16:30; this person is in London, 4 and a half hours before.
    await use(helpers, async (by) => {
      let there: Record<string, string> | null = { at: `${day(5)}T14:30+05:30` };
      Object.assign(by.win, { written: () => there });
      const again = async () => { await by.press("Who helped"); await by.press("Help wanted"); };
      await again();
      expect(by.text("main")).toContain("10:00 AMto 12:00 PM");
      // What somebody in India said yes to is still the same time.
      expect(by.text("main")).not.toContain("before this changed");
      // A word changed: the end stays as it was written. The start moved: both are on this clock from then on.
      const edit = () => by.press("Change");
      await by.press("Cake stall"); await edit();
      expect((by.win.document.querySelector('[name="until"]') as unknown as HTMLInputElement).value).toBe("12:00");
      await by.fill({ note: "Bring a knife" });
      const asKept = async () => { const was = there; there = null; await again(); const said = by.text("main"); there = was; await again(); return said; };
      expect(await asKept()).toContain("10:00 AMto 4:30 PM");
      expect(by.text("main")).toContain("10:00 AMto 12:00 PM");
      await edit(); await by.fill({ at: `${day(5)}T11:00`, until: "13:00" });
      expect(await asKept()).toContain("11:00 AMto 1:00 PM");
      expect(by.text("#days .changed")).toMatch(/^Lena Moss said yes before this changed/);
    }, { "tb:jobs:s1": JSON.stringify({ id: "s1", createdAt: 5, updatedAt: 5, what: "Cake stall", at: `${day(5)}T10:00`, until: "16:30", needed: 2, lead: "Asha Rao" }), "tb:names:n1": JSON.stringify({ id: "n1", createdAt: 6, updatedAt: 6, title: "Cake stall", job: "s1", who: "Lena Moss", state: "Coming", since: new Date().toISOString(), agreed: `${new Date(`${day(5)}T10:00`).toJSON()}|${new Date(`${day(5)}T12:00`).toJSON()}|` }) });
  });
  it("shows a room that was booked in another time zone until the right hour, past midnight too", { timeout: 60_000 }, async () => {
    // Booked in India from 23:30 to 1:00; this person is in London, 5 and a half hours before.
    await use(rooms, async (by) => {
      Object.assign(by.win, { written: (_t: string, id: string) => (id === "u1" ? { starts: `${day(1)}T23:30+05:30` } : null) });
      await by.press("Day after"); await by.press("Day before"); await by.press("Day after");
      expect(by.text("#plan .use")).toBe("Late call6 PM to 7:30 PM \u00b7 Asha Rao");
    }, {
      "tb:rooms:r1": JSON.stringify({ id: "r1", createdAt: 5, updatedAt: 5, name: "Room 1", seats: 4 }),
      "tb:uses:u1": JSON.stringify({ id: "u1", createdAt: 6, updatedAt: 6, what: "Late call", room: "r1", who: "Asha Rao", starts: `${day(1)}T18:00`, until: "01:00" }),
    });
  });
  it("puts one's name down, keeps the next one in reserve, and gives a free place on", { timeout: 60_000 }, async () => {
    await use(helpers, async (by) => {
      await by.press("New job");
      await by.fill({ what: "Cake stall", at: `${day(6)}T11:00`, until: "10:00", needed: "1" });
      expect(by.text("#editor .form-error")).toMatch(/ends before it starts/);
      await by.fill({ until: "13:00", where: "School hall", lead: "Mira Olsen", note: "Bring a knife" });
      expect(by.text("#examples")).toBe("");
      expect(by.text("#left")).toBe("1 more person is needed");
      await by.press("I can help: Cake stall");
      expect(by.text("#yours h2")).toBe("Cake stall");
      expect(by.text("#yours")).toMatch(/You do this one alone.*Ask Mira Olsen.*Bring a knife/);
      expect(by.text("#left")).toBe("Everything has enough people");
      await by.press("Add a name");
      await by.fill({ who: "tom reed" });
      expect(by.text("#editor .form-error")).toBe("tom reed is on the list already.");
      await by.fill({ who: "Sam Lee" });
      expect(by.text("#days .places")).toMatch(/Enough people.*1 in reserve/);
      await by.press("I can't come: Cake stall");
      expect(by.text("#yours")).toBe("");
      expect(by.text("#days .names")).toBe("SLSam LeeTRTom Reedcan't come");
      expect(by.text("#days .places")).not.toMatch(/reserve/);
      await by.press("Undo");
      expect(by.text("#yours h2")).toBe("Cake stall");
      // Who comes after all is behind the one who has the place now.
      await by.press("I can't come: Cake stall");
      await by.press("Put me in reserve: Cake stall");
      expect(by.text("#yours")).toMatch(/^You are in reserve for/);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("lets somebody who may only add say no to a line an organiser wrote", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(helpers).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS =").replace("mini.can?.(", "window.can?.("), { "app:me": JSON.stringify("Tom Reed") });
    try {
      const { jobs, names } = (win as unknown as { kept: Record<"jobs" | "names", { add(v: object): { id: string }; get(id: string): Record<string, unknown> | null; all(): Array<Record<string, unknown>> }> }).kept, by = hands(win);
      const cake = jobs.add({ what: "Cake stall", at: `${day(6)}T11:00`, until: "13:00", needed: 1 }).id;
      const theirs = names.add({ title: "Cake stall", job: cake, who: "Tom Reed", since: "2026-01-01" }).id;
      names.add({ title: "Cake stall", job: cake, who: "Vic Stone", since: "2026-01-02" });
      const locked = new Set(names.all().map((n) => String(n.id)));
      (win as unknown as { can: unknown }).can = (what: string, table: string, id?: string) => what === "add" ? table === "names" : !!id && table === "names" && !locked.has(id);
      await drawn();
      expect(by.text("#yours h2")).toBe("Cake stall");
      await by.press("I can't come: Cake stall");
      expect(by.text("#yours")).toBe("");
      expect(names.get(theirs)?.state).not.toBe("Can't come"); // The organiser's line stays as it was: the last word counts.
      expect(names.all()).toHaveLength(3);
      expect(by.text("#days .places")).toMatch(/Enough people/);
      expect(by.text("#days .places")).not.toMatch(/reserve/);
      await by.press("Put me in reserve: Cake stall");
      expect(by.text("#yours")).toMatch(/^You are in reserve for/);
      expect(names.all().filter((n) => n.who === "Tom Reed" && n.state === "Coming").length).toBeGreaterThan(0);
    } finally { await close(); }
  });
  it("asks everybody again when a job moves, and keeps their place meanwhile", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(helpers).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS ="), { "app:me": JSON.stringify("Tom Reed") });
    try {
      const { jobs, names } = (win as unknown as { kept: Record<"jobs" | "names", { add(v: object): { id: string }; get(id: string): Record<string, unknown> | null; update(id: string, v: object): void; all(): Array<Record<string, unknown>> }> }).kept, by = hands(win);
      const cake = jobs.add({ what: "Cake stall", at: `${day(6)}T11:00`, until: "13:00", needed: 2, where: "School hall", lead: "Mira Olsen" }).id;
      names.add({ title: "Cake stall", job: cake, who: "Ana Costa", since: "2026-01-01" }); // Written by a Mini from before this: nobody knows what it was a yes to.
      await drawn();
      await by.press("I can help: Cake stall");
      expect(by.text("#yours")).not.toContain("changed");
      jobs.update(cake, { note: "Bring a knife" });
      await drawn();
      expect(by.text("#yours")).not.toContain("changed");
      jobs.update(cake, { at: `${day(7)}T14:00`, until: "16:00" });
      await drawn();
      expect(by.text("#yours")).toMatch(/This has changed\. You said yes to .*11:00.*School hall\./);
      expect(by.text("#days .places")).toMatch(/Enough people.*1 to ask again/);
      await by.press("That suits me too: Cake stall");
      expect(by.text("#yours")).not.toContain("changed");
      expect(by.text("#days .places")).not.toContain("ask again");
      await by.press("Undo");
      expect(by.text("#yours")).toContain("This has changed");
      await by.press("I can't come: Cake stall");
      expect(by.text("#yours")).toBe("");
      expect(by.text("#days .places")).toMatch(/1 more needed/);
      // Somebody without Mini: whoever keeps the list writes to them, and says it for them.
      await by.press("Cake stall");
      await by.press("Add a name");
      await by.fill({ who: "Sam Lee" });
      await by.press("Change");
      await by.fill({ where: "Playground" });
      expect(by.text("#days .changed")).toMatch(/^Sam Lee said yes before this changed/);
      await by.press("Copy a message");
      expect((win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value).toMatch(/^Hello Sam Lee,\n\nCake stall has changed\. It is now .*Playground\. Can you still help\? Please say so in Helpers, or tell Mira Olsen\.$/);
      await by.press("Close");
      await by.press("Sam Lee still comes");
      expect(by.text("#days .changed")).toBe("");
      // Whoever moves a job they help with has said that it suits them.
      jobs.update(cake, { needed: 5 });
      await drawn();
      await by.press("I can help: Cake stall");
      await by.press("Change");
      await by.fill({ where: "Garden" });
      expect(by.text("#yours")).not.toContain("changed");
      expect(by.text("#days .changed")).toMatch(/^Sam Lee said yes/);
    } finally { await close(); }
  });
  it("says which job is at the same time, copies what is open, and thanks and plans again what is over", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(helpers).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS ="), { "app:me": JSON.stringify("Tom Reed") });
    try {
      const { jobs, names } = (win as unknown as { kept: Record<"jobs" | "names", { add(v: object): { id: string }; all(): Array<Record<string, unknown>> }> }).kept, by = hands(win);
      const job = (what: string, n: number, from: string, until: string, needed: number, more = {}) => jobs.add({ what, at: `${day(n)}T${from}`, until, needed, for: "Summer fair", ...more }).id;
      const joins = (id: string, who: string, since: string) => names.add({ title: "x", job: id, who, since });
      const past = job("Put up the stalls", -8, "08:00", "10:30", 3), later = job("Clear up", -7, "15:00", "16:00", 2);
      for (const who of ["Tom Reed", "Noor Haddad"]) joins(past, who, "2026-01-01");
      joins(later, "noor haddad", "2026-01-01");
      const cake = job("Cake stall", 6, "11:00", "13:00", 1);
      job("Face painting", 6, "12:00", "14:00", 2, { lead: "Mira Olsen" });
      // The one who said yes first has the place, whoever's Mini wrote it down first, and nobody counts twice.
      joins(cake, "Ana Costa", "2026-01-03"); joins(cake, "Tom Reed", "2026-01-02"); joins(cake, "tom reed", "2026-01-04");
      await drawn();
      expect(by.text("#yours h2")).toBe("Cake stall");
      expect(by.text("#days .places")).toMatch(/Enough people.*1 in reserve/);
      expect(by.text("#days .job:last-child")).toMatch(/You help with Cake stall then.*2 more needed/);
      await by.press("Copy as text");
      expect((win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value).toMatch(/^Who can help\?\n\n.*\n- .*Face painting: 2 more needed \(tell Mira Olsen\)$/);
      await by.press("Close");
      await by.press("Who helped");
      expect(by.all("#thanks li")).toEqual(["NHNoor Haddad2 times \u00b7 3.5 hours", "TRTom Reed1 time \u00b7 2.5 hours"]);
      expect(by.all("#over li")).toHaveLength(1);
      await by.press("Plan it again: Summer fair");
      await by.send("#again-form");
      expect(by.text("#again-error")).toBe("Choose the first day.");
      await by.fill({ "again-day": day(300) });
      expect(jobs.all().filter((j) => String(j.at).startsWith(day(300)) || String(j.at).startsWith(day(301))).map((j) => [j.what, String(j.at).slice(11), j.needed])).toEqual([["Put up the stalls", "08:00", 3], ["Clear up", "15:00", 2]]);
      expect(names.all()).toHaveLength(6);
    } finally { await close(); }
  });
  it("puts on Schedule what is planned, not each time something was said", () => {
    const dates = (page: Parameters<typeof composePage>[0]) => { const tables = JSON.parse(/data-mini-tables[^>]*>([\s\S]*?)<\/script>/.exec(composePage(page).html)?.[1] ?? "{}") as Record<string, { fields: Record<string, string> }>; return Object.entries(tables).flatMap(([name, t]) => Object.entries(t.fields).filter(([, type]) => /^date/.test(type)).map(([field]) => `${name}.${field}`)); };
    expect(dates(launch)).toEqual(["launches.day", "areas.due"]);
    expect(dates(roadmap)).toEqual(["releases.day"]);
    expect(dates(starters)).toEqual(["starters.start", "steps.due"]);
    expect(dates(incident)).toEqual(["incidents.start", "incidents.end", "incidents.review", "todos.due"]);
    expect(dates(runsheet)).toEqual(["events.day", "lines.at", "todos.due", "bookings.arrives"]);
    expect(dates(helpers)).toEqual(["jobs.at"]);
    expect(dates(courses)).toEqual(["sessions.at"]);
    expect(dates(campaigns)).toEqual(["campaigns.starts", "campaigns.ends", "pieces.day", "pictures.until"]);
    expect(dates(homes)).toEqual(["homes.until", "requests.visit", "requests.again", "checks.day"]);
    expect(dates(articles)).toEqual(["issues.day", "issues.close", "articles.due"]);
    expect(dates(garage)).toEqual(["cars.due", "jobs.day", "orders.due"]);
    expect(dates(oncall)).toEqual(["shifts.start"]);
    expect(dates(jobs)).toEqual(["jobs.day"]);
    expect(dates(clienttrips)).toEqual(["trips.start", "trips.back", "bookings.day", "bookings.expires", "papers.due"]);
    for (const page of [branches, daily]) expect(dates(page)).toEqual([]);
    expect(dates(shifts)).toEqual(["shifts.starts"]);
    expect(dates(frontdesk)).toEqual(["notes.day"]);
    expect(dates(sitelog)).toEqual(["sites.ends", "needs.by"]);
    expect(dates(rooms)).toEqual(["uses.starts"]);
    expect(dates(clientwork)).toEqual(["jobs.due", "jobs.ask"]);
    expect(dates(machines)).toEqual(["uses.starts"]);
    expect(dates(samples)).toEqual(["samples.came", "samples.due"]);
  });
  it("says how long an incident took when its task on the Board was what ended it", async () => {
    const { win, close } = await openApp(composePage(incident).html.replace("const STAGES =", "window.kept = TABLES;\nconst STAGES ="), { "app:me": JSON.stringify("Tom Reed") });
    try {
      const { incidents } = (win as unknown as { kept: { incidents: { add(v: object): { id: string }; update(id: string, v: object): void } } }).kept;
      const ago = new Date(Date.now() - 90 * 60_000), two = (n: number) => String(n).padStart(2, "0");
      const made = incidents.add({ title: "The printer is off", level: "Slow or odd", start: `${ago.toLocaleDateString("sv")}T${two(ago.getHours())}:${two(ago.getMinutes())}`, state: "Looking into it" });
      incidents.update(made.id, { state: "Over" });
      await drawn();
      const by = hands(win);
      await by.press("Past");
      expect(by.text("#past")).toMatch(/The printer is off.*1 h 30 min/);
      expect(by.text("#sums")).not.toMatch(/NaN|Invalid/);
    } finally { await close(); }
  });
  it("adds what is open to the Board from its form, and says where its task is", async () => {
    await use(incident, async (by) => {
      const asked: string[] = [], tasks = new Map<string, object>();
      (by.win as unknown as { links: unknown }).links = (table: string, id: string) => ({ task: tasks.get(id) ?? null, approval: null, board: () => { asked.push(table); tasks.set(id, { title: "x", column: "Doing", done: false }); } });
      await by.press("To do after");
      await by.press("Change Try a card payment before every change goes out");
      await by.press("Add to the Board");
      expect(asked).toEqual(["todos"]);
      expect(by.all("#editor h2")).toEqual([]);
      await by.press("Change Try a card payment before every change goes out");
      expect(by.all("#editor-board")).toEqual(["Open its task"]);
      await by.press("Cancel");
      await by.press("Past"); await by.press("To do after");
      await by.press("Open the task for Try a card payment before every change goes out, Doing on the Board");
      expect(asked).toEqual(["todos", "todos"]);
    });
    await use(incident, async (by) => { await by.press("To do after"); await by.press("Change Try a card payment before every change goes out"); expect(by.all("#editor-board")).toEqual([]); });
  });
  it("keeps the usual list as it was changed, also before anybody was added", { timeout: 60_000 }, async () => {
    await use(starters, async (by) => {
      await by.press("The usual list");
      await by.press("Change Lunch with the team");
      await by.fill({ step: "Breakfast with the team" });
      await by.press("Add a step");
      await by.fill({ step: "A key for the door", by: "Somebody else", days: "0" });
      expect(by.text(".form-error")).toMatch(/Write the name of somebody else/);
      await by.fill({ who: "Jonas Berg" });
      expect(by.all("#usual .step")).toHaveLength(13);
      expect(by.text("#usual")).toContain("Breakfast with the team");
      await by.press("Arriving");
      expect(by.text("#none h2")).toBe("Nobody is arriving yet");
    });
  });

  it("takes an incident from the first word to over, and keeps it", { timeout: 60_000 }, async () => {
    await use(incident, async (by) => {
      await by.press("Something is wrong");
      await by.fill({ title: "The phones are silent", lead: "Ana Costa" });
      expect(by.text("#one-name")).toBe("The phones are silent");
      expect(by.text("#lasting")).toBe("0 min");
      by.type("post-text", "The provider is told"); await by.send("#post");
      expect(by.all("#line .said")).toEqual(["The provider is told"]);
      await by.press("Fix is in place");
      // The stage says it already.
      expect(by.all("#line .part")).toEqual(["Fix is in place", "It began"]);
      expect(by.all("#line .said")).toEqual(["The provider is told"]);
      await by.press("Copy for customers");
      expect(by.text("#copy-name")).toBe("For customers");
      await by.press("Close");
      await by.press("Add something to do");
      await by.fill({ text: "Ask for a second line", who: "Tom Reed" });
      await by.press("Over");
      expect(by.text("#one-level")).toMatch(/^Over since today/);
      expect(by.text("#facts")).toContain("It took");
      await by.press("Past");
      expect(by.text("#past")).toContain("The phones are silent");
      await by.press("To do after");
      expect(by.text("#after")).toContain("Ask for a second line");
      await by.press("Now");
      await by.press("Back to now");
      expect(by.text("#calm h2")).toBe("Everything is working");
    });
  });
  it("has others who help, somebody else who leads on, and a look back that is planned and written", { timeout: 60_000 }, async () => {
    await use(incident, async (by) => {
      await by.press("Something is wrong");
      await by.fill({ title: "The phones are silent", lead: "Ana Costa" });
      await by.press("I can help");
      await by.fill({ doing: "The line outside" });
      expect(by.text("#helps")).toBe("Also on itTRTom Reed \u00b7 The line outside");
      await by.press("Lead it from here");
      expect(by.text("#facts")).toContain("Tom Reed");
      expect(by.all("#line .said")[0]).toBe("Tom Reed leads from here. Before that it was Ana Costa.");
      await by.press("Undo");
      expect(by.text("#facts")).toContain("Ana Costa");
      expect(by.text("#back")).toBe("");
      await by.press("Over");
      await by.press("Plan it");
      await by.fill({ review: `${day(1)}T10:00` });
      expect(by.text("#back-said")).toMatch(/^Together tomorrow/);
      await by.press("Back to now");
      expect(by.text("#calm h2")).toBe("Everything is working");
      await by.press(by.all("#running button").find((x) => /^Look back tomorrow.*The phones are silent$/.test(x)) ?? "Look back");
      await by.press("Write it down");
      await by.fill({ cause: "A cable", better: "A second line" });
      expect(by.all("#back-said .said")).toEqual(["Why it happenedA cable", "What to do betterA second line"]);
      await by.press("Back to now");
      expect(by.all("#running button")).toEqual([]);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("says who is on call, and gives what is open to the next one", { timeout: 60_000 }, async () => {
    const at = (hours: number) => { const d = new Date(Date.now() + hours * 3600000), two = (n: number) => String(n).padStart(2, "0"); return `${d.toLocaleDateString("sv")}T${two(d.getHours())}:${two(d.getMinutes())}`; };
    await use(oncall, async (by) => {
      const plan = async (who: string, from: number, to: number, days = "1") => { await by.press("Add shifts"); await by.fill({ who, start: at(from), end: at(to), days }); };
      await plan("Ana Costa", -7, 0.5);
      expect(by.text("#duty h2")).toBe("Ana Costa");
      expect(by.text("#examples")).toBe("");
      await plan("Tom Reed", 0.5, 8);
      await plan("Ben Hall", 10, 18, "2");
      await by.press("Shifts");
      expect(by.all("#ahead .bad")).toHaveLength(2);
      await by.press("Handed over");
      expect(by.text("#past-none")).toMatch(/^Each shift/);
      await by.press("Now");
      await by.press("Add what is open");
      await by.fill({ what: "Ring the provider", who: "Ana Costa" });
      await by.press("Take over from Ana");
      expect(by.text("#duty h2")).toBe("Tom Reed");
      expect(by.text("#points")).toContain("Tom Reed");
      await by.press("Undo");
      expect(by.text("#duty h2")).toBe("Ana Costa");
      expect(by.text("#points")).toContain("Ana Costa");
      await by.press("Take over from Ana");
      await by.press("Write what you hand over");
      await by.fill({ note: "The provider rings back at noon" });
      expect(by.text("#duty")).toContain("Change what you hand over");
      await by.press("Handed over");
      expect(by.text("#past")).toMatch(/Ana Costa.*Nothing was written down/);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("says who is at a job, and gives what is not finished to the next one", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(jobs).html.replace("const SAYS =", "window.kept = TABLES;\nconst SAYS ="), { "app:me": JSON.stringify("Tom Reed") });
    try {
      const by = hands(win), plan = async (what: string, who: string, at = "") => { await by.press("New job"); await by.fill({ what, who, at, day: day(0), address: "4 Mill Lane" }); };
      await plan("Mend the tap", "Tom Reed", "09:00");
      expect(by.text("#examples")).toBe("");
      await plan("Cold radiator", "Tom Reed", "09:00");
      expect(by.text("#today")).toContain("Tom Reed has another job at this time");
      await by.press("I am here: Mend the tap");
      expect(by.text("#today")).toContain("Tom Reed there since");
      await by.press("Not finished: Mend the tap");
      await by.fill({ text: "Took it apart" });
      expect(by.text("#editor .form-error")).toMatch(/Say what is left to do/);
      await by.fill({ left: "Fit the new seal" });
      await by.press("Left to do");
      expect(by.text("#left-name")).toBe("1 job to go on with");
      expect(by.text("#left")).toMatch(/Mend the tap.*Fit the new seal.*Took it apart/);
      await by.press("I am here: Mend the tap");
      await by.press("Done: Mend the tap");
      await by.fill({ text: "New seal, it is dry" });
      expect(by.text("#left-name")).toBe("Nothing to go on with");
      await by.press("Finished");
      expect(by.text("#past")).toContain("Mend the tap");
      // Two people wrote without a connection: what was said last holds, whatever arrived first.
      const kept = (win as unknown as { kept: Record<string, { all(): { id: string; what: string }[]; add(v: object): { id: string } }> }).kept;
      const job = kept.jobs?.all().find((j) => j.what === "Cold radiator")?.id, minutes = (n: number) => { const d = new Date(Date.now() - n * 60_000), two = (x: number) => String(x).padStart(2, "0"); return `${d.toLocaleDateString("sv")}T${two(d.getHours())}:${two(d.getMinutes())}`; };
      kept.logs?.add({ line: "Done", job, what: "Done", who: "Ana Costa", on: minutes(5) });
      kept.logs?.add({ line: "Stopped", job, what: "Stopped", left: "Change the valve", who: "Ben Hall", on: minutes(30) });
      await drawn();
      await by.press("Left to do");
      expect(by.text("#left-name")).toBe("Nothing to go on with");
    } finally { await close(); }
  });
  it("works out what is still to do for a client's trip, and keeps a change until the client knows", { timeout: 60_000 }, async () => {
    const seed = { "app:me": JSON.stringify("Tom Reed") };
    await use(clienttrips, async (by) => {
      const field = (name: string) => (by.win.document.querySelector(`#editor-fields [name="${name}"]`) as unknown as HTMLInputElement).value;
      await by.press("New trip");
      await by.fill({ trip: "Week in Rome", start: day(40), back: day(44) });
      expect(by.text("#examples")).toBe("");
      expect(by.text("#trip")).toMatch(/Week in Rome/);
      // Nothing is planned yet, so nothing is missing either.
      expect(by.all("#open li")).toEqual([]);
      await by.press("Add a booking");
      await by.fill({ kind: "Stay", what: "Hotel Sole", day: day(40), until: day(42), state: "On hold" });
      expect(by.text(".form-error")).toBe("Say until when it is on hold.");
      await by.fill({ expires: day(1) });
      expect(by.text("#open")).toMatch(/Tomorrow.*Book it or let it go: Hotel Sole/);
      expect(by.text("#open")).toMatch(/No place to stay for the nights/);
      await by.press("Add a stay");
      expect([field("day"), field("until"), field("kind")]).toEqual([day(42), day(44), "Stay"]);
      await by.fill({ what: "Villa Luna", state: "Booked" });
      expect(by.text("#open")).not.toMatch(/No place/);
      await by.press("Booked: Hotel Sole");
      await by.fill({ code: "EX-1" });
      expect(by.all("#open li")).toEqual([]);
      expect(by.text("#plan")).toMatch(/code EX-1/);

      // Two things at the same time, and one that is outside of the trip.
      await by.press("Add a booking");
      await by.fill({ kind: "Flight", what: "Flight to Rome", day: day(40), at: "09:00", to: "11:00", state: "Booked" });
      await by.press("Add a booking");
      await by.fill({ kind: "Transfer or car", what: "Driver", day: day(40), at: "11:30", state: "Booked" });
      expect(by.all("#open li")).toEqual([]);
      await by.press("It changed: Flight to Rome");
      await by.fill({ at: "10:30", to: "12:30" });
      expect(by.text("#open")).toMatch(/Driver starts at .*, before Flight to Rome ends/);
      expect(by.text("#open")).toMatch(/Tell the client: Flight to Rome is now .*It was/);
      expect(by.text("#changes")).toMatch(/The client does not know yet · Tom Reed/);
      await by.press("They know: ".concat(by.text("#changes .press")));
      expect(by.text("#open")).not.toMatch(/Tell/);
      expect(by.text("#changes")).toMatch(/The client knows/);

      // Times are those of the place: a flight may land before it left, but not a whole night before.
      await by.press("Add a booking");
      await by.fill({ kind: "Flight", what: "Over the date line", day: day(43), at: "17:00", to: "10:00", state: "Booked" });
      expect(by.text("#plan")).toMatch(/Over the date line/);
      await by.press("It changed: Over the date line");
      await by.fill({ at: "22:00", to: "06:00" });
      expect(by.text(".form-error")).toMatch(/If it ends the next day/);
      await by.press("Remove");

      // The text for the client keeps what it costs and what is written for the team out.
      await by.press("Change"); await by.fill({ notes: "Pays late", price: "900" });
      await by.press("Copy the plan for the client");
      const text = (by.win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value;
      expect(text).toMatch(/Week in Rome[\s\S]*Hotel Sole, until .*code EX-1[\s\S]*Villa Luna/);
      expect(text).not.toMatch(/900|Pays late/);
      await by.press("Close");

      // A cancelled trip says what is still to cancel.
      await by.press("Change"); await by.fill({ state: "Cancelled" });
      expect(by.text("#trip")).toMatch(/Cancelled, 4 bookings still to cancel/);
      await by.press("It is cancelled: Driver");
      expect(by.text("#trip")).toMatch(/3 bookings still to cancel/);
      await by.press("Undo");
      expect(by.text("#trip")).toMatch(/4 bookings still to cancel/);
    }, seed);
  });
  it("asks for each traveller's passport, and says when one runs out too early", { timeout: 60_000 }, async () => {
    await use(clienttrips, async (by) => {
      await by.press("New trip");
      await by.fill({ trip: "Rome", start: day(40), back: day(44) });
      await by.press("Add a traveller"); await by.fill({ name: "Ines Roth" });
      await by.press("Add a traveller"); await by.fill({ name: "Leo Roth" });
      expect(by.all("#open li")).toHaveLength(2);
      await by.press("A paper for everybody"); await by.fill({ what: "Visa" });
      expect(by.text("#open")).toMatch(/Visa of Ines Roth.*Visa of Leo Roth/);
      await by.press("We have it: Passport"); await by.fill({ until: day(42) });
      expect(by.text("#open")).toMatch(/Passport of Ines Roth runs out on .*, before the trip is over/);
      await by.press("We have it: Passport"); await by.fill({ until: day(100) });
      expect(by.text("#open")).toMatch(/Passport of Leo Roth runs out on .*, within 6 months after the trip/);
      await by.press("It is fine: Passport");
      expect(by.text("#open")).not.toMatch(/Passport of Leo Roth/);
      // Other days ask again.
      await by.press("Change"); await by.fill({ back: day(50) });
      expect(by.text("#open")).toMatch(/Passport of Leo Roth/);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("takes the parts used on jobs off the right shelf, once", { timeout: 60_000 }, async () => {
    type Part = { ref: string; values: Record<string, unknown> };
    const { win, close } = await openApp(composePage(branches).html.replace("mini.records(", "window.records(").replace("function takeOff", "window.kept = TABLES;\nfunction takeOff").replace('<script', '<script>window.records = () => ({ watch(f) { window.tellParts = f; }, choose() {} });</script><script'), { "app:me": JSON.stringify("Tom Reed") });
    try {
      const by = hands(win), w = win as unknown as { tellParts(all: Part[], info: object): void; kept: { moves: { all(): Record<string, unknown>[]; add(v: object): { id: string } } } };
      await by.press("Add a branch"); await by.fill({ name: "Van 1" });
      await by.press("Add an item"); await by.fill({ item: "Tap", low: "1" });
      const part = (ref: string, values: object): Part => ({ ref, values: { part: "tap", van: "Van 1", amount: 2, job: "Mend the tap", who: "Ana Costa", on: `${day(0)}T09:00`, ...values } });
      const info = { state: "ok", sources: [{ appName: "Field jobs" }] };
      w.tellParts([part("p1", {}), part("p2", { part: "Valve" })], info);
      expect(by.text("#used")).toMatch(/1 part used on jobs, not taken off yet.*2 tap from Van 1.*Mend the tap · Ana Costa.*Not found here: Valve/);
      await by.press("Take off");
      const went = () => w.kept.moves.all().filter((m) => m.source === "p1");
      expect(went().map((m) => [m.what, m.amount, m.who])).toEqual([["Went out", 2, "Ana Costa"]]);
      expect(by.text("#sheet")).toContain("-2");
      // Somebody else pressed it at the same moment: it counts once.
      const { id, createdAt, updatedAt, ...same } = went()[0] as Record<string, unknown>;
      w.kept.moves.add(same);
      await drawn();
      expect(went()).toHaveLength(2);
      expect(by.text("#sheet")).not.toContain("-4");
      // So does an Undo: theirs stays, and the one who pressed it is told why.
      await by.press("Undo");
      expect(went()).toHaveLength(1);
      expect(by.text("#sheet")).toContain("-2");
      expect(by.text("[data-mini-toast]")).toBe("Somebody else took it off too, so it stays off");
      await by.press("Leave out");
      expect(by.text("#used")).toBe("");
      w.tellParts([], { state: "asks", sources: [{ appName: "Field jobs" }] });
      expect(by.text("#used")).toContain("Do you write down parts in Field jobs?");
    } finally { await close(); }
  });
  it("tries an example out without making the others go", { timeout: 60_000 }, async () => {
    await use(incident, async (by) => {
      const n = by.all("#line li").length;
      by.type("post-text", "All machines have it now"); await by.send("#post");
      expect(by.all("#line li")).toHaveLength(n + 1);
      expect(by.text("#examples")).toMatch(/These are examples/);
    });
  });

  it("starts a first request at a budget or a system of one's own, so that it is no example nobody else sees", { timeout: 60_000 }, async () => {
    await use(purchases, async (by) => {
      await by.press("Ask to buy");
      expect(by.text("#editor-name")).toBe("First, which budget is it from?");
      await by.fill({ name: "Studio", owner: "Mina Park", monthly: "300" });
      expect(by.text("#editor-name")).toBe("Ask to buy");
      await by.fill({ what: "Label printer", cost: "120" });
      expect(by.text("#waiting")).toMatch(/Label printer/);
      expect(by.text("#examples")).toBe("");
    }, { "app:me": JSON.stringify("Tom Reed") });
    await use(access, async (by) => {
      await by.press("Ask for access");
      expect(by.text("#editor-name")).toBe("First, what is it for?");
      await by.fill({ name: "Shop admin", owner: "Mina Park" });
      await by.fill({ who: "Tom Reed", why: "New starters" });
      expect(by.text("#waiting")).toMatch(/Shop admin/);
      expect(by.text("#examples")).toBe("");
    }, { "app:me": JSON.stringify("Tom Reed") });
  });

  it("starts the first piece, candidate, shift or day at a client, job or branch of one's own, and says what stays an example", { timeout: 60_000 }, async () => {
    const me = { "app:me": JSON.stringify("Tom Reed") };
    const first = async (page: Parameters<typeof use>[0], press: string, asks: string, own: Record<string, string>, then: Record<string, string>, at: string, shows: RegExp) => {
      await use(page, async (by) => {
        await by.press(press);
        expect(by.text("#editor-name")).toBe(asks);
        await by.fill(own);
        expect(by.text("#editor-name")).not.toBe(asks);
        await by.fill(then);
        expect(by.text(at)).toMatch(shows);
        expect(by.text("#examples")).toBe("");
      }, { ...me });
    };
    await first(signoffs, "New piece", "First, who is it for?", { client: "Corner Cafe", says: "Ines Roth" }, { piece: "Menu" }, "main", /Menu/);
    await first(interviews, "New candidate", "First, what is the job?", { job: "Baker", lead: "Ana Costa" }, { name: "Sam Lee" }, "main", /Sam Lee/);
    await first(shifts, "New shift", "First, where is it?", { name: "Harbour" }, { what: "Counter", who: "Tom Reed" }, "main", /Counter/);
    await first(daily, "Enter a day", "First, which branch is it?", { name: "Harbour" }, { card: "120" }, "main", /120/);
    // What is added to an example is for trying out: it says that nobody else sees it.
    await use(signoffs, async (by) => {
      await by.press("Add a change");
      await by.fill({});
      expect(by.text("#editor-fields .form-error")).toBe("Answer \u201cWhat should change?\u201d");
      await by.fill({ wish: "Bigger prices" });
      expect(by.text("[data-mini-toast]")).toMatch(/^Added to the examples, so only you see it/);
      expect(by.text("#examples")).not.toBe("");
    }, { ...me });
  });

  it("moves what is still to come when it runs late, and takes the plan to another day", { timeout: 60_000 }, async () => {
    await use(runsheet, async (by) => {
      await by.press("New event");
      await by.fill({ name: "Spring fair", day: day(1) });
      expect(by.text("#plan-none")).toMatch(/Nothing is planned yet/);
      for (const [what, at] of [["Tables", "09:00"], ["Doors open", "09:30"]] as const) { await by.press("Add to the plan"); await by.fill({ what, at: `${day(1)}T${at}` }); }
      expect(by.text("#two h2")).toBe("Tables");
      const was = by.all("#plan time");
      await by.press("10 minutes later");
      expect(by.all("#plan time")).not.toEqual(was);
      expect(by.all("#plan .was")).toEqual(was.map((t) => `was ${t}`));
      await by.press("Undo");
      expect(by.all("#plan time")).toEqual(was);
      expect(by.all("#plan .was")).toEqual([]);
      await by.press("Change");
      await by.fill({ day: day(3) });
      expect(by.all("#plan time")).toEqual(was);
      expect(by.all("#plan .row")).toHaveLength(2);
      await by.press("New event");
      await by.fill({ name: "Autumn fair", day: day(30) });
      // Weeks before the day, what is to do comes first.
      expect(by.text("#todos-none")).toMatch(/Nothing yet/);
      await by.press("The day");
      expect(by.all("#plan time")).toEqual(was);
    });
  });
  it("plans an event against its cost, notes what goes wrong, and starts the next one from it", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(runsheet).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS ="), { "app:me": JSON.stringify("Tom Reed") });
    try {
      type Kept = { add(v: object): { id: string }; all(): Array<Record<string, unknown>>; update(id: string, v: object): void };
      const by = hands(win), { events, todos, bookings, points } = (win as unknown as { kept: Record<"events" | "todos" | "bookings" | "points", Kept> }).kept;
      const own = (table: Kept) => table.all().filter((r) => !r.demo);
      await by.press("New event");
      await by.fill({ name: "Harbour day", day: day(20), budget: "1000", people: "50" });
      expect(by.text("#event-day")).toMatch(/in 20 days \u00b7 50 people \u00b7 Tom Reed leads it/);
      await by.press("Add something to do");
      await by.fill({ what: "Ask for the permit", who: "Ana Costa", due: day(-1) });
      expect(by.text("#todo-name")).toBe("1 thing to do, 1 late");
      await by.press("Add something to do");
      await by.fill({ what: "Bring back the tents", due: day(22) });
      expect(by.all("#todos li")).toHaveLength(1); // After the day, so it stands there.
      for (const [name, price] of [["Corner Bakery", "700"], ["Green Kitchen", "450"], ["Slow Pots", ""]] as const) { await by.press("Add an offer"); await by.fill({ what: "Food", name, price, arrives: `${day(20)}T08:30` }); }
      expect(by.all("#bookings h3")).toEqual(["Food"]);
      expect(by.all("#bookings .state")).toEqual(["Offer in", "Offer in", "Asked"]); // The cheapest first, who has no price last.
      expect(by.text("#spent")).toMatch(/^\D*0\D* of \D*1,000/);
      await by.press("Book it: Green Kitchen");
      expect(by.text("#spent-more")).toMatch(/550\D* left \u00b7 Nothing paid yet \u00b7 \D*9\D* a person/);
      expect(by.text("#bookings")).toMatch(/Corner Bakery.*150 more than is left/);
      await by.press("It is paid: Green Kitchen");
      expect(by.text("#bookings .good")).toBe("Booked and paid");
      await by.press("Change Slow Pots");
      await by.fill({ state: "Booked" });
      expect(by.text("#editor .form-error")).toMatch(/Write what it costs/);
      await by.press("Cancel");
      await by.press("The day");
      expect(by.text("#plan")).toMatch(/Arrives.*Green Kitchen.*Food/);
      // Another day for the event takes the dates and the arrivals along.
      await by.press("Change");
      await by.fill({ day: day(-2) });
      expect(own(bookings).find((b) => b.name === "Green Kitchen")?.arrives).toBe(`${day(-2)}T08:30`);
      expect(own(todos).map((t) => t.due)).toEqual([day(-23), day(0)]);
      await by.press("Something went wrong");
      await by.fill({ what: "One table too few" });
      await by.press("After");
      expect(by.text("#points")).toMatch(/Went wrongOne table too fewAt .*Tom Reed/);
      by.type("came", "62"); await drawn();
      expect(by.text("#went")).toMatch(/^62 people came of 50 expected/);
      expect(by.text("#rest")).toMatch(/Bring back the tents/);
      await by.press("Copy a thank you");
      expect((win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value).toBe("Thank you for Harbour day. 62 people came.\n\nWith thanks to Ana Costa.\nAnd to Green Kitchen (food).\n\nTom Reed");
      await by.press("Close");
      await by.press("New event");
      expect(by.text("#editor-why")).toBe("It starts with the list of things to do and who to ask again of Harbour day.");
      await by.fill({ name: "Winter day", day: day(40) });
      expect(own(events)).toHaveLength(2);
      expect(by.all("#todos li")).toHaveLength(1);
      expect(by.text("#bookings")).toMatch(/Green Kitchen.*450 last time.*Asked/);
      expect(by.text("#memory")).toMatch(/From Harbour day.*One table too few/);
      await by.press("Put it on the list: One table too few");
      expect(by.text("#memory")).toBe("");
      expect(by.all("#todos li")).toHaveLength(2);
      expect(own(points)).toHaveLength(1);
    } finally { await close(); }
  });

  it("takes a request from the first word to the list of the person, and never by one's own yes", { timeout: 60_000 }, async () => {
    const saved: Record<string, string> = { "app:me": JSON.stringify("Tom Reed") };
    await use(access, async (by) => {
      await by.press("Who has what");
      await by.press("Add a system");
      await by.fill({ name: "Payroll", owner: "Tom Reed", how: "Settings, Invite" });
      expect(by.text("#examples")).toBe("");
      await by.press("Ask for it");
      await by.fill({ who: "Tom Reed", why: "End of the year", askedBy: "Tom Reed" });
      // One's own: no button to approve, and it says that somebody else does.
      expect(by.text("#waiting")).toContain("Payroll for Tom Reed");
      expect(by.text("#waiting")).toContain("Anybody but Tom");
      expect(by.text("#waiting")).not.toMatch(/Approve|Send back/);
      await by.press("Ask for access");
      await by.fill({ who: "Mina Park", system: by.win.document.querySelector('[name="system"] option:not([value=""])')?.getAttribute("value") ?? "", why: "New starters", askedBy: "Mina Park", level: "May look" });
      expect(by.text("#asks-name")).toBe("1 request waits for your yes");
      await by.press("Send back: Payroll for Mina Park");
      await by.press("Send it back");
      expect(by.text("#say-error")).toMatch(/Write a few words/);
      by.type("say-text", "Say for which month"); await by.send("#say-form");
      expect(by.text("#over")).toMatch(/Sent back Tom Reed said not yet.*Say for which month/);
      await by.press("Change Payroll for Mina Park");
      await by.fill({ why: "New starters in March" });
      await by.press("Approve: Payroll for Mina Park");
      expect(by.text("#todo")).toMatch(/Give Mina Park Payroll.*Tom Reed said yes.*Settings, Invite/);
      await by.press("It is set up: Payroll for Mina Park");
      await by.press("Undo");
      expect(by.text("#todo")).toContain("Give Mina Park Payroll");
      await by.press("It is set up: Payroll for Mina Park");
      await by.press("Who has what");
      await by.press("By person");
      expect(by.text("#one-name")).toBe("Mina Park");
      expect(by.text("#held")).toMatch(/Payroll.*May look · since/);
      // Asking again for what somebody has is stopped; asking for more is not.
      await by.press("Ask for Mina");
      await by.fill({ system: by.win.document.querySelector('[name="system"] option:not([value=""])')?.getAttribute("value") ?? "", why: "Again", level: "May look" });
      expect(by.text(".form-error")).toMatch(/Mina Park has this already/);
      await by.fill({ level: "May change" });
      await by.press("Who has what");
      await by.press("Mina is leaving");
      expect(by.text("#held")).toContain("To take away");
      await by.press("Requests");
      expect(by.text("#over")).toContain("Mina Park is leaving.");
      await by.press("Undo");
      expect(by.text("#waiting")).toContain("Payroll for Mina Park");
      expect(by.text("#todo")).toBe("");
    }, saved);
  });
  it("takes a purchase from asking to the month it counts in, with a new yes for more money", { timeout: 60_000 }, async () => {
    await use(purchases, async (by) => {
      const budget = (n = 0) => by.win.document.querySelectorAll('dialog [name="budget"] option:not([value=""])')[n]?.getAttribute("value") ?? "";
      await by.press("Spent");
      await by.press("Add a budget");
      await by.fill({ name: "Office", owner: "Tom Reed", monthly: "300" });
      expect(by.text("#examples")).toBe("");
      await by.press("Add a budget");
      await by.fill({ name: "office ", owner: "Tom Reed" });
      expect(by.text(".form-error")).toMatch(/There is a budget called office already/);
      await by.press("Cancel");
      // One's own: no button to approve, and it says that somebody else does.
      await by.press("Ask to buy");
      await by.fill({ what: "Desk lamp", cost: "40", askedBy: "Tom Reed" });
      expect(by.text("#waiting")).toMatch(/Desk lamp.*Anybody but Tom/);
      expect(by.text("#waiting")).not.toMatch(/Approve|Send back/);
      await by.press("Ask to buy");
      await by.fill({ what: "Label printer", cost: "260", askedBy: "Mina Park", budget: budget(), why: "The old one is broken" });
      expect(by.text("#asks-name")).toBe("1 request waits for your yes");
      expect(by.text("#waiting")).toMatch(/Office: \$300 left in .*, \$40 left after this/);
      await by.press("Send back: Label printer");
      await by.press("Send it back");
      expect(by.text("#say-error")).toMatch(/Write a few words/);
      by.type("say-text", "Is there a smaller one?"); await by.send("#say-form");
      expect(by.text("#back")).toMatch(/Tom Reed said not yet.*Is there a smaller one\?/);
      await by.press("Change Label printer");
      await by.fill({ cost: "210" });
      await by.press("Approve: Label printer");
      expect(by.text("#buy")).toMatch(/Label printer.*Tom Reed said yes.*\$210/);
      // More than was approved asks again; less does not.
      await by.press("Change Label printer");
      await by.fill({ cost: "200" });
      expect(by.text("#buy")).toContain("$200");
      await by.press("Change Label printer");
      await by.fill({ cost: "320" });
      expect(by.text("#buy")).toBe("");
      expect(by.text("#waiting")).toMatch(/\$20 over after this/);
      await by.press("Approve: Label printer");
      await by.press("It is ordered: Label printer");
      await by.fill({ paid: "325.5" });
      expect(by.text("#way")).toMatch(/Label printer.*\$325\.50/);
      await by.press("Undo");
      expect(by.text("#buy")).toContain("Label printer");
      await by.press("It is ordered: Label printer");
      await by.fill({ paid: "325.5", none: "true" });
      await by.press("It has arrived: Label printer");
      await by.press("Spent");
      expect(by.text("#all")).toBe("$325.50");
      expect(by.text("#budgets")).toMatch(/\$325\.50 of \$300.*\$25\.50 over/);
      expect(by.text("#bought")).toMatch(/Label printer.*\$5\.50 more than was approved/);
      await by.press("Change Office");
      expect(by.text("#editor-why")).toMatch(/not removed/);
      expect(by.all("#editor button")).not.toContain("Remove");
      await by.press("Cancel");
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("keeps a yes for a purchase that came while somebody wrote why not", { timeout: 60_000 }, async () => {
    await use({ ...purchases, html: purchases.html.replace("redraw();\n</script>", "window.kept = TABLES;\nredraw();\n</script>") }, async (by) => {
      const { buys } = (by.win as unknown as { kept: { buys: { all(): { id: string; state: string }[]; update(id: string, v: object): void } } }).kept;
      await by.press("Spent"); await by.press("Add a budget");
      await by.fill({ name: "Office", owner: "Tom Reed", monthly: "300" });
      await by.press("Ask to buy");
      await by.fill({ what: "Desk lamp", cost: "40", askedBy: "Mina Park" });
      await by.press("Send back: Desk lamp");
      buys.update(buys.all()[0]?.id ?? "", { state: "Approved", answeredBy: "Tom Reed" });
      by.type("say-text", "Not now"); by.type("say-who", "Jonas Berg");
      await by.send("#say-form");
      expect(by.text("#say-error")).toBe("Tom Reed answered this first: Approved.");
      expect(buys.all()[0]?.state).toBe("Approved");
    });
  });

  it("asks for a new yes when one person said yes to an amount while another made it more", { timeout: 60_000 }, async () => {
    await use({ ...purchases, html: purchases.html.replace("redraw();\n</script>", "window.kept = TABLES;\nredraw();\n</script>") }, async (by) => {
      const { buys } = (by.win as unknown as { kept: { buys: { all(): { id: string }[]; update(id: string, v: object): void } } }).kept;
      await by.press("Spent"); await by.press("Add a budget");
      await by.fill({ name: "Office", owner: "Tom Reed", monthly: "300" });
      await by.press("Ask to buy");
      await by.fill({ what: "Desk lamp", cost: "40", askedBy: "Mina Park" });
      // Both were away: the yes was to 40, and 90 arrives beside it.
      buys.update(buys.all()[0]?.id ?? "", { state: "Approved", asked: 40, answeredBy: "Tom Reed", cost: 90 }); await drawn();
      expect(by.text("#buy")).toBe("");
      expect(by.text("#waiting")).toMatch(/Desk lamp.*Mina Park asks.*Tom Reed said yes to \$40/);
      await by.press("Approve: Desk lamp");
      expect(by.text("#buy")).toMatch(/Desk lamp.*Tom Reed said yes.*\$90/);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });

  it("counts a yes for the budget it was given for, and keeps one from before that says none", { timeout: 60_000 }, async () => {
    await use({ ...purchases, html: purchases.html.replace("redraw();\n</script>", "window.kept = TABLES;\nredraw();\n</script>") }, async (by) => {
      type Rows = { all(): { id: string; name?: string; askedIn?: string }[]; update(id: string, v: object): void };
      const { buys, budgets } = (by.win as unknown as { kept: { buys: Rows; budgets: Rows } }).kept, idOf = (name: string) => budgets.all().find((b) => b.name === name)?.id ?? "";
      await by.press("Spent");
      for (const name of ["Office", "Events"]) { await by.press("Add a budget"); await by.fill({ name, owner: "Tom Reed", monthly: "300" }); }
      await by.press("Ask to buy");
      await by.fill({ what: "Desk lamp", cost: "40", askedBy: "Mina Park", budget: idOf("Office") });
      await by.press("Approve: Desk lamp");
      const lamp = buys.all()[0];
      expect([lamp?.askedIn, by.text("#waiting")]).toEqual([idOf("Office"), ""]);
      // Moved by somebody who was away and had not seen the yes.
      buys.update(lamp?.id ?? "", { budget: idOf("Events") }); await drawn();
      expect(by.text("#buy")).toBe("");
      expect(by.text("#waiting")).toMatch(/Desk lamp.*Events.*Tom Reed said yes to \$40 from Office/);
      await by.press("Approve: Desk lamp");
      expect(by.text("#buy")).toMatch(/Desk lamp.*Events.*Tom Reed said yes/);
      buys.update(lamp?.id ?? "", { askedIn: "", budget: idOf("Office") }); await drawn();
      expect(by.text("#buy")).toContain("Desk lamp");
    }, { "app:me": JSON.stringify("Tom Reed") });
  });

  it("closes a month with its list, keeps what it adds up to, and starts the next one the same", { timeout: 60_000 }, async () => {
    await use(purchases, async (by) => {
      await by.press("Month end");
      // The month in the examples can be closed too. No month of one's own comes of it.
      expect(by.text("#close-left")).toBe("0 of 4 done");
      expect(by.text("#loose")).toMatch(/Label printers.*still waits for a yes/);
      for (const step of by.all("#steps .press")) await by.press(`Done: ${step}`);
      await by.press("Close the month");
      expect(by.all("#past .what")).toHaveLength(1);
      expect(by.text("#calm h2")).toBe("Close the month together");
      expect(by.text("#examples")).not.toBe("");
    }, { "app:me": JSON.stringify("Tom Reed") });
    await use(purchases, async (by) => {
      await by.press("Spent");
      await by.press("Add a budget");
      await by.fill({ name: "Office", owner: "Mina Park" });
      await by.press("Add something bought");
      expect(by.win.document.querySelector<never>('#editor [name="cost"]')).toBeTruthy();
      await by.fill({ what: "Internet bill" });
      expect(by.text(".form-error")).toMatch(/What it cost in the end/);
      await by.fill({ paid: "45" });
      const month = by.text("#month");
      await by.press("Month end");
      await by.press("Start a list");
      expect(by.text("#close-name")).toBe(month);
      expect(by.text("#loose")).toMatch(/Internet bill.*has no receipt/);
      expect(by.win.document.querySelector<never>("#close-acts button")).toHaveProperty("disabled", true);
      await by.press("I will do it: Send the numbers to whoever needs them. Nobody has it yet").catch(() => by.press("Take it: Send the numbers to whoever needs them. Nobody has it yet"));
      const steps = by.all("#steps .press");
      expect(steps).toHaveLength(4);
      for (const step of steps) await by.press(`Done: ${step}`);
      expect(by.text("#close-left")).toBe("Everything is done");
      await by.press("Close the month");
      expect(by.text("#past")).toMatch(new RegExp(`${month}Closed .*Tom Reed.*\\$45`));
      expect(by.text("#close-name")).not.toBe(month);
      expect(by.text("#close-left")).toBe("0 of 4 done");
      expect(by.text("#steps")).toContain("Tom Reed");
      // What is bought now counts in the month after, and a closed one keeps its amounts.
      await by.press("Spent");
      expect(by.text("#month")).not.toBe(month);
      await by.press("The month before");
      expect(by.text("#month-state")).toMatch(/^Closed .* by Tom Reed$/);
      await by.press("Change Internet bill");
      expect(by.all("#editor button")).not.toContain("Remove");
      await by.fill({ paid: "50" });
      expect(by.text(".form-error")).toMatch(new RegExp(`${month} is closed`));
      await by.press("Cancel");
      await by.press("Month end");
      await by.press(`Open it again: ${month}`);
      expect(by.text("#close-name")).toBe(month);
      await by.press("Undo");
      expect(by.text("#past")).toContain(month);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("goes through what everybody has in a review, and somebody else says it for one's own line", { timeout: 60_000 }, async () => {
    await use(access, async (by) => {
      await by.press("Review");
      await by.press("Start a review");
      await by.fill({});
      // One's own review makes the examples go, so there is nothing to look at until people have something.
      expect(by.text("#round-left")).toBe("Everything is looked at");
      await by.press("Who has what");
      await by.press("Add a system");
      await by.fill({ name: "Payroll", owner: "Tom Reed" });
      const system = () => by.win.document.querySelector('dialog [name="system"] option:not([value=""])')?.getAttribute("value") ?? "";
      for (const [who, since] of [["Tom Reed", day(-30)], ["Mina Park", day(-20)], ["Jonas Berg", day(-9)], ["Ana Costa", day(1)]] as const) { await by.press("Add what somebody has"); await by.fill({ who, since, system: system() }); }
      await by.press("Review");
      expect(by.text("#round-left")).toBe("3 of 3 still to look at");
      expect(by.all("#lines button")).not.toContain("Keep: Payroll for Tom Reed");
      expect(by.text("#lines")).toContain("Somebody else says it for you");
      await by.press("Keep: Payroll for Mina Park");
      await by.press("Take away: Payroll for Jonas Berg");
      expect(by.text("#round-left")).toBe("1 of 3 still to look at");
      expect(by.win.document.querySelector<never>("#round-acts button")).toHaveProperty("disabled", true);
      await by.press("Copy as text");
      const text = (by.win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value;
      expect(text).toMatch(/Payroll\n- Jonas Berg: to be taken away \(Tom Reed · .*\n- Mina Park: keeps it .*\n- Tom Reed: nobody has answered yet/);
      await by.press("Close");
      await by.press("Requests");
      expect(by.text("#todo")).toContain("Take Payroll away from Jonas Berg");
      await by.press("It is taken away: Payroll for Jonas Berg");
      expect(by.text("#todo")).toBe("");
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("asks who says yes in their inbox, and takes the answer from there", { timeout: 60_000 }, async () => {
    await use({ ...access, html: access.html.replace("redraw();\n</script>", "window.kept = TABLES;\nredraw();\n</script>") }, async (by) => {
      let approval: object | null = null, now = 0;
      (by.win as unknown as { links: unknown }).links = () => ({ task: null, approval, approve: () => { now++; } });
      await by.press("Who has what"); await by.press("Add a system");
      await by.fill({ name: "Payroll", owner: "Tom Reed" });
      await by.press("Ask for it");
      await by.fill({ who: "Mina Park", askedBy: "Mina Park", why: "New starters" });
      expect(by.text("#waiting")).toMatch(/Ask Tom/);
      await by.press("Ask in the inbox: Payroll for Mina Park");
      expect(now).toBe(1);
      const again = async () => { await by.press("Review"); await by.press("Requests"); };
      approval = { state: "asked", by: "Mina Park", to: ["Tom Reed"] };
      await again();
      expect(by.text("#waiting")).toContain("asked in the inbox");
      expect(by.text("#waiting")).not.toContain("Ask Tom");
      // Mini writes the answer in the choice that has it, and no name beside it.
      const { asks } = (by.win as unknown as { kept: { asks: { all(): { id: string }[]; update(id: string, v: object): void } } }).kept;
      const answer = (state: string) => asks.update(asks.all().at(-1)?.id ?? "", { state });
      approval = { state: "changes", by: "Tom Reed", note: "For which month?" };
      answer("Sent back"); await drawn(); await again();
      expect(by.text("#over")).toMatch(/Tom Reed said not yet.*For which month\?/);
      approval = { state: "approved", by: "Tom Reed" };
      answer("Approved"); await drawn(); await again();
      expect(by.text("#todo")).toMatch(/Give Mina Park Payroll.*Tom Reed said yes/);
    }, { "app:me": JSON.stringify("Mina Park") });
  });
  it("says for whom and to what in the name of what somebody has, and keeps the day of a request off the calendar", { timeout: 60_000 }, async () => {
    const { html } = composePage(access);
    // Schedule, the inbox and the search show a record by its title, and every field that is a date.
    const { asks } = JSON.parse(/data-mini-tables[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "{}") as Record<string, { fields: Record<string, string> }>;
    expect(asks?.fields.until).toBe("text");
    await use({ ...access, html: access.html.replace("redraw();\n</script>", "window.kept = TABLES;\nredraw();\n</script>") }, async (by) => {
      const names = () => (by.win as unknown as { kept: { access: { all(): { title: string; until: string }[] } } }).kept.access.all().map((a) => [a.title, a.until]);
      await by.press("Who has what"); await by.press("Add a system");
      await by.fill({ name: "Payroll", owner: "Tom Reed" });
      await by.press("Ask for it");
      const day = new Date(Date.now() + 20 * 86_400_000).toLocaleDateString("sv");
      await by.fill({ who: "Mina Park", askedBy: "Mina Park", why: "New starters", until: day });
      await by.press("Approve: Payroll for Mina Park");
      await by.press("It is set up: Payroll for Mina Park");
      expect(names()).toEqual([["Payroll for Mina Park", day]]);
      await by.press("Who has what");
      await by.press("Change Mina Park");
      await by.fill({ who: "Mina Park-Lee" });
      expect(names()).toEqual([["Payroll for Mina Park-Lee", day]]);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("lets a name that only an example has be used, and does not take back an answer that came while a reason was written", async () => {
    await use({ ...access, html: access.html.replace("redraw();\n</script>", "window.kept = TABLES;\nredraw();\n</script>") }, async (by) => {
      const { asks } = (by.win as unknown as { kept: { asks: { all(): { id: string; state: string }[]; update(id: string, v: object): void } } }).kept;
      await by.press("Who has what"); await by.press("Add a system");
      await by.fill({ name: "Shop admin", owner: "Tom Reed" });
      expect(by.all("dialog h2, dialog .error")).toEqual([]);
      await by.press("Ask for it");
      await by.fill({ who: "Mina Park", askedBy: "Mina Park", why: "New starters" });
      await by.press("Send back: Shop admin for Mina Park");
      asks.update(asks.all()[0]?.id ?? "", { state: "Approved", answeredBy: "Tom Reed" });
      by.type("say-text", "Not now"); by.type("say-who", "Jonas Berg");
      await by.send("#say-form");
      expect(by.text("#say-error")).toBe("Tom Reed answered this first: Approved.");
      expect(asks.all()[0]?.state).toBe("Approved");
    });
  });

  it("keeps one line when two people set up the same request in the same moment", async () => {
    await use({ ...access, html: access.html.replace("redraw();\n</script>", "window.kept = TABLES;\nredraw();\n</script>") }, async (by) => {
      type Row = { id: string; system: string; title: string };
      const { access: lines } = (by.win as unknown as { kept: { access: { all(): Row[]; add(v: object): Row } } }).kept;
      await by.press("Who has what"); await by.press("Add a system");
      await by.fill({ name: "Payroll", owner: "Tom Reed" });
      await by.press("Ask for it");
      await by.fill({ who: "Mina Park", askedBy: "Mina Park", why: "New starters" });
      await by.press("Approve for Tom: Payroll for Mina Park");
      await by.press("Approve for Tom");
      by.type("say-who", "Jonas Berg"); await by.send("#say-form");
      await by.press("It is set up: Payroll for Mina Park");
      const [mine] = lines.all();
      // The other window's lines come in: of any two, every window keeps the one whose id comes first.
      for (let n = 0; n < 12; n++) lines.add({ title: "Payroll for Mina Park", who: "Mina Park", system: mine?.system, state: "Has it" });
      await drawn(); await drawn();
      const ids = lines.all().map((a) => a.id);
      expect(ids.includes(mine?.id ?? "")).toBe(![...ids].some((id) => id < (mine?.id ?? "")));
    });
  });

  it("says once that somebody decided a launch first", async () => {
    await use({ ...launch, html: launch.html.replace("redraw();\n</script>", "window.kept = TABLES;\nredraw();\n</script>") }, async (by) => {
      const { launches } = (by.win as unknown as { kept: { launches: { all(): { id: string; decision: string }[]; add(v: object): { id: string }; update(id: string, v: object): void } } }).kept;
      const { id } = launches.add({ name: "Shop", day: day(3), decision: "Open" });
      await drawn();
      await by.press("No go");
      launches.update(id, { decision: "Go", decidedBy: "Tom Reed" });
      by.type("say-text", "Payments fail");
      await by.send("#say-form");
      expect(by.text("#say-error")).toMatch(/^Changed since you opened this: .*Go.*Save again to use yours instead\.$/);
      await by.send("#say-form");
      expect(launches.all()[0]?.decision).toBe("No go");
    });
  });

  it("does not let the column of a task answer a request", () => {
    // The Board pairs a task with the choice that has an option for finished, else with a yes or no called done.
    const { asks } = JSON.parse(/data-mini-tables[^>]*>([\s\S]*?)<\/script>/.exec(composePage(access).html)?.[1] ?? "{}") as Record<string, { fields: Record<string, string> }>;
    expect(asks?.fields.state).toBe("choice: Waiting | Approved | Sent back | Set up");
    expect(asks?.fields.done).toBe("yesno");
  });
  const hiring = async (by: ReturnType<typeof hands>, second = "Mira Olsen") => {
    await by.press("Jobs"); await by.press("Add a job");
    await by.fill({ job: "Shop assistant", lead: "Ana Costa", places: "1" });
    await by.press("New candidate");
    await by.fill({ name: "Sam Lee" });
    for (const [about, who] of [["Selling", "Tom Reed"], ["Working together", second]] as const) { await by.press("Add an interview"); await by.fill({ about, who }); }
  };
  it("takes a candidate from the interviews to hired, with every reason", { timeout: 60_000 }, async () => {
    await use(interviews, async (by) => {
      await hiring(by);
      expect(by.text("#examples")).toBe("");
      expect(by.text("#everybody")).toBe("InterviewsSam Lee2 to come");
      for (const [says, good] of [["Yes", "Asked what the customer needs"], ["No", "Knows the shop"]] as const) {
        await by.press("Say what you think"); await by.press("Save");
        expect(by.text("#say-error")).toMatch(/Choose one/);
        await by.press(says); await by.fill({ "say-text": "" });
        expect(by.text("#say-error")).toMatch(/Write one thing/);
        await by.fill({ "say-text": good });
      }
      expect(by.text("#verdict h3")).toBe("1 yes \u00b7 1 no");
      expect(by.text("#one-stage")).toBe("Ready to decide");
      await by.press("Make an offer"); await by.fill({ "say-text": "" });
      expect(by.text("#say-error")).toMatch(/Write why/);
      await by.fill({ "say-text": "Learns fast", "say-who": "Ana Costa" });
      expect(by.text("#verdict")).toMatch(/We make an offerLearns fastDecided by Ana Costa/);
      await by.press("They said yes");
      expect(by.text("#job")).toMatch(/1 of 1 hired \u00b7 Filled/);
      await by.press("Undo");
      expect(by.text("#job")).toMatch(/0 of 1 hired$/);
      await by.press("New candidate"); await by.fill({ name: "sam lee " });
      expect(by.text(".form-error")).toMatch(/already a candidate/);
      await by.fill({ name: "Kim Vu" });
      await by.press("The same as Sam Lee");
      expect(by.all("#talks .head > .grow")).toEqual(["Selling", "Working together"]);
      await by.press("Not now"); await by.fill({ "say-text": "The job is taken" });
      await by.press("To do");
      expect(by.text("#todo")).toMatch(/^Tell themKim Vu/);
      await by.press("They know it");
      expect(by.text("#todo-name")).toBe("Nothing to do");
    });
  });
  it("keeps what the others think closed until one has answered, and says when two interviews are at the same time", { timeout: 60_000 }, async () => {
    await use(interviews, async (by) => {
      await hiring(by, "");
      await by.press("To do"); await by.press("Working together with Sam Lee");
      (by.win.document.querySelectorAll("#talks .toolbar button")[1] as unknown as HTMLElement).click();
      await by.press("Strong yes"); await by.fill({ "say-text": "Listens well", "say-who": "Mira Olsen" });
      expect(by.text("#verdict h3")).toBe("Your answer is missing");
      expect(by.text("#talks")).not.toMatch(/Strong yes|Listens well/);
      expect(by.text("#talks")).toMatch(/Has answered/);
      expect(by.text("main")).not.toMatch(/Copy as text/);
      await by.press("Say what you think"); await by.press("No"); await by.fill({ "say-doubt": "Never sold anything" });
      expect(by.text("#talks")).toMatch(/Listens well/);
      await by.press("New candidate"); await by.fill({ name: "Kim Vu" });
      for (const about of ["Selling", "A walk"]) { await by.press("Add an interview"); await by.fill({ about, who: about === "Selling" ? "Tom Reed" : "", at: `${day(1)}T10:00` }); }
      expect(by.text("#talks")).toMatch(/At the same time as A walk with Kim Vu/);
      // Nobody is late before the day: it says when they talk.
      expect(by.text("#verdict h3")).toMatch(/^Your interview: Tomorrow, 10:00/);
      expect(by.text("#everybody")).toMatch(/Kim VuYour interview: Tomorrow/);
      await by.press("Take it: A walk. Nobody has it yet");
      expect(by.text("#talks")).toMatch(/Tom Reed.*Tom Reed/);
      // An interview takes 45 minutes: one that starts within them is at the same time, also over the hour, and one right after is not.
      await by.press("New candidate"); await by.fill({ name: "Ada Obi" });
      for (const [about, at] of [["Early", "10:44"], ["Late", "11:29"]] as const) { await by.press("Add an interview"); await by.fill({ about, who: "tom reed", at: `${day(1)}T${at}` }); }
      const [early, late] = by.all("#talks > li");
      expect(early).toMatch(/At the same time as (Selling|A walk) with Kim Vu/);
      expect(late).not.toMatch(/At the same time/);
      // What is changed in one view stands in the others once they are opened.
      await by.press("To do");
      expect(by.text("#todo")).toMatch(/Late with Ada Obi/);
      await by.press("Jobs");
      expect(by.text("#jobs")).toMatch(/1 ready to decide . 2 in interviews/);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  /** A question with two people who said the same and one who said something else, not sorted yet. */
  async function asked(by: ReturnType<typeof hands>) {
    await by.press("New question");
    await by.fill({ ask: "Why do people not come back?", people: "4" });
    for (const [who, said] of [["Noor", "I forgot that I had it"], ["Leo", "Nothing told me it was ready"], ["Mina", "Too many mails"]]) {
      await by.press("New interview");
      await by.fill({ who: who as string, at: `${day(-1)}T10:00` });
      by.type("hear-text", said as string);
      await by.send("#hear");
    }
    await by.press("Findings");
  }
  const choose = async (by: ReturnType<typeof hands>, name: string, words: string) => {
    const el = [...by.win.document.querySelectorAll("select")].find((x) => x.getAttribute("aria-label") === name && !x.closest("[hidden]")) as unknown as HTMLSelectElement;
    el.value = [...el.options].find((o) => o.textContent === words)?.value ?? "nothing like it";
    (el as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new by.win.Event("change", { bubbles: true }));
    await drawn();
  };
  it("takes what people said to a finding, votes and a decision, and says whom to tell when it is out", { timeout: 60_000 }, async () => {
    await use(research, async (by) => {
      await asked(by);
      expect(by.text("#study")).toMatch(/3 of 4 interviews done/);
      expect(by.text("#loose h3")).toBe("3 things not sorted yet");
      await choose(by, "The finding for: I forgot that I had it", "A new finding\u2026");
      await by.fill({ what: "Nobody hears from us when it is ready" });
      await choose(by, "The finding for: Nothing told me it was ready", "Nobody hears from us when it is ready");
      await choose(by, "The finding for: Too many mails", "A new finding\u2026");
      await by.fill({ what: "nobody hears from us when it is ready" });
      expect(by.text("#editor .form-error")).toBe("This finding is there already.");
      await by.fill({ what: "Mail is not the place" });
      // What more people said comes first, and one person counts once.
      expect(by.all("#findings h3")).toEqual(["Nobody hears from us when it is ready", "Mail is not the place"]);
      expect(by.all("#findings .finding > div > .sub")).toEqual(["2 of 3 people said it", "1 of 3 people said it"]);
      expect(by.text("#loose")).toBe("");
      await by.press("Add an idea");
      await by.fill({ idea: "A message on the phone", size: "Small" });
      await by.press("What to build");
      expect(by.text("#build-hint")).toBe("You have 3 votes left");
      await by.press("Vote: A message on the phone");
      expect(by.text("#build-hint")).toMatch(/You have 2 votes left.*1 person voted/);
      await by.press("Decide: A message on the phone");
      await by.press("Decide");
      await by.fill({});
      expect(by.text("#say-error")).toMatch(/^Choose one/);
      await by.press("Build it");
      await by.fill({});
      expect(by.text("#say-error")).toMatch(/^Write why/);
      await by.fill({ "say-text": "Two of three forgot" });
      expect(by.text("#build")).toMatch(/Build it.*Two of three forgot.*Decided by Tom Reed/);
      await by.press("I build it: A message on the phone. Nobody has it yet");
      await by.press("It is out: A message on the phone");
      expect(by.text("#build")).toMatch(/Tell Noor, Leo: they asked for it\./);
      await by.press("They know it: A message on the phone");
      expect(by.text("#build")).not.toMatch(/they asked for it/);
      await by.press("Findings");
      await by.press("Copy as text");
      const words = (by.win.document.getElementById("copy-text") as unknown as HTMLTextAreaElement).value;
      expect(words).toMatch(/^Why do people not come back\?\n3 interviews.*\n\nNobody hears from us when it is ready \(2 of 3 people said it\)\n- "I forgot that I had it"[\s\S]*What we decided\n- A message on the phone: Out\. Two of three forgot$/);
      expect(words).not.toMatch(/undefined|null/);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("counts three votes for each person, keeps the others' closed until one's own, and says that somebody decided first", { timeout: 60_000 }, async () => {
    await use({ ...research, html: research.html.replace("const TABLES = {", "const TABLES = window.kept = {") }, async (by) => {
      const table = (name: string) => (by.win as unknown as { kept: Record<string, { add(v: object): { id: string }; update(id: string, v: object): void }> }).kept[name] as { add(v: object): { id: string }; update(id: string, v: object): void };
      const s = table("studies").add({ ask: "What next?" }), f = table("findings").add({ what: "It is slow", study: s.id });
      const ideas = ["One", "Two", "Three", "Four"].map((idea) => table("ideas").add({ idea, finding: f.id, decision: "Open" }).id);
      // Mira's two computers were both offline: the same vote twice, and one more than she has.
      for (const n of [3, 3, 2, 1, 0]) { table("votes").add({ idea: ideas[n], who: "Mira Olsen" }); await drawn(); }
      await by.press("What to build");
      expect(by.text("#build-hint")).toMatch(/1 teammate voted\. You see their votes after yours\./);
      expect(by.text("#build .votes")).toBe("");
      await by.press("Vote: One");
      // Four, Three and Two have Mira's vote and One has Tom's: Mira's fourth vote does not count.
      expect(by.all("#build .votes").map((x) => x.replace(/^[A-Z]+/, ""))).toEqual(["1 vote", "1 vote", "1 vote", "1 vote"]);
      await by.press("Take my vote back: One");
      expect(by.text("#build-hint")).toMatch(/3 votes left/);
      // Whoever voted has seen the votes: they stay open once that idea is decided.
      await by.press("Vote: One");
      table("ideas").update(ideas[0] as string, { decision: "Build it" });
      await drawn();
      expect(by.text("#build-hint")).toMatch(/^You have 3 votes left/);
      expect(by.text("#build-hint")).not.toMatch(/after yours/);
      await by.press("Decide: Two");
      table("ideas").update(ideas[1] as string, { decision: "Later", decidedBy: "Mira Olsen" });
      await drawn();
      await by.press("Build it");
      await by.fill({ "say-text": "It is quick" });
      expect(by.text("#say-error")).toBe("Mira Olsen decided it meanwhile: Later.");
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("keeps half typed words with their interview", { timeout: 60_000 }, async () => {
    await use(research, async (by) => {
      await asked(by);
      await by.press("Interviews");
      const go = async (who: string) => { ([...by.win.document.querySelectorAll("#everybody button")].find((b) => b.textContent?.startsWith(who)) as unknown as HTMLElement).click(); await drawn(); };
      const typed = () => (by.win.document.getElementById("hear-text") as unknown as HTMLTextAreaElement).value;
      await go("Noor");
      by.type("hear-text", "And then I");
      await go("Leo");
      expect(typed()).toBe("");
      await go("Noor");
      expect(typed()).toBe("And then I");
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("takes a piece of work from the brief to a sign-off, and counts the rounds against the price", { timeout: 60_000 }, async () => {
    await use(signoffs, async (by) => {
      await by.press("Clients");
      await by.press("Add a client");
      await by.fill({ client: "Corner Cafe", says: "Ines Roth", rounds: "1" });
      expect(by.text("#which h2")).toBe("Corner Cafe");
      await by.press("New piece");
      await by.fill({ piece: "Menu", due: day(5), brief: "Two pages, easy to read" });
      expect(by.text("#one-stage")).toBe("To make");
      await by.press("Show the first round");
      await by.fill({ what: "First ideas" });
      expect(by.text("#editor-fields .form-error")).toMatch(/Add the picture, the file or a link/);
      await by.fill({ page: "https://example.com/menu" });
      expect(by.text("#one-stage")).toBe("To look at first \u00b7 Round 1");
      await by.press("Fine to send");
      await by.press("Copy a mail");
      const mail = (by.win.document.getElementById("copy-text") as unknown as HTMLTextAreaElement).value;
      expect(mail).toMatch(/^Hello Ines,[\s\S]*round 1 of Menu: First ideas\.\nhttps:\/\/example\.com\/menu/);
      expect(mail).not.toMatch(/Harbour|Alpine|more round/);
      await by.press("Close");
      await by.press("It is sent");
      await by.fill({ "say-day": day(2) });
      expect(by.text("#one-stage")).toBe("With the client \u00b7 Round 1");
      expect(by.text("#one-where")).toMatch(/1 of 1 round used/);
      expect(by.text("#rounds")).toMatch(/Sent today$/);
      await by.press("They want changes");
      await by.fill({ "say-text": "" });
      expect(by.text("#say-error")).toMatch(/at least one thing/);
      await by.fill({ "say-text": "- Bigger prices\n2. No photo of the soup" });
      expect(by.all("#one-wishes li")).toEqual([expect.stringContaining("Bigger prices"), expect.stringContaining("No photo of the soup")]);
      expect(by.text("#verdict h3")).toBe("2 changes to make");
      await by.press("Done: Bigger prices"); await by.press("Done: No photo of the soup");
      expect(by.text("#verdict h3")).toBe("Every change is made");
      await by.press("Show the next round");
      await by.fill({ page: "https://example.com/menu-2" });
      await by.press("Fine to send"); await by.press("It is sent"); await by.fill({});
      expect(by.text("#one-where")).toMatch(/1 round more than in the price/);
      await by.press("They signed it off");
      await by.fill({ "say-text": "Lovely, print it." });
      expect(by.text("#verdict")).toMatch(/^Signed off by Ines RothLovely, print it\./);
      await by.press("Copy the sign-off");
      expect((by.win.document.getElementById("copy-text") as unknown as HTMLTextAreaElement).value).toMatch(/^Menu, for Corner Cafe\nSigned off by Ines Roth on .*\nRound 2: With the changes .*\n\u201cLovely, print it\.\u201d\nChanged on the way:\n- Bigger prices\n- No photo of the soup$/);
      await by.press("Close");
      await by.press("Undo");
      expect(by.text("#one-stage")).toBe("With the client \u00b7 Round 2");
      await by.press("To do");
      expect(by.text("#todo-name")).toBe("Nothing to do");
      expect(by.text("#todo")).toMatch(/They have itMenuCorner Cafe/);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("takes everything of a client along when the client is removed, and brings all of it back", { timeout: 60_000 }, async () => {
    const { win, close } = await openApp(composePage(signoffs).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS ="), {});
    try {
      type Kept = { add(v: object): { id: string }; all(): object[] };
      const kept = (win as unknown as { kept: Record<string, Kept> }).kept, by = hands(win), counts = () => ["clients", "pieces", "rounds", "wishes"].map((t) => kept[t]?.all().length);
      const c = kept.clients?.add({ client: "Corner Cafe" }), p = kept.pieces?.add({ piece: "Menu", client: c?.id });
      kept.rounds?.add({ piece: p?.id, what: "First", page: "https://example.com", state: "With the client", sentOn: day(-5), answer: day(-1) });
      kept.wishes?.add({ piece: p?.id, wish: "Bigger" });
      await drawn();
      expect(by.text("#one-stage")).toBe("No answer yet \u00b7 Round 1");
      expect(counts()).toEqual([1, 1, 1, 1]);
      // A teammate writes the answer down while somebody else is still writing: the first one stays.
      await by.press("They signed it off");
      const r = kept.rounds?.all()[0] as { id: string };
      (kept.rounds as unknown as { update(id: string, v: object): void }).update(r.id, { state: "Changes", saidBy: "Ines Roth" });
      await by.fill({ "say-who": "Ines" });
      expect(by.text("#say-error")).toBe("Somebody wrote it down first: Changes, Ines Roth.");
      expect(by.text("#one-stage")).toBe("Changes to make \u00b7 Round 1");
      (win.document.getElementById("say-cancel") as unknown as HTMLElement).click();
      const asking = askedBy(win);
      await by.press("Clients"); await by.press("Change Corner Cafe"); await by.press("Remove");
      // What goes with it is said first, in Mini's own window around a record.
      expect(asking.says("Corner Cafe")).toContain("Removed with it.");
      expect(counts()).toEqual([1, 1, 1, 1]);
      asking.press("Corner Cafe", "Remove all 4");
      await drawn();
      expect(counts().slice(1)).not.toContain(undefined);
      expect((kept.rounds?.all() as { demo?: boolean }[] | undefined)?.every((r) => r.demo)).toBe(true);
      await by.press("Undo");
      expect(counts()).toEqual([1, 1, 1, 1]);
    } finally { await close(); }
  });
  it("takes a request from the first words to an answer that is kept for everybody", { timeout: 60_000 }, async () => {
    await use(support, async (by) => {
      await by.press("New request");
      await by.fill({ title: "Where is my parcel?", from: "Lena Moss", text: "I ordered on Monday, and the parcel is not here." });
      expect(by.text("#one-name")).toBe("Where is my parcel?");
      expect(by.text("#today")).toBe("1 person waits for an answer \u00b7 1 not taken yet");
      await by.press("Take it: Where is my parcel?. Nobody has it yet");
      expect(by.text("#one-line")).toContain("Tom Reed");
      await by.send("#write");
      expect(by.text("#words-error")).toBe("Write your reply first.");
      by.type("words", "Hello Lena, your parcel left us today and is with you tomorrow."); await by.send("#write");
      expect(by.text("#one-line")).toMatch(/^Waiting for them/);
      expect(by.all("#stands button")).toEqual(["To answer", "Waiting 1", "Finished"]);
      await by.press("Save this reply as an answer for next time");
      expect((by.win.document.querySelector('[name="text"]') as unknown as HTMLTextAreaElement).value).toBe("Hello {name}, your parcel left us today and is with you tomorrow.");
      await by.fill({ title: "Where is my parcel?" });
      expect(by.text("#said")).toContain("From \u201cWhere is my parcel?\u201d");
      await by.press("They wrote back");
      by.type("words", "It is here, thank you!"); await by.send("#write");
      expect(by.text("#one-line")).toMatch(/^To answer/);
      await by.press("Finish");
      expect(by.text("#one-line")).toMatch(/^Done today/);
      await by.press("Saved answers");
      expect(by.text("#answers")).toMatch(/Where is my parcel\?.*used once/s);
      await by.press("Trends");
      expect(by.text("#sums")).toMatch(/Came in, last 7 days1/);
      expect(by.text("#most")).toBe("Where is my parcel?1");
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("offers the saved answer that fits, with their first name in it, and takes a reply back with one press", { timeout: 60_000 }, async () => {
    await use(support, async (by) => {
      await by.press("Saved answers");
      await by.press("New answer");
      await by.fill({ title: "Change the address on an invoice", text: "Hello {name}, tell me the number and I send a new one." });
      await by.press("Requests");
      await by.press("New request");
      await by.fill({ title: "Our invoice has the old address", from: "Peter Novak", text: "Can you change it?" });
      expect(by.text("#guess")).toMatch(/^You have an answer for this: Change the address on an invoice/);
      await by.press("Use it");
      expect(by.text("#guess")).toBe("");
      await by.press("Copy and finish");
      expect(by.text("#said")).toContain("Hello Peter, tell me the number and I send a new one.");
      expect(by.text("#one-line")).toMatch(/^Done today/);
      await drawn(); await drawn();
      await by.press("Undo");
      expect(by.text("#one-line")).toMatch(/^To answer/);
      expect((by.win.document.getElementById("words") as unknown as HTMLTextAreaElement).value).toBe("Hello Peter, tell me the number and I send a new one.");
      await by.press("New request");
      await by.fill({ title: "The door is locked", from: "Mia Hart" });
      expect(by.text("#guess")).toBe("");
      expect((by.win.document.getElementById("words") as unknown as HTMLTextAreaElement).value).toBe("");
    });
  });
  it("says who has a request to whoever writes, and brings one back on the day it was put off to", { timeout: 60_000 }, async () => {
    await use(support, async (by) => {
      await by.press("New request");
      await by.fill({ title: "The login loops", from: "Ana Costa", who: "Ben Hall" });
      by.type("words", "Hello Ana, I look at it on Monday."); await by.send("#write");
      await by.press("New request");
      await by.fill({ title: "Where is the guide?", from: "Mia Hart" });
      by.type("words", "Hello Mia, here it is."); await by.send("#write");
      await by.press("Waiting 2");
      const list = () => by.all("#asks li"), last = list().findIndex((words) => words.startsWith("Where is the guide?"));
      (by.win.document.querySelectorAll("#asks button")[1 - last] as unknown as HTMLElement).click(); await drawn();
      await by.press("Change");
      await by.fill({ again: day(0) });
      expect(list()[0]).toMatch(/^The login loops.*Look at it again/s);
      expect(by.text("#one-line")).toMatch(/Again today/);
      by.type("words", "Hello Ana,"); await drawn();
      expect(by.text("#guess")).toBe("Ben Hall has this one.");
      by.type("words", "Hello Ana, is it better now?"); await by.send("#write");
      expect(by.text("#one-line")).not.toMatch(/Again/);
      expect(by.text("#one-line")).toContain("Ben Hall");
      expect(by.text("#today")).toBe("Nobody waits for an answer");
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("never waits for somebody whose words came last, whatever the Board or a teammate who was offline says", async () => {
    const { win, close } = await openApp(composePage(support).html.replace("const WAITS =", "window.kept = TABLES;\nconst WAITS ="), {});
    try {
      type Kept = { add(v: object): { id: string }; update(id: string, v: object): void };
      const { requests, messages } = (win as unknown as { kept: Record<string, Kept> }).kept, by = hands(win);
      const made = requests.add({ title: "The login loops", from: "Ana Costa", came: `${day(-2)}T09:00`, state: "Waiting for them" });
      messages.add({ request: made.id, side: "Us", text: "Is it better now?", at: `${day(-2)}T10:00` });
      await drawn();
      expect(by.all("#stands button")).toEqual(["To answer", "Waiting 1", "Finished"]);
      messages.add({ request: made.id, side: "Them", text: "No.", at: `${day(-1)}T10:00` });
      await drawn();
      expect(by.all("#stands button")).toEqual(["To answer 1", "Waiting", "Finished"]);
      requests.update(made.id, { state: "Done" });
      await drawn();
      expect(by.all("#stands button")).toEqual(["To answer", "Waiting", "Finished"]);
    } finally { await close(); }
  });
  it("counts the guests of another app for the event that is next, once that app may be looked at", { timeout: 60_000 }, async () => {
    const page = { ...runsheet, html: runsheet.html.replace('mini.records("guest")', "({ watch(f) { window.found = f; }, choose() { window.looked = true; } })") };
    await use(page, async (by) => {
      const win = by.win as unknown as { found(rows: unknown[], info: unknown): void; looked?: boolean };
      const found = async (rows: unknown[], state = "ready") => { win.found(rows, { state, sources: [{ appName: "Guest list" }] }); await drawn(); };
      const guest = (name: string, howMany: number | null, reply: string, arrived = false) => ({ ref: name, name, appName: "Guest list", values: { name, howMany, reply, arrived } });
      await by.press("New event");
      await by.fill({ name: "Harbour day", day: day(9), people: "4" });
      expect(by.text("#guests")).toBe("");
      await found([], "choose");
      expect(by.text("#guests")).toContain("Are your guests in Guest list?");
      await by.press("Look there");
      expect(win.looked).toBe(true);
      const all = [guest("The Moreau family", 4, "Coming"), guest("Ines Duarte", null, "Coming"), guest("Old Town Choir", 9, "No answer yet"), guest("Paul Weber", 2, "Not coming")];
      await found(all);
      expect(by.text("#guests")).toMatch(/^5 guests coming1 more than you expect \u00b7 9 still to answer \u00b7 Guest list$/);
      // The one after it is not the one they are invited to.
      await by.press("New event");
      await by.fill({ name: "Winter day", day: day(40) });
      expect(by.text("#guests")).toBe("");
      await by.press("All events");
      await by.press("Harbour day");
      await by.press("Change");
      await by.fill({ day: day(0) });
      await by.press("The day");
      await found([guest("The Moreau family", 4, "Coming", true), ...all.slice(1)]);
      expect(by.text("#event-day")).toContain("4 of 5 guests here");
      await by.press("After");
      expect(by.text("#guests")).toMatch(/^4 guests came5 said they would/);
      await by.press("Write it down");
      expect(by.text("#went")).toMatch(/^4 people came of 4 expected/);
      expect(by.text("#guests")).toBe("");
    });
  });
  it("starts somebody who was hired in another app, once that app may be looked at", { timeout: 60_000 }, async () => {
    const page = { ...starters, html: starters.html.replace('mini.records("candidate")', "({ watch(f) { window.found = f; }, choose() { window.looked = true; } })") };
    await use(page, async (by) => {
      const win = by.win as unknown as { found(rows: unknown[], info: unknown): void; looked?: boolean };
      const found = async (rows: unknown[], state = "ready") => { win.found(rows, { state, sources: [{ appName: "Interviews" }] }); await drawn(); };
      const candidate = (name: string, decision: string) => ({ ref: `local.interviews/candidates/${name}`, name, appName: "Interviews", values: { name, decision, job: "Shop assistant" } });
      expect(by.text("#hired")).toBe("");
      await found([], "choose");
      expect(by.text("#hired")).toContain("Do you hire with Interviews?");
      await by.press("Look there");
      expect(win.looked).toBe(true);
      await found([candidate("Sam Lee", "Hired"), candidate("Kim Vu", "Not now"), candidate("Ola Berg", "Hired")]);
      expect(by.text("#hired")).toMatch(/Sam Lee is hiredShop assistant · Interviews.*Ola Berg is hired/);
      expect(by.text("#hired")).not.toContain("Kim Vu");
      await by.press("Leave out Ola Berg");
      await by.press("Plan their first weeks");
      await by.fill({});
      expect([by.text("#one-name"), by.text("#one-role")]).toEqual(["Sam Lee", expect.stringContaining("Shop assistant")]);
      expect(by.text("#hired")).toBe("");
    });
  });
  it("does not go on saying that something is yours when somebody else was first", async () => {
    const { win, close } = await openApp(composePage(support).html.replace("const WAITS =", "window.kept = TABLES;\nconst WAITS ="), { "app:me": JSON.stringify("Tom Reed") });
    try {
      type Kept = { add(v: object): { id: string }; update(id: string, v: object): void };
      const { requests } = (win as unknown as { kept: Record<string, Kept> }).kept, by = hands(win);
      const made = requests.add({ title: "The login loops", from: "Ana Costa", came: `${day(0)}T09:00` });
      const line = () => win.document.querySelector("[data-mini-toast]")?.textContent ?? "";
      await drawn();
      (win.document.querySelector("#asks button") as unknown as HTMLElement).click(); await drawn();
      await by.press("Take it: The login loops. Nobody has it yet"); await drawn(); await drawn();
      expect(line()).toContain("Yours: The login loops");
      requests.update(made.id, { urgent: true }); await drawn();
      expect(line()).toContain("Yours: The login loops");
      requests.update(made.id, { who: "Ben Hall" }); await drawn();
      expect(line()).toBe("");
      expect(by.text("#one-line")).toContain("Ben Hall");
    } finally { await close(); }
  });
  it("does not count what was finished long ago in another tool as finished this week", async () => {
    const { win, close } = await openApp(composePage(support).html.replace("const WAITS =", "window.kept = TABLES;\nconst WAITS ="), { "app:me": JSON.stringify("Tom Reed") });
    try {
      const { requests } = (win as unknown as { kept: { requests: { add(v: object): object } } }).kept;
      const came = (days: number) => `${new Date(Date.now() - days * 86400000).toLocaleDateString("sv")}T09:00`;
      requests.add({ title: "Cannot sign in", from: "Ines Duarte", state: "Done", came: came(60) });
      requests.add({ title: "Old invoice", from: "Omar Diaz", state: "Done", came: came(2) });
      await drawn();
      const by = hands(win);
      await by.press("Trends");
      expect(by.text("#sums")).toMatch(/Finished, last 7 days1Wait/);
      await by.press("Requests");
      await by.press("Finished");
      await by.press("Cannot sign in · Ines Duarte · nobody has it yet");
      expect(by.text("#one-line")).toMatch(/^Done(?! )/);
    } finally { await close(); }
  });
  it("says what is asked often and has no saved answer, and starts one from the last reply", async () => {
    const { win, close } = await openApp(composePage(support).html.replace("const WAITS =", "window.kept = TABLES;\nconst WAITS ="), { "app:me": JSON.stringify("Tom Reed") });
    try {
      const { requests, messages } = (win as unknown as { kept: Record<string, { add(v: object): { id: string } }> }).kept as { requests: { add(v: object): { id: string } }; messages: { add(v: object): object } };
      const at = `${day(-1)}T09:00`, asks = (title: string, from: string) => requests.add({ title, from, state: "Waiting for them", came: at });
      asks("Where can I find the guide?", "Ana Costa");
      const second = asks("I cannot find the guide", "Mia Hart");
      asks("The door is locked", "Ben Hall");
      await drawn();
      const by = hands(win), hidden = () => (win.document.getElementById("gaps") as unknown as HTMLElement).hidden;
      await by.press("Trends");
      expect(hidden()).toBe(true); // two people are not often
      asks("Find the guide", "Leo Park");
      messages.add({ request: second.id, side: "Us", text: "Hello Mia, it is under Help, at the top.", at });
      await drawn();
      expect(by.text("#often")).toMatch(/guide.*3 times in 4 weeks/s);
      await by.press((win.document.querySelector("#often button") as unknown as HTMLElement).getAttribute("aria-label") as string);
      expect((win.document.querySelector('#editor [name="text"]') as unknown as HTMLTextAreaElement).value).toBe("Hello {name}, it is under Help, at the top.");
      await by.fill({ title: "Find the guide" });
      await by.press("Trends");
      expect(hidden()).toBe(true);
    } finally { await close(); }
  });
  it("says who has a request once it was handed over in Mini, and who had it when that is taken back", async () => {
    const page = composePage(support).html.replace("const WAITS =", "window.kept = TABLES;\nconst WAITS =").replace("mini.handed?.(", "((fn) => { window.give = fn; })(");
    const { win, close } = await openApp(page, {});
    try {
      type Kept = { add(v: object): { id: string }; get(id: string): Record<string, unknown>; update(id: string, v: object): void };
      const { kept, give } = win as unknown as { kept: Record<string, Kept>; give(table: string, id: string, to: string | null): void }, requests = kept.requests as Kept, by = hands(win);
      const { id } = requests.add({ title: "The login loops", from: "Ana Costa", came: `${day(0)}T09:00`, who: "Ben Hall" }), who = () => requests.get(id).who;
      give("requests", id, "Priya Nair"); await drawn();
      expect(who()).toBe("Priya Nair");
      expect(by.all("#asks li")[0]).toContain("PN");
      give("requests", id, null); await drawn();
      expect(who()).toBe("Ben Hall");
      // Somebody took it meanwhile: it stays theirs.
      give("requests", id, "Priya Nair"); requests.update(id, { who: "Tom Reed" }); give("requests", id, null);
      expect(who()).toBe("Tom Reed");
      const answer = (kept.answers as Kept).add({ title: "Reset it", text: "Press Reset." });
      give("answers", answer.id, "Priya Nair");
      expect((kept.answers as Kept).get(answer.id).who ?? "").toBe("");
    } finally { await close(); }
  });
  it("keeps whose answer or whose purchase it is, when what is handed over is past that", async () => {
    type Kept = { add(v: object): { id: string }; get(id: string): Record<string, unknown>; all?(): { id: string }[] };
    const run = async (page: Parameters<typeof composePage>[0], cases: (kept: Record<string, Kept>) => [table: string, id: string, field: string, after: string][]) => {
      const { win, close } = await openApp(composePage(page).html.replace("const WHO =", "window.kept = TABLES;\nconst WHO =").replace("mini.handed?.(", "((fn) => { window.give = fn; })("), {});
      try {
        const { kept, give } = win as unknown as { kept: Record<string, Kept>; give(table: string, id: string, to: string | null): void };
        for (const [table, id, field, after] of cases(kept)) { give(table, id, "Priya Nair"); expect(kept[table]?.get(id)[field] ?? "", `${table}.${field}`).toBe(after); }
      } finally { await close(); }
    };
    await run(interviews, (kept) => {
      const job = (kept.jobs as Kept).add({ job: "Designer" }).id, candidate = (kept.candidates as Kept).add({ name: "Ana Costa", job }).id, talk = (says: string) => (kept.talks as Kept).add({ candidate, about: "Portfolio", who: "Tom Reed", says }).id;
      return [["jobs", job, "lead", "Priya Nair"], ["talks", talk("Not yet"), "who", "Priya Nair"], ["talks", talk("Yes"), "who", "Tom Reed"]];
    });
    await run(purchases, (kept) => {
      const budget = (kept.budgets as Kept).all?.()[0]?.id ?? (kept.budgets as Kept).add({ name: "Office", amount: 1000 }).id, buy = (state: string) => (kept.buys as Kept).add({ what: "A lamp", budget, cost: 20, askedBy: "Tom Reed", state }).id;
      return [["buys", buy("Waiting"), "who", ""], ["buys", buy("Approved"), "who", "Priya Nair"]];
    });
    await run(helpers, (kept) => [["jobs", (kept.jobs as Kept).add({ what: "Bake", at: `${day(3)}T09:00`, needed: 2 }).id, "lead", "Priya Nair"]]);
  });
  it("works out what each branch has from what was written down, and takes in what another branch sent", { timeout: 60_000 }, async () => {
    await use(branches, async (by) => {
      const cells = () => by.all("#sheet tr")[0]?.replace(/Tea/, "").trim();
      const entry = async (kind: string, from: string, to: string, amount: string) => {
        await by.press("New entry");
        await by.press(kind);
        const pick = (id: string, words: string) => by.type(id, ([...by.win.document.querySelectorAll(`#${id} option`)].find((o) => o.textContent === words) as unknown as HTMLOptionElement).value);
        pick("from", from);
        if (to) pick("to", to);
        const input = by.win.document.querySelector("#lines input") as unknown as HTMLInputElement;
        input.value = amount;
        input.dispatchEvent(new by.win.Event("input", { bubbles: true }) as unknown as Event);
        await by.send("#entry-form");
      };
      await by.press("Add a branch"); await by.fill({ name: "North" });
      await by.press("Add a branch"); await by.fill({ name: "South" });
      await by.press("Add an item"); await by.fill({ item: "Tea", low: "5" });
      await entry("Came in", "North", "", "20");
      expect(cells()).toMatch(/^20020/);
      await entry("Send", "North", "South", "8");
      expect(cells()).toMatch(/^12012/);
      await by.press("On the way");
      await by.press("It is here");
      await by.press("Stock");
      expect(cells()).toMatch(/^12820/);
      await entry("Count", "North", "", "10");
      expect(cells()).toMatch(/^10818/);
      await by.press("History");
      expect(by.all("#past li")[0]).toContain("2 fewer than written down");
      // What runs low, with who can spare some, or whom to order it from.
      await by.press("Stock");
      await entry("Count", "South", "", "3");
      await by.press("Running low");
      expect(by.text("#low-name")).toBe("1 thing running low");
      expect(by.text("#low")).toMatch(/South.*Tea.*North has 10.*3 left/);
      expect((by.win.document.querySelector("#order") as unknown as HTMLElement).hidden).toBe(true);
      await entry("Count", "North", "", "2");
      expect(by.text("#low-name")).toBe("2 things running low");
      await by.press("Copy what to order");
      expect((by.win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value).toBe("No supplier yet\n- Tea, for North (2 left)\n- Tea, for South (3 left)");
    });
  });
  it("keeps the supplies of one place, and says what to use first", { timeout: 60_000 }, async () => {
    await use(branches, async (by) => {
      const box = (at: string) => by.win.document.querySelector(at) as unknown as HTMLInputElement;
      const put = (at: string, value: string) => { box(at).value = value; box(at).dispatchEvent(new by.win.Event("input", { bubbles: true }) as unknown as Event); };
      const came = async (amount: string, best: string) => {
        await by.press("New entry");
        put('#lines [type="number"]', amount);
        put("#lines .best input", best);
        await by.send("#entry-form");
      };
      await by.press("Add a branch"); await by.fill({ name: "Cupboard" });
      await by.press("Add an item");
      box('[name="dated"]').checked = true;
      await by.fill({ item: "Hand gel", low: "2" });
      // One place has nothing to compare with and nothing on the way.
      expect(by.all("#sheet-head th")).toEqual(["Item", "Cupboard"]);
      expect(box('[data-view="way"]').hidden).toBe(true);
      await came("4", "");
      expect(by.text("#entry-error")).toContain("Give the use-by date of Hand gel");
      await by.press("Cancel");
      await came("4", day(10));
      await came("6", day(90));
      expect(by.all("#soon-list li")).toHaveLength(1);
      expect(by.all("#soon-list li")[0]).toContain("4 Hand gel");
      // The oldest goes first, so three less leaves one of the first lot.
      await by.press("Take out");
      put('#lines [type="number"]', "3");
      await by.send("#entry-form");
      expect(by.all("#soon-list li")[0]).toContain("1 Hand gel");
      await came("5", day(-1));
      expect(by.all("#soon-list li")[0]).toMatch(/Past its date/);
      await by.press("Throw away");
      expect(box('#lines [type="number"]').value).toBe("5");
      await by.send("#entry-form");
      expect(by.all("#soon-list li")).toHaveLength(1);
      expect(by.all("#sheet tr")[0]).toContain("7");
    });
  });
  it("counts one entry for each branch and day, and says what is still to enter", { timeout: 60_000 }, async () => {
    await use(daily, async (by) => {
      const branch = (name: string) => ([...by.win.document.querySelectorAll('[name="branch"] option')].find((o) => o.textContent === name) as unknown as HTMLOptionElement).value;
      await by.press("Add a branch"); await by.fill({ name: "North" });
      await by.press("Add a branch"); await by.fill({ name: "South" });
      const enter = async (name: string, values: Record<string, string>) => { await by.press("Enter a day"); await by.fill({ branch: branch(name), day: day(0), ...values }); };
      await enter("North", { card: "400", cash: "100" });
      expect(by.text("#figures")).toMatch(/All branches500/);
      await enter("North", { card: "1" });
      expect(by.text("#editor .form-error")).toContain("North already has numbers for today");
      await by.press("Cancel");
      await enter("South", { cash: "250" });
      expect(by.text("#figures")).toMatch(/All branches750.*Still to enter0/);
    });
  });
  it("passes a shift on to who can take it, swaps two, and gives nobody two at once", { timeout: 60_000 }, async () => {
    await use(shifts, async (by) => {
      const at = (id: string) => by.text(id);
      const is = async (name: string) => { await by.press(by.all('[data-view="own"]')[0]); by.type("name", name); await drawn(); };
      const needs = async () => by.press(by.all('[data-view="open"]')[0]);
      await by.press("Add a branch"); await by.fill({ name: "North" });
      // A new shift is for the only branch.
      const plan = async (who: string, n: number) => { await by.press("New shift"); await by.fill({ what: "Till", who, starts: `${day(n)}T09:00`, until: "17:00" }); };
      await plan("Kim", 1);
      await plan("Kim", 1);
      expect(at("#editor .form-error")).toMatch(/^Kim is at North then: Till, tomorrow/);
      await by.press("Cancel");
      await plan("Lee", 2);
      await is("Kim");
      await by.press("I cannot come"); await by.fill({ note: "Exam" });
      await is("Lee");
      await needs();
      expect(at("#open")).toContain("Kimcannot come: Exam");
      await by.press("I can take it");
      const back = (by.win.document.querySelectorAll('[name="instead"] option')[1] as unknown as HTMLOptionElement).value;
      await by.fill({ instead: back });
      await by.press("Swap them");
      expect(by.all("#open li")).toEqual([]);
      await by.press(by.all('[data-view="own"]')[0]);
      expect(at("#own")).toMatch(/^Tomorrow/);
      await is("Kim");
      expect(by.all("#own > li")).toHaveLength(1);
      expect(at("#own")).not.toMatch(/^Tomorrow/);
      // What they said was about the shift they gave up.
      expect(at("#own")).not.toContain("Exam");
    });
  });
  it("gives the shift in return back when somebody else had the shift first, also for a swap made with no connection", { timeout: 60_000 }, async () => {
    const page = { ...shifts, html: shifts.html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS =") };
    await use(page, async (by) => {
      const win = by.win as unknown as { kept: Record<"branches" | "shifts" | "answers", { add(v: object): { id: string }; update(id: string, v: object): void; get(id: string): { who: string } | null }>; Date: DateConstructor; navigator: object; Event: typeof Event; dispatchEvent(e: Event): void };
      const { branches, shifts: all, answers } = win.kept, now = Date.now;
      let on = true;
      Object.defineProperty(win.navigator, "onLine", { get: () => on, configurable: true });
      const north = branches.add({ name: "North" }).id, shift = (who: string, n: number) => all.add({ what: "Till", branch: north, who, starts: `${day(n)}T09:00`, until: "17:00" }).id;
      const kims = shift("Kim", 1), lees = shift("Lee", 2);
      answers.add({ shift: kims, who: "Kim", says: "Cannot come" }); answers.add({ shift: kims, who: "Lee", says: "Can take it", instead: lees });
      await drawn();
      on = false;
      await by.press(by.all('[data-view="open"]')[0]);
      await by.press("Swap them");
      expect([all.get(kims)?.who, all.get(lees)?.who]).toEqual(["Lee", "Kim"]);
      // Long after: the connection is back, and Ana had the shift first.
      win.Date.now = () => now() + 3_600_000;
      on = true;
      win.dispatchEvent(new win.Event("online"));
      all.update(kims, { who: "Ana" });
      await drawn();
      expect([all.get(kims)?.who, all.get(lees)?.who]).toEqual(["Ana", "Lee"]);
      // Once it is settled, a change is a change.
      win.Date.now = () => now() + 7_200_000;
      all.update(lees, { who: "Kim" });
      await drawn();
      expect(all.get(lees)?.who).toBe("Kim");
      win.Date.now = now;
    });
  });
  it("says which hours nobody is planned for, and needs no choice with one branch", { timeout: 60_000 }, async () => {
    await use(shifts, async (by) => {
      await by.press("Add a branch"); await by.fill({ name: "Desk", need: "2", opens: "08:00" });
      expect(by.text("#editor .form-error")).toBe("Give both times, or leave both empty.");
      await by.fill({ closes: "18:00" });
      // The only branch is the one on the screen.
      expect(by.all("#branch")).toEqual([]);
      expect(by.text("#branch-about")).toMatch(/^Desk.*Needs 2 people each day/);
      const plan = async (who: string, from: string, until: string) => { await by.press("New shift"); await by.fill({ what: "Desk", who, starts: `${day(1)}T${from}`, until }); };
      await plan("Kim", "08:00", "12:00");
      await plan("Lee", "09:00", "13:00");
      if (new Date().getDay() !== 0) expect(by.text("#sheet .gap")).toMatch(/^Nobody 1.*to/);
      expect(by.text("#sheet .shift")).not.toContain("Desk, Desk");
      await by.press("Needs somebody (1)");
      expect(by.text("#open")).toMatch(/^Tomorrow, .*Nobody is planned at Desk/);
      await by.press("Plan a shift"); await by.fill({ what: "Desk", who: "Kim" });
      expect(by.all("#open li")).toEqual([]);
    });
  });
  it("ticks the desk's list each day anew, and says who has read what", { timeout: 60_000 }, async () => {
    const seed = { "app:me": JSON.stringify("Kim") };
    await use(frontdesk, async (by) => {
      // A list to begin with stands under the examples too, and takes their place.
      expect(by.text("#day-done")).toBe("3 of 9 done");
      await by.press("Start with a usual list");
      expect(by.text("#parts")).not.toContain("Leo Marsh");
      expect((by.win.document.querySelector("#none") as unknown as HTMLElement).hidden).toBe(true);
    });
    await use(frontdesk, async (by) => {
      await by.press("Add a daily job"); await by.fill({ job: "Water the plants" });
      expect(by.text("#day-done")).toBe("0 of 1 done");
      await by.press("Done: Water the plants");
      expect(by.text("#day-done")).toBe("All done");
      expect(by.text("#parts")).toContain("Kim");
      await by.press("Day after");
      expect(by.text("#day-done")).toBe("0 of 1 done");
      // Nothing is ticked before its day.
      expect((by.win.document.querySelector("#parts .box") as unknown as HTMLInputElement).disabled).toBe(true);
      await by.press("Day before");
      await by.press("Done: Water the plants");
      expect(by.text("#day-done")).toBe("0 of 1 done");
      await by.press("Done: Water the plants"); await by.press("Undo");
      expect(by.text("#day-done")).toBe("0 of 1 done");
      // It was not there yesterday, so it is not missing then.
      await by.press("Day before");
      expect(by.text("#day-done")).toBe("Nothing to do on this day");
      await by.press("Leave a message"); await by.fill({ what: "Ring the plumber", who: "Lee", from: "Ana" });
      await by.press("Messages (1)");
      expect(by.text("#notes")).toMatch(/Ring the plumber.*From Ana.*Lee/);
      await by.press("Done: Ring the plumber");
      expect(by.text("#past")).toContain("Ring the plumber");
    }, seed);
    // The examples have a message for whoever comes next.
    await use(frontdesk, async (by) => {
      expect(by.text("#fresh-name")).toBe("1 message for you to read");
      await by.press("I have read this");
      expect(by.text("#fresh-name")).toBe("");
      await by.press("Messages (3)");
      expect(by.text("#notes")).toMatch(/Read by Leo Marsh, Kim/);
    }, seed);
  });
  it("adds up what two people ticked at once, and reads who is at the desk from an app with shifts", { timeout: 60_000 }, async () => {
    const page = { ...frontdesk, html: frontdesk.html.replace('mini.records("shift")', "({ watch(f) { window.found = f; }, choose() { window.looked = true; } })").replace("const DAILY =", "window.kept = TABLES;\nconst DAILY =") };
    await use(page, async (by) => {
      const win = by.win as unknown as { found(all: object[], info: object): void; looked?: boolean; kept: Record<string, { add(v: object): { id: string }; all(): object[] }> };
      const { jobs, ticks } = win.kept as unknown as { jobs: { add(v: object): { id: string } }; ticks: { add(v: object): void; all(): object[] } };
      const job = jobs.add({ job: "Open up", part: "Opening", days: "Every day" }).id, today = day(0);
      for (const [who, time] of [["Lee", "08:10"], ["Kim", "08:05"]]) ticks.add({ job, who, month: today.slice(0, 7), days: `${today.slice(8)} ${time}` });
      await drawn();
      expect(by.text("#day-done")).toBe("All done");
      expect(by.text("#parts")).toContain("Kim");
      await by.press("Done: Open up");
      expect(by.text("#day-done")).toBe("0 of 1 done");
      win.found([], { state: "choose", sources: [{ appName: "Branch shifts" }] }); await drawn();
      expect(by.text("#duty")).toContain("Do you plan who works in Branch shifts?");
      await by.press("Look there");
      expect(win.looked).toBe(true);
      const shift = (who: string, date: string, starts: string, until: string) => ({ ref: who, values: { what: "Desk", who, branch: "Desk", starts: +new Date(`${date}T${starts}`), until } });
      win.found([shift("Ana Costa", day(1), "08:00", "13:00"), shift("Lee", day(0), "00:00", "23:59")], { state: "ready", sources: [] }); await drawn();
      expect(by.text("#duty")).toMatch(/At the desk now.*Lee.*next is Ana Costa, tomorrow/);
    });
  });

  it("takes a job for a client from the papers to the day it is sent in, and starts the next one the same", { timeout: 60_000 }, async () => {
    await use(clientwork, async (by) => {
      await by.press("New job");
      expect(by.text("#editor-name")).toBe("First, who is the client?");
      await by.fill({ client: "Birch Dental", contact: "Lena" });
      await by.fill({ job: "VAT return", due: day(20), ask: day(5), comes: "Every month", who: "Tom Reed", checks: "Tom Reed" });
      expect(by.text("#editor-fields .form-error")).toBe("Somebody else than who does it has to check it.");
      await by.fill({ checks: "Ana Costa", agree: "" });
      expect(by.text("#examples")).toBe("");
      expect(by.text("#job-stage")).toMatch(/^To do/);
      await by.press("Add papers");
      await by.fill({ paper: "Bank statements, Bills we paid, bank statements" });
      expect(by.all("#papers li .press")).toEqual(["Bank statements", "Bills we paid"]);
      expect(by.text("#job-stage")).toMatch(/^Waits for papers/);
      await by.press("Copy a mail");
      const mail = (by.win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value;
      expect(mail).toMatch(/^Hello Lena,\n\nFor your VAT return we still need:\n- Bank statements\n- Bills we paid\n/);
      await by.press("Close");
      await by.press("They were asked");
      expect(by.text("#verdict")).toContain("last asked today");
      await by.press("It is here: Bank statements");
      await by.press("It is here: Bills we paid");
      expect(by.text("#verdict h3")).toBe("Every paper is here");
      await by.press("Ready to check");
      // Whoever did it does not say that it is right.
      expect(by.text("#verdict")).toContain("You did this one, so Ana Costa looks at it.");
      expect(by.all("#verdict button")).toEqual(["Not ready after all"]);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });

  it("has somebody else check a client's job, and sends it back with what has to change", { timeout: 60_000 }, async () => {
    type Kept = { add(v: object): { id: string }; update(id: string, v: object): void; get(id: string): Record<string, unknown>; all(): Array<Record<string, unknown> & { id: string }> };
    const { win, close } = await openApp(composePage(clientwork).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS ="), { "app:me": JSON.stringify("Ana Costa") });
    try {
      const { clients, jobs: work, papers, steps } = (win as unknown as { kept: Record<"clients" | "jobs" | "papers" | "steps", Kept> }).kept, by = hands(win);
      const c = clients.add({ client: "Birch Dental" });
      const j = work.add({ job: "Payroll", client: c.id, due: "2027-01-31", ends: "2027-01-31", comes: "Every month", who: "Tom Reed", checks: "Ana Costa", state: "To check" });
      papers.add({ job: j.id, paper: "Hours worked", done: true });
      await drawn();
      await by.press("Something to change");
      await by.fill({ said: "Two people are missing" });
      expect(by.text("#job-stage")).toMatch(/^To change/);
      expect(by.text("#verdict")).toContain("Ana Costa: Two people are missing");
      await by.press("Undo");
      expect(by.text("#job-stage")).toMatch(/^To check/);
      expect(steps.all()).toEqual([]);
      await by.press("It is right");
      await by.press("It is sent in");
      await by.fill({ ref: "HB-22" });
      expect(work.get(j.id)).toMatchObject({ state: "Done", ref: "HB-22", sentOn: day(0) });
      const next = work.all().filter((x) => x.after === j.id);
      // The last day of January is followed by the last day of February.
      expect(next).toHaveLength(1);
      expect(next[0]).toMatchObject({ job: "Payroll", client: c.id, due: "2027-02-28", ends: "2027-02-28", who: "Tom Reed", checks: "Ana Costa", state: "With us", sentOn: "", ref: "" });
      expect(papers.all().filter((p) => p.job === next[0]?.id)).toMatchObject([{ paper: "Hours worked", done: false }]);
      await by.press("Undo");
      expect(work.all()).toHaveLength(1);
      expect(work.get(j.id)).toMatchObject({ state: "Checked", ref: "", sentOn: "" });
      expect(papers.all()).toHaveLength(1);
      // Somebody else sends it in while the form is open: it says so, and nothing is sent in twice.
      await by.press("It is sent in");
      work.update(j.id, { state: "Done" });
      await by.fill({});
      expect(by.text("#editor .form-error")).toBe("It is sent in by now.");
      await by.press("Cancel");
      expect(work.all()).toHaveLength(1);
      work.update(j.id, { state: "Checked" });

      // Two people send it in at once: one next job stays, the one that was first.
      const other = work.add({ job: "Payroll", client: c.id, due: "2027-02-28", comes: "Every month", after: j.id });
      await new Promise((done) => setTimeout(done, 5));
      await by.press("It is sent in");
      await by.fill({});
      expect(work.all().filter((x) => x.after === j.id).map((x) => x.id)).toEqual([other.id]);
      await by.press("Clients");
      expect(by.all("#index button")).toHaveLength(1);
      (win.document.querySelector("#index button") as unknown as HTMLElement).click();
      await drawn();
      expect(by.text("#client-jobs h3")).toBe("2 jobs");
    } finally { await close(); }
  });
  it("keeps the day of a building site by crew, and what it still needs until it is there", { timeout: 60_000 }, async () => {
    const seed = { "app:me": JSON.stringify("Kim") };
    await use(sitelog, async (by) => {
      await by.press("Add a site"); await by.fill({ site: "Mill Lane", lead: "Lee" });
      expect(by.text("#examples")).toBe("");
      await by.press("Write today"); await by.fill({ crew: "Bricklayers", people: "4", hours: "8", did: "Walls up to the sills", held: "Weather", lost: "1" });
      expect(by.text("#days")).toMatch(/4 people, 32 h.*4 h lost.*Bricklayers.*Written by Kim.*Walls up to the sills.*Held up: weather/);
      await by.press("Sites");
      expect(by.text("#sites")).toMatch(/4 people, 32 h/);
      // The same crew has one entry a day, whatever the capitals.
      await by.press("Write another"); await by.fill({ crew: "bricklayers ", people: "2", hours: "8" });
      expect(by.text("dialog form")).toContain("already has today here, from Kim");
      await by.fill({ crew: "Roofers", people: "2", hours: "" });
      expect(by.text("dialog form")).toContain("Give both");
      await by.fill({ crew: "Roofers", people: "2", hours: "7.5" });
      expect(by.text("#days")).toContain("6 people, 47");
      await by.press("Hours");
      expect(by.text("#sheet")).toMatch(/Bricklayers.*32.*Roofers.*15.*47/);
      await by.press("Materials"); await by.press("Ask for materials"); await by.fill({ what: "Facing bricks", amount: "4 pallets", by: day(-1) });
      expect(by.text("#needs")).toMatch(/^Late.*Facing bricks.*4 pallets.*Mill Lane.*Needed/);
      await by.press("It is ordered");
      expect(by.text("#needs")).toMatch(/Ordered.*Kim/);
      await by.press("It is here");
      expect(by.text("#needs")).toMatch(/^Came in the last 14 days.*Arrived/);
      await by.press("Undo");
      expect(by.text("#needs")).toMatch(/^Late.*Ordered/);
      await by.press("It is here"); await by.press("Diary");
      expect(by.text("#days")).toContain("Facing bricks");
    }, seed);
  });
  it("counts a crew once when two people wrote its day at once, names the days nobody wrote, and reads who is planned", { timeout: 60_000 }, async () => {
    const page = { ...sitelog, html: sitelog.html.replace('mini.records("shift")', "({ watch(f) { window.found = f; }, choose() { window.looked = true; } })").replace("const STATES =", "window.kept = TABLES;\nconst STATES =") };
    await use(page, async (by) => {
      const win = by.win as unknown as { found(all: object[], info: object): void; looked?: boolean; kept: Record<string, { add(v: object): { id: string } }> };
      const site = win.kept.sites!.add({ site: "Mill Lane" }).id;
      for (const [crew, hours, who] of [["Roofers", 8, "Ana"], ["roofers", 7, "Lee"]]) win.kept.entries!.add({ site, day: day(0), crew, people: 3, hours, who });
      win.kept.entries!.add({ site, day: day(-9), crew: "Roofers", people: 1, hours: 8, who: "Ana" });
      await drawn();
      expect(by.text("#sites")).toMatch(/3 people, 24 h/);
      win.found([], { state: "choose", sources: [{ appName: "Branch shifts" }] }); await drawn();
      expect(by.text("#ask")).toContain("Do you plan the crews in Branch shifts?");
      await by.press("Look there");
      expect(win.looked).toBe(true);
      const shift = (who: string, branch: string, on = day(0)) => ({ ref: who, values: { what: "Roof", who, branch, starts: +new Date(`${on}T07:00`), until: "15:00" } });
      win.found([shift("Noor", "mill lane"), shift("Tom", "Station Road"), shift("Ben", "Mill Lane", day(1))], { state: "ready", sources: [] }); await drawn();
      expect(by.text("#sites")).toMatch(/Planned today: Noor(?!, )/);
      expect(by.text("#sites")).not.toMatch(/Tom|Ben/);
      await by.press("Diary");
      expect(by.text("#days")).toContain("This crew is here twice.");
      // Nine days hold five working days at least, and none of them has an entry.
      expect(by.text("#days").match(/Nothing was written for this day/g)?.length).toBeGreaterThanOrEqual(5);
    });
  });
  it("books a free room, refuses a second booking at the same time, and repeats one for the next weeks", { timeout: 60_000 }, async () => {
    await use(rooms, async (by) => {
      await by.press("Book a room"); // The examples are nobody's rooms: first it asks for one.
      await by.fill({ name: "Room 1", seats: "4" });
      await by.press("Cancel");
      await by.press("Add a room"); await by.fill({ name: "room 1" });
      expect(by.text("#editor .form-error")).toBe("room 1 is already here.");
      await by.fill({ name: "Room 2" });
      expect(by.text("#examples")).toBe("");
      await by.press("Day after");
      expect(by.all("#free button")).toEqual(["Room 1 \u00b7 fits 4", "Room 2"]);
      by.type("long", "180");
      await by.press("Book Room 1, tomorrow at 9 AM");
      await by.fill({ what: "Morning hours" });
      expect(by.text("#plan .use")).toBe("Morning hours9 AM to 12 PM \u00b7 Tom Reed");
      expect(by.all("#free button")).toEqual(["Room 2"]);
      await by.press("Book Room 2, tomorrow at 9 AM");
      const first = by.win.document.querySelector('[name="room"] option:nth-child(2)') as unknown as HTMLOptionElement;
      await by.fill({ what: "Advice", room: first.value, starts: `${day(1)}T11:30`, until: "12:30" });
      expect(by.text("#editor .form-error")).toBe("Morning hours \u00b7 Tom Reed has Room 1 then, 9 AM to 12 PM. Free then: Room 2.");
      await by.fill({ starts: `${day(1)}T12:00`, until: "11:00" });
      expect(by.text("#editor .form-error")).toMatch(/ends before it starts/);
      await by.fill({ until: "13:00" });
      expect(by.all("#plan .use")).toHaveLength(2);
      by.type("from", "11:00"); by.type("long", "120"); await drawn();
      expect(by.all("#free button")).toEqual(["Room 2"]);
      // Next week the room is taken once, so that week is left out, and one Undo takes all of them back.
      by.type("from", "09:00"); for (let n = 0; n < 7; n++) await by.press("Day after");
      await by.press(by.win.document.querySelector("#free button")?.getAttribute("aria-label") ?? "");
      await by.fill({ what: "Training" });
      for (let n = 0; n < 7; n++) await by.press("Day before");
      await by.press("Room 1: Morning hours, tomorrow, 9 AM to 12 PM, Tom Reed");
      await by.press("Repeat it");
      expect(by.text("[data-toast], .toast")).toMatch(/Added 3 bookings.*Not on .*the room is taken/);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("says what a room needs after a booking, and which of two bookings made at once was first", { timeout: 60_000 }, async () => {
    const page = { ...rooms, html: rooms.html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS =") };
    await use(page, async (by) => {
      const { rooms: list, uses, marks } = (by.win as unknown as { kept: Record<string, { add(v: object): { id: string }; update(id: string, v: object): void; all(): Array<Record<string, unknown>> }> }).kept as Record<"rooms" | "uses" | "marks", { add(v: object): { id: string }; all(): Array<Record<string, unknown>> }>;
      const one = list.add({ name: "Room 1", turn: true }).id, two = list.add({ name: "Room 2" }).id;
      const at = (ms: number) => { const d = new Date(Date.now() + ms), p = (n: number) => String(n).padStart(2, "0"); return `${d.toLocaleDateString("sv")}T${p(d.getHours())}:${p(d.getMinutes())}`; };
      // It was added a moment ago, so what was before does not count. What ends later does.
      uses.add({ what: "Yesterday", room: one, starts: at(-26 * 3600000), until: at(-25 * 3600000).slice(11) });
      uses.add({ what: "Now", room: one, who: "Lee", starts: at(-3600000), until: at(3600000).slice(11) });
      await drawn();
      expect(by.text("#plan")).toMatch(/Room 1In use until/);
      await by.press("To get ready");
      expect(by.text("#care-none")).toBe("Every room is ready.");
      const a = uses.add({ what: "Advice", room: two, who: "Ana", starts: `${day(2)}T09:00`, until: "11:00" }).id;
      await new Promise((r) => setTimeout(r, 5));
      uses.add({ what: "Talk", room: two, who: "Kim", starts: `${day(2)}T10:00`, until: "12:00" });
      await drawn();
      expect(by.text("#wrong")).toMatch(/^Talk, .*10 AM to 12 PMAdvice \u00b7 Ana had Room 2 firstKim/);
      // Whoever was second hears it once, and only for a booking of their own.
      expect(by.text("[data-toast], .toast")).toBe("");
      await by.press("Move to Room 1");
      expect(by.text("#wrong")).toBe("");
      const late = uses.add({ what: "Call", room: two, who: "Lee", starts: `${day(2)}T09:30`, until: "10:00" }).id;
      await drawn();
      await new Promise((r) => setTimeout(r, 80));
      expect(by.text("[data-toast], .toast")).toMatch(/Call: Advice \u00b7 Ana had Room 2 first/);
      (by.win as unknown as { kept: { uses: { remove(id: string): void } } }).kept.uses.remove(late);
      expect(uses.all().find((u) => u.what === "Talk")?.room).toBe(one);
      expect(uses.all().find((u) => u.id === a)?.room).toBe(two);
      // Out of use until a day: what is booked before it cannot take place, what comes after can.
      await by.press("Day");
      await by.press("Room 2, Free. Open it");
      await by.press("Out of use");
      await by.fill({ back: day(2) });
      expect(by.text("#editor .form-error")).toBe("Say what it is.");
      await by.fill({ note: "The lamp is broken" });
      expect(marks.all().map((m) => [m.line, m.whoSaid, m.back])).toEqual([["Room 2: Out of use", "Lee", day(2)]]);
      expect(by.text("#wrong")).toBe("");
      await by.press("To get ready (1)");
      expect(by.text("#care")).toMatch(/Room 2Out of use, back .*The lamp is broken \u00b7 Lee/);
      await by.press("It is ready");
      expect(by.text("#care-none")).toBe("Every room is ready.");
      expect(marks.all()).toHaveLength(2);
    }, { "app:me": JSON.stringify("Lee") });
  });
  it("takes a sample in, measures it, and keeps both values when somebody asks for it again", { timeout: 60_000 }, async () => {
    const page = { ...samples, html: samples.html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS =").replace("mini.people ? mini.people() : []", "window.staff || []") };
    await use(page, async (by) => {
      const win = by.win as unknown as { staff?: unknown[]; kept: Record<"samples" | "methods" | "tests" | "results" | "checks", { add(v: object): { id: string }; all(): Array<Record<string, unknown>> }> }, { kept } = win;
      const as = async (name: string) => { win.staff = [{ name: "Tom Reed", me: name === "Tom Reed" }, { name: "Mira Olsen", me: name === "Mira Olsen" }]; kept.methods.add({ name: `Something ${name}` }); await drawn(); };
      /** Types a value into the first box that is on the screen, and presses Enter. */
      const enter = async (value: string) => {
        const box = [...by.win.document.querySelectorAll(".enter .field")].find((el) => !el.closest("[hidden]")) as unknown as HTMLInputElement;
        box.value = value;
        box.dispatchEvent(new by.win.Event("input") as unknown as Event);
        box.dispatchEvent(new by.win.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }) as unknown as Event);
        await drawn();
      };
      await by.press("New sample");
      await by.fill({ what: "Tap water", from: "Canteen", due: day(-1) });
      expect(by.text("#editor .form-error")).toBe("The results are due before it came in.");
      await by.fill({ due: day(2) });
      expect(by.text("#examples")).toBe("");
      expect(by.text("#one-name")).toBe("S-0001");
      await by.press("What we measure");
      await by.press("Add one"); await by.fill({ name: "pH", low: "8.5", high: "6.5" });
      expect(by.text("#editor .form-error")).toBe("Normal from is more than normal to.");
      await by.fill({ low: "6.5", high: "8.5" });
      await by.press("Samples");
      await by.press("Measure pH in S-0001");
      // One more like it: the next number, the same place, the same measurements and as many days to go.
      await by.press("Another like it"); await by.fill({});
      expect(by.text("#one-name")).toBe("S-0002");
      expect(kept.samples.all().map((s) => [s.code, s.from, s.due])).toEqual(expect.arrayContaining([["S-0001", "Canteen", day(2)], ["S-0002", "Canteen", day(2)]]));
      await by.press("New sample"); await by.fill({ what: "Soil", code: "s-0001" });
      expect(by.text("#editor .form-error")).toBe("There is a s-0001 already. The next free number is S-0003.");
      await by.press("Cancel");

      // Typed one after the other, with what is outside of normal said at once.
      await as("Tom Reed");
      await by.press("To measure (2)");
      await enter("9,1"); await enter("7.4");
      expect(kept.results.all().map((r) => [r.line, r.by]).sort()).toEqual([["S-0001 pH: 9,1", "Tom Reed"], ["S-0002 pH: 7.4", "Tom Reed"]]);
      expect(by.text("#measure-name")).toBe("Nothing to measure");
      // Whoever measured it does not check it.
      await by.press("To check");
      expect(by.text("#check")).toMatch(/S-0001 \u00b7 pH9,1 \u00b7 Above 8.5Normal 6.5 to 8.5Measured by Tom Reed .*Somebody else looks at it/);
      await as("Mira Olsen");
      await by.press("Measure again: S-0001 pH: 9,1");
      await by.fill({});
      expect(by.text("#editor .form-error")).toBe("Say why, for whoever measures it again.");
      await by.fill({ why: "Was the meter set?" });
      await by.press("Fine: S-0002 pH: 7.4");
      expect(kept.checks.all().map((c) => [c.value, c.says, c.by]).sort()).toEqual([["7.4", "Fine", "Mira Olsen"], ["9,1", "Measure again", "Mira Olsen"]]);
      await as("Tom Reed");
      await by.press("To measure (1)");
      expect(by.text("#runs")).toMatch(/Mira Olsen: measure it again \u00b7 Was the meter set\?/);
      await enter("7.2");
      await by.press("Samples"); await by.press("S-0001 \u00b7 Tap waterDue " + by.text("#all .open").match(/S-0001 \u00b7 Tap waterDue ([^|]*)/)?.[1]);
      expect(by.text("#tests")).toMatch(/7\.2.*Last time 7\.4 \(S-0002|7\.2/);
      expect(by.text("#tests")).toContain("Before: 9,1 \u00b7 Tom Reed \u00b7 Was the meter set?");
      // A slip of the pen is put right until somebody has looked at it.
      await by.press("Correct it"); await by.fill({ value: "7.3" });
      await by.press("Results as text");
      expect((by.win.document.querySelector("dialog[open] textarea") as unknown as HTMLTextAreaElement).value).toContain("Not complete: 1 of 1 value still to measure or to check.");
      await by.press("Close");
      await as("Mira Olsen");
      await by.press("Fine: S-0001 pH: 7.3");
      await by.press("Results as text");
      expect((by.win.document.querySelector("dialog[open] textarea") as unknown as HTMLTextAreaElement).value).toMatch(/^S-0001: Tap water\nCanteen\nCame in .*\n\npH: 7\.3 \(normal 6\.5 to 8\.5\)\. Measured by Tom Reed \u00b7 checked by Mira Olsen$/);
      await by.press("Close");
      await by.press("They are sent");
      expect(by.text("#one-where")).toMatch(/Results sent today/);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("lets somebody who may only add take samples in, measure and check, and change nothing", { timeout: 60_000 }, async () => {
    const page = { ...samples, html: samples.html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS =") };
    await use(page, async (by) => {
      const { samples: list, tests, results } = (by.win as unknown as { kept: Record<"samples" | "tests" | "results", { add(v: object): { id: string } }> }).kept;
      const sample = list.add({ code: "S-1", what: "Tap water", came: day(0) }).id, [ph] = ["pH", "Lead", "Iron"].map((name) => tests.add({ sample, name }).id);
      results.add({ test: ph, value: "7.1", by: "Mira Olsen" });
      (by.win as unknown as { can: unknown }).can = (what: string) => what === "add";
      await drawn();
      await by.press("To measure (2)");
      expect(by.all("[data-tab=measure] button").filter((x) => x === "Save")).toHaveLength(2);
      await by.press("To check (1)");
      expect(by.all("#check button").slice(1)).toEqual(["Fine", "Measure again"]);
      await by.press("Samples");
      expect(by.all("#one button")).toEqual(expect.arrayContaining(["Results as text", "Another like it"]));
      // Mini hides what is marked as a change; nothing else here may change what is kept.
      const open = by.all("#one button:not([data-mini-needs^=edit])");
      for (const words of ["Change", "Correct it", "They are sent", "Look after it"]) expect(open, words).not.toContain(words);
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
  it("reads a value with a sign or a comma, and a number that two people gave goes to the first", { timeout: 60_000 }, async () => {
    const page = { ...samples, html: samples.html.replace("const PARTS =", "window.kept = TABLES;\nwindow.outside = (...x) => outside(...x);\nconst PARTS =") };
    await use(page, async (by) => {
      const { kept, outside } = by.win as unknown as { kept: Record<"samples", { add(v: object): { id: string }; all(): Array<Record<string, unknown>> }>; outside(t: object, r: object): string };
      const is = (value: string, low: number | null = 0.3, high: number | null = 0.6) => outside({ low, high }, { value });
      expect(["0.3", "0,6", "<0.5", "clear", "", "0.5 or so"].map((v) => is(v))).toEqual(["", "", "", "", "", ""]);
      expect(["0.2", "0,7", "<0.3", "> 0.6", "-1"].map((v) => is(v))).toEqual(["Below 0.3", "Above 0.6", "Below 0.3", "Above 0.6", "Below 0.3"]);
      expect([is("0.2", null), is("9", 0, null)]).toEqual(["", ""]);
      kept.samples.add({ code: "26/099", what: "River water", came: day(0) });
      await new Promise((r) => setTimeout(r, 5));
      const b = kept.samples.add({ code: "26/099", what: "Lake water", came: day(0) }).id;
      await drawn();
      expect(by.text("#one-twice")).toBe("");
      await by.press("26/099 \u00b7 Lake water");
      expect(by.text("#one-twice")).toMatch(/^River water has the number 26\/099 too, and had it first/);
      await by.press("Make this 26/100");
      expect(kept.samples.all().find((s) => s.id === b)?.code).toBe("26/100");
      expect(by.text("#one-twice")).toBe("");
    });
  });
  it("books a machine on the page of Rooms, with words of its own", { timeout: 60_000 }, async () => {
    // Each word that is exchanged has to be there: when Rooms changes, this says which one to look at.
    let html: string = roomsPage;
    for (const [from, to] of WORDS) { expect(html, from).toContain(from); html = html.replaceAll(from, to); }
    expect(machines.html).not.toMatch(/\brooms?\b|visitor|people fit/i);
    await use(machines, async (by) => {
      await by.press("Book a machine");
      await by.fill({ name: "Microscope 1", has: "Dark corner" });
      await by.press("Cancel");
      for (const name of ["Microscope 2", "Oven"]) { await by.press("Add a machine"); await by.fill({ name }); }
      await by.press("Day after");
      for (const [name, what] of [["Microscope 1", "Cell count"], ["Oven", "Drying soil"]]) { await by.press(`Book ${name}, tomorrow at 9 AM`); await by.fill({ what: what! }); }
      const book = async (name: string) => { await by.press("Book a machine"); const o = [...by.win.document.querySelectorAll('[name="machine"] option')].find((x) => x.textContent === name) as unknown as HTMLOptionElement; await by.fill({ what: "Photos", machine: o.value }); const said = by.text("#editor .form-error"); await by.press("Cancel"); return said; };
      // Only one of the same kind is offered in its place.
      expect(await book("Microscope 1")).toBe("Cell count \u00b7 Tom Reed has Microscope 1 then, 9 AM to 10 AM. Free then: Microscope 2.");
      expect(await book("Oven")).toBe("Drying soil \u00b7 Tom Reed has Oven then, 9 AM to 10 AM.");
      await by.press("Oven, Free. Open it");
      await by.press("To clean"); await by.fill({ note: "Something ran over" });
      await by.press("To see to (1)");
      expect(by.text("#care")).toMatch(/OvenTo cleanSomething ran over \u00b7 Tom Reed/);
      await by.press("It is ready");
      expect(by.text("#care-none")).toBe("Every machine is ready.");
    }, { "app:me": JSON.stringify("Tom Reed") });
  });
});
