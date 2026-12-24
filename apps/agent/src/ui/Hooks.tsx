// Your rules (the header's More, ⌘K): the rules a person wrote in their own words (Rules.tsx), then the ready-made ones, which
// are hooks behind a switch each, and below them when any of them was used. A project's own commands come first when they wait for a yes, with the exact commands in sight. Hooks a person wrote
// themselves, and answers already given, sit under "More" (docs/dev/SIMPLE_FIRST.md). Loaded on first use.
import { Button, Empty, ErrorNote, SettingRow, Sheet, Spinner, Toggle, ago, textPx } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { HookLogEntry, HookOutcome } from "../core/hook-log";
import type { ProjectHooks } from "../core/hook-projects";
import { READY_HOOKS, readyHook } from "../core/ready-hooks";
import type { PersonRule } from "../core/person-rules";
import type { HookEvent } from "../core/types";
import { toolNameWords } from "../core/virtual-names";
import { openView } from "./common";
import type { Controller, UiState } from "./controller";
import type { RulesRead } from "./controllerRules";
import { RuleList } from "./Rules";
import "./hooks.css";

const DID: Record<HookOutcome, string> = {
  asked: "Asked you first", stopped: "Stopped a step", checked: "Had the work checked", changed: "Changed a step", added: "Added a note for the agent",
  ran: "Ran", followed: "The agent kept to it", failed: "Did not work", paused: "Failed 3 times and was left out",
};
const WHEN: Record<HookEvent, string> = {
  SessionStart: "When a chat starts", UserPromptSubmit: "When you send a message", PreToolUse: "Before a step", PostToolUse: "After a step",
  Stop: "When a task ends", SubagentStop: "When a helper ends", PreCompact: "Before a chat is summarized", Notification: "When Mini needs you",
};
const FEW = 5;
const small = { fontSize: textPx(12.5) };

type Project = ProjectHooks & { here: boolean };

/** The step an entry is about, in the words the chat uses; "" when it was not about one. */
export function stepWords(action: string | undefined, actions: UiState["actions"]): string {
  if (!action) return "";
  return actions?.find((a) => a.id === action)?.title ?? toolNameWords(action.replace(/^agent\./, "").replace(/\.v\d+$/, "").replace(/\./g, "_"));
}

function Commands({ p }: { p: Project }) {
  return (
    <ul class="hk-commands" aria-label="Commands">
      {p.commands.map((c, i) => <li key={i}><div class="muted" style={small}>{WHEN[c.event] ?? c.event}</div><pre class="mem-file" tabIndex={0}>{c.line}</pre></li>)}
    </ul>
  );
}

function Waiting({ p, busy, onAnswer }: { p: Project; busy: boolean; onAnswer: (choice: "allow" | "skip") => void }) {
  const name = p.name ?? (p.here ? "This project" : "Another project");
  return (
    <section class="card hk-waiting" aria-label={`${name} wants to run commands`}>
      <div style={{ fontWeight: 600 }}>{name} wants to run commands on this computer</div>
      <div style={small}>They came with the project’s files. Allow them only if you trust who made it.</div>
      <Commands p={p} />
      <div class="hk-row">
        <Button size="sm" kind="primary" disabled={busy} onClick={() => onAnswer("allow")}>Allow these commands</Button>
        <Button size="sm" disabled={busy} onClick={() => onAnswer("skip")}>Work without them</Button>
      </div>
      <div class="muted" style={small}>Until you choose, the steps they check stay stopped. Mini asks again if a command changes.</div>
    </section>
  );
}

function Entry({ c, s, e, rules }: { c: Controller; s: UiState; e: HookLogEntry; rules: readonly PersonRule[] }) {
  const step = stepWords(e.action, s.actions);
  const chat = e.conversationId ? s.convs.find((x) => x.id === e.conversationId) : undefined;
  const mine = e.rule ? rules.find((r) => r.id === e.hook) : undefined;
  const by = e.rule ? (mine ? `“${mine.text}”` : "A rule you removed") : readyHook(e.ready)?.title ?? (e.source === "project" ? `${e.hook}, from the project` : e.hook);
  return (
    <li class="hk-entry">
      <div style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
        <div>{e.outcome === "ran" && step ? "Looked at" : DID[e.outcome]}{step && `: ${step}`}{e.times && e.times > 1 ? ` (${e.times} steps)` : ""}</div>
        <div class="muted" style={small}>{by} · {ago(e.at)}{(e.outcome === "failed" || !e.ready) && e.text ? ` · ${e.text}` : ""}</div>
      </div>
      {chat && <Button size="sm" kind="ghost" label={`Open the chat ${chat.title}`} onClick={() => { c.hooks.close(); void c.open(chat.id); }}>Open chat</Button>}
    </li>
  );
}

export function HooksSheet({ c, s }: { c: Controller; s: UiState }) {
  const [, redraw] = useState(0);
  const [log, setLog] = useState<HookLogEntry[]>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [rules, setRules] = useState<RulesRead>();
  const [lost, setLost] = useState(false);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [said, setSaid] = useState("");
  /** The switch pressed last, shown where it was put while the setting is saved. */
  const [turning, setTurning] = useState<{ name: string; on: boolean }>();
  const live = useRef(true);
  const running = !!s.session.running;
  const loadRules = async () => {
    if (!c.rules) { setRules({ rules: [], uses: {} }); return; }
    try { const r = await c.rules.read(); if (live.current) { setRules(r); setLost(false); } }
    catch { if (live.current) setLost(true); }
  };
  const load = async () => {
    void loadRules();
    try {
      const [l, p] = await Promise.all([c.hooks.log(), c.hooks.projects()]);
      if (live.current) { setLog(l); setProjects(p); }
    } catch {
      if (live.current) { setLog([]); setError("Could not read when your rules were used. Close this and open it again."); }
    }
  };
  // Read again when a task ends: that is when the list below has something new.
  useEffect(() => { void load(); }, [running]);
  useEffect(() => {
    live.current = true;
    const off = c.mini.on("settings", () => { if (live.current) redraw((n) => n + 1); });
    return () => { live.current = false; if (typeof off === "function") off(); };
  }, []);

  const read = c.hooks.read();
  const act = async (work: () => Promise<string | undefined>, failed: string) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    setSaid("");
    try { const words = await work(); if (live.current && words) setSaid(words); }
    catch { if (live.current) setError(failed); }
    finally { if (live.current) { setBusy(false); setTurning(undefined); } }
  };
  const turn = (name: string, on: boolean) => {
    if (busy) return;
    setTurning({ name, on });
    void act(async () => { await c.hooks.turn(name, on); return running ? "Saved. It counts from your next message." : undefined; }, "Could not save that. Nothing was changed.");
  };
  const answer = (p: Project, choice: "allow" | "skip" | undefined) => void act(async () => {
    const kept = await c.hooks.answer(p, choice);
    await load();
    if (!kept) return "This project’s commands have changed. Read them again before you choose.";
    return choice === "allow" ? "Allowed. They run from your next message." : choice === "skip" ? "Mini works without them from your next message." : undefined;
  }, "Could not save your answer. Nothing was changed.");
  const openSetting = () => openView(c, { app: "core", view: "library", params: { appId: "dev.mini.agent", section: "settings", row: "hooks" } });

  const waiting = projects.filter((p) => !p.choice);
  const answered = projects.filter((p) => p.choice);
  const shown = all ? log : log?.slice(0, FEW);
  return (
    <Sheet title="Your rules" sub="The agent keeps to these in every app, chat, bot and scheduled job." width={560} onClose={() => c.hooks.close()} label="Your rules">
      <div class="hk-sheet">
        {error && <ErrorNote error={error} />}
        <div role="status" class={said ? "muted" : "visually-hidden"} style={small}>{said}</div>
        {waiting.map((p) => <Waiting key={p.key} p={p} busy={busy} onAnswer={(choice) => answer(p, choice)} />)}
        {lost
          ? <Empty icon="warn" title="Your rules cannot be read" sub="Until that is put right, the agent only reads and changes nothing." action={<><Button size="sm" kind="primary" onClick={() => void loadRules()}>Try again</Button><Button size="sm" disabled={busy} onClick={() => void act(async () => { await c.rules.startOver(); await loadRules(); return "You start again with no rules."; }, "Could not start over.")}>Remove all my rules</Button></>} />
          : rules ? c.rules && <RuleList c={c} s={s} rules={rules.rules} uses={rules.uses} onRules={(next) => setRules((r) => ({ uses: r?.uses ?? {}, rules: next }))} /> : <Spinner />}
        {read.broken
          ? <Empty icon="warn" title="Your own hooks cannot be read" sub="Until that is put right, Mini only reads and changes nothing." action={<Button size="sm" kind="primary" onClick={openSetting}>Open the setting</Button>} />
          : <details class="ag-fold" open={read.on.size > 0 || !rules?.rules.length || undefined}>
              <summary>Ready-made rules</summary>
              {READY_HOOKS.map((h, i) => (
                <SettingRow key={h.name} first={i === 0} title={h.title} sub={h.sub}
                  control={<Toggle label={h.title} disabled={busy} on={turning?.name === h.name ? turning.on : read.on.has(h.name)} onChange={(on) => turn(h.name, on)} />} />
              ))}
              <div class="muted" style={small}>A check reads the step itself. It cannot see what a script does once it runs.</div>
            </details>}
        {log === undefined ? <Spinner /> : (log.length > 0 || read.on.size > 0 || !!rules?.rules.length) && (
          <section aria-label="When they were used">
            <div class="hk-row"><h3 class="hk-h">When they were used</h3><span style={{ flex: 1 }} />
              {log.length > 0 && <Button size="sm" kind="ghost" disabled={busy} onClick={() => void act(async () => { await c.hooks.clearLog(); await load(); return undefined; }, "Could not clear the list.")}>Clear</Button>}</div>
            {shown?.length
              ? <ul class="hk-list">{shown.map((e) => <Entry key={e.id} c={c} s={s} e={e} rules={rules?.rules ?? []} />)}</ul>
              : <div class="muted" style={small}>Nothing yet. When a rule stops a step or asks you, it shows here.</div>}
            {log.length > FEW && <Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${log.length}`}</Button>}
          </section>
        )}
        <details class="ag-fold">
          <summary>More</summary>
          <div class="hk-sheet" style={{ marginTop: "var(--sp-2)" }}>
            <ul class="hk-about muted" style={small}>
              <li>Mini checks each step itself where a rule names a time, a person, an app, a website or an amount. The agent reads every rule too.</li>
              <li>On a website, inside a script, and in other assistants such as Claude Code, only the agent’s reading holds a rule.</li>
              <li>Only you can write or change a rule. It never lets the agent skip a question Mini would ask you.</li>
              <li>Memory is what the agent knows about you. A setup is a set of choices for one kind of work. Rules hold everywhere.</li>
            </ul>
            {answered.map((p) => (
              <details key={p.key} class="ag-fold">
                <summary>{p.name ?? (p.here ? "This project" : "Another project")}: {p.choice === "allow" ? "commands allowed" : "working without its commands"}</summary>
                <Commands p={p} />
                <Button size="sm" disabled={busy} onClick={() => answer(p, undefined)}>Choose again</Button>
              </details>
            ))}
            {read.own.length > 0 && <div><div class="muted" style={small}>Hooks you wrote yourself</div><ul class="hk-list">{read.own.map((o, i) => <li key={i} class="hk-entry"><span style={{ overflowWrap: "anywhere" }}>{o.id}</span><span class="muted" style={small}>{WHEN[o.event]}</span></li>)}</ul></div>}
            <div class="hk-row"><span style={{ ...small, flex: 1 }}>For developers: write hooks of your own.</span><Button size="sm" onClick={openSetting}>Open the setting</Button></div>
          </div>
        </details>
      </div>
    </Sheet>
  );
}
