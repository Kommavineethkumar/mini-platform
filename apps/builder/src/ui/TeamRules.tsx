// "Rules for <team>'s apps" (core/teamRules.ts): on Start what they are, and the window where anyone there adds or removes one. In
// an app, its maker can also turn them off for that app, or have it brought in line with them.
import { ago, Banner, Button, Checkbox, Chip, ChipGroup, Dialog, Field, IconButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { hasNote, MAX_NOTE_CHARS } from "../core/appnotes";
import { MAX_RULES, RULE_STARTERS, rulesLine, type TeamRule, type TeamRules as Rules } from "../core/teamRules";
import "./TeamApps.css";

export interface TeamRulesProps { team: string; rules: Rules; canWrite: boolean }

export function TeamRulesNote({ team, rules, canWrite, onOpen }: TeamRulesProps & { onOpen: () => void }) {
  const all = rules.rules();
  if (!all.length && !canWrite) return null;
  return (
    <section class="bd-apps bd-team-rules" aria-labelledby="bd-team-rules-h">
      <div class="bd-apps-head">
        <h2 id="bd-team-rules-h" class="bd-apps-h">Rules for {team}'s apps</h2>
        <Button size="sm" kind="ghost" label={`${all.length ? canWrite ? "See or change" : "See" : "Add"} the rules for ${team}'s apps`} onClick={onOpen}>{all.length ? canWrite ? "See or change" : "See them" : "Add rules"}</Button>
      </div>
      <p class="muted small">{all.length ? `${rulesLine(all)}.` : `Say what every app made in ${team} should have in common, like how dates are written.`}</p>
    </section>
  );
}

export interface TeamRulesDialogProps extends TeamRulesProps {
  /** The person's app that is open: whether it keeps to the rules, and a way to bring it in line. */
  app?: { name: string; keeps: boolean; onKeep: (keeps: boolean) => void; onInLine?: () => void };
  onClose: () => void;
}

/** Re-rendered by its owner whenever the team's room changes. */
export function TeamRulesDialog({ team, rules, canWrite, app, onClose }: TeamRulesDialogProps) {
  const all = rules.rules(), full = all.length >= MAX_RULES;
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<string>(), [gone, setGone] = useState<string>();
  const add = useRef<HTMLDivElement>(null), back = useRef<HTMLDivElement>(null);
  const run = async (work: () => Promise<void>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true); setError(undefined);
    try { await work(); return true; } catch (e) { setError(e instanceof Error ? e.message : "That didn't work. Try again in a moment."); return false; } finally { setBusy(false); }
  };
  const toField = () => add.current?.querySelector("input")?.focus();
  const send = () => { if (text.trim()) void run(() => rules.addRule(text)).then((went) => { if (went) { setText(""); setGone(undefined); toField(); } }); };
  const remove = (r: TeamRule) => void run(() => rules.dropRule(r.id)).then((went) => { if (went) setGone(r.text); });
  const undo = () => { const t = gone; if (t) void run(() => rules.addRule(t)).then((went) => { if (went) { setGone(undefined); toField(); } }); };
  // The button that was pressed is gone with its line: the keyboard goes to the way back.
  useEffect(() => { if (gone) back.current?.querySelector("button")?.focus(); }, [gone]);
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
      {gone && <div class="bd-rules-gone small" role="status" ref={back}><span>Removed “{gone}”.</span><Button size="sm" kind="ghost" onClick={undo}>Put it back</Button></div>}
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
      {app && all.length > 0 && (
        <div class="bd-rules-app">
          <Checkbox checked={app.keeps} onChange={app.onKeep} label={`Keep to them in ${app.name || "this app"}`} sub="From your next change on. Turn this off for an app that has to be different." />
          {app.keeps && app.onInLine && <Button size="sm" title="Puts the ask in the box, for you to send" onClick={app.onInLine}>Bring this app in line…</Button>}
        </div>
      )}
    </Dialog>
  );
}
