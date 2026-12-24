// Under the Blockers box: ask a teammate about what is being written, and what came of the asks from the last check-in. Nobody is
// asked before the check-in is posted. See askHelp.ts.
import { useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, LinkButton } from "@mini/kit";
import { askingFor, notAsked, outcome, quoted, typedBlockers, withAsking, type Asking } from "./askHelp";
import { useFocusNext } from "./keepFocus";
import { helpWords, shortText, wayKey, type OpenBlocker } from "./openBlockers";
import { PeoplePick } from "./PeoplePick";
import { listNames, type Person } from "./round";
import type { Way } from "./useOpenBlockers";

const FOLD = 3;

/** `writing`: there are words in the form. `onAgain`: puts a blocker of the last check-in in the box again. */
export function AskFor({ text, asking, way, writing, onChoose, onAgain }: { text: string; asking: readonly Asking[] | undefined; way: Way; writing: boolean; onChoose(change: (now: readonly Asking[] | undefined) => Asking[]): void; onAgain(b: OpenBlocker): void }) {
  const [open, setOpen] = useState(false), [about, setAbout] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null), { focusOn } = useFocusNext(root);
  if (!way.ready || !way.canWrite) return null;
  const typed = typedBlockers(text), has = new Set(typed.map(b => b.words));
  const chosen = typed.map(b => ({ b, to: askingFor(asking, b.words) })).filter(x => x.to.length);
  // Asks of the last check-in go on when this one lists the blocker too, and are over when it does not.
  const before = !writing ? [] : way.open.filter(b => b.mine && way.asked(b).length), shown = before.slice(0, FOLD);
  if (!typed.length && !shown.length) return null;

  const picked = typed.find(b => b.words === about) ?? (typed.length === 1 ? typed[0] : undefined), on = open && typed.length > 0;
  const now = picked && way.open.find(b => b.key === wayKey(way.me, picked.words)), to = picked ? askingFor(asking, picked.words) : [];
  const left = way.people && picked ? notAsked(way.people, now ? way.asked(now) : [], now?.helpers ?? []) : undefined;
  const show = (words: string | null) => { setAbout(words); setOpen(true); focusOn(".mini-chips button, .pick input", true); };
  const close = () => { setOpen(false); setAbout(null); focusOn(".ask-open", true); };
  const toggle = (p: Person) => { if (picked) onChoose(list => { const had = askingFor(list, picked.words); return withAsking(list, picked.words, had.some(x => x.id === p.id) ? had.filter(x => x.id !== p.id) : [...had, p]); }); };

  return <div class="ask-for lab-small" ref={root}>
    {shown.length > 0 && <ul class="way-told" aria-label="What you asked about in your last check-in">{shown.map(b => <li key={b.key} class="way-said">
      <span><span dir="auto">{quoted(b.text)}</span>: <span dir="auto">{outcome(helpWords(b.helpers), way.asked(b))}</span></span>
      {!has.has(b.words) && <LinkButton label={`Still in your way: ${quoted(b.text)}`} title="Puts it in Blockers again. Without it, nobody is asked about it any more once you post." onClick={() => onAgain(b)}>Still in your way</LinkButton>}
    </li>)}</ul>}
    {chosen.map(({ b, to: who }) => <p key={b.words} class="ask-line"><span>{`${listNames(who.map(p => p.name))} ${who.length === 1 ? "is" : "are"} asked about ${quoted(b.text)} when you post.`}</span>{!on && <LinkButton class="ask-open" label={`Change whom you ask about ${quoted(b.text)}`} onClick={() => show(b.words)}>Change</LinkButton>}</p>)}
    {!on && typed.length > chosen.length && <LinkButton class={chosen.length ? undefined : "ask-open"} tone="muted" onClick={() => show(typed.find(b => !askingFor(asking, b.words).length)?.words ?? null)}>{chosen.length ? "Ask about another" : "Ask a teammate about this"}</LinkButton>}
    {/* biome-ignore lint/a11y/noStaticElementInteractions: watches Escape from the names and buttons inside, which stay the keyboard path */}
    {on && <div class="way-choose" onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); close(); } }}>
      {typed.length > 1 && <ChipGroup label="About which blocker">{typed.map(b => <Chip key={b.words} pressed={b.words === picked?.words} title={b.text} onClick={() => setAbout(b.words)}>{shortText(b.text)}</Chip>)}</ChipGroup>}
      {picked && <PeoplePick key={picked.words} label="Who may know" people={left} place={way.place} chosen={to.map(p => p.id)} none={`There is nobody else in ${way.place} to ask.`} onPick={toggle} />}
      <p class="muted ask-note">They see it first when they open Check-ins, once you post. Everyone in {way.place} sees whom you ask and what they say.</p>
      <Button size="sm" onClick={close}>Done</Button>
    </div>}
  </div>;
}
