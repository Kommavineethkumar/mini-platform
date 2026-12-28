// "Handed to others" in My tasks: open tasks the reader gave to somebody else, with who has each, whether they answered and the
// way back (HandedBack.tsx). Closed until it is pressed, remembered on this device, and not there at all while it is empty.
//
// Portal has no list by who assigned a task, so this reads the organisation's tasks and keeps the reader's. That is a bigger read
// than My tasks itself: it is made when the panel opens, when it is refreshed or shown again, and at most twice a minute as tasks
// change, never on My tasks' own timer.
//
// First come the tasks somebody finished lately whose "Finished" note the reader has not answered (LookOver.tsx, on the task).
// Their comments are read while the list is closed too, since its heading says how many there are: ten tasks at the most.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Badge, Button, Icon, LinkButton } from "@mini/kit";
import { userAddress } from "@mini/types";
import { askerIn } from "@mini/briefs/handover";
import { lookAt } from "@mini/briefs/look-over";
import { whoAmI } from "./api";
import { assignedUserId, assigneeName, bare, dueInfo, explain } from "./core";
import type { Ctx, MyTask } from "./core";
import { HandedBack } from "./HandedBack";
import { useMayWrite, useSaid } from "./handReads";
import { useLiveSync } from "./live";
import { AssigneeMark } from "./parts";
import type { BoardApi } from "./portal";
import "./handOver.css";
import "./handMany.css";

const GAP_MS = 30_000;
const SHOWN = 5;
const OPEN_KEY = "board.handed.open";
const wasOpen = () => { try { return localStorage.getItem(OPEN_KEY) === "1"; } catch { return false; } };
const keepOpen = (open: boolean) => { try { localStorage.setItem(OPEN_KEY, open ? "1" : "0"); } catch { /* not kept on this device */ } };

/** Open tasks `me` gave to another person: the ones due first, then the newest. */
export function handedToOthers(tasks: readonly MyTask[], me: string): MyTask[] {
  const by = userAddress(me);
  if (!by) return [];
  return tasks.filter((t) => {
    const who = assignedUserId(t);
    return !t.done && t.assignedBy === by && !!who && who !== me;
  }).sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9") || b.createdAt - a.createdAt);
}

/** A finished task is asked about this long after its last change, and this many at the most. */
const LOOK_MS = 14 * 86_400_000, LOOK_MOST = 10;
/** Tasks `me` gave to another person that were finished lately, with something written on them: the newest first. */
export function finishedByOthers(tasks: readonly MyTask[], me: string, now: number): MyTask[] {
  const by = userAddress(me);
  return by ? tasks.filter((t) => { const who = assignedUserId(t); return t.done && t.assignedBy === by && !!who && who !== me && t.commentCount > 0 && now - t.updatedAt < LOOK_MS; })
    .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, LOOK_MOST) : [];
}

export function HandedOver({ api, ctx, today, asked, onOpen, onBack, onList }: {
  api: BoardApi; ctx: Ctx; today: string;
  /** Grows when the reader presses Refresh. */
  asked: number;
  onOpen: (t: MyTask) => void;
  /** A task came back to the reader. */
  onBack: () => void;
  /** Every task of the organisation, as it was just read. */
  onList?: (tasks: MyTask[]) => void;
}) {
  const [given, setTasks] = useState<MyTask[]>([]);
  const [finished, setFinished] = useState<MyTask[]>([]);
  const [meId, setMeId] = useState("");
  /** Tasks that came back while their old holder was not told: they stay until that is settled. */
  const [stuck, setStuck] = useState<MyTask[]>([]);
  const tasks = useMemo(() => [...stuck, ...given.filter((t) => !stuck.some((x) => x.id === t.id))], [given, stuck]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(wasOpen);
  const [all, setAll] = useState(false);
  const listed = useRef(onList);
  listed.current = onList;
  const read = useRef({ load: () => {}, soon: () => {} });
  useEffect(() => {
    let live = true, ticket = 0, last = 0, me = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      clearTimeout(timer);
      timer = undefined;
      last = Date.now();
      const mine = ++ticket;
      try {
        me ||= (await whoAmI(ctx.account ?? "")).id;
        const list = await api.orgTasks();
        if (!live || mine !== ticket) return;
        if (!Array.isArray(list)) throw new Error("Board received an incomplete list.");
        setMeId(me);
        listed.current?.(list);
        setTasks(handedToOthers(list, me));
        setFinished(finishedByOthers(list, me, Date.now()));
        setError(null);
      } catch (e) { if (live && mine === ticket) setError(explain(e)); }
    };
    read.current = {
      load: () => void load(),
      soon: () => { timer ??= setTimeout(() => void load(), Math.max(0, last + GAP_MS - Date.now())); },
    };
    void load();
    const onFocus = () => read.current.soon();
    window.addEventListener("focus", onFocus);
    const offShown = mini.on("visibility", (v) => { if (v) read.current.soon(); });
    return () => { live = false; clearTimeout(timer); window.removeEventListener("focus", onFocus); offShown(); };
  }, [api, ctx.account]);
  useEffect(() => { if (asked) read.current.load(); }, [asked]);
  useLiveSync({ enabled: true, scope: { account: ctx.account, orgId: bare(ctx.org) }, onChange: () => read.current.soon() });

  // "Show more" goes with what it did: the keyboard goes on to the first task it showed.
  const box = useRef<HTMLDetailsElement>(null);
  const shownMore = useRef(false);
  useLayoutEffect(() => { if (!all || !shownMore.current) return; shownMore.current = false; box.current?.querySelectorAll<HTMLElement>("[data-given] > button.mine")[SHOWN]?.focus(); }, [all]);
  const list = useMemo(() => (all || tasks.length <= SHOWN + 1 ? tasks : tasks.slice(0, SHOWN)), [tasks, all]);
  const said = useSaid(api, meId && `${ctx.account} ${meId}`, list, open, asked);
  const may = useMayWrite(ctx, list, open);
  const notes = useSaid(api, meId && `${ctx.account} ${meId}`, finished, finished.length > 0, asked);
  const unanswered = finished.filter((t) => { const said = notes.of(t.id), look = said && lookAt(t, said, true, { me: meId, asker: askerIn(t) }); return look?.is === "waiting" && look.giver.id === meId; });
  const mayAnswer = useMayWrite(ctx, unanswered, unanswered.length > 0);
  const toLook = unanswered.filter(mayAnswer);
  // A failed first read says nothing: the reader did not ask for this list, and My tasks above says when Portal is out of reach.
  if (!tasks.length && !toLook.length) return null;
  return (
    <details ref={box} class="set-disc handed" open={open} onToggle={(e) => { const now = e.currentTarget.open; if (now === open) return; setOpen(now); keepOpen(now); }}>
      <summary>Handed to others<Badge>{tasks.length + toLook.length}</Badge>{toLook.length > 0 && <span class="handed-look">{toLook.length} to look over</span>}</summary>
      {error && <p class="tb-pad muted" role="status">Could not refresh this list, so it may be out of date. {error}</p>}
      {toLook.map((t) => (
        <div key={t.id}><button type="button" class="mine" onClick={() => onOpen(t)}>
          <AssigneeMark task={t} size={18} />
          <span class="mine-main">
            <span class="mine-title" title={t.title}>{t.title}</span>
            <span class="mine-meta"><span class="ell">{assigneeName(t)} · {t.scope.project?.name ?? t.scope.workspace.name} · {t.columnName}</span></span>
          </span>
          <Icon name="right" size={12} />
        </button>
        <div class="hm-foot"><span>Finished.</span><LinkButton label={`Look it over: ${t.title}`} underline="always" onClick={() => onOpen(t)}>Look it over</LinkButton></div></div>
      ))}
      {list.map((t) => {
        const due = dueInfo(t.due, today), holder = { id: assignedUserId(t) ?? "", name: assigneeName(t) };
        return (
          <div key={t.id} data-given=""><button type="button" class="mine" onClick={() => onOpen(t)}>
            <AssigneeMark task={t} size={18} />
            <span class="mine-main">
              <span class="mine-title" title={t.title}>{t.title}</span>
              <span class="mine-meta"><span class="ell">{holder.name} · {t.scope.project?.name ?? t.scope.workspace.name} · {t.columnName}</span>{due && <><span class="mine-sep"> · </span><span class={`due ${due.tone}`}>{due.label}</span></>}</span>
            </span>
            <Icon name="right" size={12} />
          </button>
          {open && <HandedBack api={api} task={t} meId={meId} holder={holder} comments={said.of(t.id)} canWrite={may(t)} onSaid={(body) => said.add(t.id, meId, body)} onRead={(rows) => said.put(t, rows)}
            onStuck={(on) => setStuck((was) => [...was.filter((x) => x.id !== t.id), ...(on ? [t] : [])])}
            onBack={() => { setTasks((was) => was.filter((x) => x.id !== t.id)); onBack(); }} />}
          </div>
        );
      })}
      {list.length < tasks.length && <Button size="sm" kind="ghost" onClick={() => { shownMore.current = true; setAll(true); }}>Show {tasks.length - list.length} more</Button>}
    </details>
  );
}
