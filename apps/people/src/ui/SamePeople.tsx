// Same person? Two cards lean against each other on a tray like two sheets of paper. What they share is lit on both; where
// one value differs the person presses the one to keep. Merge straightens the sheets and slides them into one card with
// everything on it, and the next pair comes. The idea of the tray, the leaning sheets and the one Merge button is from
// "Document Merge Interaction" by Divyansh, seen on vibrant.design.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Icon, motionLevel } from "@mini/kit";
import { emailKey, phoneKey } from "../core/keys";
import { differs, mergeOf, pairKey } from "../core/same";
import type { Contact, Draft, SamePair, SameReason } from "../types";
import { explain } from "../client";
import { Face } from "./Photo";
import { cardsSaid, detailCount, detailsSaid, type Fact, factsOf, shownName } from "./words";

type Side = "keep" | "drop";
type Choice = Partial<Record<string, Side>>;
const WHY: Record<SameReason, string> = { email: "Same email", phone: "Same phone number", name: "Same name" };
const FIELD: Record<string, string> = { name: "Name", nickname: "Nickname", role: "Role", company: "Company", birthday: "Birthday", zone: "Time zone" };
/** Rows of a sheet before "and 2 more". */
const ROWS = 6;

const plain = (s: string) => s.trim().toLocaleLowerCase();
const factKey = (f: Fact) => `${f.kind}:${f.kind === "email" ? emailKey(f.value) : f.kind === "phone" ? phoneKey(f.value) : plain(f.value)}`;

export function SamePeople({ pairs, people, onMerge, onApart, onDone, back }: {
  pairs: SamePair[]; people: Contact[];
  onMerge: (keep: Contact, drop: Contact, result: Draft) => Promise<void>;
  onApart: (a: Contact, b: Contact) => Promise<void>;
  /** Everything was looked at. `last` is the card made of the last pair, to open. */
  onDone: (last?: string) => void;
  back?: ComponentChildren;
}) {
  const byId = useMemo(() => new Map(people.map((c) => [c.id, c])), [people]);
  const live = pairs.filter((p) => byId.has(p.a) && byId.has(p.b));
  const [at, setAt] = useState<string | null>(null);
  const [passed, setPassed] = useState<string[]>([]);
  /** The pair that has just been merged stays on the tray, as one card, until the next one comes. */
  const [joined, setJoined] = useState<{ keep: Contact; drop: Contact; pair: SamePair; result: Draft; choice: Choice; stage: "join" | "one" } | null>(null);
  const [choice, setChoice] = useState<Choice>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => { window.clearTimeout(t); }), []);

  const key = (p: SamePair) => pairKey(p.a, p.b);
  const fresh = live.filter((p) => !passed.includes(key(p)));
  const pair = joined?.pair ?? live.find((p) => key(p) === at) ?? fresh[0] ?? live[0];
  const pk = pair ? key(pair) : "";
  // The fuller card is the one that is kept, so the fewest choices are needed; the older one when they hold as much.
  const [keep, drop] = useMemo<[Contact, Contact] | [undefined, undefined]>(() => {
    if (joined) return [joined.keep, joined.drop];
    const a = pair && byId.get(pair.a), b = pair && byId.get(pair.b);
    if (!a || !b) return [undefined, undefined];
    return detailCount(b) > detailCount(a) || (detailCount(b) === detailCount(a) && b.createdAt < a.createdAt) ? [b, a] : [a, b];
  }, [pk, byId, joined]);
  const splits = useMemo(() => (keep && drop ? differs(keep, drop) : []), [keep, drop]);
  const result = useMemo(() => joined?.result ?? (keep && drop ? mergeOf(keep, drop, choice) : null), [joined, keep, drop, choice]);
  useEffect(() => { setChoice({}); setError(null); }, [pk]);

  const nameOf = (p: SamePair) => [byId.get(p.a), byId.get(p.b)].map((c) => (c ? shownName(c) : "")).join(" and ");
  const place = pair ? live.findIndex((p) => key(p) === pk) + 1 : 0;
  useEffect(() => { if (pair && !joined) setSaid(`${nameOf(pair)}. ${WHY[pair.reason]}, ${pair.value}. ${live.length > 1 ? `Pair ${place} of ${live.length}.` : ""}`); }, [pk, !joined]);
  // Everything was looked at: focus has nowhere to stay but the way out.
  const end = useRef<HTMLDivElement>(null);
  const none = !pair;
  useEffect(() => { if (none && document.activeElement === document.body) end.current?.querySelector("button")?.focus(); }, [none]);

  if (!pair || !keep || !drop || !result) return (
    <div class="pp-page pp-same" ref={end}>
      <header class="pp-page-head">{back}<h1>Same person?</h1></header>
      <div class="pp-tray" data-calm=""><p class="pp-tray-done"><Icon name="check" size={16} /> No two cards look like the same person now.</p></div>
      <div class="pp-same-bar"><span class="pp-grow" /><Button kind="primary" onClick={() => onDone()}>Done</Button></div>
    </div>
  );

  const later = (ms: number, f: () => void) => { timers.current.push(window.setTimeout(f, ms)); };
  const merge = async () => {
    if (busy || joined) return;
    setBusy(true); setError(null);
    // The last pair: the one card that is left opens, so the person sees what they made and not an empty tray.
    const last = live.length === 1;
    try {
      await onMerge(keep, drop, result);
      const still = motionLevel() !== "full";
      setSaid(`Merged into one card, ${shownName(result)}, with ${detailsSaid(detailCount(result))}.`);
      setJoined({ keep, drop, pair, result, choice, stage: "join" });
      later(still ? 0 : 200, () => setJoined((j) => j && { ...j, stage: "one" }));
      later(1150, () => { if (last) { onDone(keep.id); return; } setJoined(null); setAt(null); setBusy(false); });
    } catch (e) { setError(explain(e)); setBusy(false); }
  };
  const apart = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    try { await onApart(keep, drop); setAt(null); } catch (e) { setError(explain(e)); } finally { setBusy(false); }
  };
  const next = () => {
    const rest = live.filter((p) => key(p) !== pk && !passed.includes(key(p)));
    // Round again from the first once every pair was passed.
    if (rest[0]) { setPassed([...passed, pk]); setAt(key(rest[0])); }
    else { setPassed([]); setAt(key(live[(place) % live.length] as SamePair)); }
  };

  const shared = new Set(factsOf(keep).map(factKey));
  const both = new Set(factsOf(drop).map(factKey).filter((k) => shared.has(k)));
  const sheet = (c: Contact, side: Side) => (
    <Sheet c={c} side={side} both={both} pair={pair} splits={splits} choice={joined?.choice ?? choice} locked={!!joined || busy} onChoose={(field, s) => setChoice({ ...choice, [field]: s })} />
  );
  return (
    <div class="pp-page pp-same">
      <header class="pp-page-head">{back}<h1>Same person?</h1><span class="pp-grow" />{live.length > 1 && !joined && <span class="pp-quiet num">{place} of {live.length}</span>}</header>
      <p class="pp-same-why"><b>{WHY[pair.reason]}</b>{pair.reason !== "name" && <>, <bdi>{pair.value}</bdi></>}{splits.length > 0 && !joined && <span class="pp-quiet">. Press the one to keep where they differ.</span>}</p>
      <Tray stage={joined?.stage ?? "look"} pk={pk}>
        {sheet(keep, "keep")}
        {sheet(drop, "drop")}
        {joined && <div class="pp-sheet pp-sheet-one" aria-hidden="true"><SheetTop c={result} /><SheetFacts facts={factsOf(result)} most={ROWS} /></div>}
      </Tray>
      {error && <ErrorNote error={error} />}
      <div class="pp-same-bar">
        <Face name={shownName(result)} size={28} photo={result.photo} />
        <div class="pp-same-sum"><span class="pp-same-name"><bdi>{shownName(result)}</bdi></span><span class="pp-quiet num">{joined ? `1 card, ${detailsSaid(detailCount(result))}` : `${cardsSaid(2)}, ${detailsSaid(detailCount(result))}`}</span></div>
        <Button kind="primary" onClick={() => void merge()}>{joined ? "Merged" : "Merge"}</Button>
      </div>
      <div class="pp-same-else">
        <Button kind="ghost" onClick={() => void apart()}>Two different people</Button>
        {live.length > 1 && <Button kind="ghost" onClick={() => { if (!busy) next(); }}>Next</Button>}
      </div>
      <p class="sr-only" role="status">{said}</p>
    </div>
  );
}

/** The tray keeps its height from pair to pair, so the bar under it does not jump while cards come and go. */
function Tray({ stage, pk, children }: { stage: "look" | "join" | "one"; pk: string; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  const [least, setLeast] = useState(0);
  useLayoutEffect(() => { const h = ref.current?.offsetHeight ?? 0; if (stage === "join" && h) setLeast(h); }, [stage]);
  return <div class="pp-tray" ref={ref} data-stage={stage} key="tray" style={least && stage !== "look" ? { minHeight: least } : undefined}><div class="pp-lean" key={pk}>{children}</div></div>;
}

function Sheet({ c, side, both, pair, splits, choice, locked, onChoose }: { c: Contact; side: Side; both: Set<string>; pair: SamePair; splits: { field: string; keep: string; drop: string }[]; choice: Choice; locked: boolean; onChoose: (field: string, side: Side) => void }) {
  const kept = (field: string): Side => choice[field] ?? "keep";
  const pickable = (field: string, value: string, cls: string, inside: ComponentChildren) => {
    const on = kept(field) === side;
    return (
      <button type="button" class={`pp-pick-one ${cls}`} aria-pressed={on} disabled={locked && !on} aria-label={`${on ? "Kept" : "Keep"}: ${(FIELD[field] ?? field).toLowerCase()} ${value}`} onClick={() => { if (!locked) onChoose(field, side); }}>
        {inside}<span class="pp-pick-mark" aria-hidden="true">{on && <Icon name="check" size={11} />}</span>
      </button>
    );
  };
  const split = (field: string) => splits.some((s) => s.field === field);
  const facts = factsOf(c).map((f) => ({ ...f, lit: both.has(factKey(f)), split: split(f.kind) }));
  // What matters for the question comes first: what is shared, then what differs, then the rest in its usual order.
  const rank = (f: { lit: boolean; split: boolean }) => (f.lit ? 0 : f.split ? 1 : 2);
  const sorted = facts.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i).map((x) => x.f);
  const name = shownName(c);
  return (
    <section class="pp-sheet" data-side={side} aria-label={`${side === "keep" ? "First" : "Second"} card, ${name}`}>
      <div class="pp-sheet-top">
        <Face name={name} size={36} photo={c.photo} />
        {split("name") ? pickable("name", name, "pp-sheet-name", <bdi>{name}</bdi>) : <span class="pp-sheet-name" data-lit={pair.reason === "name" ? "" : undefined}><bdi>{name}</bdi></span>}
      </div>
      <ul class="pp-sheet-facts">
        {sorted.slice(0, ROWS).map((f, i) => (
          <li key={i} data-lit={f.lit ? "" : undefined}>
            {f.split ? pickable(f.kind, f.value, "", <><span class="pp-label">{f.label}</span><bdi class="pp-value">{f.value}</bdi></>)
              : <><span class="pp-label">{f.lit ? `Same ${f.label.toLocaleLowerCase()}` : f.label}</span><bdi class="pp-value">{f.value}</bdi></>}
          </li>
        ))}
        {sorted.length > ROWS && <li class="pp-quiet">and {sorted.length - ROWS} more</li>}
      </ul>
    </section>
  );
}

const SheetTop = ({ c }: { c: Draft }) => <div class="pp-sheet-top"><Face name={shownName(c)} size={36} photo={c.photo} /><span class="pp-sheet-name"><bdi>{shownName(c)}</bdi></span></div>;
const SheetFacts = ({ facts, most }: { facts: Fact[]; most: number }) => (
  <ul class="pp-sheet-facts">
    {facts.slice(0, most).map((f, i) => <li key={i}><span class="pp-label">{f.label}</span><bdi class="pp-value">{f.value}</bdi></li>)}
    {facts.length > most && <li class="pp-quiet">and {facts.length - most} more</li>}
  </ul>
);
