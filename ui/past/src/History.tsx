// The history of one item, for every app that keeps one (@mini/sdk/history): what changed, when and by whom on the left, how it was then
// on the right, and the way back. And "Recently deleted" of an app. developer/version-history.md has the rules.
import { mini } from "@mini/sdk";
import type { DeletedRow, Difference, HistoryAnswer, RestoreAnswer, VersionRow } from "@mini/sdk/history";
import { whoSays } from "@mini/sdk/history";
import { BusyButton, Button, Dialog, EmptyPanel, ErrorNote, Icon, IconButton, ListRow, Pill, Skeleton, ago, useKeepFocus, useListMotion } from "@mini/kit";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type AppName, clock, dayHead, daysLeft, headline, inLine, low, whoIcon } from "./historyWords";
import type { Call, Steps } from "./steps";
import "./history.css";

const why = (e: unknown): string => (e instanceof Error && e.message ? e.message : (e as { message?: string } | null)?.message || "That did not work. Try again.");
const own: Call = (a, i) => mini.call(a, i as never) as never;
type Look = NonNullable<HistoryAnswer["look"]>;
interface Common { /** The app's action namespace: "countdowns". */ ns: string; call?: Call; onClose: () => void; /** Something was brought back or undone: read the item again. The versions are a step for `useSteps`. */ onChanged?: (done: RestoreAnswer) => unknown; appName?: AppName }

/** Undo and Redo as buttons, there once there is something to take back. */
export function StepButtons({ steps }: { steps: Pick<Steps, "canUndo" | "canRedo" | "busy" | "undo" | "redo"> }) {
  if (!steps.canUndo && !steps.canRedo) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: two buttons in a toolbar, not fields of a form
    <span class="hist-steps" role="group" aria-label="Undo and redo">
      <IconButton icon="undo" label="Undo" disabled={!steps.canUndo || steps.busy} onClick={() => void steps.undo()} />
      <IconButton icon="redo" label="Redo" disabled={!steps.canRedo || steps.busy} onClick={() => void steps.redo()} />
    </span>
  );
}

function Changes({ list }: { list: Difference[] }) {
  return (
    <ul class="hist-changes">{list.map((d) => (
      <li key={d.label}>
        <span class="hist-label">{d.label}</span>
        {d.added || d.removed ? <span class="hist-many">{d.removed?.map((w) => <del key={`-${w}`}><span class="sr-only">Taken out: </span>{w}</del>)}{d.added?.map((w) => <ins key={`+${w}`}><span class="sr-only">Added: </span>{w}</ins>)}</span>
          : d.from === undefined && d.to === undefined ? <span class="muted">Changed</span>
          : <span class="hist-pair">{d.from !== undefined && <del><span class="sr-only">From </span>{d.from}</del>}{d.from !== undefined && <span class="hist-to" aria-hidden="true">→</span>}{d.to !== undefined ? <ins><span class="sr-only">To </span>{d.to}</ins> : <span class="muted">Nothing</span>}</span>}
      </li>
    ))}</ul>
  );
}

/** How it was: each field, and beside the ones that differ what stands there now. */
function AsItWas({ look, deleted }: { look: Look; deleted: boolean }) {
  const now = new Map(look.differs.map((d) => [d.label, d])), only = look.differs.filter((d) => !look.shows.some((s) => s.label === d.label));
  const today = (d: Difference): string => (d.added || d.removed ? [d.removed?.length ? `${d.removed.join("; ")} added since` : "", d.added?.length ? `${d.added.join("; ")} taken out since` : ""].filter(Boolean).join(". ") : d.from ?? "nothing");
  const line = (d: Difference | undefined) => d && !deleted && <span class="hist-now">{d.added || d.removed ? today(d) : `Now: ${today(d)}`}</span>;
  return (
    <dl class="hist-was">
      {look.shows.map((s) => <div key={s.label} data-differs={now.has(s.label) && !deleted ? "" : undefined}><dt>{s.label}</dt><dd>{s.value}{line(now.get(s.label))}</dd></div>)}
      {!deleted && only.map((d) => <div key={d.label} data-differs=""><dt>{d.label}</dt><dd><span class="muted">Nothing</span>{line(d)}</dd></div>)}
    </dl>
  );
}

export function HistoryDialog({ ns, item, title, call = own, onClose, onChanged, appName }: Common & { /** The item's key in the app's storage. */ item: string; /** Its name, until the history has it. */ title: string }) {
  const [data, setData] = useState<HistoryAnswer | null>(null), [error, setError] = useState(""), [at, setAt] = useState<string | null>(null), [open, setOpen] = useState(false);
  const [look, setLook] = useState<Look | null>(null), [lookError, setLookError] = useState(""), [wrong, setWrong] = useState("");
  const [busy, setBusy] = useState(""), [done, setDone] = useState<RestoreAnswer | null>(null), [clear, setClear] = useState(false);
  // The question takes the place of its button, and the button that of the question: the keyboard goes along, and not on to Close.
  const foot = useRef<HTMLSpanElement>(null), asked = useRef(false);
  useLayoutEffect(() => {
    if (clear) foot.current?.querySelector<HTMLElement>("[data-keep] button")?.focus(); else if (asked.current) foot.current?.querySelector<HTMLElement>("button")?.focus();
    asked.current = clear;
  }, [clear]);
  const turn = useRef(0), list = useRef<HTMLDivElement>(null), detail = useRef<HTMLElement>(null);
  const read = useCallback(async () => {
    try { const r = await call<HistoryAnswer>(`${ns}.history.v1`, { item }); setData(r); setError(""); return r; } catch (e) { setError(why(e)); return null; }
  }, [ns, item]);
  useEffect(() => { void read(); }, [read]);
  // Changed while this is open, by an assistant or another window: the list says so. What is being looked at stays.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = mini.on("storage.changed", (e) => { if ((e as { key?: string }).key?.endsWith(item)) { clearTimeout(timer); timer = setTimeout(() => void read(), 80); } });
    return () => { clearTimeout(timer); off(); };
  }, [read]);
  const versions = data?.versions ?? [], row = versions.find((v) => v.id === at) ?? versions[0], gone = data?.item ? !data.item.there : false;
  useEffect(() => {
    const mine = ++turn.current;
    setLook(null); setLookError("");
    if (!row || row.tooLarge) return;
    void call<HistoryAnswer>(`${ns}.history.v1`, { version: row.id }).then((r) => { if (mine === turn.current) setLook(r.look ?? null); }, (e) => { if (mine === turn.current) setLookError(why(e)); });
  }, [row?.id, versions[0]?.id]);

  useEffect(() => { if (detail.current) detail.current.scrollTop = 0; }, [row?.id]);
  const choose = (v: VersionRow) => { setAt(v.id); setOpen(true); setWrong(""); setClear(false); };
  async function run(what: string, input: unknown): Promise<void> {
    if (busy) return;
    setBusy(what); setWrong("");
    try {
      const r = await call<RestoreAnswer>(`${ns}.history.restore.v1`, input);
      setDone(what === "undo" ? null : r); setAt(null); setOpen(false);
      await onChanged?.(r); await read();
      list.current?.querySelector<HTMLElement>("button[aria-current]")?.focus();
    } catch (e) { setWrong(why(e)); await read(); }
    setBusy("");
  }
  async function forget(): Promise<void> {
    setBusy("clear"); setWrong("");
    try { await call(`${ns}.history.forget.v1`, { item }); setClear(false); setDone(null); setAt(null); if (gone) { onClose(); return; } await read(); } catch (e) { setWrong(why(e)); }
    setBusy("");
  }
  const keys = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const all = [...(list.current?.querySelectorAll<HTMLElement>(".hist-row") ?? [])], i = all.indexOf(document.activeElement as HTMLElement);
    const to = e.key === "Home" ? all[0] : e.key === "End" ? all.at(-1) : all[i + (e.key === "ArrowDown" ? 1 : -1)];
    if (i >= 0 && to) { e.preventDefault(); to.focus(); }
  };
  const now = Date.now(), days: { head: string; rows: VersionRow[] }[] = [];
  for (const v of versions) { const head = dayHead(v.at, now), last = days.at(-1); if (last?.head === head) last.rows.push(v); else days.push({ head, rows: [v] }); }
  const same = !gone && !!look && look.differs.length === 0, canBack = !!row && !!look && !row.now && !same;

  return (
    <Dialog title="History" sub={data?.item?.name ?? title} width={800} onClose={onClose} class="hist-dialog" first=".hist-row[aria-current]"
      footer={<>
        <span ref={foot} class="hist-foot">
        {versions.length > 0 && !clear && <Button kind="ghost" onClick={() => setClear(true)}>Clear earlier versions</Button>}
        {clear && <span class="hist-sure"><span role="alert">{gone ? "Delete it for good?" : "Nobody can bring them back then."}</span><BusyButton size="sm" kind="danger" busy={busy === "clear"} onClick={() => void forget()}>Clear for good</BusyButton><span data-keep=""><Button size="sm" onClick={() => setClear(false)}>Keep</Button></span></span>}
        </span>
        <span class="hist-gap" />
        <Button onClick={onClose}>Close</Button>
        {versions.length > 0 && <BusyButton kind="primary" icon="undo" busy={busy === "restore"} busyLabel="Bringing it back…" disabled={!canBack} onClick={() => row && look && void run("restore", { version: row.id, seen: look.seen })}>{gone ? "Bring it back" : "Bring this version back"}</BusyButton>}
      </>}>
      <div class="hist">
        {/* There before its words, or they are not read out. */}
        <div class="hist-said" role="status">{done && <div class="hist-done"><Icon name="check" size={14} /><span>{done.text}. What was there before is kept in this list.</span><Button size="sm" busy={busy === "undo"} onClick={() => void run("undo", done.undo.input)}>Undo</Button></div>}</div>
        <ErrorNote error={wrong} />
        {!data ? (error ? <EmptyPanel kind="error" title="The history could not be opened" body={error} action={{ label: "Try again", onClick: () => { setError(""); void read(); } }} />
          : <div class="hist-two" aria-busy="true"><div class="hist-wait">{[70, 55, 80, 60].map((w) => <div key={w}><Skeleton width={26} height={26} radius={13} /><span><Skeleton width={`${w}%`} height={11} /><Skeleton width="40%" height={9} /></span></div>)}</div><div class="hist-wait hist-wait-look"><Skeleton width="45%" height={18} /><Skeleton height={54} radius={10} /><Skeleton height={54} radius={10} /></div><span class="sr-only" role="status">Opening the history…</span></div>)
          : versions.length === 0 ? <EmptyPanel icon="history" title="Nothing has changed yet" body="From the next change on, you can see here what it was before, who changed it, and bring it back." />
          : <div class="hist-two" data-open={open ? "" : undefined}>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only move between the buttons inside */}
            <div ref={list} class="hist-list" onKeyDown={keys}>
              {days.map((d) => (
                <section key={d.head} aria-label={d.head}>
                  <h3 class="hist-day">{d.head}</h3>
                  {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
                  <ol role="list">{d.rows.map((v) => (
                    <li key={v.id}>
                      <button type="button" class="hist-row" aria-current={v.id === row?.id ? "true" : undefined} onClick={() => choose(v)}>
                        <span class="hist-who" data-who={v.who.kind} aria-hidden="true"><Icon name={v.how === "delete" ? "trash" : v.how === "restore" || v.how === "undo" ? "undo" : whoIcon(v.who)} size={13} /></span>
                        <span class="hist-what"><b>{headline(v, appName)}</b>{v.changes[0] && <span class="hist-line">{inLine(v.changes[0])}</span>}<span class="hist-when"><time dateTime={new Date(v.at).toISOString()}>{clock(v.at)}</time>{v.now && <Pill kind="ok">Now</Pill>}</span></span>
                      </button>
                    </li>
                  ))}</ol>
                </section>
              ))}
            </div>
            {row && <section ref={detail} class="hist-look" aria-label="The version you chose">
              <div class="hist-back"><Button size="sm" kind="ghost" icon="left" onClick={() => { setOpen(false); requestAnimationFrame(() => list.current?.querySelector<HTMLElement>("[aria-current]")?.focus()); }}>All versions</Button></div>
              <header><h3>{row.now ? "As it is now" : row.how === "delete" ? "Before it was deleted" : `As it was at ${clock(row.at)}`}</h3><p class="muted">{row.how === "before" || row.how === "outside" ? dayHead(row.at, now) : `${whoSays(row.who, appName)}, ${dayHead(row.at, now).toLowerCase() === "today" ? low(ago(row.at, now)) : dayHead(row.at, now)}`}</p></header>
              {row.changes.length > 0 && <><h4>What changed</h4><Changes list={row.changes} /></>}
              {row.tooLarge ? <p class="muted">This version was too large to keep. Mini knows that it changed, not what it was.</p>
                : lookError ? <ErrorNote error={lookError} />
                : !look ? <div class="hist-wait-look" aria-hidden="true"><Skeleton height={44} radius={10} /><Skeleton height={44} radius={10} /></div>
                : <><h4>{row.now ? "All of it" : "All of it then"}</h4><AsItWas look={look} deleted={gone} />
                  {same && !row.now && <p class="muted">It is the same now, so there is nothing to bring back.</p>}
                  {look.lacks.length > 0 && <p class="muted">{`Never kept here: ${look.lacks.join(", ")}.`}</p>}</>}
            </section>}
          </div>}
      </div>
    </Dialog>
  );
}

/** What was deleted in this app, by whom, and the way back. */
export function DeletedDialog({ ns, call = own, onClose, onChanged, appName, what, sub }: Common & { /** What the items are together: "countdowns". */ what: string; sub?: string }) {
  const [rows, setRows] = useState<DeletedRow[] | null>(null), [error, setError] = useState(""), [wrong, setWrong] = useState(""), [busy, setBusy] = useState(""), [said, setSaid] = useState("");
  const list = useRef<HTMLUListElement>(null);
  useKeepFocus(list);
  useListMotion(list, (rows ?? []).map((r) => r.item), { ready: !!rows });
  const read = async () => { try { setRows((await call<HistoryAnswer>(`${ns}.history.v1`, {})).deleted ?? []); setError(""); } catch (e) { setError(why(e)); } };
  useEffect(() => { void read(); }, [ns]);
  async function back(r: DeletedRow): Promise<void> {
    if (busy) return;
    setBusy(r.id); setWrong("");
    try { const done = await call<RestoreAnswer>(`${ns}.history.restore.v1`, { version: r.id }); setSaid(done.text); await onChanged?.(done); } catch (e) { setWrong(why(e)); }
    await read(); setBusy("");
  }
  return (
    <Dialog title="Recently deleted" sub={sub ?? "Kept for 30 days. Bring back what you still need."} width={520} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div class="hist-deleted">
        <ErrorNote error={wrong} />
        <p class="sr-only" role="status">{said}</p>
        {!rows ? (error ? <EmptyPanel kind="error" title="This could not be opened" body={error} action={{ label: "Try again", onClick: () => { setError(""); void read(); } }} /> : <div class="hist-wait-look" aria-hidden="true"><Skeleton height={48} radius={10} /><Skeleton height={48} radius={10} /></div>)
          : rows.length === 0 ? <EmptyPanel icon="trash" title="Nothing to bring back" body={`Deleted ${what} wait here for 30 days.`} />
          // biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets.
          : <ul ref={list} role="list">{rows.map((r) => (
            <li key={r.item} data-id={r.item} data-flip-key={r.item}>
              <ListRow size="lg" wrap title={r.name} sub={`${r.kind}, deleted ${low(ago(r.at))}${r.who.kind === "person" ? "" : ` by ${whoSays(r.who, appName)}`} · ${daysLeft(r.until, Date.now())}`}
                actions={<BusyButton size="sm" busy={busy === r.id} label={`Bring back ${r.name}`} onClick={() => void back(r)}>Bring back</BusyButton>} />
            </li>
          ))}</ul>}
      </div>
    </Dialog>
  );
}
