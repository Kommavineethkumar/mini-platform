// Settings › General › Quicklinks (P5): a compact editor for `palette.quicklinks`. Each row is a name and a URL;
// `{query}` in the URL is what you type after the name in ⌘K. Saved when a row is complete and valid.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, formatShortcut } from "@mini/kit";
import { useRowMotion } from "../common/hooks";
import { LongList } from "./LongList";
import { QUICKLINKS_FILE, QUICKLINKS_FILE_MAX, STARTERS, quicklinksText, readQuicklinks } from "./quicklinksFile";
import { downloadText } from "./slowMomentLive";
import { openUrl } from "../../state/openUrl";
import { expandQuicklink, hasQuery, parseQuicklinks, QUICKLINK_URL_MAX, QUICKLINKS_KEY, safeUrl, type Quicklink } from "../../state/quicklinks";

export interface QuicklinksProps {
  value: unknown; save: (key: string, value: unknown) => Promise<void>;
  /** What is stored now: another window, or a file of settings, may have changed the list since this page read it. */
  current?: () => Promise<unknown>;
}

type Draft = { title: string; url: string; icon?: string };
/** A row as this editor holds it: its key stays with it while it is edited, so the row that is removed is the one that leaves. */
type Held = Draft & { key: string };
let made = 0;
const held = (d: Draft): Held => ({ ...d, key: `ql${++made}` });
const link = ({ title, url, icon }: Draft): Quicklink => ({ title, url, ...(icon ? { icon } : {}) });

const BARE_SITE = /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)*\.\p{L}[\p{L}\p{N}-]*(:\d+)?([/?#].*)?$/u;

/** An address typed the way people say it ("github.com") with the https:// it needs; anything else as it was typed. */
export function completeUrl(url: string): string {
  const u = url.trim();
  return BARE_SITE.test(u) ? `https://${u}` : u;
}

/** What Try it searches for. */
export const SAMPLE_WORD = "hello";
/** The address Try it opens: as it is typed now, saved or not, with the sample word where the search goes. */
export const tryUrl = (url: string): string => expandQuicklink(completeUrl(url), SAMPLE_WORD);

const notYet = (n: number) => `${n} ${n === 1 ? "is" : "are"} not finished, so not saved yet.`;

/** Problems with a draft row, or undefined when it can be saved. */
export function quicklinkError(d: Draft, all: readonly Draft[]): string | undefined {
  if (!d.title.trim() && !d.url.trim()) return undefined;
  if (!d.title.trim()) return `Give it a name to type in ${formatShortcut("Mod+K")}.`;
  if (!safeUrl(d.url)) return "Use a web address starting with https:// (or mailto:).";
  if (d.url.trim().length > QUICKLINK_URL_MAX) return "This address is too long. Use a shorter one.";
  if (all.filter((x) => x.title.trim().toLowerCase() === d.title.trim().toLowerCase()).length > 1) return "Two quicklinks share this name.";
  return undefined;
}

export function QuicklinksEditor({ value, save, current }: QuicklinksProps) {
  const [rows, setRows] = useState<Held[]>(() => parseQuicklinks(value).map(held));
  const [status, setStatus] = useState("");
  const pendingName = useRef<{ row: Held; opener: HTMLButtonElement }>();
  const nameField = useRef<HTMLInputElement>(null);
  const untouched = useRef(new WeakSet<Held>());
  // The row being worked on says what is wrong only once the person leaves it, not from the first letter.
  const [typing, setTyping] = useState<string>();
  // What is stored now, whole and by row: a row that is not finished keeps what it had, and the others save without it.
  const stored = useRef(JSON.stringify(parseQuicklinks(value)));
  const kept = useRef<Map<string, Quicklink>>();
  kept.current ??= new Map(rows.map((r) => [r.key, link(r)]));

  useLayoutEffect(() => {
    const pending = pendingName.current;
    if (!pending) return;
    pendingName.current = undefined;
    if (!rows.includes(pending.row)) return;
    const doc = pending.opener.ownerDocument;
    if (doc.hasFocus() && doc.activeElement === pending.opener && nameField.current?.isConnected) nameField.current.focus();
  }, [rows]);

  // Changed somewhere else while the page is open (settings brought back from a file, another window, the agent): the list follows, or the
  // next edit here would save the old one over it. A row that is not finished here stays.
  const given = JSON.stringify(parseQuicklinks(value));
  const lastGiven = useRef(given);
  useEffect(() => {
    if (given === lastGiven.current) return;
    lastGiven.current = given;
    if (given === stored.current) return;
    const next = parseQuicklinks(value).map((l) => { const same = JSON.stringify(l), was = rows.find((r) => JSON.stringify(link(r)) === same); return was ?? held(l); });
    const open = rows.filter((r) => !next.includes(r) && !kept.current?.has(r.key));
    stored.current = given;
    kept.current = new Map(next.map((r) => [r.key, link(r)]));
    setUndo(undefined); setStatus(""); setTyping(undefined);
    setRows([...next, ...open]);
  }, [given]);

  // What an import added can be taken out again, until something else is changed.
  const [undo, setUndo] = useState<ReadonlySet<string>>();
  /** The rows of the last change, and one save after the other. */
  const latest = useRef(rows), turn = useRef<Promise<unknown>>();
  /** What was added or taken out somewhere else since the list was read here comes into the rows, so a save does not undo it. */
  const follow = async (read: () => Promise<unknown>): Promise<void> => {
    const there = parseQuicklinks(await read()), was = parseQuicklinks(JSON.parse(stored.current));
    const text = JSON.stringify(there), has = (list: readonly Quicklink[], x: Quicklink | undefined) => list.some((y) => JSON.stringify(y) === JSON.stringify(x));
    if (text === stored.current) return;
    const links = kept.current ?? new Map<string, Quicklink>();
    // One changed here since stays, also when it was taken out there; a name that is taken here is this one's.
    const stay = latest.current.filter((d) => { const l = links.get(d.key); return !(l && has(was, l) && !has(there, l) && has([l], link(d))); });
    const more = there.filter((x) => !has(was, x) && !stay.some((d) => d.title.trim().toLowerCase() === x.title.toLowerCase())).map(held);
    kept.current = new Map([...links, ...more.map((d) => [d.key, link(d)] as const)]);
    stored.current = text;
    if (!more.length && stay.length === latest.current.length) return;
    const gone = new Set(latest.current.filter((d) => !stay.includes(d)).map((d) => d.key));
    latest.current = [...stay, ...more];
    // On the rows as they are by now: the person may be typing in the next one.
    setRows((r) => [...r.filter((d) => !gone.has(d.key)), ...more]);
  };
  /** The list these rows make. One that is not finished counts as `waiting`, with what it had before. */
  const toSave = (now: readonly Held[]) => {
    const links = new Map(kept.current);
    let waiting = 0;
    for (const d of now) {
      if (quicklinkError(d, now)) waiting++;
      else if (d.title.trim() && d.url.trim()) links.set(d.key, link(d));
      else links.delete(d.key);
    }
    const clean = parseQuicklinks(now.flatMap((d) => links.get(d.key) ?? []));
    return { clean, text: JSON.stringify(clean), links, waiting };
  };
  /** `said`: what to say once it is saved, in place of how many there are. Answers whether it is. */
  const commit = (next: Held[], inRow = false, said?: string): Promise<boolean> => {
    latest.current = next;
    let over = false;
    const job = async (): Promise<boolean> => {
      try {
        let to = toSave(latest.current);
        if (current && to.text !== stored.current) { await follow(current); to = toSave(latest.current); }
        const { clean, text, links, waiting } = to;
        if (text === stored.current) { setStatus(waiting && !inRow ? notYet(waiting) : ""); return true; }
        await save(QUICKLINKS_KEY, clean);
        stored.current = text;
        kept.current = links;
        setStatus(said ?? `Saved ${clean.length} ${clean.length === 1 ? "quicklink" : "quicklinks"}.${waiting && !inRow ? ` ${notYet(waiting)}` : ""}`);
        return true;
      } catch { setStatus("Mini could not save quicklinks."); return false; }
      finally { over = true; }
    };
    const run = turn.current ? turn.current.then(job) : job();
    // One with nothing to save is over at once, and nothing waits for it.
    if (over) return run;
    turn.current = run;
    void run.then(() => { if (turn.current === run) turn.current = undefined; });
    return run;
  };
  const edit = (i: number, patch: Partial<Draft>) => { setTyping(rows[i]?.key); setUndo(undefined); setRows((r) => r.map((d, j) => (j === i ? { ...d, ...patch } : d))); };
  /** Leaving a field, or Return in the address: the address gets its https://, and what is finished is saved. */
  const done = (row: Held, inRow = false) => {
    setTyping(inRow ? row.key : undefined);
    const next = rows.map((d) => (d.key === row.key && d.url !== completeUrl(d.url) ? { ...d, url: completeUrl(d.url) } : d));
    setRows(next);
    void commit(next, inRow);
  };
  const add = (e: MouseEvent) => {
    const row = held({ title: "", url: "" });
    const opener = e.currentTarget;
    if (e.detail === 0 && opener instanceof HTMLButtonElement && opener.ownerDocument.activeElement === opener) {
      // Auto-focus shouldn't make leaving a new, untouched row re-save the existing list.
      untouched.current.add(row);
      pendingName.current = { row, opener };
    }
    setRows((r) => [...r, row]);
  };
  const blur = (row: Held, e: { currentTarget: HTMLInputElement; relatedTarget: EventTarget | null }) => {
    if (untouched.current.has(row)) return;
    const to = e.relatedTarget;
    done(row, to instanceof HTMLInputElement && to.closest(".ql-row") === e.currentTarget.closest(".ql-row"));
  };
  // The row after a removed one takes the keyboard, on its own Remove, when the pressed one had it.
  const box = useRef<HTMLDivElement>(null);
  const nextRemove = useRef<number>();
  const remove = (i: number, e: MouseEvent) => {
    const from = e.currentTarget as HTMLElement | null;
    const row = from?.closest(".ql-row");
    if (row && from?.ownerDocument.activeElement === from) nextRemove.current = [...(box.current?.querySelectorAll(".ql-row:not([data-exit])") ?? [])].indexOf(row);
    const next = rows.filter((_, j) => j !== i);
    setUndo(undefined);
    setRows(next);
    void commit(next);
  };
  useLayoutEffect(() => {
    const i = nextRemove.current;
    nextRemove.current = undefined;
    if (i !== undefined) box.current?.querySelectorAll<HTMLElement>(".ql-row:not([data-exit]) button:not(.ql-try)")[i]?.focus();
  }, [rows]);
  const file = useRef<HTMLInputElement>(null);
  const take = async (f: File | undefined) => {
    if (!f) return;
    setUndo(undefined);
    if (f.size > QUICKLINKS_FILE_MAX) { setStatus("This is not a file of quicklinks."); return; }
    const { add: found, said } = readQuicklinks(await f.text().catch(() => ""), rows.filter((d) => d.title.trim()).map(link));
    if (!found.length) { setStatus(said); return; }
    const more = found.map(held), next = [...rows, ...more];
    setRows(next);
    if (await commit(next, false, said)) setUndo(new Set(more.map((d) => d.key)));
  };
  const takeOut = () => {
    const next = rows.filter((d) => !undo?.has(d.key));
    setUndo(undefined);
    setRows(next);
    addButton()?.focus();
    void commit(next, false, "The imported quicklinks are out again.");
  };
  const saved = rows.filter((d) => d.title.trim() && !quicklinkError(d, rows)).map(link);
  const give = () => {
    try { downloadText(QUICKLINKS_FILE, quicklinksText(saved)); setStatus(`${saved.length === 1 ? "Your quicklink is" : `Your ${saved.length} quicklinks are`} in ${QUICKLINKS_FILE}.`); }
    catch { setStatus("Mini could not save the file."); }
  };
  // Offered while the list is empty, and then for as long as the page is open, so a second one can be added too.
  const [offer, setOffer] = useState(!rows.length);
  useEffect(() => { if (!rows.length) setOffer(true); }, [rows.length]);
  const starters = offer ? STARTERS.filter((x) => !rows.some((d) => d.title.trim().toLowerCase() === x.title.toLowerCase())) : [];
  const addButton = () => box.current?.querySelector<HTMLElement>(".ql-add button");
  const start = (one: Quicklink, e: MouseEvent) => {
    const at = e.currentTarget as HTMLElement | null, on = at?.ownerDocument.activeElement === at;
    const next = [...rows, held(one)];
    // The pressed one goes from the row: the keyboard stays with what is left of it.
    if (on) ((at?.nextElementSibling ?? at?.previousElementSibling) as HTMLElement | null ?? addButton())?.focus();
    setRows(next);
    void commit(next, false, `${one.title} is added. Type its name in ${formatShortcut("Mod+K")}, then what to look for.`);
  };
  /** A row that is not finished stays in sight, whatever the list below is narrowed or folded to. */
  const unfinished = (d: Held) => typing === d.key || (!d.title.trim() && !d.url.trim()) || !!quicklinkError({ ...d, url: completeUrl(d.url) }, rows);
  useRowMotion(box, [...rows.map((d) => d.key), "~add"]);

  return (
    <div class="ql-ed" ref={box} role="group" aria-label="Quicklinks">
      <LongList rows={rows} idOf={(d) => d.key} words={(d) => `${d.title} ${d.url}`} noun={["quicklink", "quicklinks"]} busy={unfinished}>{(d) => {
        const i = rows.indexOf(d);
        const wrong = quicklinkError({ ...d, url: completeUrl(d.url) }, rows);
        const err = typing === d.key ? undefined : wrong;
        return (
          <div class="ql-row" data-flip-key={d.key}>
            <input class="inp ql-t" ref={pendingName.current?.row === d ? nameField : undefined} value={d.title} placeholder="Name" aria-label={`Quicklink ${i + 1} name`} aria-invalid={!!err && !d.title.trim()} aria-describedby={err && !d.title.trim() ? `ql-err-${i}` : undefined}
              onInput={(e) => edit(i, { title: (e.target as HTMLInputElement).value })} onBlur={(e) => blur(d, e)} />
            <input class="inp ql-u mono" value={d.url} placeholder="https://example.com/search?q={query}" aria-label={`Quicklink ${i + 1} address`} aria-invalid={!!err && !!d.title.trim()}
              aria-describedby={err ? `ql-err-${i}` : undefined} spellcheck={false}
              onInput={(e) => edit(i, { url: (e.target as HTMLInputElement).value })} onBlur={(e) => blur(d, e)} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) done(d); }} />
            <IconButton icon="trash" label={`Remove ${d.title || "quicklink"}`} onClick={(e) => remove(i, e)} />
            {err ? <div class="hint ql-err" id={`ql-err-${i}`} role="alert">{err}</div>
              : !wrong && d.url && <div class="hint ql-hint">
                <span>{hasQuery(d.url) ? `Type "${d.title || "name"} something" in ${formatShortcut("Mod+K")}.` : `Type "${d.title || "name"}" in ${formatShortcut("Mod+K")}.`}</span>
                <Button class="ql-try" size="sm" kind="ghost" label={`${hasQuery(d.url) ? `Try it with “${SAMPLE_WORD}”` : "Try it"}: ${d.title}`} onClick={() => openUrl(tryUrl(d.url))}>{hasQuery(d.url) ? `Try it with “${SAMPLE_WORD}”` : "Try it"}</Button>
              </div>}
          </div>
        );
      }}</LongList>
      <div data-flip-key="~add" class="ql-add">
        <Button size="sm" icon="plus" onClick={add}>Add quicklink</Button>
        <Button size="sm" kind="ghost" label="Import quicklinks from a file" onClick={() => file.current?.click()}>Import</Button>
        {saved.length > 0 && <Button size="sm" kind="ghost" label="Export quicklinks to a file" onClick={give}>Export</Button>}
        <input ref={file} type="file" accept=".json,application/json" hidden tabIndex={-1} aria-hidden="true" data-testid="ql-file"
          onChange={(e) => { const el = e.currentTarget; void take(el.files?.[0]); el.value = ""; }} />
        <span class="muted" style={{ fontSize: "var(--fs-sm)" }} role="status" aria-live="polite">{status}</span>
        {undo && <Button size="sm" label="Undo the import" onClick={takeOut}>Undo</Button>}
      </div>
      {starters.length > 0 && <fieldset class="ql-start" aria-label="Quicklinks to start with">
        <span class="muted">Or start with</span>
        {starters.map((x) => <Button key={x.title} size="sm" icon="plus" label={`Add ${x.title}`} onClick={(e) => start(x, e)}>{x.title}</Button>)}
      </fieldset>}
    </div>
  );
}
