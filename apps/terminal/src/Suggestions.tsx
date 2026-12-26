// "Suggested commands" under a shared command that is open to read (SharedPanel.tsx): what teammates say to run instead, and the fields
// to suggest one. What stands in the fields when Share is pressed is what goes; nothing has left this device before that. A suggestion
// goes to the reader's own prompt, without Enter; the sharer marks the one that worked.
import { Button, ErrorNote, Icon, LinkButton, TextArea, useKeepFocus, useListMotion, useMakesRoom } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { NOTE_MAX } from "./commandShare";
import { placeholders } from "./profiles";
import { useSecretAsk, useSend } from "./ShareDialog";
import type { TeamShare } from "./shareRoom";
import { since } from "./SidePanel";
import { MY_SUGGESTIONS_MOST, coverSuggestion, secretsInSuggestion, suggestProblem, tidySuggestion, type SuggestDraft, type TeamSuggestion } from "./suggest";

/** Under a command with parts that each person fills in. */
export function OwnParts({ command }: { command: string }) {
  const parts = placeholders(command);
  return parts.length ? <p class="shareleft">Put your own in place of {parts.map((x) => `{{${x}}}`).join(", ")} before you press Enter.</p> : null;
}

/** What a person may do with suggestions. */
export interface SuggestActs {
  /** The workspace or project. */
  team: string;
  offline: boolean;
  /** The words written before that were not shared. They stay on this device. */
  kept(): SuggestDraft | undefined;
  /** Every change, so closing the command does not lose the words; null once they are shared or thrown away. */
  onWrite(d: SuggestDraft | null): void;
  /** Rejects with words for the screen. */
  onShare(what: SuggestDraft): Promise<void>;
  onWorked(s: TeamSuggestion | null): void;
  onStop(s: TeamSuggestion): void;
}

export function Suggestions(p: {
  share: TeamShare;
  now: number;
  /** Absent for someone who may only read. */
  acts?: SuggestActs | undefined;
  /** Absent with no terminal in front. */
  onPut?: ((command: string) => void) | undefined;
}) {
  const { acts } = p, { mine, suggestions } = p.share;
  const box = useRef<HTMLElement>(null), list = useRef<HTMLUListElement>(null);
  const [writing, setWriting] = useState(() => !!acts?.kept());
  useKeepFocus(box);
  useListMotion(list, suggestions.map((s) => s.key));
  useMakesRoom(box, writing ? "form" : "", ":scope > .suggestform");
  // The keyboard goes to the fields when they open and back to the button when they close.
  const was = useRef(writing);
  useLayoutEffect(() => {
    if (was.current === writing) return;
    was.current = writing;
    box.current?.querySelector<HTMLElement>(writing ? ".suggestform .inp" : ".sharehead .btn")?.focus();
  }, [writing]);
  if (!acts && !suggestions.length) return null;
  const full = suggestions.filter((s) => s.mine).length >= MY_SUGGESTIONS_MOST;

  const row = (s: TeamSuggestion) => (
    <li key={s.key} data-flip-key={s.key}>
      <pre class="sharepre cmd">{s.command}</pre>
      {s.note && <p class="sharenote" dir="auto">{s.note}</p>}
      <OwnParts command={s.command} />
      <div class="suggestfoot">
        <span class="suggestwho"><bdi>{s.by}</bdi>, {s.waiting ? "not sent yet" : since(s.at, p.now)}</span>
        {s.mine && acts && <LinkButton tone="danger" label={`Stop sharing ${s.command}`} onClick={() => acts.onStop(s)}>Stop sharing</LinkButton>}
        {mine && acts ? <Button size="sm" kind="ghost" icon={s.worked ? "check" : undefined} pressed={s.worked} label={`This worked: ${s.command}`} onClick={() => acts.onWorked(s.worked ? null : s)}>This worked</Button>
          : s.worked && <span class="suggestworked"><Icon name="check" size={14} />This worked</span>}
        {p.onPut && <Button size="sm" icon="term" label={`Put at the prompt: ${s.command}`} onClick={() => p.onPut?.(s.command)}>Put at the prompt</Button>}
      </div>
    </li>
  );

  return (
    <section ref={box} aria-label="Suggested commands">
      <div class="sharehead">
        <h3>Suggested commands</h3>
        {acts && !writing && !full && <Button size="sm" kind="ghost" icon="plus" onClick={() => setWriting(true)}>Suggest a command…</Button>}
      </div>
      {suggestions.length > 0 ? <ul class="suggests" ref={list}>{suggestions.map(row)}</ul> : !writing && <p class="shareleft">None yet.</p>}
      {acts && writing && <SuggestForm {...acts} onDone={() => setWriting(false)} />}
    </section>
  );
}

const NOTHING: SuggestDraft = { command: "", note: "" };

function SuggestForm(p: SuggestActs & { onDone(): void }) {
  const [draft, setDraft] = useState(() => p.kept() ?? NOTHING);
  const { busy, error, send } = useSend();
  const change = (d: SuggestDraft) => { setDraft(d); p.onWrite(d.command || d.note ? d : null); };
  const words = (d: SuggestDraft) => `${d.command}\n${d.note}`;
  const covered = coverSuggestion(draft);
  const { asks, banner } = useSecretAsk(secretsInSuggestion(draft), words(draft), words(covered) !== words(draft) ? () => change(covered) : null);
  const wrong = suggestProblem(draft.command);
  const done = () => { p.onWrite(null); p.onDone(); };
  const share = () => { void send(async () => { await p.onShare(draft); done(); }); };
  return (
    <div class="suggestform">
      <TextArea label="Command to try" mono rows={1} value={draft.command} error={wrong ?? undefined} onInput={(command) => change({ ...draft, command })} />
      <TextArea label="Why should it help? (optional)" rows={1} maxLength={NOTE_MAX} value={draft.note} onInput={(note) => change({ ...draft, note })} />
      <div class="sharefacts">
        <p>Everyone in {p.team} can read it. Read it through first: anything private that you leave in goes too. Your name and the time go with it.</p>
        {p.offline && <p>You are offline. It goes out when you are back online.</p>}
      </div>
      {banner}
      <ErrorNote error={error} />
      <div class="suggestfoot">
        <Button onClick={done}>Cancel</Button>
        <Button kind="primary" icon="share" busy={busy} disabled={busy || asks || !!wrong || !tidySuggestion(draft).command} onClick={share}>Share with {p.team}</Button>
      </div>
    </div>
  );
}
