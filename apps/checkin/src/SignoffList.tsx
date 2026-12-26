// The release checklist everyone in a shared project has: each line with who signed it in words, and your own word on it.
// See useSignoffs.ts for the room. A personal workspace keeps its own list, drawn in App.tsx.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Field, Icon, IconButton, LinkButton, MenuItem, Popover, useListMotion } from "@mini/kit";
import { useFocusNext } from "./keepFocus";
import { saidWords, signedWhen, WHY_MAX, type Line, type Said } from "./signoffs";
import type { SharedSigns } from "./useSignoffs";

const MENU_WIDTH = 240;
/** What a person is writing on a line: its new words, or why it is not ready. `seq`: the line as it was when they began. */
interface Writing { id: string; what: "words" | "reason"; text: string; seq: number; title: string }

const mineOn = (l: Line): Said | undefined => l.said.find(s => s.mine);

export function SignoffList({ signs }: { signs: SharedSigns }) {
  const { lines, removed, canWrite, place } = signs;
  const [writing, setWriting] = useState<Writing | null>(null), [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null), [undo, setUndo] = useState<{ id: string; title: string } | null>(null);
  const [showRemoved, setShowRemoved] = useState(false), [heard, setHeard] = useState("");
  const root = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null), busy = useRef(new Map<string, Promise<string | null>>()), saving = useRef(false), composing = useRef(false);
  const { focus, focusOn } = useFocusNext(root);
  useListMotion(list, lines.map(l => l.id));
  const latest = useRef(lines);
  latest.current = lines;
  const row = (id: string) => `[data-row="${id}"]`;

  // One polite line for what somebody else says while the list is open. Your own press is its own answer.
  const last = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    const before = last.current;
    last.current = signs.ready ? new Map(lines.flatMap(l => l.said.filter(s => !s.mine && s.counts).map(s => [`${s.key} ${s.say}`, s.say === "signed" ? `${s.name} signed “${l.title}”` : `${s.name} said “${l.title}” is not ready`] as const))) : null;
    const came = before && last.current ? [...last.current].filter(([k]) => !before.has(k)).at(-1) : undefined;
    if (came) setHeard(came[1]);
  }, [signs.ready, lines]);
  // Somebody removed the line that is being written on: its words are not lost without a word.
  useEffect(() => {
    if (!writing || !signs.ready || lines.some(l => l.id === writing.id)) return;
    const who = removed.find(r => r.id === writing.id);
    setWriting(null);
    setProblem(`${who && !who.mine ? who.name : "Someone"} removed “${writing.title}” while you were writing.`);
  }, [writing, lines, removed, signs.ready]);

  const act = async (id: string, go: () => Promise<string | null>): Promise<boolean> => {
    if (busy.current.has(id)) return false;
    setProblem(null); setHeard("");
    const going = go().finally(() => busy.current.delete(id));
    busy.current.set(id, going);
    const failed = await going;
    if (failed) { focus.current = null; setProblem(failed); }
    return !failed;
  };
  const begin = (l: Line, what: Writing["what"]) => {
    setMenu(null); setProblem(null);
    composing.current = false;
    focusOn(`${row(l.id)} input`, true);
    setWriting({ id: l.id, what, text: what === "words" ? l.title : "", seq: l.seq, title: l.title });
  };
  const stop = (id: string) => { focusOn(`${row(id)} .sign-more button`, true); setWriting(null); };
  const save = async (l: Line) => {
    if (!writing || saving.current || composing.current || (writing.what === "words" && !writing.text.trim())) return;
    const { what, text, seq } = writing;
    if (what === "words" && text.trim() === l.title) { stop(l.id); return; }
    // What was pressed on this line just before is still on its way: written words wait for it, they are never dropped.
    saving.current = true;
    await busy.current.get(l.id)?.catch(() => {});
    const saved = await act(l.id, () => what === "words" ? signs.rename({ id: l.id, seq }, text) : signs.say(l, "not_ready", text)).finally(() => { saving.current = false; });
    if (saved) stop(l.id);
    // Read again before trying once more: from here on it is the line as it now reads.
    else setWriting(w => w && { ...w, seq: latest.current.find(x => x.id === l.id)?.seq ?? w.seq });
  };
  const remove = async (l: Line) => {
    // It shows, and takes the focus, once the line is off the list.
    setMenu(null); setUndo({ id: l.id, title: l.title });
    focusOn(".sign-undo button", true);
    if (!await act(l.id, () => signs.remove(l))) setUndo(null);
  };
  const putBack = async (id: string) => {
    if (undo?.id === id) setUndo(null);
    focusOn(`${row(id)} button`, true);
    await act(id, () => signs.putBack(id));
  };

  const now = Date.now(), chosen = lines.find(l => l.id === menu?.id), chosenMine = chosen && mineOn(chosen);
  const earlier = removed.filter(r => r.id !== undo?.id);
  const lineRow = (l: Line) => {
    const mine = mineOn(l), said = mine?.counts === true, w = writing?.id === l.id && canWrite ? writing : null, over = w?.what === "reason" ? w.text.trim().length - WHY_MAX : 0;
    return <li key={l.id} class="signoff sign-line" data-row={l.id} data-flip-key={l.id}>
      <div class="sign-words">
        <span class="sign-title" dir="auto">{l.title}</span>
        {l.said.map(s => <span key={s.key} class="sign-said" data-say={s.counts ? s.say : undefined}>
          {s.counts && <Icon name={s.say === "signed" ? "check" : "flag"} size={14} />}
          <span dir="auto">{saidWords(s)}, <time dateTime={new Date(s.at).toISOString()} title={new Date(s.at).toLocaleString()}>{signedWhen(s.at, now)}</time>{s.waiting && signs.offline ? ". Not sent yet" : ""}</span>
        </span>)}
        {!l.said.some(s => s.counts) && <span class="muted sign-open">{l.said.length ? "The words have changed since, so it needs a new sign-off" : "Waiting for a sign-off"}{l.waiting && signs.offline ? ". Not sent yet" : ""}</span>}
      </div>
      {canWrite && !w && <div class="sign-acts">
        <Button size="sm" label={said ? `Take back your word on “${l.title}”` : `Sign off “${l.title}”`} onClick={() => void act(l.id, () => said ? signs.takeBack(l) : signs.say(l, "signed"))}>{said ? "Take back" : "Sign off"}</Button>
        <span class="sign-more"><IconButton icon="more" label={`More for “${l.title}”`} haspopup="menu" expanded={menu?.id === l.id} onClick={e => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setMenu(menu ? null : { id: l.id, x: r.right - MENU_WIDTH, y: r.bottom + 4 });
        }} /></span>
      </div>}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: watches Escape from the field and buttons inside, which stay the keyboard path */}
      {w && <div class="sign-write" onKeyDown={e => { if (e.key !== "Escape" || e.isComposing) return; e.preventDefault(); e.stopPropagation(); stop(l.id); }}>
        <Field ariaLabel={w.what === "words" ? "New words for this line" : `Why “${l.title}” is not ready`} placeholder={w.what === "words" ? undefined : "Why, in one line (optional)"} value={w.text} invalid={over > 0}
          onInput={text => setWriting(x => x && { ...x, text })} onEnter={() => void save(l)} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
          hint={w.what === "reason" ? over > 0 ? `Shorten it by ${over} ${over === 1 ? "character" : "characters"}.` : `Everyone in ${place} sees it with your name, and the release is not ready until you take it back.`
            : l.said.some(s => s.counts) ? "What people signed was for the old words, so it stops counting. The list says so." : `Everyone in ${place} sees the new words.`} />
        <div class="sign-acts"><Button size="sm" disabled={over > 0 || (w.what === "words" && !w.text.trim())} onClick={() => void save(l)}>{w.what === "words" ? "Save" : "Say it is not ready"}</Button>
          <Button size="sm" kind="ghost" onClick={() => stop(l.id)}>Cancel</Button></div>
      </div>}
    </li>;
  };

  return <div class="signs" ref={root}>
    {signs.ready && !lines.length && <p class="muted">{canWrite ? `Nothing to sign yet. Add what has to be checked before this release. Everyone in ${place} sees it and can sign.` : "Nothing to sign yet."}</p>}
    {lines.length > 0 && <ul class="signs-list" ref={list} aria-label="Checklist">{lines.map(lineRow)}</ul>}
    {menu && chosen && canWrite && <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label={`More for “${chosen.title}”`} onClose={() => setMenu(null)}>
      {!(chosenMine?.counts && chosenMine.say === "not_ready") && <MenuItem icon="flag" onClick={() => begin(chosen, "reason")}>Say it is not ready</MenuItem>}
      {chosenMine && !chosenMine.counts && <MenuItem icon="undo" onClick={() => { setMenu(null); focusOn(`${row(chosen.id)} button`, true); void act(chosen.id, () => signs.takeBack(chosen)); }}>Take back what you said before</MenuItem>}
      <MenuItem icon="edit" onClick={() => begin(chosen, "words")}>Change the words</MenuItem>
      <MenuItem icon="trash" danger onClick={() => void remove(chosen)}>Remove for everyone</MenuItem>
    </Popover>}
    {undo && canWrite && removed.some(r => r.id === undo.id) && <p class="sign-undo muted" role="status">Removed “{undo.title}” for everyone. <LinkButton onClick={() => void putBack(undo.id)}>Undo</LinkButton></p>}
    <ErrorNote error={problem ?? signs.lost} />
    {signs.ready && signs.offline && <p class="muted" role="status">You are offline. This is the checklist as it was last read here.{canWrite ? " What you change goes out when you are back online." : ""}</p>}
    {signs.ready && !canWrite && <p class="muted">Your access to this {place === "this workspace" ? "workspace" : "project"} is view only, so you can read the checklist but not sign it. <LinkButton onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</LinkButton></p>}
    {earlier.length > 0 && <LinkButton class="signs-fold" tone="muted" icon={showRemoved ? "down" : "right"} expanded={showRemoved} onClick={() => setShowRemoved(v => !v)}>{`${earlier.length} removed this week`}</LinkButton>}
    {earlier.length > 0 && showRemoved && <ul class="signs-removed" aria-label="Removed this week">{earlier.map(r => <li key={r.id} class="sign-gone muted">
      <span dir="auto">“{r.title}”, removed by {r.mine ? "you" : r.name}, {signedWhen(r.at, now)}</span>
      {canWrite && <LinkButton label={`Put back “${r.title}”`} onClick={() => void putBack(r.id)}>Put back</LinkButton>}
    </li>)}</ul>}
    <span class="sr-only" role="status">{heard}</span>
  </div>;
}

/** What this person kept on this computer before the list was shared. Nobody sees it unless they share it, and nothing goes by it. */
export function OwnChecklist({ titles, ticked, folded, signs, onShare, onKeep, onOpen }: {
  titles: string[]; ticked: boolean; folded: boolean; signs: SharedSigns; onShare(): void; onKeep(): void; onOpen(): void;
}) {
  if (!titles.length) return null;
  if (folded) return <LinkButton class="signs-fold" tone="muted" onClick={onOpen}>Your own checklist</LinkButton>;
  const group = signs.place === "this workspace" ? "workspace" : "project", more = titles.length - 3;
  const quoted = titles.slice(0, 3).map(t => `“${t}”`), words = more > 0 ? `${quoted.join(", ")} and ${more} more` : quoted.length < 2 ? quoted.join("") : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
  return <section class="signs-own" aria-label="Your own checklist">
    <p dir="auto">You have a checklist kept only on this computer: {words}. Nobody else sees it, and it is not counted here.</p>
    {signs.canWrite && <p class="muted">Sharing adds {titles.length === 1 ? "its line" : `its ${titles.length} lines`} to the list everyone in {signs.place} sees.{ticked ? " What you ticked is not passed on: sign those lines yourself, so the others see it from you." : ""}</p>}
    <div class="actions">
      {signs.canWrite && <Button size="sm" disabled={!signs.known} onClick={onShare}>{`Share it with the ${group}`}</Button>}
      <Button size="sm" kind="ghost" onClick={onKeep}>Keep it to myself</Button>
    </div>
  </section>;
}
