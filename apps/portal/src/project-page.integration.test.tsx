// @vitest-environment happy-dom
// A project's page with real people: each with their own Mini, one Portal between them (tools/e2e/two-people.ts). Two of them work in
// four apps; the page then says it all to a member, a viewer and a guest, and each row leads to where it is.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { pollKey, pollPickId, pollPickValue, pollValue } from "@mini/types/teamPolls";
import { ASK_ID, askValue } from "@mini/types/whoToAsk";
import { outcomeId } from "../../schedule/src/cameOfIt";
import { PRIVATE_ROOM } from "../../schedule/src/model";
import { requestKey, requestOf } from "../../teamboard/src/forms";
import { team, until } from "../../../tools/e2e/two-people";

const PORTAL = "dev.mini.portal", SCHEDULE = "dev.mini.schedule", BOARD = "dev.mini.teamboard", BUILDER = "dev.mini.builder";
afterEach(() => { vi.doUnmock("@mini/sdk"); vi.doUnmock("./session"); vi.unstubAllGlobals(); });

it.skipIf(!process.env.MINI_E2E_BINARY)("says how it stands, what was decided, who is on it and what waits, to each person what they may see, and each row leads there", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", { name: "Vic", role: "viewer" }, { name: "Gus", role: "guest" }], apps: [PORTAL, SCHEDULE, BOARD, BUILDER], project: "Launch" });
  let leave = async () => {};
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), HOUR = 3600_000, DAY = 24 * HOUR, NOW = Date.now();
    const [a, b] = await Promise.all([asha.mini(PORTAL), ben.mini(PORTAL)]);
    const as = (p: typeof asha, m: Mini) => <T,>(method: string, path: string, body?: unknown) => m.portal.request<T>(p.account, method as "GET", path, body);
    const askA = as(asha, a), askB = as(ben, b);
    const day = (n: number) => { const d = new Date(NOW + n * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const room = (p: typeof asha, app: string, name: string, ops: unknown[]) => p.call("POST", `/collab/project/${t.project}/${name}/ops?${new URLSearchParams({ account: p.account, org: t.org, app_id: app })}`, { session: "e2e", ops })
      .then((r: { rejected?: unknown[] }) => { expect(r.rejected ?? []).toEqual([]); });

    // The board: one that is late, one that somebody asked for with a form, and one that is done.
    const column = (await askA<{ board: { columns: { id: string }[] } }>("GET", `projects/${t.project}/board`)).board.columns;
    const { task: late } = await askA<{ task: { id: string } }>("POST", `projects/${t.project}/tasks`, { title: "Vendor contract", assignee: `user:${asha.id}`, due: day(-2) });
    const { task: wanted } = await askB<{ task: { id: string } }>("POST", `projects/${t.project}/tasks`, { title: "New logo" });
    const { task: done } = await askA<{ task: { id: string } }>("POST", `projects/${t.project}/tasks`, { title: "Pick a name" });
    await askA("PATCH", `tasks/${done.id}`, { column: column.at(-1)?.id });
    await (await (await ben.mini(BOARD)).collab.room("board.requests")).update(requestKey(wanted.id), requestOf(wanted.id, ben.id, { id: "form.1", name: "Design request" }, NOW - HOUR));
    // A milestone, a meeting that was, with what came of it.
    await askA("POST", `projects/${t.project}/milestones`, { title: "Beta", dueDate: day(4) });
    const start = NOW - 26 * HOUR, schedule = await asha.mini(SCHEDULE), meeting = (title: string, more: object = {}) => ({ title, kind: "meeting", start, end: start + HOUR, host: { id: asha.id, name: "Asha" }, attendees: [], ...more });
    await (await schedule.collab.room("schedule")).update("review", meeting("Launch review"));
    await (await schedule.collab.room("schedule-talk")).update(outcomeId(`p~aaaaaaaa~${asha.id}`, start), { event: "review", start, of: start, text: "Ship in two steps", at: start + HOUR, name: "Asha" });
    // The next one, with a point that Ben wants to talk about and one that he ticked off.
    const soon = new Date(NOW + DAY).setHours(10, 0, 0, 0), talk = await (await ben.mini(SCHEDULE)).collab.room("schedule-talk"), at = { event: "next", start: soon, of: soon, name: "Ben" };
    await (await schedule.collab.room("schedule")).update("next", { ...meeting("Launch check"), start: soon, end: soon + HOUR });
    await talk.update(`p~11111111~${ben.id}`, { ...at, text: "Hiring", at: 1 });
    await talk.update(`p~22222222~${ben.id}`, { ...at, text: "The room", at: 2 });
    await talk.update(`t~22222222~${ben.id}`, { done: true });
    // And one of Asha's own, which is on her Schedule and on no page of the team, hers included.
    await (await schedule.collab.room(PRIVATE_ROOM, { scope: "personal" })).update("dentist", { ...meeting("Dentist"), start: soon - HOUR, end: soon });
    await until("both on her Schedule", async () => { const own = JSON.stringify(await asha.action("schedule.events.list.v1", { from: day(1), to: day(1) })); return own.includes("Launch check") && /private/i.test(own); });
    // A poll that Ben asked and closed, who to ask, and Ben away with Asha for him.
    const q = { id: "q1", by: ben.id, asked: NOW - 2 * HOUR, question: { text: "Where do we launch?", answers: ["Oslo", "Lima"], several: false } };
    await room(ben, "core", "asked", [{ op: "set", id: pollKey(q.id, ben.id), value: pollValue({ ...q, byName: "Ben" }) }]);
    await room(asha, "core", "asked", [{ op: "set", id: pollPickId(q, asha.id), value: pollPickValue(q, [1]) }]);
    await room(ben, "core", "asked", [{ op: "set", id: pollKey(q.id, ben.id), value: pollValue({ ...q, byName: "Ben", closed: { people: 1 } }) }]);
    await room(asha, "core", "starters", [{ op: "set", id: ASK_ID, value: askValue([{ id: "topic-aaaa1111", topic: "Billing", who: { id: ben.id, name: "Ben" } }], "Asha") }]);
    await askB("POST", `orgs/${t.org}/time-away`, { from: day(0), until: day(2), fromNoon: false, untilNoon: false, note: "", coverId: asha.id });
    await (await (await ben.mini(BUILDER)).collab.room("team-apps")).update(`app~booker~${ben.id}`, { v: 1, name: "Room booker", by: "Ben", about: "", version: "a".repeat(64), sum: "b".repeat(64), pieces: 1, number: 1 });

    const seenBy = async (name: string) => {
      const p = t.of(name), m = await p.mini(PORTAL), role = name === "Asha" ? "admin" : name === "Vic" ? "viewer" : "guest";
      const root = document.body.appendChild(document.createElement("div")), openView = vi.fn(), openItem = vi.fn(), go = vi.fn();
      // The real way to the Portal and the host; only what would leave the page is caught.
      const real = new Proxy(m, { get: (o, k) => (k === "ui" ? new Proxy(o.ui, { get: (u, x) => (x === "openView" ? openView : Reflect.get(u, x)) }) : k === "shared" ? new Proxy(o.shared, { get: (u, x) => (x === "openItem" ? openItem : Reflect.get(u, x)) }) : Reflect.get(o, k)) });
      vi.resetModules();
      vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: real }));
      vi.doMock("./session", () => ({ useLive: () => {}, useSession: () => ({
        account: p.account, role: role === "guest" ? "guest" : "member", isAdmin: false, isOperator: false, badges: {}, me: { user: { id: p.id, name }, orgs: [] }, nameOf: (id: string) => id, reloadMe: async () => {},
        people: t.people.map((x) => ({ userId: x.id, name: x.name })), nav: { section: "projects", params: { project: t.project } }, go,
        org: { id: t.org, name: "Acme", role: role === "guest" ? "guest" : "member", workspaces: [{ id: t.workspace, name: "Studio", role: role === "guest" ? "" : role, projects: [{ id: t.project, name: "Launch", role: role === "admin" ? "manager" : "viewer" }] }] },
      }) }));
      vi.stubGlobal("IntersectionObserver", undefined);
      const [{ render, h }, { act }, { Projects }, { setAccount }, { boot }] = await Promise.all([import("preact"), import("preact/test-utils"), import("./sections/Projects"), import("./portal"), import("./host")]);
      await boot(); setAccount(p.account);
      leave = async () => { await act(async () => { render(null, root); }); root.remove(); };
      await act(async () => { render(h(Projects, {}), root); });
      const page = () => document.querySelector('[role="dialog"]');
      const rows = (label: string) => [...(page()?.querySelectorAll(`ul[aria-label="${label} in Launch"] > li`) ?? [])].map((li) => ({ says: li.querySelector("button")?.getAttribute("aria-label") ?? li.textContent ?? "", press: li.querySelector("button") }));
      await until(`${name}'s page`, async () => { await act(async () => { await new Promise((r) => setTimeout(r, 50)); }); return rows("Decided").length === 2 && rows("People").length > 0 && rows("Coming up").length > 0 && rows("Apps shared").length > 0 && rows("Requests waiting").length > 0; }, 15_000)
        .catch((e: Error) => { throw new Error(`${e.message}\n${page()?.textContent}`); });
      return { page, rows, openView, openItem, go, press: (el: HTMLElement | null) => act(async () => { if (!el) throw new Error("nothing to press"); el.click(); await new Promise((r) => setTimeout(r, 50)); }) };
    };

    for (const name of ["Asha", "Vic", "Gus"]) {
      const it1 = await seenBy(name), says = (label: string) => it1.rows(label).map((r) => r.says);
      const stand = it1.page()?.querySelector('[aria-label="How it stands"]');
      expect(stand?.textContent).toMatch(/^(At risk|Off track)1 of 3 tasks done1 lateNext: Beta, due in 4 days/);
      expect(says("Decided")).toEqual([expect.stringMatching(/^Lima\. Where do we launch\? · Ben\. /), expect.stringMatching(/^Ship in two steps\. Launch review · Asha\. /)]);
      expect(says("Requests waiting")).toEqual([expect.stringMatching(/^New logo\. Ben asked with Design request\. /)]);
      expect(says("Apps shared")).toEqual([expect.stringMatching(/^Room booker\. Ben shows this to the team/)]);
      // What is ahead: in Schedule as this person's own Mini has it, so only who opened Schedule here sees meetings.
      expect(says("Coming up")).toContainEqual(expect.stringMatching(/^Beta\. Milestone\. /));
      if (name === "Asha") {
        expect(says("Coming up")[0]).toMatch(/^Launch check\. Schedule\. Tomorrow/);
        await until("the point", () => it1.page()?.querySelector('ul[aria-label="To talk about in Launch check"]')?.textContent === "Hiring");
      }
      const people = says("People");
      expect(people.find((x) => x.includes("Ben"))).toMatch(/Billing/);
      // Who is away is told to the team, and not to a guest.
      if (name === "Asha") expect(people.find((x) => x.startsWith("Ben"))).toMatch(/Away until .+\. You cover/);
      if (name === "Vic") expect(people.find((x) => x.startsWith("Ben"))).toMatch(/Away until .+\. Asha covers/);
      if (name === "Gus") expect(it1.rows("People").every((r) => !r.press)).toBe(true);
      expect(it1.page()?.textContent).not.toMatch(/could not be checked|Dentist|private event/i);

      // Each row leads to where it is, with what the others really made.
      await it1.press(it1.rows("Decided")[0]?.press ?? null);
      expect(it1.openView.mock.lastCall?.[0]).toMatchObject({ app: "core", view: "settings", params: { section: "polls", at: pollKey(q.id, ben.id) }, context: { project: t.project } });
      await it1.press(it1.rows("Decided")[1]?.press ?? null);
      expect(it1.openView.mock.lastCall?.[0]).toMatchObject({ app: SCHEDULE, params: { eventId: "review" } });
      await it1.press(it1.rows("Requests waiting")[0]?.press ?? null);
      await until("the board", () => it1.openView.mock.lastCall?.[0].app === BOARD);
      expect(it1.openView.mock.lastCall?.[0]).toMatchObject({ app: BOARD, params: { task: wanted.id } });
      await it1.press(it1.rows("Apps shared")[0]?.press ?? null);
      expect(it1.openItem.mock.lastCall?.[0]).toMatchObject({ app: BUILDER, key: `app~booker~${ben.id}` });
      if (name !== "Gus") { await it1.press(it1.rows("People").find((r) => r.says.startsWith("Ben"))?.press ?? null); expect(it1.go).toHaveBeenLastCalledWith("people", expect.objectContaining({ person: ben.id })); }
      const next = [...(it1.page()?.querySelectorAll<HTMLElement>('ul[aria-label="Next tasks in Launch"] button') ?? [])].find((x) => (x.getAttribute("aria-label") ?? x.textContent ?? "").includes("Vendor contract"));
      await it1.press(next ?? null);
      await until("the task", () => it1.openView.mock.lastCall?.[0].params?.task === late.id);
      await leave();
    }
  } finally { await leave().catch(() => {}); await t.end(); }
}, 240_000);
