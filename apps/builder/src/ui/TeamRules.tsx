// "Rules for <team>'s apps" (core/teamRules.ts): on Start what they are, and the window where anyone there adds or removes one. In
// an app, its maker can also turn them off for that app, or have it brought in line with them. The team's words and colour are in
// the same window (TeamHabits.tsx).
import { ago, Banner, Button, Checkbox, Chip, ChipGroup, Dialog, Field, IconButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { hasNote, MAX_NOTE_CHARS } from "../core/appnotes";
import { colourName, otherwiseLine, type TeamHabits } from "../core/teamHabits";
import { habitsLine, MAX_RULES, RULE_STARTERS, type TeamRule, type TeamRules as Rules } from "../core/teamRules";
import { TeamGone } from "./TeamGone";
import { type Shown, TeamColourPart, TeamWordsPart } from "./TeamHabits";
import "./TeamApps.css";

export interface TeamRulesProps { team: string; rules: Rules & TeamHabits & Shown; canWrite: boolean }

export function TeamRulesNote({ team, rules, canWrite, onOpen }: TeamRulesProps & { onOpen: () => void }) {
  const line = habitsLine(rules.rules(), rules.calls(), colourName(rules.colour()?.hex));
  if (!line && !canWrite) return null;
  return (
    <section class="bd-apps bd-team-rules" aria-labelledby="bd-team-rules-h">
      <div class="bd-apps-head">
        <h2 id="bd-team-rules-h" class="bd-apps-h">Rules for {team}'s apps</h2>
        <Button size="sm" kind="ghost" label={`${line ? canWrite ? "See or change" : "See" : "Add"} the rules for ${team}'s apps`} onClick={onOpen}>{line ? canWrite ? "See or change" : "See them" : "Add rules"}</Button>
      </div>
      <p class="muted small">{line ? `${line}.` : `Say what every app made in ${team} should have in common, like its colour or what a customer is called.`}</p>
    </section>
  );
}

export interface TeamRulesDialogProps extends TeamRulesProps {
  /** The person's app that is open: whether it keeps to the rules, and a way to bring it in line. */
  app?: { name: string; keeps: boolean; onKeep: (keeps: boolean) => void; /** What it says that the team says otherwise. */ says?: readonly { say: string; said: string }[]; onInLine?: () => void; /** It could have the team's colour, and has another. */ onColour?: () => void };
  onClose: () => void;
}

/** Re-rendered by its owner whenever the team's room changes. */
export function TeamRulesDialog({ team, rules, canWrite, app, onClose }: TeamRulesDialogProps) {
  const all = rules.rules(), full = all.length >= MAX_RULES;
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<string>(), [gone, setGone] = useState<string>();
  const add = useRef<HTMLDivElement>(null);
  // What went wrong is said where it was asked: at the top, or under the words.
  const run = async (work: () => Promise<void>, say: (text?: string) => void = setError): Promise<boolean> => {
    if (busy) return false;
    setBusy(true); say(undefined);
    try { await work(); return true; } catch (e) { say(e instanceof Error ? e.message : "That didn't work. Try again in a moment."); return false; } finally { setBusy(false); }
  };
  const toField = () => add.current?.querySelector("input")?.focus();
  const send = () => { if (text.trim()) void run(() => rules.addRule(text)).then((went) => { if (went) { setText(""); setGone(undefined); toField(); } }); };
  const remove = (r: TeamRule) => void run(() => rules.dropRule(r.id)).then((went) => { if (went) setGone(r.text); });
  const undo = () => { const t = gone; if (t) void run(() => rules.addRule(t)).then((went) => { if (went) { setGone(undefined); toField(); } }); };
  // Not on the first rule's Remove, where the window would otherwise put the keyboard.
  useEffect(toField, []);
  const ideas = canWrite && all.length < 3 ? RULE_STARTERS.filter((s) => !hasNote(all.map((r) => r.text), s)) : [];
  return (
    <Dialog title={`Rules for ${team}'s apps`} width={460} onClose={onClose}
      sub={`Builder keeps to these in every app that someone makes in ${team}. ${canWrite ? "Anyone here can change them." : "You can read them, but not change them."}`}
      footer={<Button onClick={onClose}>Close</Button>}>
      {error && <Banner tone="warn" role="alert" title={error} onDismiss={() => setError(undefined)} />}
      {all.length > 0 ? (
        <ul class="bd-rules" aria-label="Rules">
          {all.map((r) => (
            <li key={r.id}>
              <div class="bd-say-body"><p class="bd-say-text">{r.text}</p><p class="muted small">{r.by} · <span class="num">{r.waiting ? "Waiting to send" : ago(r.at)}</span></p></div>
              {canWrite && <IconButton icon="x" size={12} label={`Remove the rule: ${r.text}`} disabled={busy} onClick={() => remove(r)} />}
            </li>
          ))}
        </ul>
      ) : <p class="muted small">There are no rules yet.</p>}
      {gone && <TeamGone key={gone} text={gone} busy={busy} onBack={undo} />}
      {canWrite && (full ? <p class="muted small">{MAX_RULES} rules is the most a team keeps. Remove one to add another.</p> : (
        <div class="bd-rules-add" ref={add}>
          <Field ariaLabel="A new rule" value={text} onInput={(v) => setText(v.slice(0, MAX_NOTE_CHARS))} onEnter={send} placeholder="For example: say technician, not user" width="100%" />
          <Button disabled={busy || !text.trim()} onClick={send}>Add rule</Button>
        </div>
      ))}
      {!full && ideas.length > 0 && (
        <ChipGroup class="bd-rules-ideas" label="Ideas to start from">
          {ideas.map((s) => <Chip key={s} size="sm" onClick={() => { setText(s); toField(); }}>{s}</Chip>)}
        </ChipGroup>
      )}
      <TeamWordsPart team={team} habits={rules} canWrite={canWrite} busy={busy} run={run} />
      <TeamColourPart team={team} habits={rules} canWrite={canWrite} busy={busy} run={run} />
      {app && (all.length > 0 || rules.calls().length > 0 || app.onColour) && (
        <div class="bd-rules-app">
          {(all.length > 0 || rules.calls().length > 0) && <Checkbox checked={app.keeps} onChange={app.onKeep} label={`Keep to them in ${app.name || "this app"}`} sub="From your next change on. Turn this off for an app that has to be different." />}
          {app.keeps && Boolean(app.says?.length) && <p class="small">{otherwiseLine(team, app.says ?? [])}</p>}
          {app.keeps && (
            <div class="bd-soft">
              {app.onInLine && (all.length > 0 || Boolean(app.says?.length)) && <Button size="sm" title="Puts the ask in the box, for you to send" onClick={app.onInLine}>Bring this app in line…</Button>}
              {app.onColour && <Button size="sm" onClick={app.onColour}>Use the team's colour</Button>}
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
