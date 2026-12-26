// "Keep a log" on a watched page: two lines and one button. Off, "Start a log" opens a short menu: a new table, a new note, or one the
// person has; the first two are done with that press. On, it says where the rows go and how many there are, opens it, and has the rest in
// "More". A table in a workspace without a folder asks for one, and the log starts by itself once it is there. When rows cannot be
// written the line says why and that they wait. Everything it does is in watch/log/log.ts.
import { Button, Field, IconButton, MenuItem, MenuSep, Popover, SettingRow, Spinner } from "@mini/kit";
import { askForFolder, lookForFolder } from "@mini/sdk/workspaceFolder";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "../mini";
import type { Watch } from "../watch/core/types";
import { heldWords, logName, logWords, type LogWhen, placeName, zoneNow } from "../watch/log/core";
import { keepLog, type LogChoice, type LogCtx, logOf, type LogView, NO_FOLDER, notesToChoose, setWhen, stopLog, tablesToChoose } from "../watch/log/log";
import "./WatchLog.css";

const live: LogCtx = { cap: (capability, op, args) => mini.cap(capability, op, args), invoke: (action, input) => mini.call(action, input) };
type Step = "menu" | "tables" | "notes";
const say = (e: unknown): string => (e instanceof Error && e.message ? e.message : "The log could not be started. Try again.");

export function WatchLog({ watch, first, ctx = live }: { watch: Watch; /** No line above it: it is the first row of its card. */ first?: boolean; ctx?: LogCtx }) {
  const [now, setNow] = useState<LogView | null | undefined>(undefined);
  const [menu, setMenu] = useState<{ x: number; y: number; step: Step } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** What was to start, held back by a workspace without a folder. `asked`: the person went to set one up. */
  const [folder, setFolder] = useState<{ choice: LogChoice; asked: boolean } | null>(null);
  const opener = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const load = useCallback(async () => { const v = await logOf(ctx, watch.id).catch(() => null); if (alive.current) setNow(v); }, [ctx, watch.id]);
  // The watcher writes rows while this is on screen: `lastAt` moves with every check.
  useEffect(() => { void load(); }, [load, watch.lastAt]);

  const open = (step: Step) => { const r = opener.current?.getBoundingClientRect(); if (r) setMenu({ x: r.left, y: r.bottom + 4, step }); };
  const close = () => { setMenu(null); opener.current?.querySelector("button")?.focus({ preventScroll: true }); };
  const run = async (work: () => Promise<unknown>) => {
    close();
    setBusy(true); setError("");
    try { await work(); } catch (e) { if (alive.current) setError(say(e)); }
    await load();
    if (alive.current) setBusy(false);
  };
  const keep = (choice: LogChoice) => { setFolder(null); void run(() => keepLog(ctx, watch, choice).catch((e) => { if (e?.code === NO_FOLDER && alive.current) setFolder({ choice, asked: false }); throw e; })); };
  // Only after the press: looking makes the table, and so starts the log, the moment there is a folder.
  // The page as it was when they pressed.
  useEffect(() => {
    if (!folder?.asked) return;
    let looking = false, done = false;
    const off = lookForFolder(mini, () => {
      if (looking || done) return;
      looking = true;
      keepLog(ctx, watch, folder.choice).then(() => "", (e) => (e?.code === NO_FOLDER ? null : say(e))).then(async (end) => {
        looking = false;
        if (end === null || done) return;
        done = true;
        await load();
        if (alive.current) { setFolder(null); setError(end); }
      });
    });
    return () => { done = true; off(); };
  }, [folder, ctx, watch.id]);
  const when = (w: LogWhen) => void run(() => setWhen(ctx, watch.id, w));
  const goTo = () => {
    const to = now?.log.to;
    if (to) void mini.ui.openView(to.kind === "table" ? { app: "dev.mini.tables", view: "main", params: { path: to.path } } : { app: "dev.mini.notes", view: "main", params: { noteId: to.id } });
  };

  if (now === undefined) return null;
  const held = now ? heldWords(now.log, now.state) : "", again = !!now?.state.problem && !now.state.problem.wait;
  const elsewhere = now && now.log.zone !== zoneNow() ? ` Times are those of ${now.log.zone.replace(/^.*\//, "").replaceAll("_", " ")}.` : "";
  return (
    <>
      <SettingRow first={first} title={now ? "Log" : "Keep a log"}
        sub={error ? <span class="wl-held" role="alert">{error}</span> : held ? <span class="wl-held" role="status">{held}</span> : now ? `${logWords(now.log, now.state)}.${elsewhere}` : "Each change becomes a row in a table or a line in a note."}
        control={
          <div class="wl-acts" ref={opener}>
            {busy && <Spinner size={12} />}
            {folder
              ? <>
                  <Button size="sm" kind="primary" icon="folder" disabled={busy} onClick={() => { setFolder({ ...folder, asked: true }); askForFolder(mini); }}>Set up a folder</Button>
                  <IconButton icon="more" label="Another place for this log" haspopup="menu" expanded={!!menu} disabled={busy} onClick={() => open("menu")} />
                </>
              : now
              ? <>
                  {again ? <Button size="sm" disabled={busy} haspopup="menu" expanded={!!menu} onClick={() => open("menu")}>Choose a place</Button> : <Button size="sm" disabled={busy} label={`Open ${placeName(now.log.to)}`} onClick={goTo}>Open</Button>}
                  <IconButton icon="more" label="More for this log" haspopup="menu" expanded={!!menu} disabled={busy} onClick={() => open("menu")} />
                </>
              : <Button size="sm" disabled={busy} haspopup="menu" expanded={!!menu} onClick={() => open("menu")}>Start a log</Button>}
          </div>
        } />
      {menu?.step === "menu" && (
        <Popover x={menu.x} y={menu.y} width={280} label={now ? "This log" : "Where the log goes"} onClose={close}>
          {now && !again && <>
            <MenuItem icon="eye" check={now.log.when === "changes"} onClick={() => when("changes")}>Only when it changes</MenuItem>
            <MenuItem icon="clock" check={now.log.when === "every"} onClick={() => when("every")}>At every check</MenuItem>
            <MenuSep />
          </>}
          <MenuItem icon="grid" onClick={() => keep({ kind: "table", new: true })} sub={now ? undefined : `${logName(watch)}.csv`}>{now ? "Go on in a new table" : "New table"}</MenuItem>
          <MenuItem icon="note" onClick={() => keep({ kind: "note", new: true })} sub={now ? undefined : logName(watch)}>{now ? "Go on in a new note" : "New note"}</MenuItem>
          <MenuItem icon="folder" onClick={() => setMenu({ ...menu, step: "tables" })}>A table you have…</MenuItem>
          <MenuItem icon="search" onClick={() => setMenu({ ...menu, step: "notes" })}>A note you have…</MenuItem>
          {now && <><MenuSep /><MenuItem icon="stop" onClick={() => void run(() => stopLog(ctx, watch))}>Stop the log</MenuItem></>}
        </Popover>
      )}
      {menu && menu.step !== "menu" && (
        <Popover role="dialog" modal x={menu.x} y={menu.y} width={300} label={menu.step === "tables" ? "Choose a table" : "Choose a note"} onClose={close}>
          <Choose what={menu.step} ctx={ctx} onPick={keep} />
        </Popover>
      )}
    </>
  );
}

interface Row { key: string; title: string; sub?: string; choice: LogChoice }
const SHOWN = 40;

/** The tables or notes a person has, to press one. `about`: what is so of any table here, and `none`: what to say when there is none. */
export function Choose({ what, ctx = live, onPick, about, none: noneHere }: { what: "tables" | "notes"; ctx?: LogCtx; onPick: (c: LogChoice) => void; about?: string; none?: string }) {
  const [words, setWords] = useState("");
  /** Null while they are on their way, "failed" when the other app did not answer, "no folder" where the workspace has none. */
  const [rows, setRows] = useState<Row[] | null | "failed" | "no folder">(null);
  const asked = what === "notes" ? words.trim() : "";
  useEffect(() => {
    let on = true;
    const look = async (): Promise<Row[] | "no folder"> => what === "tables"
      ? (await tablesToChoose(ctx))?.map((t) => ({ key: t.path, title: t.name, sub: t.folder || undefined, choice: { kind: "table", path: t.path } })) ?? "no folder"
      : (await notesToChoose(ctx, asked)).map((n) => ({ key: n.id, title: n.title, choice: { kind: "note", id: n.id, title: n.title } }));
    const t = setTimeout(() => { look().then((r) => { if (on) setRows(r); }, () => { if (on) setRows("failed"); }); }, asked ? 200 : 0);
    return () => { on = false; clearTimeout(t); };
  }, [what, asked, ctx]);
  const typed = words.trim().toLowerCase(), list = Array.isArray(rows) ? (what === "tables" && typed ? rows.filter((r) => `${r.sub ?? ""}/${r.title}`.toLowerCase().includes(typed)) : rows).slice(0, SHOWN) : [];
  const app = what === "tables" ? "Tables" : "Notes", none = noneHere ?? (what === "tables" ? "No CSV table in this workspace yet. Start a new one instead." : "No notes yet. Start a new one instead.");
  return (
    <div class="wl-choose">
      <Field ariaLabel={what === "tables" ? "Search tables" : "Search notes"} placeholder={what === "tables" ? "Search tables" : "Search notes"} icon="search" value={words} onInput={setWords} />
      <ul class="wl-list" aria-label={what === "tables" ? "Your tables" : "Your notes"}>
        {list.map((r) => <li key={r.key}><button type="button" class="wl-row" onClick={() => onPick(r.choice)}><span class="wl-name">{r.title}</span>{r.sub && <span class="wl-sub">{r.sub}</span>}</button></li>)}
      </ul>
      <p class="wl-said" role="status">{rows === null ? <Spinner size={12} /> : rows === "failed" ? `${app} did not answer. Try again.` : rows === "no folder" ? "This workspace has no folder yet. Start a new table to set one up." : list.length ? (what === "tables" ? about ?? "Your own columns stay. Time, Value and Page are added if they are missing." : "The log gets a heading of its own at the end.") : typed ? "Nothing has these words." : none}</p>
    </div>
  );
}
