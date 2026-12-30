// "Link something…": one field that finds what the person has in other apps and takes a pasted web address (findWork.ts). A press on
// a row puts it on the task at once and the dialog stays for one more. "New note" makes one named after the task and opens it beside.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Icon, ago, actionsHere } from "@mini/kit";
import { WAITS, whyNot, write } from "./write";
import { mini } from "@mini/sdk";
import { FEW, MOST, NEW_NOTE, createFinder, grouped, madeNote, newNoteInput, pageFound, recent, typedAddress } from "./findWork";
import type { Found, Place } from "./findWork";
import { faceOf, isPrivate, keyOf } from "./privateWork";
import type { AnyLink, AnyWork, AppNames } from "./privateWork";
import { ALREADY } from "./linkedWork";
import { WorkIcon, faceWords } from "./WorkLinks";

/** How long typing rests before the apps are asked. */
const REST_MS = 180;
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const client = { actions: () => actionsHere(mini), invoke: (action: string, input: unknown) => mini.invoke(action, input, { waitMs: 0 }) };

export interface LinkFindProps {
  task: { id: string; title: string };
  /** What is on the task now, shared and private. */
  links: readonly AnyLink[];
  names: AppNames; place: Place; workspace: string;
  /** Puts it on the task. Throws an Error in words. */
  onAdd: (work: AnyWork) => Promise<"added" | "already">;
  onOpenNote: (work: AnyWork) => void;
  /** Something came of it after the person closed this. */
  onLate: (text: string, failed: boolean) => void;
  onClose: () => void;
}

export function LinkFind(p: LinkFindProps) {
  const [finder] = useState(() => createFinder(client, p.place));
  const [query, setQuery] = useState("");
  // What the apps found, and for which words; what was found before stays until the first answer to the new ones.
  const [found, setFound] = useState<{ q: string; parts: Found[][]; done: boolean }>({ q: "", parts: [], done: false });
  const [known, setKnown] = useState<{ url: string; title: string }>({ url: "", title: "" });
  const [open, setOpen] = useState<string | null>(null);
  const [canMake, setCanMake] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false), live = useRef(true), made = useRef<Found | null>(null);
  const field = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  // The first row "More from …" brings takes the keyboard from it.
  const reach = useRef<string | null>(null);
  useEffect(() => () => { live.current = false; }, []);
  useEffect(() => { void finder.canMakeNote().then((yes) => { if (live.current) setCanMake(yes); }); }, [finder]);

  const typed = useMemo(() => typedAddress(query), [query]);
  const url = typed && "url" in typed ? typed.url : "", q = typed ? null : query.trim();
  useEffect(() => {
    if (q === null) return;
    let mine = true;
    const timer = setTimeout(() => {
      void finder.find(q, (parts) => { if (mine) setFound({ q, parts, done: false }); }).then((parts) => { if (mine) setFound({ q, parts, done: true }); });
    }, q ? REST_MS : 0);
    return () => { mine = false; clearTimeout(timer); };
  }, [finder, q]);
  useEffect(() => {
    if (!url) return;
    let mine = true;
    const timer = setTimeout(() => { void finder.titleOf(url).then((title) => { if (mine) setKnown({ url, title }); }); }, REST_MS);
    return () => { mine = false; clearTimeout(timer); };
  }, [finder, url]);
  useEffect(() => {
    if (!open || !reach.current) return;
    const to = [...(list.current?.querySelectorAll<HTMLElement>("[data-found]") ?? [])].find((el) => el.dataset.found === reach.current);
    reach.current = null;
    to?.focus();
  }, [open]);

  const page = url ? pageFound(url, known.url === url ? known.title : "", p.place) : null;
  const latest = useMemo(() => (found.q ? [] : recent(found.parts, Date.now())), [found]);
  const groups = useMemo(() => (found.q ? grouped(found.parts, found.q) : []), [found]);
  const count = groups.reduce((n, g) => n + g.rows.length, 0), waiting = q !== null && (found.q !== q || !found.done);
  const has = (work: AnyWork) => { const key = keyOf(p.task.id, work); return p.links.some((l) => l.key === key); };

  const run = async (id: string, go: () => Promise<void>, failed: (why: string) => string) => {
    if (running.current) return;
    running.current = true;
    setBusy(id); setError(null); setSaid("");
    try { await go(); } catch (e) { if (live.current) setError(messageOf(e)); else p.onLate(failed(messageOf(e)), true); }
    finally { running.current = false; if (live.current) setBusy(null); }
  };
  const add = (f: Found) => run(f.id, async () => {
    const title = f.work.title;
    const how = has(f.work) ? "already" : await p.onAdd(f.work);
    const text = how === "already" ? `${ALREADY}: ${title}` : `Added “${title}”`;
    if (live.current) setSaid(text); else p.onLate(text, false);
  }, (why) => `“${f.work.title}” was not added. ${why}`);
  const note = () => run("note", async () => {
    if (!made.current) {
      const output = await write(NEW_NOTE, newNoteInput(p.task.title, p.workspace), () => { if (live.current) setSaid(WAITS); }).catch((e: unknown) => { throw new Error(whyNot(e, "The note was not made.", "The note was not made. Try again.")); });
      const got = madeNote({ status: "ok", output }, newNoteInput(p.task.title, undefined).text, p.place);
      if (typeof got === "string") throw new Error(got);
      made.current = got;
    }
    const { work } = made.current;
    try { await p.onAdd(work); } catch (e) { throw new Error(`The note was made in Notes, but it is not on this task yet. ${messageOf(e)}`); }
    if (!live.current) { p.onLate(`Added “${work.title}”`, false); return; }
    p.onOpenNote(work);
    p.onClose();
  }, (why) => why);

  /** Up and Down walk the rows; Up from the first goes back to the field. */
  const walk = (e: KeyboardEvent & { currentTarget: HTMLElement }) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>(".dep-opt")], at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    const to = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : at + (e.key === "ArrowDown" ? 1 : -1);
    (to < 0 ? field.current : all[Math.min(to, all.length - 1)])?.focus();
  };
  const row = (f: Found, named: boolean, lead = "") => {
    const face = faceOf(f.work, p.names), there = has(f.work);
    const where = f.sub ?? face.site ?? (f.at === undefined ? "" : ago(f.at));
    const about = lead ? [lead, face.site].filter(Boolean).join(" · ") : named ? (f.sub || !face.site ? [face.name, where].filter(Boolean).join(" · ") : faceWords(face)) : where;
    return (
      <li key={f.id}><button type="button" class="dep-opt work-row" data-found={f.id} aria-disabled={there || undefined} title={f.work.title} onClick={() => void add(f)}>
        <WorkIcon face={face} />
        <span class="work-t"><span>{f.work.title}</span> <span class="work-meta">{busy === f.id ? "Adding…" : there ? ALREADY : about}</span></span>
        {there ? <Icon name="check" size={12} />
          : p.place.team && isPrivate(f.work) && <span class="work-mine muted" title="Nobody else on this board will see this link"><Icon name="lock" size={11} />Only you</span>}
      </button></li>
    );
  };
  const none = q !== null && !waiting && !(q ? count : latest.length);
  const status = said || (typed && "problem" in typed ? typed.problem : none ? (q ? "Nothing found. Try another word, or paste a web address." : "Nothing recent yet. Type to find something, or paste a web address.") : waiting && !(found.q ? count : latest.length) ? "Looking…" : q && !waiting ? `${count} found` : "");
  const several = groups.length > 1;
  return (
    <Dialog title="Link something" sub={p.task.title} width={480} onClose={p.onClose}
      footer={<>{canMake && <><Button icon="plus" disabled={busy !== null} title={p.place.team ? "Makes a note of your own, named after this task. Nobody else sees it." : "Makes a note named after this task"} onClick={() => void note()}>{busy === "note" ? "Making…" : "New note"}</Button>
        {p.place.team && <span class="work-mine muted"><Icon name="lock" size={11} />Only you</span>}</>}<span class="grow" /><Button onClick={p.onClose}>Close</Button></>}>
      <div class="work-add">
        <span class="tb-ctl dep-find">
          <Icon name="search" size={13} />
          <input ref={field} class="inp sm" type="search" aria-label="Find a note, a file or a page, or paste an address" placeholder="Find a note, a file or a page, or paste an address" autocomplete="off" spellcheck={false} value={query} maxLength={8192}
            onInput={(e) => { setQuery(e.currentTarget.value); setSaid(""); setError(null); setOpen(null); }}
            onKeyDown={(e) => {
              // Enter adds the page that was pasted. With words it goes into the list, as Down does: nothing is added by a press that names no row.
              if (e.isComposing || e.repeat || (e.key !== "Enter" && e.key !== "ArrowDown")) return;
              e.preventDefault();
              if (e.key === "Enter" && page) void add(page);
              else list.current?.querySelector<HTMLElement>(".dep-opt")?.focus();
            }} />
        </span>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys of the buttons inside it */}
        <div ref={list} class="work-found" aria-busy={waiting} onKeyDown={walk}>
          {typed ? page && <ul class="dep-pick" aria-label="Web address">{row(page, false, "Add this page")}</ul>
            : !found.q ? latest.length > 0 && <section><h3 class="lbl">Recent</h3><ul class="dep-pick" aria-label="Recent">{latest.map((f) => row(f, true))}</ul></section>
            : groups.map((g) => {
              const first = g.rows[0];
              if (!first) return null;
              const { name } = faceOf(first.work, p.names), whole = open === g.app, rest = g.rows[FEW];
              return (
                <section key={g.app}>
                  {several && <h3 class="lbl">{name}</h3>}
                  <ul class="dep-pick" aria-label={name}>
                    {g.rows.slice(0, whole ? MOST : FEW).map((f) => row(f, !several))}
                    {rest && !whole && <li><button type="button" class="dep-opt work-more" onClick={() => { reach.current = rest.id; setOpen(g.app); }}>More from {name}</button></li>}
                  </ul>
                </section>
              );
            })}
        </div>
        <p class="work-hint muted" role="status">{status}</p>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
