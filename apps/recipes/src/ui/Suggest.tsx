// "Suggest changes" to a teammate's shared recipe (../suggestions.ts): the dialog that shows what would go before it goes, the lines
// on the shared recipe that say who suggests what and what became of it, and the dialog where the author takes or declines it.
// Nothing here runs a recipe, and nothing changes before the person presses the button that says so.
import { Button, Dialog, ErrorNote, Icon, TextArea } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Recipe } from "../core";
import { NOTE_MOST, type PickedBots, type Suggestion, botsFor, cleanNote, noteToSend, offerOf, suggestedFor, takeInto } from "../suggestions";
import { type TeamRecipe, changesIn, recipeDigest, sameAsShared } from "../teamRecipes";
import { api, explain } from "./api";
import { useHeld } from "./drafts";
import { useFocusStays } from "./focus";
import { whenWords } from "./fresh";
import { type CameIn, LeftOut, ReviewBody, WhatGoes, useReview } from "./RecipeFile";
import type { Team } from "./useTeam";

const GOES: CameIn = { it: "Your copy", any: "A suggestion", waits: "sent" };
const CAME: CameIn = { it: "The suggestion", any: "A suggestion", waits: "taken" };

/** Say that something was done. `back` takes it back from the toast's Undo, and gives what to say then. */
export type Say = (text: string, back?: () => Promise<string>) => void;

const Changes = ({ label, list }: { label: string; list: string[] }) => (
  <section class="rc-group" aria-label={label}>
    <div class="lbl rf-lbl">{label}</div>
    <ul class="rf-list">{list.map((c, i) => <li key={i} class="rv-text">{c}</li>)}</ul>
  </section>
);

/** What the routines of a recipe do with its new version. */
export const RunsNote = ({ runs, what }: { runs: number; what: string }) => (runs === 0 ? null
  : <div class="rc-sub">{runs === 1 ? "A routine runs" : `${runs} routines run`} {what}, and {runs === 1 ? "uses" : "use"} the new version from the next run.</div>);

/** One press at a time, with what went wrong. */
export function useTrying() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const working = useRef(false), left = useRef(false);
  useEffect(() => () => { left.current = true; }, []);
  const trying = async (go: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError(null);
    try { await go(); } catch (e) { if (!left.current) setError(explain(e)); } finally { working.current = false; if (!left.current) setBusy(false); }
  };
  return { busy, trying, /** Is what held this gone from the screen? */ gone: () => left.current, clear: () => setError(null), error: error && <div class="rc-err" role="alert">{error}</div> };
}

/** "Stop sharing …?", for a recipe and for a result. `sub`: what becomes of it. */
export function StopSharing({ team, title, sub, stop, onDone }: { team: Team; title: string; sub: string; stop: () => Promise<void>; onDone: (did: boolean) => void }) {
  const { busy, trying, error } = useTrying();
  const go = () => trying(async () => {
    await stop();
    mini.ui.toast(team.offline ? `“${title}” will stop being shared once you are back online` : `Stopped sharing “${title}”`);
    onDone(true);
  });
  const cancel = () => { if (!busy) onDone(false); };
  return (
    <Dialog title={`Stop sharing “${title}”?`} width={420} onClose={cancel} sub={sub}
      footer={<><Button onClick={cancel} disabled={busy}>Keep sharing</Button><Button kind="danger" onClick={() => void go()} disabled={busy}>{busy ? "Stopping…" : "Stop sharing"}</Button></>}>
      {error}
    </Dialog>
  );
}

// ---------------------------------------------------------------- suggesting

/** What this person changed in their copy, before it goes to the one who shares the recipe. */
export function SuggestDialog({ team, item, gone, copy, newer, onHeld, onDone }: {
  team: Team; item: TeamRecipe; /** It is not shared any more: the note stays, with nowhere to go. */ gone: boolean; copy: Recipe;
  /** The recipe changed after the copy was added from it. */
  newer: boolean; onHeld?: (held: boolean) => void; onDone: () => void;
}) {
  const shared = item.opened.recipe;
  const offer = useMemo(() => { try { return offerOf(copy, shared); } catch { return null; } }, [copy, item.digest]);
  const [before] = useState(() => team.suggestions.find((s) => s.mine && s.item === item.key && !s.answer));
  const [note, setNote] = useState(before?.note ?? "");
  const [ready, setReady] = useState(false);
  const { busy, trying, error } = useTrying();
  useHeld(note !== (before?.note ?? ""), onHeld);
  const left = [...(offer?.left ?? []), ...(noteToSend(note) === cleanNote(note) ? [] : ["Part of your note, which looks like a password or key."])];
  const send = () => trying(async () => {
    if (!offer) return;
    await team.suggest(item, copy, offer, note);
    mini.ui.toast(team.offline ? `Your changes go to ${item.by} once you are back online` : `Sent your changes to ${item.by}`);
    onDone();
  });
  const cancel = () => { if (!busy) onDone(); };
  return (
    <Dialog title={`Suggest your changes to ${item.by}`} label="Suggest changes" width={540} onClose={cancel}
      sub={`${item.by} can take them into “${shared.title}” or decline. Everyone in ${team.name} can see them there, with your name. Your routines, past runs and what you typed are not sent.`}
      footer={<><Button onClick={cancel} disabled={busy}>Cancel</Button><Button kind="primary" icon="send" onClick={() => void send()} disabled={busy || !ready || gone}>{busy ? "Sending…" : "Send changes"}</Button></>}>
      <div class="rf">
        {gone && <div class="rf-note" role="status"><Icon name="warn" size={14} /><span>{item.by} stopped sharing this recipe, so your changes can’t be sent.</span></div>}
        {before && <div class="rc-sub">This replaces what you suggested {whenWords(before.at, Date.now())}.</div>}
        {newer && <div class="rf-note"><Icon name="warn" size={14} /><span>{item.by} changed the recipe after you added your copy. If {item.by} takes your changes, the ones you don’t have yet are undone.</span></div>}
        {offer ? <>
          <Changes label={`What would change for ${item.by}`} list={changesIn(shared, offer.opened.recipe)} />
          <TextArea label={`Note for ${item.by} (optional)`} value={note} onInput={setNote} rows={2} maxLength={NOTE_MOST} />
          <LeftOut left={left} />
          <WhatGoes key={`${recipeDigest(copy)} ${item.digest}`} opened={offer.opened} came={GOES} onReady={setReady} />
        </> : <ErrorNote error="Your copy can’t be sent as it is. Make its steps shorter, then try again." />}
        {error}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- what is suggested

/** What waits for the author of a shared recipe. */
export const asksFor = (team: Team, item: TeamRecipe): Suggestion[] => team.suggestions.filter((s) => s.item === item.key && !s.answer);
/** What this person suggests for a teammate's recipe. */
export const askedOf = (team: Team, item: TeamRecipe): Suggestion | undefined => team.suggestions.find((s) => s.item === item.key && s.mine);

/** A suggestion in a line, for whoever reads it. */
export function suggestionLine(s: Suggestion, item: TeamRecipe, team: Team): string {
  const when = whenWords(s.answer?.at ?? s.at, Date.now());
  if (!s.mine) return `${s.by} suggested changes ${when}.`;
  if (s.answer) return `${item.by} ${s.answer.did === "taken" ? "took" : "declined"} your changes ${when}.`;
  return s.waiting && team.offline ? `Your changes go to ${item.by} once you are back online.` : `You suggested changes ${when}. ${item.by} has not answered yet.`;
}

/** The suggestions on a shared recipe: those that wait, and what became of one's own. */
export function Suggested({ team, item, onRead, onClear }: { team: Team; item: TeamRecipe; onRead: (s: Suggestion) => void; onClear: (s: Suggestion) => void }) {
  const rows = team.suggestions.filter((s) => s.item === item.key && (s.mine || !s.answer));
  useFocusStays(rows.map((s) => s.id).join(" "), ".mini-sheet button");
  return rows.length === 0 ? null : (
    <section class="rc-group" aria-label="Suggested changes">
      <div class="lbl rf-lbl">Suggested changes</div>
      {rows.map((s) => (
        <div key={s.key} class="rt-line">
          <span class="rt-say">{suggestionLine(s, item, team)}</span>
          {s.answer && team.canWrite ? <Button size="sm" label={`Clear: ${suggestionLine(s, item, team)}`} onClick={() => onClear(s)}>Clear</Button>
            : <Button size="sm" label={`See the changes ${s.mine ? "you" : s.by} suggested`} onClick={() => onRead(s)}>See the changes</Button>}
        </div>
      ))}
    </section>
  );
}

/** One suggestion, against the recipe as it is now. `own`: the recipe of the person who shares it, who takes or declines. */
export function SuggestionDialog({ suggestion: s, team, item, gone, own, runs, onNewer, onSay, onChanged, onTaken, onDone }: {
  suggestion: Suggestion; team: Team; item: TeamRecipe; gone: boolean; own?: Recipe; /** How many routines run it. */ runs: number;
  onNewer: (s: Suggestion) => void; onSay: Say;
  /** The person's recipe is not what is on screen any more: read it again. */
  onChanged: () => unknown; onTaken: () => void; onDone: () => void;
}) {
  const shared = item.opened.recipe;
  const opened = useMemo(() => suggestedFor(s.opened, shared), [s, item.digest]);
  const taking = (bots: PickedBots) => { try { return own && takeInto(own, opened.recipe, bots); } catch { return undefined; } };
  const start = useMemo(() => (own ? botsFor(own, opened) : {}), [own, opened]);
  const taken = useMemo(() => taking(start), [own, opened]);
  const reviewing = useReview(taken?.show ?? opened.recipe, start);
  const { review, bots } = reviewing;
  const { busy, trying, error } = useTrying();
  const live = team.suggestions.find((x) => x.key === s.key);
  const who = s.mine ? "You" : s.by;
  const newer = !gone && live && live.id !== s.id ? live : undefined;
  // While it is being answered, the answer is not news.
  const over = busy ? null : gone ? "This recipe is not shared any more." : !live ? `${who} took this back.` : newer ? `${who} sent newer changes while you were looking.`
    : live.answer && item.mine ? `You ${live.answer.did === "taken" ? "took" : "declined"} this already.` : null;
  const decides = item.mine && team.canWrite;
  const title = own?.title ?? shared.title;

  const take = () => trying(async () => {
    const next = taking(bots);
    if (!own || !next) return;
    const open = opened.bots.find((n) => !bots[n]?.id);
    if (open !== undefined) throw new Error(`Choose a Bot for step ${open + 1} first.`);
    const now = (await api.list()).find((r) => r.id === own.id);
    if (!now || now.updatedAt !== own.updatedAt || recipeDigest(now) !== recipeDigest(own)) {
      void onChanged();
      throw new Error("Your recipe changed a moment ago. Look at the changes again, then take them.");
    }
    const { back } = await api.replace(next.recipe);
    let unshare: (() => Promise<void>) | undefined, told = true;
    try {
      unshare = await team.shareInstead(item, opened.recipe);
      await team.answer(s, "taken");
    } catch { told = false; }
    onSay(told ? `Took ${s.by}’s changes into “${title}”` : `“${title}” has ${s.by}’s changes, but ${team.name} could not be told. Share the changes from the recipe`, back && (async () => {
      await back();
      await unshare?.();
      await team.answer(s, null);
      return `Put your earlier “${title}” back`;
    }));
    onTaken();
  });
  const decline = () => trying(async () => {
    await team.answer(s, "declined");
    onSay(`Declined ${s.by}’s changes`, async () => { await team.answer(s, null); return `${s.by}’s changes wait for you again`; });
    onDone();
  });
  const withdraw = () => trying(async () => { await team.withdraw(s); onSay("Took back your suggestion"); onDone(); });
  const close = () => { if (!busy) onDone(); };

  const moved = own && !gone && (s.on !== item.digest || !sameAsShared(own, item));
  const already = own && taken && recipeDigest(own) === recipeDigest(taken.recipe);
  return (
    <Dialog title={s.mine ? "Changes you suggested" : `Changes from ${s.by}`} width={540} onClose={close} sub={`For “${title}”, ${s.waiting && team.offline ? "not sent yet" : `sent ${whenWords(s.at, Date.now())}`}`}
      footer={decides ? <><Button onClick={() => void decline()} disabled={busy || !!over}>Decline</Button>{own && <Button kind="primary" icon="check" onClick={() => void take()} disabled={busy || !!over || !taken || typeof review === "string"}>{busy ? "Working…" : "Take the changes"}</Button>}</>
        : <>{s.mine && team.canWrite && !live?.answer && <Button kind="ghost" onClick={() => void withdraw()} disabled={busy || !!over}>Take it back</Button>}<Button onClick={close} disabled={busy}>Close</Button></>}>
      <div class="rf">
        {over && <div class="rf-note" role="status"><Icon name="warn" size={14} /><span class="rt-say">{over}</span>{newer && <Button size="sm" onClick={() => onNewer(newer)}>Show them</Button>}</div>}
        {s.note && <div class="rv-text" dir="auto">{s.note}</div>}
        {decides && !own && <div class="rc-sub">Your own recipe is gone, so there is nothing to put these changes in.</div>}
        {moved && !over && <div class="rf-note"><Icon name="warn" size={14} /><span>This recipe has changed since {s.by} added a copy. Below is what would change in it as it is now, so newer changes of yours can be undone.</span></div>}
        {already ? <div class="rf-note ok"><Icon name="check" size={14} /><span>Your recipe has these changes already.</span></div>
          : own && !taken ? <ErrorNote error="Your own recipe holds more than can be compared here. Make its steps shorter, then look again." />
          : <Changes label={own ? "What would change in your recipe" : `What would change for ${item.by}`} list={own && taken ? changesIn(own, taken.recipe) : changesIn(shared, opened.recipe)} />}
        {taken?.lost && <div class="rf-note"><Icon name="warn" size={14} /><span>Something only you have, such as a key, is in a part that changes and is not kept there. Fill it in again in Edit if the recipe still needs it.</span></div>}
        {own?.mode === "full" && taken?.recipe.mode === "full" && !already && <div class="rf-note"><Icon name="shield" size={14} /><span>Your recipe is set to “Run every step”, so what this adds runs without asking you.</span></div>}
        {own && !over && <div class="rc-sub">Taking them also changes what you share with {team.name}.</div>}
        {own && <RunsNote runs={runs} what="this recipe" />}
        <section class="rf rt-goes" aria-label="The recipe with these changes">
          <h3 class="rt-goes-t">The recipe with these changes</h3>
          <ReviewBody opened={taken ? { ...opened, recipe: taken.show } : opened} reviewing={reviewing} came={CAME} pick={own && !over ? reviewing.pick : undefined} />
        </section>
        {error}
      </div>
    </Dialog>
  );
}
