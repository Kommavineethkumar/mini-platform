// Review and commit (Labs, `labsCommit`), under the message box: "Write it with the Agent", and what is said once its message came
// back (messageBack.ts). The hand-off fills the Agent's box in a chat of its own; the person reads it and sends it there.
import type { RefObject } from "preact";
import { useEffect, useReducer, useState } from "preact/hooks";
import { Button, LinkButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { explain } from "../files";
import { reviewPaths } from "../gitchanges/model";
import { keepMine, offerOf, onOffer, swap } from "./messageBack";
import type { CommitHost, CommitState } from "./job";
import { askFiles, messageAsk, MOST_SUBJECTS } from "./messageAsk";
import type { Change } from "./model";
import { gitHere } from "../repos/here";

/** What git says of these files, as one text. Before the first commit, what is staged and what is not are asked for apart. */
async function patchOf(s: CommitState, chosen: readonly Change[]): Promise<string> {
  const paths = reviewPaths(askFiles(chosen)), at = { repo: s.repo, paths };
  if (!paths.length) return "";
  const said = s.head ? [await gitHere.diff({ ...at, base: "HEAD", includeUntracked: true })]
    : await Promise.all([gitHere.diff({ ...at, staged: true }), gitHere.diff({ ...at, includeUntracked: true })]);
  return said.map((d) => d.patch ?? "").join("");
}

export function AgentMessage({ host, s, chosen, unsaved, text, onText, box }: { host: CommitHost; s: CommitState; chosen: readonly Change[]; /** Ticked files with edits that are not saved. */ unsaved: readonly string[]; text: string; onText(text: string): void; box: RefObject<HTMLTextAreaElement> }) {
  const [, again] = useReducer((n: number) => n + 1, 0);
  const [asking, setAsking] = useState(false);
  useEffect(() => onOffer(host, () => { onText(host.message()); again(undefined); }), [host]);
  const offer = offerOf(host), n = offer?.n ?? 0;
  /** With the keyboard, from its first line, and as high as it needs to be: what came in is there to read. */
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "";
    if (!offer) return;
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
    el.focus();
    if (offer.is === "in") { el.setSelectionRange(0, 0); el.scrollTop = 0; }
  }, [n, offer?.is]);

  const ask = async () => {
    setAsking(true);
    try {
      // A log that can't be read only means that there is no example of the style.
      const [patch, log] = await Promise.all([patchOf(s, chosen), s.head ? gitHere.log({ limit: MOST_SUBJECTS }).catch(() => []) : []]);
      const intent = messageAsk({ patch, chosen, subjects: log.map((c) => c.subject), unsaved, ref: mini.context.workspace });
      if (!intent) { mini.ui.toast("These files may hold passwords or keys, so the Agent is not shown them. Write this message yourself."); return; }
      await mini.intents.send(intent); // what went wrong there, Mini has said itself
    } catch (e) { mini.ui.toastError(`Could not hand the changes to the Agent. ${explain(e)}`); }
    finally { setAsking(false); }
  };

  if (offer?.is === "ask") return (
    <div class="gc-agent ask">
      <p role="status">The Agent's message is here, and you have written one too. Replace yours with this?</p>
      <pre>{offer.other}</pre>
      <div class="gc-agent-acts"><Button size="sm" onClick={() => { keepMine(host); box.current?.focus(); }}>Keep mine</Button><Button size="sm" onClick={() => { swap(host, offer); }}>Replace</Button></div>
    </div>
  );
  const put = offer?.is === "in" ? text.trim() !== "" : offer?.is === "back";
  return (
    <div class="gc-agent">
      {offer && put && <><span role="status">{offer.is === "in" ? "The Agent's message is in the box." : !text.trim() ? "The box is empty again." : "Your own message is back."}</span>
        <LinkButton tone="muted" onClick={() => { swap(host, offer); }}>{offer.is === "in" ? "Undo" : "Use the Agent's again"}</LinkButton></>}
      {!(offer && put) && chosen.length > 0 && <LinkButton tone="muted" icon="agent" disabled={asking || !!s.busy} title="Puts the ticked changes in the Agent's box, for you to read and send" onClick={() => void ask()}>Write it with the Agent</LinkButton>}
    </div>
  );
}
