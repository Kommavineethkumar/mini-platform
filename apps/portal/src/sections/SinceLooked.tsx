// "Since you last looked" on a project: one line in its sheet that opens to what changed, and "3 new" on its card. The pictures
// it compares with are kept in this app's own storage on this device (../sinceLooked.ts says what is in one) and are never sent.
//
// A picture is taken when the person closes the project. A reload or a closed window is not that: it counts only when they had
// opened the line, or the project had been in sight for a while. Until then the older picture stays and the line comes back.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { LinkButton, Pill, agoInline } from "@mini/kit";
import { mini } from "@mini/sdk";
import * as api from "../portal";
import { useResource } from "../kitx";
import { Reveal } from "../moves";
import { useSession } from "../session";
import { HEALTH_LABEL, isHealth, type ProjectRow } from "../projects";
import { checkinsMoved, checkinsSince, closedLately, lookedKey, lookedPrefix, movedSince, newsWords, parseLooked, projectNews, sinceWords, takeLooked, toForget, type Looked, type LookedScope } from "../sinceLooked";
import { evidenceIsCurrent, ofProject } from "../projectHome";
import { snapshotLabel } from "../collab";
import type { OrgTask } from "../types";
import { bare } from "../util";
import { openBoard } from "./Projects";
import { List } from "../moves";

/** The project has been in sight this long: what is on it counts as looked at even when the window just goes away. */
export const SIGHT_MS = 20_000;
/** Things listed before the board and the tabs are the better place for the rest. */
const LIST_MAX = 10;

// ---------------------------------------------------------------- the pictures of one person in one organisation

interface Shelf { pics: Map<string, Looked>; /** Read from storage, so a missing picture is a first visit. */ ready: boolean; /** Counts writes, and says which one was the last for a project. */ n: number; wrote: Map<string, number> }
const shelves = new Map<string, Shelf>();
const subs = new Set<() => void>();
const emit = () => { for (const f of [...subs]) f(); };
const shelfOf = (s: LookedScope): Shelf => {
  const key = lookedPrefix(s);
  let shelf = shelves.get(key);
  if (!shelf) { shelf = { pics: new Map(), ready: false, n: 0, wrote: new Map() }; shelves.set(key, shelf); }
  return shelf;
};
/** Test hook: forget what this page read from storage. */
export function forgetLooked() { shelves.clear(); }

async function readAll(scope: LookedScope): Promise<Map<string, Looked>> {
  const prefix = lookedPrefix(scope), now = Date.now();
  const rows = mini.kv.getPrefix ? await mini.kv.getPrefix(prefix)
    : await Promise.all((await mini.kv.list(prefix)).map(async (key) => ({ key, value: await mini.kv.get(key) })));
  const out = new Map<string, Looked>();
  for (const { key, value } of rows) {
    const looked = parseLooked(value, now);
    if (looked) out.set(decodeURIComponent(key.slice(prefix.length)), looked);
    else void drop(key);
  }
  return out;
}
const drop = async (key: string) => { try { await mini.kv.delete(key); } catch { /* it is left out again next time */ } };

function put(scope: LookedScope, project: string, looked: Looked) {
  const shelf = shelfOf(scope);
  shelf.pics.set(project, looked);
  shelf.wrote.set(project, ++shelf.n);
  void (async () => { try { await mini.kv.set(lookedKey(scope, project), looked); } catch { /* the same line comes back next time */ } })();
  forget(scope);
  emit();
}
function forget(scope: LookedScope, visible?: ReadonlySet<string>) {
  const shelf = shelfOf(scope), ids = toForget(shelf.pics, visible);
  for (const id of ids) { shelf.pics.delete(id); shelf.wrote.set(id, ++shelf.n); void drop(lookedKey(scope, id)); }
  if (ids.length && visible) emit();
}

function useScope(): LookedScope {
  const s = useSession();
  return useMemo(() => ({ account: s.account, user: s.me.user.id, org: s.org.id }), [s.account, s.me.user.id, s.org.id]);
}

/** This person's pictures here. `fresh` reads them again although this page has them, for what another window kept. A storage that cannot be read shows nothing. */
function useShelf(scope: LookedScope, fresh: boolean): Shelf {
  const [, redraw] = useState(0);
  const shelf = shelfOf(scope);
  useEffect(() => {
    const f = () => redraw((n) => n + 1);
    subs.add(f);
    const from = shelf.n;
    if (fresh || !shelf.ready) readAll(scope).then((found) => {
      // What was written or forgotten here while this read was on its way is newer than its answer.
      for (const [id, looked] of found) if ((shelf.wrote.get(id) ?? 0) <= from) shelf.pics.set(id, looked);
      shelf.ready = true;
      emit();
    }, () => {});
    return () => { subs.delete(f); };
  }, [scope, fresh]);
  return shelf;
}

// ---------------------------------------------------------------- cards

/** How many things are new on each project, by its key; and forgets the projects this person can no longer see. */
export function useProjectNews(rows: readonly ProjectRow[], tasks: readonly OrgTask[] | undefined): ReadonlyMap<string, number> {
  const s = useSession(), scope = useScope(), shelf = useShelf(scope, true);
  const projects = rows.filter((r) => r.kind === "project");
  const seen = projects.map((r) => r.key).sort().join("\n");
  const settled = tasks !== undefined && shelf.ready;
  useEffect(() => { if (settled) forget(scope, new Set(seen.split("\n"))); }, [settled, seen, scope]);
  if (!settled || !shelf.pics.size) return new Map();
  const by = new Map<string, OrgTask[]>();
  for (const t of tasks) {
    const id = bare(t.projectId);
    if (!shelf.pics.has(id)) continue;
    const list = by.get(id);
    if (list) list.push(t); else by.set(id, [t]);
  }
  const out = new Map<string, number>();
  for (const r of projects) {
    const looked = shelf.pics.get(r.key), n = looked ? projectNews(looked, r, by.get(r.key) ?? [], s.me.user.id).total : 0;
    if (n) out.set(r.key, n);
  }
  return out;
}

/** "3 new" on a project's card. */
export const NewMark = ({ n }: { n: number | undefined }) => (n ? <span title="Since you last looked at this project"><Pill kind="progress">{n > 99 ? "99+" : n} new</Pill></span> : null);

// ---------------------------------------------------------------- the line in a project

type Own = (project: string, by: 1 | -1) => void;
const owners = new Set<Own>();
/** The person closed (1) or reopened (-1) a milestone here: that much is no news to them. */
export const milestoneByMe: Own = (project, by) => { for (const f of [...owners]) f(project, by); };

export function SinceLooked({ row, tasks, onTab }: { row: ProjectRow; tasks: OrgTask[] | undefined; onTab: (tab: "updates" | "milestones") => void }) {
  const s = useSession(), scope = useScope(), shelf = useShelf(scope, false);
  const project = bare(row.projectId), meId = s.me.user.id;
  const [open, setOpen] = useState(false);
  // What this visit compares with: the picture found when it began, whatever is kept meanwhile.
  const [base, setBase] = useState<Looked | null | undefined>(() => (shelf.ready ? shelf.pics.get(project) ?? null : undefined));
  useEffect(() => { if (shelf.ready && base === undefined) setBase(shelf.pics.get(project) ?? null); }, [shelf.ready, base]);

  const news = useMemo(() => (base && tasks ? projectNews(base, row, tasks, meId) : null), [base, row, tasks, meId]);
  // The rows carry only the latest check-in, so the others are read when there is a new one: once, as the Check-ins tab reads them.
  const moved = !!base && checkinsMoved(base, row);
  const updates = useResource(() => api.projectUpdates(project), [project, row.latestUpdate?.id], !moved, ["tasks"]);
  const checkins = useMemo(() => {
    if (!base || !moved) return [];
    return updates.data ? checkinsSince(base, updates.data, meId) : news?.checkin ? [news.checkin] : [];
  }, [base, moved, updates.data, news, meId]);
  // Read as the Home tab reads it. A portal that cannot say what was shared leaves only that out.
  const shared = useResource(() => api.orMissing(api.snapshots(bare(s.org.id), { project, limit: 100 })), [s.org.id, project], !base, ["snapshots"]);
  const also = useMemo(() => (base && tasks ? movedSince(base, tasks, ofProject(shared.data ?? [], project).filter((m) => evidenceIsCurrent(m)), meId) : { changed: [], shared: [] }), [base, tasks, shared.data, project, meId]);
  const closed = news?.closed ?? 0;
  const milestones = useResource(() => api.milestones(project), [project], !open || !closed, ["tasks"]);

  const latest = useRef({ row, tasks, base, looked: false });
  latest.current = { row, tasks, base, looked: latest.current.looked || open };
  const save = () => {
    const now = latest.current;
    if (now.base === undefined || now.tasks === undefined) return;
    put(scope, project, takeLooked(now.row, now.tasks, Date.now(), now.base));
  };
  useEffect(() => {
    const own: Own = (id, by) => {
      const had = latest.current.base;
      if (id !== project || !had || had.closed === null) return;
      const next = { ...had, closed: Math.max(0, had.closed + by) };
      setBase(next);
      put(scope, project, next);
    };
    owners.add(own);
    const timer = window.setTimeout(() => { latest.current.looked = true; }, SIGHT_MS);
    const away = () => { if (latest.current.looked) save(); };
    window.addEventListener("pagehide", away);
    return () => {
      owners.delete(own);
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", away);
      save();
    };
  }, [scope, project]);

  const words = news ? newsWords(news, checkins.length, also) : "";
  if (!base || !news || !words) return null;
  const items = [
    ...news.finished.map((t) => ({ key: t.id, title: t.title, sub: ["Finished", holder(t)].filter(Boolean).join(" · "), go: () => toTask(t) })),
    ...news.fresh.map((t) => ({ key: t.id, title: t.title, sub: [`New task${t.createdBy?.name ? ` from ${t.createdBy.name}` : ""}`, holder(t) && `With ${holder(t)}`].filter(Boolean).join(" · "), go: () => toTask(t) })),
    ...also.changed.map((t) => ({ key: t.id, title: t.title, sub: [`Changed ${agoInline(t.updatedAt ?? 0)}`, t.columnName, holder(t) && `With ${holder(t)}`].filter(Boolean).join(" · "), go: () => toTask(t) })),
    ...checkins.map((u) => ({ key: u.id, title: u.title || firstLine(u.body), sub: [`Check-in from ${u.author?.name ?? s.nameOf(u.authorId)}`, isHealth(u.health) ? HEALTH_LABEL[u.health] : ""].filter(Boolean).join(" · "), go: () => onTab("updates") })),
    ...(closed ? closedLately(milestones.data ?? [], closed).map((m) => ({ key: m.id, title: m.title, sub: "Milestone closed", go: () => onTab("milestones") })) : []),
    ...also.shared.map((m) => ({ key: m.id, title: m.title, sub: `${snapshotLabel(m.kind)} shared by ${m.authorName ?? s.nameOf(m.authorId)}`, go: () => s.go("shared", { tab: "snapshots", snapshot: m.id }) })),
  ];
  const unnamed = closed > 0 && !milestones.data;
  function toTask(t: OrgTask) { openBoard(s, { workspaceId: row.workspaceId, projectId: row.projectId, task: t.id }); }
  return (
    <div class="pt-since">
      <LinkButton icon="history" expanded={open} onClick={() => setOpen(!open)}>{`${sinceWords(base.at, Date.now())}: ${words}`}</LinkButton>
      <Reveal shows={open ? "open" : ""}>{open && <List class="portal-list" aria-label="What changed since you last looked">
        {items.slice(0, LIST_MAX).map((i) => (
          <li key={i.key} class="portal-row">
            <button type="button" class="portal-rowbtn" onClick={i.go}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span class="ell" style={{ display: "block", fontSize: "var(--fs-body)" }}>{i.title}</span>
                <span class="muted ell" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{i.sub}</span>
              </span>
            </button>
          </li>
        ))}
        {unnamed && <li class="portal-row"><LinkButton onClick={() => onTab("milestones")}>Open the milestones</LinkButton></li>}
        {items.length > LIST_MAX && <li class="portal-row muted" style={{ fontSize: "var(--fs-sm)" }}>{items.length - LIST_MAX} more. They are on the board and in the tabs below.</li>}
      </List>}</Reveal>
    </div>
  );
}

const holder = (t: OrgTask): string => t.assigneeLabel?.trim() ?? "";
/** A check-in without a title is named by the first words in it. */
const firstLine = (body: string): string => body.split("\n").map((l) => l.replace(/^[#>*\-\s]+/, "").trim()).find(Boolean) ?? "Check-in";
