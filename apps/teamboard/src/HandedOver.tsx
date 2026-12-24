// "Handed to others" in My tasks: open tasks the reader gave to somebody else, with who has each. Closed until it is pressed,
// remembered on this device, and not there at all while it is empty.
//
// Portal has no list by who assigned a task, so this reads the organisation's tasks and keeps the reader's. That is a bigger read
// than My tasks itself: it is made when the panel opens, when it is refreshed or shown again, and at most twice a minute as tasks
// change, never on My tasks' own timer.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Badge, Button, Icon } from "@mini/kit";
import { userAddress } from "@mini/types";
import { whoAmI } from "./api";
import { assignedUserId, assigneeName, bare, dueInfo, explain } from "./core";
import type { Ctx, MyTask } from "./core";
import { useLiveSync } from "./live";
import { AssigneeMark } from "./parts";
import type { BoardApi } from "./portal";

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

export function HandedOver({ api, ctx, today, asked, onOpen }: {
  api: Pick<BoardApi, "orgTasks">; ctx: Ctx; today: string;
  /** Grows when the reader presses Refresh. */
  asked: number;
  onOpen: (t: MyTask) => void;
}) {
  const [tasks, setTasks] = useState<MyTask[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(wasOpen);
  const [all, setAll] = useState(false);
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
        setTasks(handedToOthers(list, me));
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
  useLayoutEffect(() => { if (!all || !shownMore.current) return; shownMore.current = false; box.current?.querySelectorAll<HTMLElement>("button.mine")[SHOWN]?.focus(); }, [all]);
  const list = useMemo(() => (all || tasks.length <= SHOWN + 1 ? tasks : tasks.slice(0, SHOWN)), [tasks, all]);
  // A failed first read says nothing: the reader did not ask for this list, and My tasks above says when Portal is out of reach.
  if (!tasks.length) return null;
  return (
    <details ref={box} class="set-disc handed" open={open} onToggle={(e) => { const now = e.currentTarget.open; if (now === open) return; setOpen(now); keepOpen(now); }}>
      <summary>Handed to others<Badge>{tasks.length}</Badge></summary>
      {error && <p class="tb-pad muted" role="status">Could not refresh this list, so it may be out of date. {error}</p>}
      {list.map((t) => {
        const due = dueInfo(t.due, today);
        return (
          <button key={t.id} type="button" class="mine" onClick={() => onOpen(t)}>
            <AssigneeMark task={t} size={18} />
            <span class="mine-main">
              <span class="mine-title" title={t.title}>{t.title}</span>
              <span class="mine-meta"><span class="ell">{assigneeName(t)} has it · {t.scope.project?.name ?? t.scope.workspace.name} · {t.columnName}</span>{due && <><span class="mine-sep"> · </span><span class={`due ${due.tone}`}>{due.label}</span></>}</span>
            </span>
            <Icon name="right" size={12} />
          </button>
        );
      })}
      {list.length < tasks.length && <Button size="sm" kind="ghost" onClick={() => { shownMore.current = true; setAll(true); }}>Show {tasks.length - list.length} more</Button>}
    </details>
  );
}
