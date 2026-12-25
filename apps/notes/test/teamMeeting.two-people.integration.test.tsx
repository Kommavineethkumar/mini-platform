// @vitest-environment happy-dom
// The notes a team shares for a meeting, with three real people: one Portal, a Mini host for each, and Notes' own page as each of
// them, opened with what Schedule sends. Runs only with MINI_E2E_BINARY (tools/e2e/two-people.ts); it needs `pnpm build` first.
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { Note } from "../src/core";
import { teamMeetingId, teamMeetingText } from "../src/meeting/team";

const NOTES = "dev.mini.notes";
const start = new Date(2026, 11, 24, 10).getTime();
const meeting = { key: "evt1", title: "Launch planning", start, end: start + 3_600_000, people: ["Asha", "Ben"], agenda: "Which day\nWho writes the post", dayText: "24 December 2026", timeText: "10:00 – 11:00" };
const ID = teamMeetingId(meeting.key), T = teamMeetingText(meeting);

/** Notes as one person, opened as "Start shared notes" on the event opens it. */
async function page(m: Mini) {
  const at = m.context;
  const params = { teamMeeting: { v: 1, at: Date.now(), workspace: at?.workspace, ...(at?.project !== undefined ? { project: at.project } : {}), ...meeting } };
  vi.resetModules();
  const mine = new Proxy(m, { get: (o, k) => (k === "view" ? { ...(o as { view?: object }).view, params } : Reflect.get(o, k)) });
  vi.doMock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: mine }));
  const [{ render, h }, { App }] = await Promise.all([import("preact"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  render(h(App, {}), root);
  const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]');
  return {
    root, box, text: () => box()?.value,
    async write(after: string, words: string) {
      const ta = await until("the note", box);
      ta.value = ta.value.replace(after, `${after}${words}`);
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    },
    leave() { render(null, root); root.remove(); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("two people who open a meeting's shared notes write in one note, and a viewer reads it", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [NOTES] });
  const pages: { leave(): void }[] = [];
  try {
    const [a, b, v] = [await t.of("Asha").mini(NOTES), await t.of("Ben").mini(NOTES), await t.of("Vic").mini(NOTES)];
    const room = await a.collab.room<Note>("notes");

    // A viewer first: nobody has started them, and opening makes none.
    const early = await page(v);
    await until("the words for a viewer", () => early.root.textContent?.includes("Nobody has started shared notes"));
    expect(room.entries()).toHaveLength(0);
    early.leave();

    // Both at once.
    const [pa, pb] = [await page(a), await page(b)]; pages.push(pa, pb);
    for (const p of [pa, pb]) await until("the shared notes", () => p.text() === T);
    await until("one note", () => room.entries().length === 1);
    expect(room.entries()[0]?.id).toBe(ID);

    // Each writes under a heading of their own; both are kept.
    await pa.write("## Decisions\n\n", "- We launch on Monday");
    await pb.write("## To-dos\n\n", "- [ ] Ben: write the post");
    const text = await until("both lines", () => { const x = room.get(ID)?.value.text ?? ""; return x.includes("- We launch on Monday") && x.includes("- [ ] Ben: write the post") ? x : null; });
    for (const p of [pa, pb]) await until("the same words for both", () => p.text() === text);

    // The viewer comes back: the same note, to read.
    const pv = await page(v); pages.push(pv);
    await until("the viewer to read it", () => pv.root.textContent?.includes("We launch on Monday") || pv.text() === text);
    expect(pv.box()?.readOnly ?? true).toBe(true);

    // Asked again, by another app's question: it is there.
    expect(await b.call("notes.meeting.team.v1", { key: meeting.key })).toEqual({ team: true, noteId: ID });
    expect(await b.call("notes.meeting.team.v1", { key: "evt2" })).toEqual({ team: true });
    // Its open to-dos, for the meeting's next steps, only when they are asked for; the viewer's device answers the same.
    for (const m of [b, v]) expect(await m.call("notes.meeting.team.v1", { key: meeting.key, todos: true })).toEqual({ team: true, noteId: ID, todos: [{ text: "Ben: write the post" }] });
    room.close();
  } finally { for (const p of pages.splice(0)) p.leave(); vi.doUnmock("@mini/sdk"); await t.end(); }
}, 120_000);
