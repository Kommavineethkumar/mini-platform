// In the window of a team's rules (TeamRules.tsx): what the team calls things and the colour of its apps (core/teamHabits.ts). What
// its apps already have in common is offered for one press; nothing is agreed on by itself.
import { Button, Chip, ChipGroup, Field, Icon, IconButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Hex } from "../core/app/look";
import { callLine, MAX_TEAM_WORDS, MAX_TEAM_WORD, SOFT_PALETTE, colourName, sharedColour, splitWords, type TeamHabits as Habits, type TeamWord, type WordOffer, wordOffers } from "../core/teamHabits";
import type { TeamApps } from "../core/teamApps";
import { TeamGone } from "./TeamGone";

export type Shown = Pick<TeamApps, "list" | "page">;
interface Props { team: string; habits: Habits & Shown; canWrite: boolean; busy: boolean; run: (work: () => Promise<void>, say?: (text?: string) => void) => Promise<boolean> }

/** The newest few are read: what the team makes now, and no more pages on this device than that. */
const READ = 6;
/** The pages of the apps shown there, oldest first. One that can't be had now is left out. */
async function shownPages(team: Shown): Promise<string[]> {
  const apps = team.list().filter((a) => !a.of).slice(0, READ).reverse();
  return (await Promise.all(apps.map((a) => team.page(a).then((p) => p.html, () => "")))).filter(Boolean);
}

export function TeamWordsPart({ team, habits, canWrite, busy, run: ask }: Props) {
  const all = habits.calls(), full = all.length >= MAX_TEAM_WORDS;
  const [say, setSay] = useState(""), [not, setNot] = useState(""), [gone, setGone] = useState<TeamWord>(), [pages, setPages] = useState<string[]>([]), [error, setError] = useState<string>();
  const run = (work: () => Promise<void>) => ask(work, setError);
  const add = useRef<HTMLDivElement>(null), here = useRef(true);
  useEffect(() => { if (canWrite) void shownPages(habits).then((p) => { if (here.current) setPages(p); }); return () => { here.current = false; }; }, []);
  const toField = () => add.current?.querySelector("input")?.focus();
  const send = () => { if (say.trim()) void run(() => habits.addCall(say, splitWords(not))).then((went) => { if (went) { setSay(""); setNot(""); setGone(undefined); toField(); } }); };
  const remove = (w: TeamWord) => void run(() => habits.dropCall(w.id)).then((went) => { if (went) setGone(w); });
  const undo = () => { const w = gone; if (w) void run(() => habits.addCall(w.say, w.not)).then((went) => { if (went) { setGone(undefined); toField(); } }); };
  const take = (o: WordOffer) => void run(() => habits.addCall(o.say, o.not)).then((went) => { if (went) toField(); });
  const offers = canWrite && !full ? wordOffers(pages, all) : [];
  if (!canWrite && !all.length) return null;
  return (
    <section class="bd-habits" aria-labelledby="bd-habits-words">
      <h3 id="bd-habits-words">Words</h3>
      <p class="muted small">What {team} calls things, so every app says it the same way.</p>
      {all.length > 0 && (
        <ul class="bd-rules" aria-label="Words">
          {all.map((w) => (
            <li key={w.id}>
              <p class="bd-say-body bd-say-text">{callLine(w)}</p>
              <span class="muted small">{w.waiting ? "Waiting to send" : w.by}</span>
              {canWrite && <IconButton icon="x" size={12} label={`Remove the word: ${w.say}`} disabled={busy} onClick={() => remove(w)} />}
            </li>
          ))}
        </ul>
      )}
      {gone && <TeamGone key={gone.id} text={callLine(gone)} busy={busy} onBack={undo} />}
      {canWrite && (full ? <p class="muted small">{MAX_TEAM_WORDS} words is the most a team keeps. Remove one to add another.</p> : (
        <div class="bd-rules-add bd-habits-add" ref={add}>
          <Field label="Say" value={say} onInput={(v) => setSay(v.slice(0, MAX_TEAM_WORD))} onEnter={send} placeholder="job" width="100%" />
          <Field label="Not" value={not} onInput={(v) => setNot(v.slice(0, 140))} onEnter={send} placeholder="task, ticket" width="100%" />
          <Button disabled={busy || !say.trim()} onClick={send}>Add word</Button>
        </div>
      ))}
      {error && <p class="bd-habits-no small" role="alert">{error}</p>}
      {offers.length > 0 && (
        <ChipGroup class="bd-rules-ideas" label={`From ${team}'s apps`}>
          {offers.map((o) => <Chip key={o.say} size="sm" disabled={busy} onClick={() => take(o)}>{callLine(o)}</Chip>)}
        </ChipGroup>
      )}
    </section>
  );
}

export function TeamColourPart({ team, habits, canWrite, busy, run }: Props) {
  const now = habits.colour(), shared = canWrite && !now ? sharedColour(habits.list().filter((a) => !a.of).map((a) => a.mark)) : undefined;
  if (!canWrite && !now) return null;
  const pick = (hex: Hex | "") => { if (hex !== (now?.hex ?? "")) void run(() => habits.setColour(hex)); };
  return (
    <section class="bd-habits" aria-labelledby="bd-habits-colour">
      <h3 id="bd-habits-colour">Colour</h3>
      <p class="muted small">{now ? `New apps in ${team} are ${colourName(now.hex).toLowerCase()}, unless their maker asks for another colour. ${now.by} chose it.` : "Each new app gets a colour that fits it. Pick one to make them look alike."}</p>
      {canWrite && (
        <div class="bd-soft" role="group" aria-label="The colour of new apps">
          <Button size="sm" kind="ghost" pressed={!now} disabled={busy} onClick={() => pick("")}>Each its own</Button>
          {SOFT_PALETTE.map((c) => (
            <button key={c.hex} type="button" class="bd-soft-pick" style={{ "--swatch": c.hex }} aria-pressed={now?.hex === c.hex} aria-label={c.name} title={c.name} disabled={busy} onClick={() => pick(c.hex)}>{now?.hex === c.hex && <Icon name="check" size={14} />}</button>
          ))}
        </div>
      )}
      {shared && (
        <div class="bd-rules-gone small">
          <span>{shared.apps < shared.of ? `${shared.apps} of the ${shared.of}` : shared.of === 2 ? "Both" : `All ${shared.of}`} apps here are {shared.name.toLowerCase()} already.</span>
          <Button size="sm" kind="ghost" disabled={busy} onClick={() => pick(shared.hex)}>Use {shared.name.toLowerCase()}</Button>
        </div>
      )}
    </section>
  );
}
