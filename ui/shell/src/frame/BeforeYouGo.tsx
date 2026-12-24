// "Before you go" (docs/design/collaboration-framework.md): after somebody said that they are away, what waits on them in the place in
// front, each with a teammate to hand it to or left as it is. It stands under their own row in "Here now" (MyStatus.tsx) and takes the
// list's place while it is up. Nothing is sent until the button, which says how much goes. State is in state/beforeYouGo.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Select, TextArea } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { announce } from "../state/announce";
import { takeBack } from "../state/awayHanded";
import { handOne, readGoing, type Going, type Result } from "../state/beforeYouGo";
import { goTitle, handWords, whyWaits, type Waits } from "../state/beforeYouGoLogic";
import type { Actor } from "../state/itemDiscussionsLogic";
import { newClientId } from "../state/itemThread";
import { placeName } from "../state/teamShelf";
import { appById, toast } from "../state/store";
import { beforeGo, myStatus, statusClock, statusOf } from "../state/teamStatus";
import { isAway, statusWords } from "../state/teamStatusLogic";
import "./beforeYouGo.css";

/** Items in view before "Show more". */
const SHOWN = 5;
const NOTE_MAX = 500;

/** "Hand over to Leo (away: Back on Monday)". */
function optionFor(p: Actor, cover: string | undefined): string {
  const s = statusOf(p.id);
  return `Hand over to ${p.name}${s && isAway(s) ? ` (away: ${statusWords(s, statusClock.value)})` : p.id === cover ? " (covers for you)" : ""}`;
}

export function BeforeYouGo({ scope }: { scope: CollabScope }) {
  const box = useRef<HTMLElement>(null), live = useRef(true);
  const [going, setGoing] = useState<Going | null>(null), [unread, setUnread] = useState(false), [turn, setTurn] = useState(0);
  const [all, setAll] = useState(false), [note, setNote] = useState("");
  const [to, setTo] = useState<ReadonlyMap<string, string>>(new Map()), [came, setCame] = useState<ReadonlyMap<string, Result>>(new Map());
  const [step, setStep] = useState<{ n: number; of: number } | null>(null), [busy, setBusy] = useState(false);
  // The same item, person and note again is the same message.
  const sent = useRef(new Map<string, string>());
  const place = placeName(scope);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    setUnread(false);
    readGoing(scope).then((g) => {
      if (!live.current) return;
      if (!g.waits.length || !g.people.length) { beforeGo.value = null; return; }
      setGoing(g);
      beforeGo.value = { scope, up: true };
      announce(goTitle(g.waits.length, place), { key: "before-you-go" });
    }, () => { if (live.current) setUnread(true); });
  }, [turn]);

  const close = () => {
    const own = box.current?.closest(".people-me");
    beforeGo.value = null;
    requestAnimationFrame(() => own?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }));
  };
  if (!going) return unread ? <div class="people-go-off" role="status"><span>Your status is set. Mini could not look up what waits on you here.</span><Button size="sm" kind="ghost" onClick={() => setTurn(turn + 1)}>Try again</Button></div> : null;

  const gone = (w: Waits) => { const r = came.get(w.entry.id); return r && "gone" in r ? r.gone : null; };
  const chosen = going.waits.flatMap((w) => { const p = gone(w) ? undefined : going.people.find((x) => x.id === to.get(w.entry.id)); return p ? [{ w, p }] : []; });
  // Whoever covers for them is asked first; nothing is chosen for them.
  const cover = myStatus.value?.cover?.id, people = [...going.people.filter((p) => p.id === cover), ...going.people.filter((p) => p.id !== cover)];
  const shown = all ? going.waits : going.waits.slice(0, SHOWN);

  const hand = async () => {
    if (busy || !chosen.length) return;
    setBusy(true);
    let done = 0;
    const words = note.trim(), left: string[] = [];
    for (const [i, { w, p }] of chosen.entries()) {
      if (live.current) setStep({ n: i + 1, of: chosen.length });
      const same = JSON.stringify([w.entry.id, p.id, words]), clientId = sent.current.get(same) ?? newClientId();
      sent.current.set(same, clientId);
      const r = await handOne(scope, w, p, words, clientId);
      if ("gone" in r) done++; else left.push(`${w.entry.title}: ${r.why}`);
      if (live.current) setCame((c) => new Map(c).set(w.entry.id, r));
    }
    const said = `${done === 1 ? "1 thing is" : `${done} things are`} handed over.${left.length ? ` ${left.length === 1 ? "1 is" : `${left.length} are`} not.` : ""}`;
    // The list was closed meanwhile: what happened is still told.
    if (!live.current) { toast(left.length ? `${said} ${left.join(" ")}` : said, left.length ? { icon: "warn", ttl: 10_000 } : {}); return; }
    setBusy(false); setStep(null);
    announce(said, { key: "before-you-go" });
    if (!left.length) requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(".people-me-do button")?.focus({ preventScroll: true }));
  };
  const back = async (w: Waits) => {
    const g = gone(w);
    if (!g) return;
    setBusy(true);
    const why = await takeBack(scope, g);
    if (!live.current) return;
    setBusy(false);
    if (why) { toast(`${w.entry.title} was not taken back. ${why}`, { icon: "warn" }); return; }
    // Said and taken back: handing it over again is a new message.
    for (const k of [...sent.current.keys()]) if (JSON.parse(k)[0] === w.entry.id) sent.current.delete(k);
    setCame((c) => { const n = new Map(c); n.delete(w.entry.id); return n; });
    setTo((t) => { const n = new Map(t); n.delete(w.entry.id); return n; });
    announce(`You have ${w.entry.title} back.`, { key: "before-you-go" });
    requestAnimationFrame(() => [...(box.current?.querySelectorAll<HTMLElement>("li") ?? [])].find((li) => li.dataset.id === w.entry.id)?.querySelector("select")?.focus({ preventScroll: true }));
  };

  return (
    <section class="people-go" aria-labelledby="people-go-t" ref={box}>
      <h3 id="people-go-t">Before you go</h3>
      <p>{goTitle(going.waits.length, place)}</p>
      <ul>
        {shown.map((w) => {
          const e = w.entry, r = came.get(e.id), g = gone(w), app = appById.value.get(e.app)?.manifest.name;
          return (
            <li key={e.id} data-id={e.id}>
              <div class="people-go-what"><span class="people-name" title={e.title}>{e.title}</span><span class="people-place">{app ? `${whyWaits(w)}, in ${app}` : whyWaits(w)}</span></div>
              {g ? <div class="people-go-done"><span>With {g.to.name} now</span><Button size="sm" kind="ghost" label={`Take back ${e.title}`} disabled={busy} onClick={() => void back(w)}>Take back</Button></div>
                : <Select ariaLabel={`What to do with ${e.title}`} value={to.get(e.id) ?? ""} disabled={busy} onChange={(v) => setTo(new Map(to).set(e.id, v))} options={[{ value: "", label: "Leave it" }, ...people.map((p) => ({ value: p.id, label: optionFor(p, cover) }))]} />}
              {r && "why" in r && <ErrorNote error={`Not handed over. ${r.why}`} />}
            </li>
          );
        })}
      </ul>
      {going.waits.length > shown.length && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show ${going.waits.length - shown.length} more`}</Button>}
      {(step || chosen.length > 0) && <>
        <TextArea label="A note for them (optional)" rows={2} value={note} maxLength={NOTE_MAX} disabled={busy} onInput={setNote} />
        <p class="people-me-who">They get a notification with it, and everyone in {place} sees who has what.</p>
      </>}
      <div class="people-me-do">
        <Button size="sm" kind="ghost" disabled={busy} onClick={close}>{came.size ? "Done" : "Leave it all"}</Button>
        {(step || chosen.length > 0) && <Button size="sm" kind="primary" busy={busy} disabled={busy} onClick={() => void hand()}>{step ? `Handing over ${step.n} of ${step.of}` : handWords(chosen.length)}</Button>}
      </div>
    </section>
  );
}
