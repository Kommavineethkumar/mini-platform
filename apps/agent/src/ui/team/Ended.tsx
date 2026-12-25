// "Say how it ended…": the asker tells those who answered what became of their question. Nothing says it for them, and nothing of the
// chat goes with it. Loaded with what shows a question. docs/design/agent-shared-chats.md
import { Banner, Button, Checkbox, Dialog, TextArea } from "@mini/kit";
import { createPortal } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import { END_CHARS, replyWords, type TeamAsk } from "../../core/team/asks";
import { namesOf } from "../../core/team/checks";
import { shareWords } from "../../core/team/jobs";
import { cleanLine, cutTo } from "../../core/team/shared";
import { type AskDesk, askTitle } from "./askDesk";
import type { Door } from "./door";
import "./team.css";

export function EndDialog({ door, desk, ask, onClose }: { door: Door; desk: AskDesk; ask: TeamAsk; onClose: () => void }) {
  const last = ask.end, noted = door.asks[ask.id]?.used;
  const [used, setUsed] = useState<readonly string[]>(() => last?.used ?? (ask.replies.some((r) => r.id === noted) ? [noted as string] : []));
  const [none, setNone] = useState(last?.used?.length === 0);
  const [text, setText] = useState(last?.text ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const live = desk.state === "live", one = ask.replies.length === 1, who = namesOf(ask.replies.map((r) => r.by.name));
  const go = async () => {
    setError("");
    setBusy(true);
    try {
      await desk.end(ask, { ...(none ? { used: [] } : used.length ? { used } : {}), text });
      door.noted();
      if (alive.current) onClose();
    } catch (e) { if (alive.current) { setError(shareWords(e)); setBusy(false); } }
  };
  return createPortal(<Dialog title="How did it end?" width={480} onClose={onClose}
    footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || !live || (!none && !used.length && !text.trim())} onClick={() => void go()}>{busy ? "Sending…" : last ? "Change it" : one ? `Tell ${who}` : "Tell them"}</Button></>}>
    <div class="tc-share">
      <p class="tc-says">{askTitle(ask)}</p>
      <fieldset class="tc-options" disabled={busy}><legend>What did you go with?</legend>
        {ask.replies.map((r) => <Checkbox key={r.id} checked={!none && used.includes(r.id)} label={`${r.by.name}: ${cutTo(cleanLine(replyWords(ask, r), 400), 160)}`} onChange={() => { setNone(false); setUsed((now) => none ? [r.id] : now.includes(r.id) ? now.filter((x) => x !== r.id) : [...now, r.id]); }} />)}
        <Checkbox checked={none} label={one ? "Something else" : "None of these"} onChange={() => { setNone(!none); setUsed([]); }} />
      </fieldset>
      <TextArea label="Anything to add" rows={3} value={text} disabled={busy} onInput={(v) => setText(cutTo(v, END_CHARS))} />
      <p class="tc-says">{last ? "" : `${who} ${one ? "is" : "are"} told in ${one ? "their inbox" : "their inboxes"}. `}Everyone in {door.team} can read this for a week, and nothing else from your chat goes with it.</p>
      {!live && !busy && <p class="tc-note" role="status">You are offline. You can say it when you are back online.</p>}
      {error && <Banner tone="danger" role="alert">{error}</Banner>}
    </div>
  </Dialog>, document.body);
}
