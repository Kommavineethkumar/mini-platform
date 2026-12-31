// A session taken to another project arrives here (Labs, carry.ts): one sheet over the list that says where it came from and who
// will see it, with every card that came, ticked, and where they go. Nothing is written until the person presses its one button.
// The cards settle in one after another, after vibrant.design's "Playful Language Switcher Menu" by ozkan. Nothing is copied.
import { useEffect, useState } from "preact/hooks";
import { cut } from "./cut";
import { Button, Checkbox, Dialog, Field, LinkButton, Select, useFieldId } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types/collab";
import { carryLab, carrySeen, laneIn, shapeWords, type Carry, type CarryCard } from "./carry";
import type { CopyTarget } from "./copyCards";
import { LABEL_TEXT, lastDay, LANES, LIMITS, oneLine } from "./model";
import { cardsText } from "./picked";
import "./carry.css";

/** Creative's `labsCarry` switch, followed live. */
export function useCarryLab(): boolean {
  const [on, setOn] = useState(() => { try { return carryLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(carryLab(s))); } catch { return undefined; } }, []);
  return on;
}

export const VIEW_ONLY = "You can only view the sessions here, so nothing can be added.";
/** The choice of a new session, which no session id can be. */
const NEW = "";
/** The last card that still waits for the ones before it, so a long list is not slow to arrive. */
const SETTLE_MAX = 10;

export interface CarryPress { title: string; /** The session to add to; null for a new one. */ into: string | null; cards: CarryCard[] }

export function CarrySheet({ carry, scope, readOnly, blocked, sessions, busy = false, failed, onAdd, onCancel }: {
  carry: Carry;
  /** The place it came to; null while its list opens. */
  scope: Pick<CollabScope, "kind" | "label"> | null;
  readOnly: boolean;
  /** Why it cannot be added yet, in words, or null. */
  blocked: string | null;
  /** The sessions here that the cards can go to. */
  sessions: readonly CopyTarget[];
  busy?: boolean;
  failed?: string;
  onAdd: (press: CarryPress) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(carry.title);
  const [target, setTarget] = useState(NEW);
  const [picked, setPicked] = useState<readonly boolean[]>(() => carry.cards.map(() => true));
  const countId = useFieldId("carry-count");
  const name = carry.carries === "shape" ? "Start a session of this shape" : `Bring in “${carry.title}”`;
  if (readOnly) return (
    <Dialog title={name} class="creative-offer creative-carry" width={480} onClose={onCancel} footer={<><span class="grow" /><Button onClick={onCancel}>Close</Button></>}>
      <p class="carry-from" role="status">{VIEW_ONLY}</p>
    </Dialog>
  );
  const words = carry.carries === "words";
  // A session someone took off the list while the sheet was open is no longer chosen.
  const into = words ? sessions.find((s) => s.session === target) : undefined;
  const chosen = carry.cards.filter((_, i) => picked[i]), all = chosen.length === carry.cards.length;
  const named = cut(title.trim(), LIMITS.title);
  const ready = !blocked && !busy && scope !== null && (into || named !== "") && (!words || chosen.length > 0);
  const add = () => { if (ready) onAdd({ title: named, into: into?.session ?? null, cards: chosen }); };
  const kind = into?.kind ?? carry.kind;
  const strays = into && chosen.some((c) => laneIn(kind, c.lane) !== c.lane);
  return (
    <Dialog title={name} sub={blocked ? <span role="status">{blocked}</span> : undefined} class="creative-offer creative-carry" width={480} onClose={onCancel}
      footer={<>
        <span class="grow" />
        <Button onClick={onCancel}>Cancel</Button>
        <Button kind="primary" icon={into ? "plus" : "users"} busy={busy} disabled={!ready} onClick={add}>{into ? (chosen.length > 0 ? `Add ${cardsText(chosen.length)}` : "Add cards") : "Start the session"}</Button>
      </>}>
      <div class="offer">
        {scope && <p class="carry-from">{carrySeen(carry, scope)}</p>}
        {words && sessions.length > 0 && (
          <Select label="Where to" value={into ? target : NEW} disabled={busy} onChange={setTarget}
            options={[{ value: NEW, label: "New session" }, ...sessions.map((s) => ({ value: s.session, label: `${oneLine(s.title, 60)} · ${lastDay(s.at)}` }))]}
            hint={strays ? `Cards whose lane is not there go to ${LANES[kind][0]?.title}.` : undefined} />
        )}
        {!into && <Field label="Title" value={title} disabled={busy} onInput={(v) => setTitle(cut(v, LIMITS.title))} onEnter={add} autoFocus />}
        {!words && <p class="carry-from">{shapeWords(carry)}</p>}
        {words && (
          <fieldset class="offer-cards" aria-describedby={countId} disabled={busy}>
            <legend class="offer-label">Cards</legend>
            <div class="carry-count">
              <p id={countId} class="muted offer-count" aria-live="polite">{`${chosen.length} of ${cardsText(carry.cards.length)} ticked`}</p>
              <LinkButton size="inline" tone="muted" onClick={() => setPicked(carry.cards.map(() => !all))}>{all ? "Untick all" : "Tick all"}</LinkButton>
            </div>
            <ul class="offer-list">
              {carry.cards.map((c, i) => (
                <li key={i} style={{ "--i": Math.min(i, SETTLE_MAX) }}>
                  <Checkbox label={<span class="carry-card">{c.text}</span>} checked={picked[i] === true} disabled={busy}
                    sub={[LANES[carry.kind].find((l) => l.id === c.lane)?.title, c.label && LABEL_TEXT[c.label]].filter(Boolean).join(" · ")}
                    onChange={(v) => setPicked((p) => p.map((x, j) => (j === i ? v : x)))} />
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        {failed && <p class="offer-why" role="alert">{failed}</p>}
      </div>
    </Dialog>
  );
}
