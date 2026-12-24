import { useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Segmented, TextArea } from "@mini/kit";
import { ANSWER_MOST, ASK_MOST, CHOICES_MOST, nameFor, questionSource, readQuestion, type Kind } from "../core/questions";
import { cleanLine, secretLine } from "../core/teamPages";

const KINDS: { value: Kind; label: string }[] = [{ value: "number", label: "A number" }, { value: "text", label: "A short text" }, { value: "choice", label: "One of a few" }];

interface Props {
  /** The team's name. */
  team: string;
  offline: boolean;
  /** Why a script here could not read the answer by this name, or "". */
  taken(name: string): string;
  onAdd(source: string): Promise<void>;
  onClose(): void;
}

/** Writes a question for a shared page. Nothing goes to the team before the press. */
export function AskTeam({ team, offline, taken, onAdd, onClose }: Props) {
  const [ask, setAsk] = useState("");
  const [kind, setKind] = useState<Kind>("number");
  const [list, setList] = useState("");
  /** Follows the question until the person writes one of their own. */
  const [own, setOwn] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = own ?? (ask.trim() ? nameFor(ask, (n) => !taken(n)) : "");
  const choices = kind === "choice" ? [...new Set(list.split("\n").map((c) => cleanLine(c, ANSWER_MOST).trim()).filter(Boolean))] : [];
  const wrong = name ? taken(name) : "";
  const many = choices.length > CHOICES_MOST ? `At most ${CHOICES_MOST} choices.` : "";
  const ready = !!ask.trim() && !!name && !wrong && !many && (kind !== "choice" || choices.length > 1);
  const add = async () => {
    if (!ready || busy) return;
    const source = questionSource({ ask, name, kind, choices });
    if (secretLine(source)) return setError("Something here looks like a secret, so it was not added. Take it out first.");
    if (!readQuestion(source)) return setError("This is too long for one question. Make the choices shorter.");
    setBusy(true);
    setError("");
    try { await onAdd(source); } catch (e) { setError(e instanceof Error ? e.message : "The question could not be added. Try again."); setBusy(false); }
  };
  return (
    <Dialog title="Ask the team" width={440} typed={[ask, list, own]} onClose={() => { if (!busy) onClose(); }}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy || !ready} onClick={() => void add()}>Add the question</Button></>}>
      <div class="sf-share">
        <p class="sf-p">Everyone who can change this page in {team} can fill in the answer. There is one answer for all, and scripts on this page can use it.</p>
        <Field label="Question" value={ask} placeholder="Budget for May" onInput={(v) => { setError(""); setAsk(Array.from(v).slice(0, ASK_MOST).join("")); }} />
        <Segmented kind="choice" label="The answer is" items={KINDS} value={kind} onChange={setKind} />
        {kind === "choice" && <TextArea label="Choices, one on each line" rows={4} value={list} onInput={(v) => { setError(""); setList(v); }} error={many} hint="At least two." />}
        <Field label="Name in scripts" mono value={name} onInput={(v) => setOwn(v.trim())} error={wrong || undefined} hint={name ? <>As in <code>{kind === "number" ? `${name} * 2` : `print(${name})`}</code></> : "It follows your question."} />
        <p class="sf-muted">To let each person give an answer of their own, start a Quick poll in Tools.</p>
        {offline && <p class="sf-muted" role="status">You are offline. It goes to the team when you are back online.</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
