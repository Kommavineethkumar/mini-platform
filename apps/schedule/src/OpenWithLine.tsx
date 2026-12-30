// "Open with Asha and Ben: 3" in an event's dialog, the last line under the fields (openWith.ts): one folded line, only when something is
// open with the people on the event. It is read when the dialog opens and when Schedule is back in view, and kept in this
// view's memory. A row opens the note at its line, or the task; "Bring up" puts it on this meeting's list in the person's notes, or,
// once they choose that under the rows, on the list everyone in the meeting sees (sharePoint.ts). It opens on their own notes each time.
//
// Undo stands beside the row and not on Mini's message: there "Undo" is the one for the last event moved or deleted (App.tsx).
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { BRING_UP, BRING_UP_UNDO, Button, Disclosure, FOR_EVERYONE, ONLY_NOTES, Segmented, bringUpInput, readBroughtUp, readShared, readTakenBack, shareInput, willSee, actionsHere, oneRead } from "@mini/kit";
import type { MeetingFacts } from "./meetingNotes";
import type { Person } from "./model";
import { SHOWN, askOpenWith, factSaid, headSaid, severalPeople, together, type OpenRow } from "./openWith";
import { actionIds } from "./useBoardTasks";
import { listChanged } from "./useMeetingNotes";
import type { SharePoint } from "./useSharePoint";

/** How long the line may take to come. What answers later only joins a line that is there and folded, so nothing jumps under a pointer. */
const WAIT_MS = 600;

export interface OpenWithProps {
  /** Changes with the meeting. */
  id: string;
  /** The others on the event, as saved. */
  people: readonly Person[];
  me: Person;
  /** A team's board, where a task has someone it is for; otherwise the person's own. */
  team: boolean;
  /** Other people see the event, so it is worth saying that they don't see this. */
  shared: boolean;
  /** The saved event, read at the press; null when it does not happen that day any more. */
  facts: () => MeetingFacts | null;
  /** Whether the schedule this was drawn for is still the one shown. */
  current: () => boolean;
  /** The event's shared list, where the person may add to it. `sees`: who else would see it, null when nobody would. */
  everyone: (SharePoint & { sees: string | null }) | null;
  /** Not drawn yet: what stands above it is still to come. */
  waits?: boolean;
}
/** Where a row stands: on the meeting's list (`undo`: put there by this press), or what a press came to. */
interface Put { listed?: true; undo?: { id: string; version?: number }; said?: string; busy?: true }

export function OpenWith({ id, people, me, team, shared, facts, current, everyone, waits = false }: OpenWithProps) {
  const [rows, setRows] = useState<OpenRow[]>([]);
  const [canBring, setCanBring] = useState(false);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [forAll, setForAll] = useState(false);
  const [put, setPut] = useState<Record<string, Put>>({});
  const live = useRef(true), asks = useRef(0), working = useRef(new Set<string>()), list = useRef<HTMLUListElement>(null);
  const now = useRef({ people, me, team, current, open, rows }); now.current = { people, me, team, current, open, rows };

  useEffect(() => {
    live.current = true;
    const ask = async () => {
      const n = ++asks.current, mine = () => live.current && n === asks.current && now.current.current();
      const here = actionIds(await Promise.resolve().then(() => actionsHere(mini)).catch(() => null));
      if (!here || !mine()) return;
      setCanBring(here.has(BRING_UP) && here.has(BRING_UP_UNDO));
      const { notes, board } = askOpenWith({ invoke: (action, input) => oneRead(mini, action, input) },
        { people: now.current.people, me: now.current.me, team: now.current.team, here, now: Date.now() });
      let had: { notes?: OpenRow[]; board?: OpenRow[] } = {}, late = false;
      const show = () => { if (mine()) setRows(together(had.board ?? [], had.notes ?? [])); };
      const settle = (part: typeof had) => {
        had = { ...had, ...part };
        if (late && now.current.rows.length > 0 && !now.current.open) show();
      };
      // Read again: the line is there already, so it waits for all of it and changes once.
      const again = now.current.rows.length > 0;
      const both = Promise.all([notes.then((r) => settle({ notes: r })), board.then((r) => settle({ board: r }))]);
      if (!again) {
        let timer = 0;
        await Promise.race([both, new Promise((done) => { timer = window.setTimeout(done, WAIT_MS); })]);
        window.clearTimeout(timer);
        late = true;
      } else await both;
      show();
    };
    void ask();
    // Back from Notes or Board: something may be done.
    let off = () => {};
    try { off = mini.on("visibility", (v) => { if (v) void ask(); }); } catch { /* not hosted: asked once */ }
    return () => { live.current = false; off(); };
  }, [id]);

  // The button that was pressed makes way for another, which then takes the keyboard.
  const pressed = useRef<string | null>(null);
  useEffect(() => {
    const row = pressed.current, now = document.activeElement;
    if (row === null || put[row]?.busy) return;
    pressed.current = null;
    if (!now || now === document.body) [...(list.current?.children ?? [])].find((li) => (li as HTMLElement).dataset.row === row)?.querySelector<HTMLElement>(".ow-put button")?.focus({ preventScroll: true });
  }, [put]);

  if (!rows.length || waits) return null;
  const names = people.map((p) => p.name.trim()), several = severalPeople(rows), end = facts()?.end ?? 0;
  const bringing = canBring && end > Date.now(), sees = bringing ? everyone?.sees ?? null : null, share = forAll && sees ? everyone : null;
  /** The two lists are apart: a row that is on one of them can still be put on the other. */
  const rowOf = (r: OpenRow) => (share ? `all:${r.id}` : r.id);
  const say = (row: string, what: Put) => { if (live.current) setPut((p) => ({ ...p, [row]: what })); };
  /** One write for a row at a time, in the workspace it was shown in. */
  const write = async (row: string, run: (o: { onPending: () => void }) => Promise<unknown>, came: (answer: unknown) => Put) => {
    if (working.current.has(row) || !current()) return;
    working.current.add(row);
    pressed.current = row;
    say(row, { ...put[row], busy: true });
    // When Mini asks the person first, the row says so and waits; after Allow the SDK sends the same call once more.
    const answer = await Promise.resolve().then(() => run({ onPending: () => say(row, { ...put[row], busy: true, said: "It waits for your approval in Mini." }) })).catch((error: unknown) => ({ status: "error", error }));
    working.current.delete(row);
    const no = (answer as { error?: { code?: unknown } } | null)?.error?.code === "request_denied";
    say(row, no ? { ...put[row], said: `${put[row]?.listed ? "It is still on the list." : "It was not added."} You did not allow it.` } : came(answer));
    listChanged();
  };
  const workspace = () => mini.context?.workspace;
  const bring = (r: OpenRow) => {
    const f = facts();
    if (!f) return;
    if (share) {
      void write(rowOf(r), async () => ({ status: "ok", output: await share.add(shareInput(f, r.bring.text, workspace())) }), (answer) => {
        const got = readShared(answer, f.title), { waits: kept } = (answer as { output: { waits?: true } }).output ?? {};
        return "failed" in got ? { said: got.failed } : { listed: true, ...(got.undo ? { undo: got.undo } : {}), ...(kept ? { said: got.said } : {}) };
      });
      return;
    }
    const at = workspace();
    void write(rowOf(r), (o) => mini.invokeOrWait(BRING_UP, bringUpInput({ ...f, others: true }, r.bring, at), o), (answer) => {
      const got = readBroughtUp(answer, f.title);
      return "failed" in got ? { said: got.failed } : (answer as { status?: unknown }).status !== "ok" ? { said: got.said } : { listed: true, ...(got.undo ? { undo: { id: got.undo } } : {}) };
    });
  };
  const undo = (r: OpenRow, line: NonNullable<Put["undo"]>) => {
    const at = workspace(), input = { ...line, ...(at !== undefined ? { expectedWorkspace: at } : {}) };
    void write(rowOf(r), async (o) => (share ? { status: "ok", output: await share.undo(input) } : await mini.invokeOrWait(BRING_UP_UNDO, input, o)), (answer) =>
      (answer as { output?: { removed?: unknown } | null }).output?.removed === true ? {} : { listed: true, said: readTakenBack(answer, !!share) });
  };
  const more = () => { setAll(true); requestAnimationFrame(() => list.current?.querySelectorAll<HTMLElement>(".ow-open")[SHOWN]?.focus()); };

  return (
    <Disclosure class="open-with" title={headSaid(rows, names)} open={open} onToggle={setOpen}>
      <ul ref={list}>
        {(all ? rows : rows.slice(0, SHOWN)).map((r) => {
          const p = put[rowOf(r)] ?? {}, fact = factSaid(r, several, names);
          return (
            <li key={r.id} data-row={rowOf(r)}>
              <button type="button" class="ow-open" title={r.open.app === "dev.mini.notes" ? "Open the note" : "Open the task"}
                onClick={() => { if (current()) mini.ui.openView({ ...r.open }); }}>
                <span class="ow-words">{r.words}</span><span class="ow-fact">{fact}</span>
              </button>
              {bringing && <span class="ow-put">
                {p.listed ? <span class="ow-listed" role="status">{share ? "On the shared list" : "On the list"}</span>
                  : <Button type="button" size="sm" kind="ghost" busy={!!p.busy} label={`Bring up, ${r.words}`} onClick={() => bring(r)}>Bring up</Button>}
                {p.listed && p.undo && <Button type="button" size="sm" kind="ghost" busy={!!p.busy} label={`Undo, ${r.words}`} onClick={() => { if (p.undo) undo(r, p.undo); }}>Undo</Button>}
              </span>}
              {p.said && <p class="ow-said" role="alert">{p.said}</p>}
            </li>
          );
        })}
      </ul>
      {!all && rows.length > SHOWN && <Button type="button" size="sm" kind="ghost" onClick={more}>Show more</Button>}
      {sees && <div class="ow-where"><span>Where it goes</span>
        <Segmented kind="choice" label="Where what you bring up goes" items={[{ value: "me", label: ONLY_NOTES }, { value: "all", label: FOR_EVERYONE }]} value={forAll ? "all" : "me"} onChange={(v) => setForAll(v === "all")} /></div>}
      {(shared || bringing) && <p class="ow-said">{share && sees ? `Bring up puts it under What to talk about, with your name. ${willSee(sees)}. Anyone who can open this schedule can too.`
        : [shared ? "Only you see this." : "", bringing ? "Bring up puts it in your own notes for this event." : ""].filter(Boolean).join(" ")}</p>}
    </Disclosure>
  );
}
