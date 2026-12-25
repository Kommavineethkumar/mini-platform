// @vitest-environment happy-dom
// A document's review between people who each have their own Mini, with one Portal between them (tools/e2e/two-people.ts): what
// one says in a project is what the other reads there, in Needs you, and in Reader's own reading of the same round.
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import * as reader from "../../reader/src/looks/model";
import type { ReviewDetail } from "./docReview";
import type { Session } from "./session";
import { team, until } from "../../../tools/e2e/two-people";

type Page = { root: HTMLElement; says(text: string): Promise<unknown>; press(name: string): Promise<void>; type(text: string): Promise<void>; names(): string[]; leave(): Promise<void>; went: { section: string; params: Record<string, string> }[] };
const pages: Page[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** One person's Home list, or the documents of the project, over their real `mini`. */
async function show(what: "home" | "documents", mini: Mini, account: string, at: { workspace: string; project: string; review?: string }): Promise<Page> {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini }));
  const [{ render, h }, { act: acting }, { CollaborationInbox }, { DocumentReviews }, { SessionProvider }, { setAccount }] = await Promise.all([
    import("preact"), import("preact/test-utils"), import("./sections/CollaborationInbox"), import("./sections/DocumentReviews"), import("./session"), import("./portal")]);
  setAccount(account);
  const me = await mini.portal.request<Session["me"]>(account, "GET", "/me"), org = me.orgs[0], noop = async () => {}, went: Page["went"] = [];
  if (!org) throw new Error("no organisation");
  const session = { account, me, org, role: org.role, isAdmin: false, seesAdmin: false, isOperator: false, portalHost: "h", people: [], nameOf: () => "Someone",
    badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, nav: { section: "home", params: {} }, go: (section: string, params = {}) => { went.push({ section, params }); }, switchOrg: () => {},
    reloadMe: noop, reloadOrg: noop, reloadPeople: noop, refreshBadges: noop, liveOn: true, liveAt: 0 } as unknown as Session;
  const root = document.body.appendChild(document.createElement("div"));
  const page = what === "home" ? h(CollaborationInbox, {}) : h(DocumentReviews, { projectId: at.project, wanted: at.review, team: { account, org: org.id, workspace: at.workspace, project: at.project, me: { id: me.user.id, name: me.user.name } } });
  await acting(async () => { render(what === "home" ? h(SessionProvider, { session, children: page }) : page, root); });
  const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "", names = () => [...root.querySelectorAll("button")].map(name);
  const p: Page = {
    root, names, went,
    says: (text) => until(`“${text}”`, () => root.textContent?.includes(text)).catch((e) => { throw new Error(`${e.message}\n${root.textContent}`); }),
    press: async (want) => {
      const b = await until(`button ${want}`, () => [...root.querySelectorAll("button")].find((x) => (name(x) === want || x.textContent === want) && !x.disabled)).catch((e) => { throw new Error(`${e.message}\n${names().join(" | ")}`); });
      await acting(async () => { b.click(); });
    },
    type: async (text) => {
      const box = await until("the box", () => root.querySelector<HTMLTextAreaElement>("textarea:not(:disabled)"));
      await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
    },
    leave: async () => { await acting(async () => { render(null, root); }); root.remove(); },
  };
  pages.push(p);
  return p;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("asked, answered, dealt with, changed, told, and looked at again", async () => {
  const APP = "dev.mini.portal";
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic"), project = t.project ?? "";
    const [a, b, v] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP)]);
    const file = (text: string) => ({ fileName: "plan.pdf", pdf: Buffer.from(`%PDF-1.4\n${text}`).toString("base64"), pages: [{ text }] });
    const { review } = await a.portal.request<ReviewDetail>(asha.account, "POST", `/projects/${project}/document-reviews`, { title: "Launch plan", ...file("The launch is on Monday. Ben books the venue.") });
    const at = { workspace: t.workspace, project, review: review.id };

    let page = await show("documents", a, asha.account, at);
    await page.says("Nobody has been asked to review it yet.");
    await page.press("Ask for a review…");
    await until("the people", () => page.root.querySelectorAll("fieldset label").length > 0);
    // Vic may only look, so could not answer.
    expect([...page.root.querySelectorAll("fieldset label")].map((l) => l.textContent)).toEqual(["Ben", "Operator"]);
    await act(async () => { page.root.querySelector<HTMLInputElement>("fieldset input")?.click(); });
    await page.press("Ask Ben");
    await page.says("You asked Ben");

    page = await show("home", b, ben.account, at);
    await page.says("Asha asked you to review Launch plan");
    await page.press("Open the review: Launch plan");
    expect(page.went.at(-1)).toEqual({ section: "projects", params: { project, review: review.id } });
    const now = await b.portal.request<ReviewDetail>(ben.account, "GET", `/document-reviews/${review.id}`);
    await b.portal.request(ben.account, "POST", `/document-reviews/${review.id}/comments`, { revision: 1, contentHash: now.revisions?.[0]?.sha256, page: 1, quote: "Monday", body: "Monday is a holiday." });
    page = await show("documents", b, ben.account, at);
    await page.press("Needs changes…");
    await page.type("Pick another day.");
    await page.press("Tell Asha it needs changes");
    await page.says("You asked for changes. “Pick another day.”");
    await page.says("Not answered yet");

    page = await show("home", a, asha.account, at);
    await page.says("Ben asked for changes in Launch plan");
    page = await show("documents", a, asha.account, at);
    await page.says("Ben wants changes, with 1 note still open.");
    await page.press("Reply");
    await page.type("Tuesday then.");
    await page.press("Send and mark dealt with");
    await page.says("Ben wants changes, and the note is dealt with.");

    await a.portal.request(asha.account, "POST", `/document-reviews/${review.id}/revisions`, { baseRevision: 1, ...file("The launch is on Tuesday. Ben books the venue.") });
    // Nobody is called back before Asha says that it is ready.
    page = await show("home", b, ben.account, at);
    await page.says("You are all caught up.");
    page = await show("documents", a, asha.account, at);
    await page.press("Tell Ben it is ready for another look");
    await page.type("Moved to Tuesday.");
    await page.press("Tell Ben it is ready for another look");
    await page.says("You told Ben that revision 2 is ready");

    page = await show("home", b, ben.account, at);
    await page.says("Asha says Launch plan is ready for another look");
    await page.says("“Moved to Tuesday.”");
    page = await show("documents", b, ben.account, at);
    for (const words of ["What changed since you looked at revision 1", "Was: The launch is on Monday.", "Now: The launch is on Tuesday.", "Dealt with"]) await page.says(words);
    await page.press("Looks good");
    await page.says("You said it looks good.");
    page = await show("documents", v, vic.account, at);
    await page.says("Ben says it looks good");
    await page.says("You can read this review, but not answer it.");
    expect(page.names().filter((n) => /^(Ask|Tell|Reply|Looks|Needs|Mark|Change)/.test(n))).toEqual([]);

    // Reader reads the same round.
    const room = await b.portal.request<{ entries: Record<string, { value: unknown; by: string; at: number }> }>(ben.account, "GET", `/orgs/${t.org}/collab/project/${project}/dev.mini.reader/${reader.LOOKS_ROOM}`);
    const { revisions } = await b.portal.request<ReviewDetail>(ben.account, "GET", `/document-reviews/${review.id}`);
    const looks = reader.readLooks(Object.entries(room.entries).map(([id, e]) => ({ id, ...e })), { id: review.id, latest: 2, sharers: new Set([asha.id]), hashes: new Map(revisions?.map((r) => [r.revision, r.sha256])) });
    expect(looks.round && reader.summaryWords(looks.round)).toBe("Ben looked: looks good");
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("comes in while the other looks, becomes a task, and ends with what came of it", async () => {
  const APP = "dev.mini.portal";
  const t = await team({ people: ["Asha", "Ben"], apps: [APP, "dev.mini.teamboard"], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), project = t.project ?? "";
    const [a, b] = await Promise.all([asha.mini(APP), ben.mini(APP)]);
    const file = (text: string) => ({ fileName: "plan.pdf", pdf: Buffer.from(`%PDF-1.4\n${text}`).toString("base64"), pages: [{ text }] });
    const { review } = await a.portal.request<ReviewDetail>(asha.account, "POST", `/projects/${project}/document-reviews`, { title: "Launch plan", ...file("The launch is on Monday.") });
    const path = `/document-reviews/${review.id}`, at = { workspace: t.workspace, project, review: review.id };
    const now = await b.portal.request<ReviewDetail>(ben.account, "GET", path);
    await b.portal.request(ben.account, "POST", `${path}/comments`, { revision: 1, contentHash: now.revisions?.[0]?.sha256, page: 1, quote: "Monday", body: "Monday is a holiday." });

    const mine = await show("documents", a, asha.account, at);
    await mine.press("Ask for a review…");
    await until("the people", () => mine.root.querySelectorAll("fieldset label").length > 0);
    const boxes = [...mine.root.querySelectorAll<HTMLInputElement>("fieldset input")];
    if (!boxes[0]?.checked) await act(async () => { boxes[0]?.click(); });
    await mine.press("Ask Ben");
    await mine.says("You asked Ben");
    await mine.press("Make a task…");
    await until("who may have it", () => mine.root.querySelectorAll("select option").length > 2);
    await act(async () => { const s = mine.root.querySelector("select") as HTMLSelectElement; s.value = ben.id; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await mine.press("Give Ben the task");
    await mine.says("To do, Ben");
    await mine.press("Mark dealt with");

    const theirs = await show("documents", b, ben.account, at);
    await theirs.says("To do, Ben");
    await theirs.press("Looks good");
    // Nobody pressed anything on Asha's side: the Portal told her page.
    await mine.press("Finish this review…");
    await mine.press("Finish this review");
    await mine.says("Ben agreed on revision 1.");
    await mine.says("One task came of it:");
    await theirs.says("Ben agreed on revision 1.");
    expect(theirs.names().filter((n) => /^(Looks|Needs|Finish|Ask)/.test(n))).toEqual([]);
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 120_000);
