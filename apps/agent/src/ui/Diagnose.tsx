// "What went wrong?" (controllerDiagnose.ts): one sheet with one thing to press at a time. First what is sent and what it costs
// (and the switch, while it is off), then the answer in three plain lines. What to do next is the person's: a message for the
// message box, or a change that opens in the bot's settings unsaved.
import { Button, LinkButton, Select, Sheet, Spinner } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { costPhrase, dropText, noModelWords } from "./backgroundWords";
import type { Controller, UiState } from "./controller";
import { copyText } from "./copy";
import { askLabel, DIAGNOSE_TITLE, isFailure, NONE_WORDS, NOTE_WORDS, offLine, roomLine, sendsLine, UNFIT_WORDS } from "./diagnoseWords";
import { ERROR_CLASS_WORDS, toolWords } from "./runHealth";
import type { DiagnoseState } from "./uiState";

const stack = (gap: string) => ({ display: "flex", flexDirection: "column", gap } as const);
const row = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-2)" } as const;
const box = { margin: 0, padding: "var(--sp-2)", borderRadius: "var(--r-md)", background: "var(--wash)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const;

/** Text that scrolls in its own box, so the keyboard can scroll it too. */
function Block({ label, text, small }: { label: string; text: string; small?: boolean }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
    <section aria-label={label} tabIndex={0} style={{ ...box, maxHeight: "16em", overflow: "auto", fontSize: small ? "var(--fs-meta)" : undefined, fontFamily: small ? "var(--mono)" : undefined }}>{text}</section>
  );
}

const Part = ({ title, children }: { title: string; children: ComponentChildren }) => (
  <section style={stack("var(--sp-1)")}>
    <h3 style={{ margin: 0, fontSize: "inherit", fontWeight: "var(--fw-semibold)" }}>{title}</h3>
    {children}
  </section>
);

/** The exact text, both halves of it, behind one disclosure. */
function Sends({ d }: { d: DiagnoseState }) {
  if (!d.sends) return null;
  return (
    <Part title="What is sent">
      <div>{sendsLine(!!d.bot)}</div>
      <details>
        <summary>See exactly what is sent</summary>
        <div style={{ ...stack("var(--sp-2)"), paddingTop: "var(--sp-2)" }}>
          <Block label="About this run" text={d.sends.user} small />
          <div class="muted">With it goes Mini's question, the same every time:</div>
          <Block label="Mini's question" text={d.sends.system} small />
          <div class="muted">About {d.sends.approxTokens.toLocaleString("en-US")} tokens. {dropText(d.sends.dropped)}{d.sends.shortened ? " Only the start of the bot's instructions fits." : ""}</div>
        </div>
      </details>
    </Part>
  );
}

/** The price and the one button: ask, run anyway, or turn it on first. */
function Ask({ c, d }: { c: Controller; d: DiagnoseState }) {
  const m = d.model;
  const busy = d.phase === "turning_on";
  if (d.phase === "asking") {
    return <div key="asking" style={row}><Spinner size={14} /><span role="status">Asking {m?.label}…</span><Button size="sm" onClick={() => c.diagnoseAct((a) => a.stop())}>Stop</Button></div>;
  }
  const problem = d.problem ? noModelWords[d.problem] : undefined;
  if (!m) return <div role="status">{problem ?? noModelWords.none_known} {d.problem === "none_known" ? "Add one in Settings › Agent › Models." : ""}</div>;
  const room = roomLine(d);
  if (!d.on) {
    return (
      <div key="off" style={stack("var(--sp-2)")}>
        {/* Always here, so that a problem that comes with a press is read out. */}
        <div role="status" class={problem ? undefined : "sr-only"}>{problem}</div>
        <div>{offLine(m.label, m.usd, d.capUsd)}</div>
        <div class="muted">{m.rates}</div>
        {d.options.length > 1 && <Select label="Model" value={m.key} disabled={busy} options={d.options.map((o) => ({ value: o.key, label: `${o.label}, ${costPhrase(o.usd)}` }))} onChange={(key) => c.diagnoseAct((a) => a.pick(key))} />}
        <div style={row}><Button kind="primary" disabled={busy} onClick={() => c.diagnoseAct((a) => a.turnOn())}>{busy ? "Turning on…" : "Turn on"}</Button><span class="muted">This sends nothing yet.</span></div>
      </div>
    );
  }
  return (
    <div key="on" style={stack("var(--sp-2)")}>
      {room && <div>{room}</div>}
      {(d.room === "fits" || d.room === "over") && <div style={row}><Button kind="primary" onClick={() => c.diagnoseAct((a) => a.ask(d.room === "over"))}>{askLabel(m.label, m.usd, d.room === "over")}</Button></div>}
    </div>
  );
}

function Answer({ c, s, d, composer }: { c: Controller; s: UiState; d: DiagnoseState; composer: boolean }) {
  const [copied, setCopied] = useState<"yes" | "no">();
  const a = d.answer;
  if (!a) return null;
  const here = composer && !d.bot && s.conv?.id === d.convId;
  const copy = async (text: string) => setCopied(await copyText(text) ? "yes" : "no");
  return (
    <>
      <Part title="What likely went wrong"><div>{a.cause}</div></Part>
      <Part title="Why">
        <div>{a.why}</div>
        {!!d.looked?.length && <div class="muted">Steps it points at: {d.looked.map((x) => `${toolWords(x.action, s.actions)}${x.failed ? " (failed)" : ""}`).join(", ")}</div>}
      </Part>
      <Part title="What to do"><div>{a.todo}</div></Part>
      {a.prompt && (
        <Part title="A message you can send">
          <Block label="A message you can send" text={a.prompt} />
          <div style={row}>
            {here && <Button kind="primary" onClick={() => c.diagnoseAct((x) => x.toComposer())}>Put it in the message box</Button>}
            <Button kind={here ? undefined : "primary"} onClick={() => void copy(a.prompt ?? "")}>Copy</Button>
            <span role="status" class="muted">{copied === "yes" ? "Copied." : ""}</span>
            {copied === "no" && <span role="alert">Could not copy.</span>}
          </div>
          <div class="muted">Nothing is sent until you send it. It does not undo what the run already did.</div>
        </Part>
      )}
      {d.change && (
        <Part title={`A small change to ${d.bot?.name || "the bot"}'s instructions`}>
          <div class="muted">Now</div>
          <Block label="Now" text={d.change.before || "(empty)"} />
          <div class="muted">With the change</div>
          <Block label="With the change" text={d.change.after || "(this text is taken out)"} />
          <div style={row}><Button kind="primary" onClick={() => c.diagnoseAct((x) => x.toStudio())}>Open it in the bot's settings</Button></div>
          <div class="muted">Nothing changes until you press Save there, and History there can bring the earlier version back.</div>
        </Part>
      )}
      {d.unfit && <div class="muted">{UNFIT_WORDS[d.unfit](!!d.bot)}</div>}
      <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>
        Answered by {d.answeredBy}{d.answeredUsd === undefined ? "" : ` for ${costPhrase(d.answeredUsd)}`}, from the summary alone. It can be wrong.{" "}
        <LinkButton tone="muted" onClick={() => c.diagnoseAct((x) => x.again())}>Ask again</LinkButton>
      </div>
    </>
  );
}

/** `composer`: this view has a message box, so the suggested message can go in it. */
export function DiagnoseSheet({ c, s, composer = false }: { c: Controller; s: UiState; composer?: boolean }) {
  const d = s.diagnose;
  const body = useRef<HTMLDivElement>(null);
  const phase = d?.phase;
  const on = d?.on;
  // The button that was pressed goes with its step, so focus follows to what came of it. Never onto the next button: a held
  // Enter would press it, and that one spends.
  useEffect(() => {
    const root = body.current;
    const at = document.activeElement as HTMLButtonElement | null;
    if (root && phase !== "loading" && (!at || at === document.body || at.disabled)) root.focus();
  }, [phase, on]);
  if (!d) return null;
  const note = d.note && (d.phase === "ready" || d.phase === "turning_on") ? NOTE_WORDS[d.note] : undefined;
  return (
    <Sheet title={DIAGNOSE_TITLE} sub={d.title} label={DIAGNOSE_TITLE} width={520} onClose={() => c.diagnoseAct((a) => a.close())}>
      <div ref={body} tabIndex={-1} style={{ ...stack("var(--sp-4)"), outline: "none" }}>
        {d.phase === "loading" ? <div role="status" class="muted"><Spinner size={12} /> Reading the run…</div>
          : d.phase === "unavailable" ? <div role="status">{NONE_WORDS[d.none ?? "unread"]}</div>
          : d.phase === "answered" ? <Answer c={c} s={s} d={d} composer={composer} />
          : (
            <>
              {note && d.note && <div role={isFailure(d.note) ? "alert" : "status"}>{note}{d.note === "failed" && d.error && d.error !== "unknown" ? ` (${ERROR_CLASS_WORDS[d.error]})` : ""}</div>}
              <Sends d={d} />
              <Ask c={c} d={d} />
            </>
          )}
      </div>
    </Sheet>
  );
}
