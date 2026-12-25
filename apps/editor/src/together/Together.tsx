// Edit together (Labs, `labsTogether`), what is drawn: the bar above a shared text, the question before one starts, and the way in
// from an empty Editor. All of it is drawn from desk.ts. Names from teammates went through `plain` and are only ever drawn as text.
import { useEffect, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Icon, MenuItem, Popover, PresenceStack } from "@mini/kit";
import { copyText } from "@mini/kit/src/copyText";
import type { Bar, Desk, Snap } from "./desk";
import { peopleWords } from "./model";

function useSnap(desk: Desk): Snap {
  const [snap, set] = useState(desk.snap);
  useEffect(() => { set(desk.snap); return desk.subscribe(() => set(desk.snap)); }, [desk]);
  return snap;
}

/** What the bar says, in one or two sentences. */
export const barWords = (b: Bar): string => b.lost ? `${stateWords(b)} What you typed last reached nobody: ${b.aside ? "copy your words" : "save a copy"} to keep it.` : stateWords(b);
function stateWords(b: Bar): string {
  switch (b.state) {
    case "ended": return b.mine ? `Editing ${b.name} together has stopped. Your file is as you see it.` : `${b.owner} stopped editing together. This is the text as it was.`;
    case "shut": return `You can no longer open what the team shares here. This is the text as it was.`;
    case "aside": return "The text changed a lot while you were away, and some of what you typed no longer has a place in it. Your words are kept.";
    case "back": return "You wrote something here before, and it did not reach your team. Your words are kept.";
    case "offline": return "You are offline. What you type is kept here and goes out when you are back online.";
    case "away": return `${b.owner} is away, so typing is paused. It goes on by itself when they are back.`;
    case "looking": return b.mine ? "You can only look at what the team shares now, so what you type stays here." : `You can read along in ${b.owner}'s ${b.name}, but not type.`;
    case "refused": return "What you typed could not be sent. Copy your words, or save a copy, to keep them.";
    case "long": return "This text has become too long to edit together. Take something out, or go on in a copy.";
    case "slow": return "What you typed has not gone out yet. Mini keeps trying.";
    default: { const who = peopleWords(b.people.map((p) => p.name)); return b.mine ? `Editing together. ${who}.` : `${b.owner}'s ${b.name}. ${who}.`; }
  }
}
const WARN = new Set<Bar["state"]>(["away", "aside", "back", "refused", "long", "shut"]);

function People({ desk, bar }: { desk: Desk; bar: Bar }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null), { people } = bar;
  if (!people.length) return <span class="ed-tg-icon" aria-hidden="true"><Icon name="users" size={14} /></span>;
  const words = `${peopleWords(people.map((p) => p.name))}. Go to where someone is.`;
  return <>
    <button type="button" class="ed-tg-people" aria-haspopup="menu" aria-expanded={!!at} aria-label={words} title={words}
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: Math.max(8, r.left), y: r.bottom + 6 }); }}>
      <span aria-hidden="true"><PresenceStack peers={people.slice(0, 4)} max={4} /></span>
      {people.length > 4 && <span aria-hidden="true">+{people.length - 4}</span>}
    </button>
    {at && <Popover x={at.x} y={at.y} width={220} label="Who is here" onClose={() => setAt(null)}>
      {people.map((p) => <MenuItem key={p.session} disabled={p.line === null} sub={p.line === null ? "Not in the text yet" : `Line ${p.line.toLocaleString("en-US")}`} onClick={() => { setAt(null); desk.goTo(bar.id, p.session); }}>{p.name}</MenuItem>)}
    </Popover>}
  </>;
}

/** Above the text in front while it is edited together; or, for a file Mini closed on, whether to go on. */
export function TogetherBar({ desk }: { desk: Desk }) {
  const { bar: b, offer, busy } = useSnap(desk);
  if (!b && offer?.owner) return (
    <section class="ed-tg-bar" aria-label="Edit together">
      <span class="ed-tg-icon" aria-hidden="true"><Icon name="users" size={14} /></span>
      <span class="ed-tg-words" role="status">You wrote something in {offer.owner}'s {offer.name}, and it may not have reached your team. That text is no longer shared, and your words are kept.</span>
      <span class="ed-tg-acts">
        <Button size="sm" kind="primary" onClick={() => void desk.copyWords(offer.id, copyText)}>Copy my words</Button>
        <Button size="sm" onClick={() => desk.dropWords(offer.id)}>Let them go</Button>
      </span>
    </section>
  );
  if (!b) return !offer ? null : (
    <section class="ed-tg-bar" aria-label="Edit together">
      <span class="ed-tg-icon" aria-hidden="true"><Icon name="users" size={14} /></span>
      <span class="ed-tg-words" role="status">You were editing {offer.name} with your team when it was closed. They can still read it, and can type again once you go on.</span>
      <span class="ed-tg-acts">
        <Button size="sm" kind="primary" disabled={busy} onClick={() => void desk.goOn(offer.id)}>Go on</Button>
        <Button size="sm" disabled={busy} onClick={() => desk.dropOffer(offer.id)}>Stop</Button>
      </span>
    </section>
  );
  return (
    <section class="ed-tg-bar" aria-label="Edit together" data-tone={b.lost || WARN.has(b.state) ? "warn" : undefined}>
      <People desk={desk} bar={b} />
      <span class="ed-tg-words" role="status">{barWords(b)}</span>
      <span class="ed-tg-acts">
        {(b.state === "aside" || b.state === "back" || (b.lost && b.aside)) && <Button size="sm" kind="primary" onClick={() => void desk.copyAside(b.id, copyText)}>Copy my words</Button>}
        {(!b.mine || b.state === "refused" || b.state === "long") && <Button size="sm" kind={b.lost && !b.aside ? "primary" : undefined} onClick={() => desk.saveCopy(b.id)}>Save a copy…</Button>}
        {b.mine ? <Button size="sm" title={b.ended ? undefined : "Stop for everyone. They keep the text they have now."} onClick={() => desk.stopFile(b.id)}>{b.ended ? "Close" : "Stop"}</Button>
          : <Button size="sm" kind="ghost" onClick={() => desk.leaveText(b.id)}>{b.ended ? "Close" : "Leave"}</Button>}
      </span>
    </section>
  );
}

function Others({ desk, snap }: { desk: Desk; snap: Snap }) {
  return (
    <ul class="ed-tg-list">
      {snap.others.map((l) => (
        <li key={l.id} class="ed-tg-row">
          <span class="ed-tg-who">{l.by.name} in <bdi>{l.name}</bdi></span>
          <Button size="sm" disabled={snap.busy} label={`Join ${l.by.name} in ${l.name}`} onClick={() => void desk.join(l.id)}>Join</Button>
        </li>
      ))}
    </ul>
  );
}

/** What starting sends, in plain words, before anything is sent; and what can be joined. */
export function TogetherDialog({ desk }: { desk: Desk }) {
  const snap = useSnap(desk), file = snap.dialog?.file;
  if (!snap.dialog) return null;
  const { secrets = [] } = file ?? {};
  return (
    <Dialog title={file && !snap.others.length ? `Edit ${file.name} together?` : "Edit together"} width={440} onClose={() => desk.closeDialog()}
      footer={<><Button disabled={snap.busy} onClick={() => desk.closeDialog()}>Cancel</Button>{file && <Button kind="primary" disabled={snap.busy} onClick={() => void desk.start()}>{snap.busy ? "One moment…" : snap.others.length ? `Start with ${file.name}` : "Start"}</Button>}</>}>
      <div class="ed-tg-ask">
        {snap.others.length > 0 && <Others desk={desk} snap={snap} />}
        {file && <>
          {snap.others.length > 0 && <h3 class="ed-tg-head">Start with {file.name}</h3>}
          <p data-tells>Everyone in {snap.team} can then open {file.name} and type in it with you.</p>
          <p>They get its name and all of its text as it is now, and every change until you stop. Only you save the file.</p>
          {secrets.length > 0 && <p class="ed-tg-warn" role="alert">{secrets.length === 1 ? "Line" : "Lines"} {secrets.join(", ")} may hold a password or a key. Teammates would see it.</p>}
        </>}
        {snap.error && <ErrorNote error={snap.error} />}
      </div>
    </Dialog>
  );
}

/** In an Editor with nothing open: what teammates are editing now. */
export function TogetherWelcome({ desk }: { desk: Desk }) {
  const snap = useSnap(desk);
  if (!snap.others.length) return null;
  return (
    <section class="ed-tg-welcome" aria-label="Teammates are editing">
      <h3 class="ed-tg-head">Teammates are editing</h3>
      <Others desk={desk} snap={snap} />
    </section>
  );
}
