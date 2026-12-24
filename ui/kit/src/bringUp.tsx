// "Bring up in a meeting…" on a thing in an app (a task on Board, a blocker in Check-ins): a small menu with the person's next
// meetings, one press puts the words on that meeting's list, and a message says so with Undo (bringUpModel.ts).
//
// Nothing is asked of Schedule before the menu is opened, and nothing is written before a meeting is pressed. No Schedule or no
// Notes here, one that is switched off, or an older one: `can` stays false and the app shows no control.
//
//   const bring = useBringUp(mini);
//   {bring.can && <MenuItem onClick={() => bring.ask({ text: task.title, from: { app, label: "Board", params: { task: task.id } } }, at)}>Bring up in a meeting…</MenuItem>}
//   {bring.menu}
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { MenuItem, MenuSep, Popover } from "./components";
import { BRING_UP, BRING_UP_UNDO, NEXT_MEETINGS, ONLY_YOU, bringUpInput, canBringUp, meetingSaid, readBroughtUp, readComing, readTakenBack, whenSaid, type BringUpThing, type ComingMeeting } from "./bringUpModel";

/** For a meeting that is open already, where the press needs no menu (Schedule's event dialog). */
export { BRING_UP, BRING_UP_UNDO, bringUpInput, canBringUp, readBroughtUp, readTakenBack, type BringUpThing } from "./bringUpModel";

/** The part of an app's `mini` this uses. The kit never imports @mini/sdk. */
export interface BringUpHost {
  cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown>;
  invoke(action: string, input: unknown): Promise<unknown>;
  on(name: "visibility", fn: (visible: boolean) => void): () => void;
  on(name: "command", fn: (command: { name: string; args?: unknown }) => void): () => void;
  readonly context: { account?: string | undefined; org?: string | undefined; workspace?: string | undefined; project?: string | undefined } | null | undefined;
  ui: { toast(text: string, action?: string): void; toastError(text: string): void; openView(o: { app: string; view: string }): void };
}
/** Where the menu opens. `up`: above that point. */
export interface BringUpAt { x: number; y: number; up?: boolean }

const WIDTH = 340, UNDO = "Undo";
/** The words around the rows, in line with them. */
const WORDS = { margin: 0, padding: "var(--sp-1) var(--sp-25)", color: "var(--muted)", fontSize: "var(--fs-sm)", lineHeight: 1.4, whiteSpace: "normal" };
const place = (m: BringUpHost): string => { const c = m.context; return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]); };
const ask = (m: BringUpHost, action: string, input: unknown): Promise<unknown> => Promise.resolve().then(() => m.invoke(action, input)).catch((error: unknown) => ({ status: "error", error }));

// Undo is pressed on the shell's message, which outlives the sheet or page the line was added from. So the newest line is
// kept here for the whole view, and heard from the first one on.
let newest: { id: string; workspace: string | undefined } | null = null;
const heard = new WeakSet<object>();
function hearUndo(m: BringUpHost): void {
  if (heard.has(m)) return;
  heard.add(m);
  m.on("command", (c) => {
    const line = newest;
    if (c?.name !== "toast.action" || (c.args as { action?: unknown } | undefined)?.action !== UNDO || !line) return;
    newest = null;
    void ask(m, BRING_UP_UNDO, { id: line.id, ...(line.workspace !== undefined ? { expectedWorkspace: line.workspace } : {}) }).then((r) => m.ui.toast(readTakenBack(r)));
  });
}

export function useBringUp(m: BringUpHost): { can: boolean; ask: (thing: BringUpThing, at: BringUpAt) => void; open: boolean; menu: ComponentChildren } {
  const [can, setCan] = useState(false);
  const [on, setOn] = useState<{ thing: BringUpThing; at: BringUpAt; from: string } | null>(null);
  // undefined while they are looked for, null when Schedule gave no answer.
  const [found, setFound] = useState<ComingMeeting[] | null>();
  const [attempt, setAttempt] = useState(0);
  const working = useRef(false), rows = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    const look = () => {
      void Promise.resolve().then(() => m.cap("actions.invoke", "list", {})).then((l) => { if (live) setCan(canBringUp(l)); }, () => { /* cannot tell: as it was */ });
    };
    look();
    let off: (() => void) | undefined;
    try { off = m.on("visibility", (visible) => { if (visible) look(); }); } catch { /* not hosted: asked once */ }
    return () => { live = false; off?.(); };
  }, [m]);

  useEffect(() => {
    if (!on) return;
    let live = true;
    setFound(undefined);
    void ask(m, NEXT_MEETINGS, {}).then((r) => { if (live) setFound(readComing((r as { output?: unknown } | null)?.output, Date.now())); });
    return () => { live = false; };
  }, [m, on, attempt]);
  // The menu opened with nothing to stop on; the first meeting takes the keyboard once it is there.
  useEffect(() => {
    if (found === undefined) return;
    const menu = rows.current?.closest(".mini-menu");
    if (menu && !menu.contains(document.activeElement)) menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [found]);

  const put = async (meeting: ComingMeeting) => {
    if (!on || working.current) return;
    const { thing, from } = on;
    setOn(null);
    if (from !== place(m)) { m.ui.toastError("You are in another workspace now, so nothing was added."); return; }
    working.current = true;
    const workspace = m.context?.workspace;
    const r = readBroughtUp(await ask(m, BRING_UP, bringUpInput(meeting, thing, workspace)), meetingSaid(meeting, Date.now()));
    working.current = false;
    if ("failed" in r) { m.ui.toastError(r.failed); return; }
    if (r.undo === undefined) { m.ui.toast(r.said); return; }
    newest = { id: r.undo, workspace };
    hearUndo(m);
    m.ui.toast(r.said, UNDO);
  };

  const now = Date.now();
  const row = (x: ComingMeeting) => <MenuItem key={x.key} icon={x.others ? "users" : "cal"} shortcut={whenSaid(x, now)} onClick={() => void put(x)}>{x.title}</MenuItem>;
  const others = found?.filter((x) => x.others) ?? [], alone = found?.filter((x) => !x.others) ?? [];
  return {
    can, open: on !== null,
    ask: (thing, at) => { setFound(undefined); setOn({ thing, at, from: place(m) }); },
    menu: on && (
      <Popover x={on.at.x} y={on.at.y} {...(on.at.up ? { up: true } : {})} width={WIDTH} label={`Bring up in a meeting. ${ONLY_YOU}`} onClose={() => setOn(null)}>
        <div ref={rows} aria-busy={found === undefined}>
          {(found === undefined || !!found?.length) && <p style={WORDS}>Bring up in</p>}
          {found === undefined && <p role="status" style={WORDS}>Looking for your next meetings…</p>}
          {found === null && <>
            <p role="status" style={WORDS}>Schedule did not answer.</p>
            <MenuItem icon="refresh" onClick={() => setAttempt((n) => n + 1)}>Try again</MenuItem>
          </>}
          {found?.length === 0 && <>
            <p role="status" style={WORDS}>You have no meetings in the next four weeks.</p>
            <MenuItem icon="cal" onClick={() => { setOn(null); m.ui.openView({ app: "dev.mini.schedule", view: "main" }); }}>Open Schedule</MenuItem>
          </>}
          {others.map(row)}
          {others.length > 0 && alone.length > 0 && <MenuSep />}
          {alone.map(row)}
          {!!found?.length && <><MenuSep /><p style={WORDS}>{ONLY_YOU}</p></>}
        </div>
      </Popover>
    ),
  };
}
