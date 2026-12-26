// Mini's own window (WRY + WebKitGTK) with a team in it, to look at what teammates share: Asha's window, and Ben and Priya on
// headless hosts that have notes open, comment, hand over and keep things on the team shelf. Started by tools/team-window.mjs.
import { discussionEntryId, discussionTitle } from "../../sdk/types/itemDiscussion";
import { team } from "./two-people";

const NOTES = "dev.mini.notes";
const MIN = 60_000;

/** The team, its notes, and what Mini itself shares about them (`core/people`, `core/items`, `core/shelf`). */
/** `as`: what the person whose window it is may do here; a member when left out. */
export type TeamWindowAs = "org-admin" | "admin" | "viewer" | "guest";
export async function teamWindow({ apps = [NOTES], empty = false, as }: { apps?: string[]; empty?: boolean; as?: TeamWindowAs } = {}) {
  const t = await team({ people: [{ name: "Asha", window: true, ...(as ? { role: as } : {}) }, "Ben", "Priya"], apps });
  const asha = t.of("Asha"), ben = t.of("Ben"), priya = t.of("Priya");
  type Person = typeof asha;
  await asha.call("PUT", "/settings", { onboarding: { done: true } });
  const ws = encodeURIComponent(asha.context.workspace);
  const core = (p: Person, room: string, tail: string) => `/collab/workspace/${encodeURIComponent(p.context.workspace)}/${room}${tail}?account=${encodeURIComponent(p.account)}&org=${encodeURIComponent(p.context.org)}&app_id=core`;
  const write = (p: Person, room: string, id: string, value: unknown) => p.call("POST", core(p, room, "/ops"), { session: `tw-${p.name}`, ops: [{ op: "set", id, value }] });
  const org = (p: Person, path: string, body: unknown) => p.call("POST", `/portal/${p.account}/orgs/${encodeURIComponent(t.org)}/${path}`, body);

  /** What each teammate has open, said again as long as this runs, the way their own window would. */
  const open = new Map<string, Record<string, unknown>>();
  const beat = () => { for (const [name, live] of open) { const p = t.of(name); void p.call("POST", core(p, "people", "/presence"), { session: `tw-${name}`, live: { v: 1, ...live } }).catch(() => {}); } };
  const beating = setInterval(beat, 8000);
  const has = (name: string, live: Record<string, unknown> | null) => { if (live) open.set(name, { since: Date.now(), ...live }); else open.delete(name); beat(); };

  /** A discussion on a note: its messages in order, and the entry teammates' lists read. */
  const discuss = async (key: string, title: string, says: [Person, string][], more: Record<string, unknown> = {}) => {
    let conversation = "", last: { seq: number; at: number } = { seq: 0, at: Date.now() };
    for (const [who, body] of says) {
      const c = await org(who, "conversations", { kind: "channel", title: discussionTitle(NOTES, key), open: true, scope: { kind: "workspace", id: t.workspace } });
      conversation = c.conversation.id;
      last = (await org(who, `conversations/${encodeURIComponent(conversation)}/messages`, { body, clientId: `tw-${key}-${last.seq}` })).message;
    }
    const by = says[says.length - 1][0];
    await write(by, "items", discussionEntryId(NOTES, key), { v: 1, app: NOTES, view: "main", key, title, conversation, count: says.length, lastSeq: last.seq, lastAt: last.at, lastBy: by.id, lastByName: by.name, ...more });
  };
  const keep = (by: Person, key: string, title: string, pos: number, note?: string) => write(by, "shelf", discussionEntryId(NOTES, key), { v: 1, app: NOTES, view: "main", key, title, by: by.id, byName: by.name, at: Date.now() - pos * 40 * MIN, pos, ...(note ? { note } : {}) });

  if (!empty) {
    const notes = await (await ben.mini(NOTES)).collab.room("notes");
    const add = (id: string, text: string, ago: number) => notes.update(id, { id, text, pinned: false, createdAt: Date.now() - ago - MIN, updatedAt: Date.now() - ago } as never);
    await add("plan", "# Spring launch plan\n\nShip the new home page on 14 January. Ben has the copy, Priya has the pictures.\n\n- [x] Agree the date\n- [ ] Final copy\n- [ ] Check it on phones", 5 * MIN);
    await add("budget", "# Budget for the quarter\n\nPrinting is over by a little. Everything else is on track.", 60 * MIN);
    await add("names", "# Names we like\n\nHarbor, Lantern, Fieldwork", 26 * 60 * MIN);
    await discuss("plan", "Spring launch plan", [
      [ben, "The copy for the first screen is ready to read."],
      [ben, "I left two versions of the headline, https://example.com/headlines has both."],
      [priya, `@{user:${asha.id}} which one do you want on the picture?`],
    ]);
    await discuss("budget", "Budget for the quarter", [[priya, `@{user:${asha.id}} over to you: the printing line needs a decision before Friday.`]], { with: { to: asha.id, toName: "Asha", by: priya.id, byName: "Priya", at: Date.now() - 30 * MIN } });
    await discuss("names", "Names we like", [[ben, "Lantern it is."]], { resolved: { by: ben.id, byName: "Ben", at: Date.now() - 20 * MIN } });
    await keep(ben, "plan", "Spring launch plan", 1, "The one to read before Monday");
    await keep(priya, "budget", "Budget for the quarter", 2);
    has("Ben", { app: NOTES, view: "main", key: "plan", title: "Spring launch plan" });
    has("Priya", { app: "dev.mini.canvas" });
  }
  const end = async () => { clearInterval(beating); await t.end(); };
  return { t, asha, ben, priya, ws, has, discuss, keep, write, end };
}

/** The same window before anybody else has come: the first hour of a team, for the person who starts it. */
export async function firstWindow({ apps = [NOTES], as = "org-admin" }: { apps?: string[]; as?: TeamWindowAs } = {}) {
  const t = await team({ people: [{ name: "Asha", window: true, role: as }], apps });
  const asha = t.of("Asha");
  await asha.call("PUT", "/settings", { onboarding: { done: true } });
  // Whoever set the Portal up is in its first workspace too, and an organisation's admin may leave them out of it.
  if (as === "org-admin") {
    const members = `/portal/${asha.account}/workspaces/${encodeURIComponent(t.workspace)}/members`;
    for (const m of (await asha.call("GET", members)).members) if (m.userId !== asha.id) await asha.call("DELETE", `${members}/${encodeURIComponent(m.userId)}?from=${encodeURIComponent(m.role)}`);
  }
  return { t, asha, end: t.end };
}
