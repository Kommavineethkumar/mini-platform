// The practice copy (Labs): the page's fields and buttons as Mini's own, the steps they add up to, and how the site might answer.
// Everything here is local; the one button that does something outside is Save as recipe.
import { useEffect, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, IconButton, Segmented } from "@mini/kit";
import { practiceProblem, REPLY_LABEL, stepLine, tryAction, withStep, type Part, type PracticePage, type ReplyKind, type Step } from "../core/practice";
import { closePractice, practiceCopy, practiceOn, savePractice } from "../practice";
import { quietToast } from "../live";
import { mini } from "../mini";
import { useOcclusion } from "../tabActions";
import { useFocusBack } from "./focusFell";

/** What to say when a page could not be copied; nothing once the copy is on screen. */
export function tellPracticeOutcome(outcome: "open" | "unavailable" | "empty"): void {
  if (outcome === "unavailable") mini.ui.toastError("This page can't be copied here.");
  else if (outcome === "empty") quietToast("This page has no field or button an action could use.");
}

const LIST = { display: "grid", gap: "var(--sp-2)", margin: 0, padding: 0, listStyle: "none" } as const;
const PAGE = { ...LIST, maxHeight: 280, overflow: "auto", padding: "var(--sp-3)", border: "1px solid var(--hair2)", borderRadius: "var(--r-md)" } as const;
const REPLIES = (Object.keys(REPLY_LABEL) as ReplyKind[]).map((value) => ({ value, label: REPLY_LABEL[value] }));

function PartRow({ part, text, onUse }: { part: Part; text: string; onUse: (text?: string) => void }) {
  if (part.kind === "heading") return <li><strong>{part.name}</strong></li>;
  if (part.blocked) return <li class="muted">{part.name}: {part.blocked}</li>;
  if (part.kind === "field" || part.kind === "choice") {
    return <li><Field label={part.name} value={text} onInput={onUse} placeholder={part.kind === "choice" ? "The option to choose" : undefined} /></li>;
  }
  return <li><Button size="sm" kind={part.kind === "link" ? "ghost" : undefined} onClick={() => onUse()}>{part.name}</Button></li>;
}

export function PracticeDialog() {
  const page = practiceCopy.value, on = practiceOn.value;
  // Turning the lab off drops the copy too.
  useEffect(() => { if (!on) closePractice(); }, [on]);
  return page && on ? <Copy key={page.url} page={page} /> : null;
}

function Copy({ page }: { page: PracticePage }) {
  useOcclusion(true, "practice");
  const [steps, setSteps] = useState<Step[]>([]);
  const [title, setTitle] = useState("");
  const [reply, setReply] = useState<ReplyKind>("works");
  const [says, setSays] = useState("");
  const [busy, setBusy] = useState(false);
  useFocusBack(busy);
  const [error, setError] = useState<string | null>(null);
  const textOf = (key: string) => { const s = steps.find((x) => x.key === key && x.kind !== "press"); return s && s.kind !== "press" ? s.text : ""; };
  const setAsk = (at: number, ask: boolean) => setSteps((all) => all.map((s, i) => (i === at ? { ...s, ask } : s)));
  const tried = tryAction(page, steps, { kind: reply, says });
  const problem = practiceProblem(title, steps);

  const save = async () => {
    setBusy(true); setError(null);
    try { await savePractice(title, steps); quietToast(`Saved “${title.trim()}” in Recipes`); closePractice(); }
    catch (e) { setError((e as Error).message || "Recipes did not save it."); setBusy(false); }
  };

  return (
    <Dialog title="Practice copy" sub={`${page.site}'s fields and buttons. Nothing you do here reaches the site.`} width={560} onClose={closePractice}
      footer={<><Button onClick={closePractice} disabled={busy}>Cancel</Button><Button kind="primary" onClick={() => void save()} disabled={busy || !!problem} title={problem ?? undefined}>{busy ? "Saving…" : "Save as recipe"}</Button></>}>
      <div style={{ display: "grid", gap: "var(--sp-4)" }}>
        <section aria-label="The page">
          <ul style={PAGE}>{page.parts.map((p) => <PartRow key={p.key} part={p} text={textOf(p.key)} onUse={(text) => setSteps((all) => withStep(all, p, text))} />)}</ul>
          {page.more > 0 && <p class="muted">{page.more} more parts of this long page are not shown.</p>}
        </section>
        <section aria-label="Your action">
          {steps.length === 0 ? <p class="muted">Fill in a field or press a button above. Each one becomes a step.</p> : (
            <ol style={LIST}>
              {steps.map((s, i) => (
                <li key={`${i}-${s.key}`} data-state={tried.steps[i]?.state}>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
                    <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{i + 1}. {stepLine(s)}</span>
                    <IconButton icon="x" label={`Remove step ${i + 1}`} onClick={() => setSteps((all) => all.filter((_, at) => at !== i))} />
                  </div>
                  <Checkbox checked={s.ask} onChange={(v) => setAsk(i, v)} label={s.kind === "press" ? "Ask me before this press" : "Ask me for this text each time"} />
                </li>
              ))}
            </ol>
          )}
        </section>
        {steps.length > 0 && (
          <section aria-label="How it would go" style={{ display: "grid", gap: "var(--sp-2)" }}>
            <span class="lbl" aria-hidden="true" style={{ marginBottom: 0 }}>If the site</span>
            <Segmented kind="choice" label="If the site" items={REPLIES} value={reply} onChange={setReply} />
            {reply !== "signin" && <Field label="What the page says then" value={says} onInput={setSays} placeholder={reply === "works" ? "Ticket created" : "You have reached your limit"} hint="An example of yours. Mini doesn't know what the site really answers." />}
            <p role="status" style={{ margin: 0 }}>{tried.result}</p>
          </section>
        )}
        <Field label="Name" value={title} onInput={setTitle} placeholder="Create a ticket" />
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
