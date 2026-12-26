// Every timer that was started while cooking, of each dish that is on the stove: how long it has to go, which step it is for, and
// what can be done with it. It stands above the buttons for the steps, so a pot is not forgotten three steps later.
import { Button, IconButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { words } from "./api";
import { clockText, inOrder, isGoing, isUp, leftOf, share, spokenLeft } from "./cookTimer";
import { changeTimer, startTimer, stopTimer } from "./neighbours";
import { type CookTimer, placeOf, setPlaceOf, usePlaces } from "./unfinished";

/** The time now, drawn again every second while `on` and in sight. */
export function useSeconds(on: boolean): number {
  const [, turn] = useState(0);
  useEffect(() => {
    if (!on) return;
    const look = (): void => { if (!document.hidden) turn((n) => n + 1); };
    const t = setInterval(look, 1000);
    document.addEventListener("visibilitychange", look);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", look); };
  }, [on]);
  return Date.now();
}

/** Writes over the timers of a dish as they are now: an answer can come after the person went on. */
export function changeTimers(id: string, today: string, to: (timers: readonly CookTimer[]) => CookTimer[]): void {
  const p = placeOf(id, today);
  if (p) setPlaceOf(id, { ...p, timers: to(p.timers) }, today);
}

const RING = 2 * Math.PI * 15;
const Ring = ({ left }: { left: number }) => <svg class="ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15" /><circle cx="18" cy="18" r="15" stroke-dasharray={RING} stroke-dashoffset={RING * (1 - left)} transform="rotate(-90 18 18)" /></svg>;

/** `here`: the dish in front. `onStep`: go to the step a timer is for. `can`: Mini's timers can be used now. `onUp`: one that was
 *  running is up, by the name of its step. */
export function TimerBar({ here, today, can, onStep, onUp }: { here: string; today: string; can: boolean; onStep: (id: string, step: number) => void; onUp?: (name: string) => void }) {
  const all = usePlaces(today).flatMap((p) => p.timers.map((timer) => ({ timer, id: p.id, dish: p.name ?? "" })));
  const now = useSeconds(all.length > 0), [busy, setBusy] = useState<CookTimer | null>(null), [said, setSaid] = useState("");
  const rows = inOrder(all, now), ups = rows.filter((r) => isUp(r.timer, now));
  // Another one comes first now: it comes into sight, also when the row was scrolled.
  const list = useRef<HTMLUListElement>(null), first = rows[0] && `${rows[0].id} ${rows[0].timer.id} ${ups.length}`;
  useEffect(() => { if (list.current) list.current.scrollLeft = 0; }, [first]);
  const nameOf = ({ id, dish, timer }: (typeof rows)[number]): string => (id === here || !dish ? `Step ${timer.step + 1}` : `Step ${timer.step + 1}, ${dish}`);
  // Each is told once, and only when it was seen running: not what was up before they came back.
  const ran = useRef(new Set<string>());
  useEffect(() => {
    for (const r of rows) {
      const key = `${r.id} ${r.timer.id} ${r.timer.step} ${r.timer.at}`;
      if (isGoing(r.timer, now)) ran.current.add(key); else if (isUp(r.timer, now) && ran.current.delete(key)) onUp?.(nameOf(r).replace(/^S/, "s"));
    }
  });
  if (!rows.length) return null;
  const same = (t: CookTimer) => (x: CookTimer): boolean => (t.id ? x.id === t.id : x.step === t.step && x.minutes === t.minutes);
  const drop = (id: string, t: CookTimer): void => changeTimers(id, today, (l) => l.filter((x) => !same(t)(x)));
  const act = async (id: string, t: CookTimer, work: (waiting: () => void) => Promise<Partial<CookTimer> | null>): Promise<void> => {
    if (busy) return;
    setBusy(t); setSaid("");
    try {
      const change = await work(() => setSaid("Mini asks you first."));
      setSaid("");
      if (!change) drop(id, t); else changeTimers(id, today, (l) => l.map((x) => { if (!same(t)(x)) return x; const { left: _paused, ...rest } = x; return { ...rest, ...change }; }));
    } catch (e) {
      // Stopped in Mini meanwhile: then it goes from here too.
      if ((e as { code?: unknown } | null)?.code === "not_found") { drop(id, t); setSaid("That timer was stopped already."); } else setSaid(words(e));
    } finally { setBusy(null); }
  };
  return (
    <section class="timer-bar" aria-label="Timers">
      {/* Read out once when one is up, and not every second. */}
      <p class="sr-only" role="alert">{ups.length ? `Time is up: ${ups.map(nameOf).join("; ")}` : ""}</p>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" ref={list}>
        {rows.map((r) => {
          const { timer: t, id } = r, up = isUp(t, now), name = nameOf(r), left = leftOf(t, now), mine = !!t.id && can;
          return (
            <li key={t.id || `${id} ${t.step} ${t.minutes}`} data-up={up || undefined} data-paused={t.left !== undefined || undefined}>
              <button type="button" class="timer-main" title={`Go to ${name}`} aria-label={`${name}: ${up ? "time is up" : t.left !== undefined ? `paused with ${spokenLeft(left)} left` : `${spokenLeft(left)} left`}`} onClick={() => onStep(id, t.step)}>
                <Ring left={share(t, now)} />
                <span class="timer-text"><span class="timer-left num">{up ? "Time is up" : clockText(left)}</span><span class="timer-name">{t.left !== undefined ? `${name}, paused` : name}</span></span>
              </button>
              {up ? (
                <span class="timer-acts">
                  {can && <Button size="sm" busy={busy === t} onClick={() => void act(id, t, async (w) => { const made = await startTimer(r.dish ? `${r.dish}, step ${t.step + 1}` : `Step ${t.step + 1}`, 1, w); return { ...made, minutes: 1 }; })}>1 more minute</Button>}
                  <Button size="sm" onClick={() => drop(id, t)}>Done</Button>
                </span>
              ) : mine && (
                <span class="timer-acts">
                  <IconButton icon={t.left !== undefined ? "play" : "pause"} label={`${t.left !== undefined ? "Go on with" : "Pause"} the timer for ${name}`} disabled={!!busy} onClick={() => void act(id, t, async (w) => { const a = await changeTimer(t.id, t.left !== undefined ? "resume" : "pause", w); return a; })} />
                  {isGoing(t, now) && <Button size="sm" kind="ghost" label={`+1 min for ${name}`} disabled={!!busy} onClick={() => void act(id, t, (w) => changeTimer(t.id, "add", w))}>+1 min</Button>}
                  <IconButton icon="x" label={`Stop the timer for ${name}`} disabled={!!busy} onClick={() => void act(id, t, async (w) => { await stopTimer(t.id, w); return null; })} />
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {said && <p role="status" class="muted small">{said}</p>}
    </section>
  );
}
