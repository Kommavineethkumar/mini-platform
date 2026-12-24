// Build-alongs (Labs, along.ts): the panel above the board. The host sees where the room is and moves it on; everyone
// else sees the step to build, ticks it off at their own pace, writes their try privately and shows it when they like,
// and can catch up in one press when they fall behind.
import type { JSX } from "preact";
import { memo } from "preact/compat";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, IconButton, peerHue, peerInitials, TextArea } from "@mini/kit";
import { mini } from "@mini/sdk";
import {
  ALONG_ID, ALONG_LIMITS, alongLab, alongMeId, alongOf, alongShowId, behindBy, behindCount, behindText, moveTo, movedText, namesText, newAlong, placeAt,
  showsFor, stepOfText, stepsFrom, stepsText, stepTally, stoneLabel, stonesOf, tallyText, type Along, type AlongMe, type AlongShow, type AlongStep,
} from "./along";
import type { Entry, Item, Person } from "./model";
import type { Room } from "./rooms";
import "./buildAlong.css";
import { onDevice } from "./kept";

/** Creative's `labsBuildAlong` setting, followed live; off when Creative is not hosted. */
export function useAlongLab(): boolean {
  const [on, setOn] = useState(() => { try { return alongLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(alongLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** Someone in the room as the panel draws them: their colour comes from presence when they are here. */
export interface AlongPerson extends Person { hue?: number }

const FAILED = "The build-along was not changed. Try again.";

/** A private try, kept on this device only until it is shown. */
const tryKey = (session: string, step: number): string => `creative.along.try.${session}.${step}`;
function readTry(session: string, step: number): string {
  try { return onDevice.getItem(tryKey(session, step)) ?? ""; } catch { return ""; }
}
function writeTry(session: string, step: number, text: string): void {
  try { if (text.trim() === "") onDevice.removeItem(tryKey(session, step)); else onDevice.setItem(tryKey(session, step), text); } catch { /* storage off */ }
}

/** A person's dot: their initials in their colour. */
function Dot({ person, hue, me = false, host = false, stuck = false }: { person: Person; hue: number; me?: boolean; host?: boolean; stuck?: boolean }) {
  return (
    <span class={`along-dot${me ? " me" : ""}${host ? " host" : ""}${stuck ? " stuck" : ""}`} title={`${person.name}${host ? " (host)" : ""}${stuck ? ", stuck" : ""}`}
      style={{ "--peer": `var(--peer-${hue})` } as JSX.CSSProperties} aria-hidden="true">
      {peerInitials(person.name)}
    </span>
  );
}

/** How many dots a stone shows before it says "+3". */
const DOTS = 4;

/**
 * The trail: one stone per step, a line that fills as the host moves on, and everyone's dot under the stone they are
 * working on. The host's stone wears a ring; your own dot is drawn last so it is never hidden.
 */
const Trail = memo(function Trail({ along, stones, finished, me, hueOf, myStone }: {
  along: Along; stones: ReturnType<typeof stonesOf>["stones"]; finished: Person[]; me: string; hueOf: (p: Person) => number; myStone: number | null;
}) {
  const n = along.steps.length;
  const filled = n <= 1 ? 1 : along.step / (n - 1);
  return (
    <ol class="along-trail" style={{ "--along-fill": filled.toFixed(4), "--along-n": n } as JSX.CSSProperties} aria-label={`The steps. The host is on ${stepOfText(along.step, n).toLowerCase()}.`}>
      <span class="along-line" aria-hidden="true"><span class="along-line-fill" /></span>
      {along.steps.map((s, i) => {
        const stone = stones[i];
        const host = i === along.step;
        const mine = myStone === i;
        const on = stone.on.filter((p) => p.id !== me);
        const shown = on.slice(0, DOTS);
        return (
          <li key={i} class={`along-stone${i < along.step ? " past" : ""}${host ? " current" : ""}${mine ? " mine" : ""}`} aria-label={stoneLabel(i, s, stone, host, mine)}>
            <span key={host ? `on-${along.since}` : "off"} class="along-stone-mark" aria-hidden="true">{i < along.step ? <Icon name="check" size={11} /> : i + 1}</span>
            <span class="along-dots" aria-hidden="true">
              {shown.map((p) => <Dot key={p.id} person={p} hue={hueOf(p)} stuck={stone.stuck > 0 && on.indexOf(p) < stone.stuck} />)}
              {on.length > DOTS && <span class="along-more">+{on.length - DOTS}</span>}
              {mine && <Dot key={`me-${i}`} person={{ id: me, name: "You" }} hue={0} me />}
            </span>
            {stone.stuck > 0 && <span class="along-stuck" aria-hidden="true"><Icon name="info" size={10} />{stone.stuck}</span>}
          </li>
        );
      })}
      {finished.length > 0 && (
        <li class="along-stone finish" aria-label={`Finished: ${namesText(finished, 3)}.`}>
          <span class="along-stone-mark" aria-hidden="true"><Icon name="flag" size={11} /></span>
          <span class="along-dots" aria-hidden="true">
            {finished.slice(0, DOTS).map((p) => <Dot key={p.id} person={p} hue={hueOf(p)} me={p.id === me} />)}
            {finished.length > DOTS && <span class="along-more">+{finished.length - DOTS}</span>}
          </span>
        </li>
      )}
    </ol>
  );
});

/** A try someone showed: their dot, their words, and for the host a way to lift it onto the panel for everyone. */
function ShowTile({ show, hue, lifted, canLift, onLift }: { show: Entry<AlongShow>; hue: number; lifted: boolean; canLift: boolean; onLift: () => void }) {
  return (
    <li class={`along-show${lifted ? " lifted" : ""}`}>
      <Dot person={show.value.by} hue={hue} />
      <span class="along-show-words"><strong>{show.value.by.name}</strong> {show.value.text}</span>
      {canLift && <Button size="sm" kind="ghost" pressed={lifted} onClick={onLift}>{lifted ? "On show" : "Show everyone"}</Button>}
    </li>
  );
}

export interface BuildAlongProps {
  room: Room<Item>; entries: readonly Entry<Item>[]; session: string; me: Person; canRun: boolean; readOnly: boolean;
  /** People here now (with their presence colour), so someone who has not started yet still stands on the first stone. */
  here: readonly AlongPerson[];
  /** Lines from the "To build" lane, offered as steps when the host sets one up. */
  suggested: readonly string[];
  /** The setup sheet: opened from the session's More menu. */
  setup: boolean; onSetupClose: () => void;
  /** One line for the session's status, read out to everyone. */
  onSay: (text: string) => void;
}

/** The build-along's panel, and its setup sheet. Draws nothing when the session has no build-along. */
export function BuildAlong({ room, entries, session, me, canRun, readOnly, here, suggested, setup, onSetupClose, onSay }: BuildAlongProps) {
  const { along, places, shows } = useMemo(() => alongOf(entries), [entries]);
  const [error, setError] = useState<string | null>(null);
  const write = (p: Promise<unknown>) => { setError(null); p.catch(() => setError(FAILED)); };

  const hues = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of here) if (p.hue !== undefined) m.set(p.id, peerHue(p.hue));
    return m;
  }, [here]);
  const hueOf = (p: Person): number => hues.get(p.id) ?? peerHue([...p.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7));

  // Heard once by everyone but the one who did it: the host moving on, starting to wait, and finishing.
  const heard = useRef<Along | null>(null);
  useEffect(() => {
    const before = heard.current;
    heard.current = along;
    if (!before || !along || along.by.id === me.id) return;
    if (along.done && !before.done) onSay(`The build-along is over: ${along.title}.`);
    else if (along.step !== before.step) onSay(movedText(along));
    else if (along.wait && !before.wait) onSay(`${along.by.name} is waiting for everyone to reach step ${along.step + 1}.`);
  }, [along, me.id, onSay]);

  const sheet = setup && canRun && !readOnly
    ? <AlongSetup along={along} suggested={suggested} onClose={onSetupClose} onSave={(next) => { onSetupClose(); write(room.update(ALONG_ID, next)); }} me={me} />
    : null;
  if (!along) return sheet;
  const mine = places.get(me.id);
  return (
    <>
      {sheet}
      <AlongPanel along={along} places={places} shows={shows} mine={mine} me={me} canRun={canRun && !readOnly} canFollow={!readOnly} session={session}
        here={here} hueOf={hueOf} error={error} onError={setError}
        writeAlong={(next) => write(room.update(ALONG_ID, next))}
        writeMe={(next) => write(room.update(alongMeId(me.id), next))}
        writeShow={(step, text) => write(room.update(alongShowId(me.id, step), { t: "alongshow", step, text, by: me, at: Date.now() } satisfies AlongShow))} />
    </>
  );
}

function AlongPanel({ along, places, shows, mine, me, canRun, canFollow, session, here, hueOf, error, onError, writeAlong, writeMe, writeShow }: {
  along: Along; places: Map<string, AlongMe>; shows: Entry<AlongShow>[]; mine: AlongMe | undefined; me: Person; canRun: boolean; canFollow: boolean; session: string;
  here: readonly AlongPerson[]; hueOf: (p: Person) => number; error: string | null; onError: (e: string | null) => void;
  writeAlong: (a: Along) => void; writeMe: (m: AlongMe) => void; writeShow: (step: number, text: string) => void;
}) {
  const n = along.steps.length;
  const isHost = canRun && (along.by.id === me.id || !here.some((p) => p.id === along.by.id));
  const done = mine?.done ?? 0;
  // A follower works on the step after the ones they have done, never past the host's: the host reveals the way.
  const working = Math.min(done, along.step);
  const waitingForHost = !isHost && done > along.step;
  const behind = isHost ? 0 : behindBy(along, done);
  const stuck = mine?.stuck === working;
  const { stones, finished } = useMemo(() => stonesOf(along, places, here.filter((p) => p.id !== along.by.id)), [along, places, here]);
  const tally = stepTally(along, places);
  const lagging = behindCount(along, places);

  const [collapsed, setCollapsed] = useState(false);
  const [catching, setCatching] = useState(false);
  const [trying, setTrying] = useState(false);
  const shownStep = isHost ? along.step : working;
  const [draft, setDraft] = useState(() => readTry(session, shownStep));
  useEffect(() => { setDraft(readTry(session, shownStep)); }, [session, shownStep]);
  useEffect(() => { if (behind === 0) setCatching(false); }, [behind]);

  const step = along.steps[shownStep];
  const stepShows = showsFor(shows, shownStep);
  const myShow = stepShows.find((s) => s.value.by.id === me.id);
  const lifted = along.shine ? shows.find((s) => s.id === along.shine) : undefined;
  // A moment of the room arriving together: the host waited and now everyone following has done the step.
  const together = isHost && along.wait && tally.of > 0 && tally.done === tally.of;

  const now = () => Date.now();
  const markDone = () => writeMe(placeAt(mine, working + 1, me, now(), n));
  const undoDone = () => writeMe(placeAt(mine, Math.max(0, done - 1), me, now(), n));
  const toggleStuck = () => writeMe({ ...placeAt(mine, done, me, now(), n), stuck: stuck ? null : working });
  const catchUp = () => { writeMe(placeAt(mine, along.step, me, now(), n)); setCatching(false); };
  const next = () => writeAlong(along.step === n - 1 ? { ...along, done: true, wait: false, at: now() } : moveTo(along, along.step + 1, now()));
  const back = () => writeAlong(moveTo(along, along.step - 1, now()));
  const toggleWait = () => writeAlong({ ...along, wait: !along.wait, at: now() });
  const lift = (id: string) => writeAlong({ ...along, shine: along.shine === id ? null : id, at: now() });
  const show = () => {
    const text = draft.trim().slice(0, ALONG_LIMITS.show);
    if (text === "") { onError("Write a few words about your try first."); return; }
    writeShow(shownStep, text);
    setTrying(false);
  };

  if (along.done) {
    return (
      <section class="along along-over" aria-label={`Build-along: ${along.title}`}>
        <span class="along-badge" aria-hidden="true"><Icon name="flag" size={14} /></span>
        <span class="along-head-words"><strong>{along.title}</strong><span class="muted"> · Built along together. {finished.length > 0 ? `${namesText(finished, 3)} finished` : "The host finished the steps"}{shows.length > 0 ? `, ${shows.length} ${shows.length === 1 ? "try" : "tries"} shown` : ""}.</span></span>
      </section>
    );
  }

  return (
    <section class={`along${collapsed ? " collapsed" : ""}${along.wait ? " waiting" : ""}`} aria-label={`Build-along: ${along.title}`}>
      <header class="along-head">
        <span class="along-badge" aria-hidden="true"><Icon name="flag" size={14} /></span>
        <span class="along-head-words">
          <strong>{along.title}</strong>
          <span class="muted"> · {isHost ? "You're hosting" : `${along.by.name} hosts`} · {stepOfText(along.step, n)}</span>
        </span>
        <span class="grow" />
        {collapsed && !isHost && behind > 0 && <span class="along-behind-chip">{behindText(behind)}</span>}
        <IconButton icon={collapsed ? "down" : "up"} label={collapsed ? "Show the build-along" : "Make the build-along smaller"} onClick={() => setCollapsed(!collapsed)} />
      </header>

      {!collapsed && (
        <>
          <Trail along={along} stones={stones} finished={finished} me={me.id} hueOf={hueOf} myStone={isHost ? null : done >= n ? null : working} />

          {along.wait && !isHost && (
            <p class="along-wait" role="status"><span class="along-breath" aria-hidden="true" />{along.by.name} is waiting for everyone to reach step {along.step + 1}.</p>
          )}
          {together && <p class="along-together" role="status"><Icon name="check" size={14} />Everyone is here. Move on when you're ready.</p>}

          <div key={`step-${shownStep}`} class="along-step">
            <span class="along-step-of muted">{stepOfText(shownStep, n)}{!isHost && shownStep !== along.step ? ` · the host is on step ${along.step + 1}` : ""}</span>
            <p class="along-step-text">{step.text}</p>
            {step.tip && <p class="along-tip muted">{step.tip}</p>}
          </div>

          {isHost ? (
            <div class="along-actions">
              <Button kind="primary" icon={along.step === n - 1 ? "flag" : "right"} onClick={next}>{along.step === n - 1 ? "Finish" : "Next step"}</Button>
              {along.step > 0 && <Button kind="ghost" onClick={back}>Back</Button>}
              <Button kind="ghost" pressed={along.wait} onClick={toggleWait}>{along.wait ? "Waiting for everyone" : "Wait for everyone"}</Button>
              <span class="grow" />
              <span class="along-tally muted">{tallyText(tally)}{lagging > 0 ? ` · ${lagging} behind` : ""}{stones[along.step]?.stuck ? ` · ${stones[along.step].stuck} stuck` : ""}</span>
            </div>
          ) : canFollow && (
            <div class="along-actions">
              {waitingForHost ? (
                <>
                  <span class="along-ready"><Icon name="check" size={14} />Done. The next step comes when {along.by.name} moves on.</span>
                  <Button kind="ghost" size="sm" onClick={undoDone}>Not done yet</Button>
                </>
              ) : behind > 0 && !catching ? (
                <>
                  <Button kind="primary" onClick={markDone}>I've done this step</Button>
                  <Button kind="ghost" icon="right" onClick={() => setCatching(true)}>{behindText(behind)} · Catch up</Button>
                </>
              ) : (
                <>
                  <Button kind="primary" onClick={markDone}>I've done this step</Button>
                  <Button kind="ghost" pressed={stuck} onClick={toggleStuck}>{stuck ? "Not stuck any more" : "I'm stuck"}</Button>
                </>
              )}
              <span class="grow" />
              <Button kind="ghost" size="sm" icon="edit" expanded={trying} onClick={() => setTrying(!trying)}>{myShow ? "Your try (shown)" : "Your try"}</Button>
            </div>
          )}

          {catching && behind > 0 && (
            <div class="along-catch" role="region" aria-label="Catch up">
              <p class="along-catch-head"><strong>{behindText(behind)}.</strong> <span class="muted">Here is what you missed, with what others showed.</span></p>
              <ol class="along-catch-list">
                {along.steps.slice(working, along.step).map((s, k) => {
                  const i = working + k;
                  const tries = showsFor(shows, i).slice(0, 2);
                  return (
                    <li key={i} style={{ "--k": k } as JSX.CSSProperties}>
                      <span class="along-catch-n" aria-hidden="true">{i + 1}</span>
                      <span>
                        <span class="along-catch-text">{s.text}</span>
                        {s.tip && <span class="muted"> · {s.tip}</span>}
                        {tries.map((t) => <span key={t.id} class="along-catch-try muted"><br />{t.value.by.name}: {t.value.text}</span>)}
                      </span>
                    </li>
                  );
                })}
              </ol>
              <div class="along-actions">
                <Button kind="primary" onClick={catchUp}>{`Join ${along.by.name} at step ${along.step + 1}`}</Button>
                <Button kind="ghost" onClick={() => setCatching(false)}>Keep my pace</Button>
              </div>
            </div>
          )}

          {trying && canFollow && !isHost && (
            <div class="along-try">
              <TextArea ariaLabel={`Your try at step ${shownStep + 1}`} value={draft} rows={2} maxLength={ALONG_LIMITS.show}
                placeholder="What did you make? A few words, or a link. Only you see this until you show it."
                onInput={(v) => { setDraft(v); writeTry(session, shownStep, v); onError(null); }} />
              <div class="along-actions">
                <Button kind="primary" size="sm" icon="eye" onClick={show}>{myShow ? "Show the new version" : "Show the room"}</Button>
                <span class="muted along-private">Kept on this device until you show it.</span>
              </div>
            </div>
          )}

          {lifted && (
            <figure class="along-lifted" key={lifted.id}>
              <Dot person={lifted.value.by} hue={hueOf(lifted.value.by)} />
              <figcaption><span class="muted">On show · {lifted.value.by.name}'s try at step {lifted.value.step + 1}</span><span class="along-lifted-words">{lifted.value.text}</span></figcaption>
            </figure>
          )}

          {stepShows.length > 0 && (
            <ul class="along-shows" aria-label={`Tries shown for step ${shownStep + 1}`}>
              {stepShows.map((s) => (
                <ShowTile key={s.id} show={s} hue={hueOf(s.value.by)} lifted={along.shine === s.id} canLift={isHost} onLift={() => lift(s.id)} />
              ))}
            </ul>
          )}
          {error && <p class="along-error" role="alert">{error}</p>}
        </>
      )}
    </section>
  );
}

/** The host's sheet: what the room builds and its steps, one per line. Editing keeps where the room is. */
function AlongSetup({ along, suggested, me, onClose, onSave }: { along: Along | null; suggested: readonly string[]; me: Person; onClose: () => void; onSave: (a: Along) => void }) {
  const [title, setTitle] = useState(along?.title ?? "");
  const [text, setText] = useState(along ? stepsText(along.steps) : "");
  const steps = useMemo(() => stepsFrom(text), [text]);
  const valid = steps.length > 0;
  const save = () => {
    if (!valid) return;
    const now = Date.now();
    if (along && !along.done) onSave({ ...along, title: title.trim().slice(0, ALONG_LIMITS.title) || along.title, steps, step: Math.min(along.step, steps.length - 1), at: now });
    else onSave(newAlong(title, steps, me, now));
  };
  const fill = () => setText(suggested.slice(0, ALONG_LIMITS.steps).join("\n"));
  return (
    <Dialog title={along && !along.done ? "Edit the build-along" : "Run a build-along"} sub="Lead the room through building something, one step at a time. Everyone follows at their own pace." onClose={onClose} width={480}
      footer={<><Button kind="ghost" onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!valid} onClick={save}>{along && !along.done ? "Save" : `Start with ${steps.length || "no"} ${steps.length === 1 ? "step" : "steps"}`}</Button></>}>
      <div class="along-setup">
        <label class="along-setup-label">
          <span>What are you building?</span>
          <input class="inp" value={title} maxLength={ALONG_LIMITS.title} placeholder="A sign-up page" onInput={(e) => setTitle((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <TextArea label="Steps, one per line" value={text} rows={6} placeholder={"Sketch the page\nAdd an email field — keep it to one field\nAdd a button that says Join"}
          hint={`Add a tip after a dash. Up to ${ALONG_LIMITS.steps} steps.`} onInput={setText} />
        {suggested.length > 0 && text.trim() === "" && (
          <Button kind="ghost" size="sm" icon="list" onClick={fill}>{`Use the ${suggested.length} ${suggested.length === 1 ? "card" : "cards"} in To build`}</Button>
        )}
        {steps.length > 0 && (
          <ol class="along-setup-preview" aria-label="The steps as people will see them">
            {steps.map((s: AlongStep, i) => <li key={i}><span class="along-catch-n" aria-hidden="true">{i + 1}</span><span>{s.text}{s.tip && <span class="muted"> · {s.tip}</span>}</span></li>)}
          </ol>
        )}
      </div>
    </Dialog>
  );
}

