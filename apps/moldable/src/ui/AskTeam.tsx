import { useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Segmented, TextArea } from "@mini/kit";
import { ANSWER_MOST, ASK_MOST, CHOICES_MOST, answerWords, asksSaid, nameFor, questionSource, readQuestion, said, withQuestion, type Kind } from "../core/questions";
import { cleanLine, secretLine } from "../core/teamPages";

const KINDS: { value: Kind; label: string }[] = [{ value: "number", label: "A number" }, { value: "text", label: "A short text" }, { value: "choice", label: "One of a few" }];

/** Why a change was not taken, and what the snippet says now. `now` is absent when it was deleted. */
export interface Refused { problem: string; now?: string }

interface Props {
  /** The team's name. Absent on a page of the person's own. */
  team?: string;
  offline: boolean;
  /** Why a script here could not read the answer by this name, or "". */
  taken(name: string): string;
  /** Adds a new question. */
  onAdd?(source: string): Promise<void>;
  /** Changes one that is there. */
  change?: {
    /** The snippet it stands in, as the person saw it. */
    source: string;
    /** How many snippets here read its answer by the name it has. */
    readers: number;
    /** Puts `source` there in the place of `over`. */
    onSave(source: string, over: string): Promise<Refused | null>;
  };
  onClose(): void;
}

/** Writes a question for a page, or changes one. Nothing is saved, and nothing goes to a team, before the press. */
export function AskTeam({ team, offline, taken, onAdd, change, onClose }: Props) {
  /** What the question said when the person last saw it: saving goes over that and nothing newer. */
  const [seen, setSeen] = useState(change?.source ?? "");
  const was = change ? readQuestion(seen) : null;
  const [ask, setAsk] = useState(was?.ask ?? "");
  const [kind, setKind] = useState<Kind>(was?.kind ?? "number");
  const [list, setList] = useState(was?.choices.join("\n") ?? "");
  /** Follows the question until the person writes one of their own. One that scripts may read already stays. */
  const [own, setOwn] = useState(was?.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = own ?? (ask.trim() ? nameFor(ask, (n) => !taken(n)) : "");
  const choices = kind === "choice" ? [...new Set(list.split("\n").map((c) => cleanLine(c, ANSWER_MOST).trim()).filter(Boolean))] : [];
  const wrong = name ? taken(name) : "";
  const many = choices.length > CHOICES_MOST ? `At most ${CHOICES_MOST} choices.` : "";
  const asks = questionSource({ ask, name, kind, choices });
  const changed = !was || asks !== questionSource(was);
  const ready = changed && !!ask.trim() && !!name && !wrong && !many && (kind !== "choice" || choices.length > 1);
  const source = was ? withQuestion(seen, { ask, name, kind, choices }) : asks;
  const answer = answerWords(was), lost = ready && answer !== undefined && answerWords(readQuestion(source)) === undefined;
  const readers = ready && was && name !== was.name ? change?.readers ?? 0 : 0;

  /** What the person did not touch follows what is there now; what they wrote stays. */
  const follow = (now: string): string => {
    const next = readQuestion(now);
    if (!was || !next) return "";
    setSeen(now);
    if (ask === was.ask) setAsk(next.ask);
    if (kind === was.kind) setKind(next.kind);
    if (list === was.choices.join("\n")) setList(next.choices.join("\n"));
    if (own === was.name) setOwn(next.name);
    return ` It is now ${asksSaid(next)}, ${next.answer === undefined ? "with no answer" : `and the answer is ${said(next.answer)}`}. What you wrote is still here: save again to use it instead.`;
  };
  const save = async () => {
    if (!ready || busy) return;
    if (secretLine(asks)) return setError(`Something here looks like a secret, so it was not ${was ? "saved" : "added"}. Take it out first.`);
    if (!readQuestion(source)) return setError("This is too long for one question. Make the choices shorter.");
    setBusy(true);
    setError("");
    try {
      const refused = change ? await change.onSave(source, seen) : await onAdd?.(source);
      if (!refused) return;
      setError(refused.problem + (refused.now === undefined || refused.now === seen ? "" : follow(refused.now)));
    } catch (e) { setError(e instanceof Error ? e.message : `The question could not be ${was ? "changed" : "added"}. Try again.`); }
    setBusy(false);
  };
  return (
    <Dialog title={was ? "Change the question" : "Ask the team"} width={440} typed={[ask, list, own, was && kind]} onClose={() => { if (!busy) onClose(); }}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy || !ready} onClick={() => void save()}>{was ? "Save the question" : "Add the question"}</Button></>}>
      <div class="sf-share">
        {!was ? <p class="sf-p" data-tells>Everyone who can change this page in {team} can fill in the answer. There is one answer for all, and scripts on this page can use it.</p>
          : team && <p class="sf-p" data-tells>Everyone in {team} sees the question as you save it.</p>}
        <Field label="Question" value={ask} placeholder="Budget for May" onInput={(v) => { setError(""); setAsk(Array.from(v).slice(0, ASK_MOST).join("")); }} />
        <Segmented kind="choice" label="The answer is" items={KINDS} value={kind} onChange={(k) => { setError(""); setKind(k); }} />
        {kind === "choice" && <TextArea label="Choices, one on each line" rows={4} value={list} onInput={(v) => { setError(""); setList(v); }} error={many} hint="At least two." />}
        <Field label="Name in scripts" mono value={name} onInput={(v) => { setError(""); setOwn(v.trim()); }} error={wrong || undefined}
          hint={name ? <>As in <code>{kind === "number" ? `${name} * 2` : `print(${name})`}</code></> : was ? "Scripts read the answer by this name." : "It follows your question."} />
        {!was && <p class="sf-muted">To let each person give an answer of their own, start a Quick poll in Tools.</p>}
        {was && <div role="status">
          {lost && <p class="sf-p">The answer there now, <bdi>{was?.answer === undefined ? `“${answer}”` : said(was.answer)}</bdi>, does not fit this question any more. Saving takes it off.</p>}
          {readers > 0 && <p class="sf-p">{readers === 1 ? "1 snippet" : `${readers} snippets`} on this page {readers === 1 ? "reads" : "read"} the answer as <code>{was?.name}</code>. Saving does not change {readers === 1 ? "it" : "them"}, so write <code>{name}</code> there afterwards.</p>}
        </div>}
        {offline && <p class="sf-muted" role="status">You are offline. It goes to the team when you are back online.</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
