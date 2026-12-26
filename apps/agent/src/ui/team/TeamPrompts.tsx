// "Team prompts": what the team shares for anyone to use, and the form that adds or changes one. Using one puts its words in the
// message box; the person reads and sends them. docs/design/agent-shared-chats.md
import { ago, Avatar, Banner, Button, Dialog, EmptyPanel, Field, LinkButton, TextArea, useListMotion } from "@mini/kit";
import type { CollabScope } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { blanksIn, PROMPT_LIMITS } from "../../core/promptLibrary";
import { shareWords } from "../../core/team/jobs";
import { PROMPT_CHARS, PROMPT_NAME_CHARS, type TeamPrompt } from "../../core/team/prompts";
import { cleanLine, FILTER_FROM } from "../../core/team/shared";
import type { Controller } from "../controller";
import { teamName } from "./rooms";
import { useTeamPrompts } from "./prompts";
import "./team.css";

/** Past this a prompt is cut until it is asked for in full. */
const LONG = 220;
interface Draft { id?: string; name: string; text: string }

export function TeamPrompts({ c, scope, start, onUse, onClose }: { c: Controller; scope: CollabScope; /** The words to share, when it was opened from a message. */ start: string | undefined; onUse: (text: string) => void; onClose: () => void }) {
  const desk = useTeamPrompts(c, scope), team = teamName(scope);
  const [draft, setDraft] = useState<Draft | undefined>(() => start === undefined ? undefined : { name: cleanLine(start.slice(0, 400), 400).split(" ").slice(0, 5).join(" ").slice(0, PROMPT_NAME_CHARS).trim(), text: start.slice(0, PROMPT_CHARS) });
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  // The question takes the place of the buttons, so the keyboard goes to its safe answer, and back to where it was afterwards.
  const asked = useRef<string>();
  useEffect(() => {
    const id = asking ?? asked.current;
    if (id !== undefined) [...(list.current?.querySelectorAll<HTMLElement>(`[data-flip-key="${id}"] .tc-acts button`) ?? [])].pop()?.focus();
    asked.current = asking;
  }, [asking]);
  const q = query.trim().toLowerCase();
  const shown = q ? desk.prompts.filter((p) => `${p.name}\n${p.text}\n${p.by.name}`.toLowerCase().includes(q)) : desk.prompts;
  useListMotion(list, shown.map((p) => p.id));
  const live = desk.state === "live", may = !desk.readOnly;
  const say = (words: string) => { try { c.mini.ui.toast(words); } catch { /* outside the shell */ } };
  const act = async (work: () => Promise<void>) => {
    if (busy) return;
    setError("");
    setBusy(true);
    try { await work(); } catch (e) { if (alive.current) setError(shareWords(e)); } finally { if (alive.current) setBusy(false); }
  };
  const leave = () => { setError(""); setDraft(undefined); };
  const save = () => act(async () => {
    if (!draft) return;
    const done = await desk.keep(draft, draft.id);
    say(draft.id ? `Changed “${done.name}”` : `Shared “${done.name}” with ${team}`);
    if (!alive.current) return;
    // From a message, sharing was all the person came for.
    if (start !== undefined && !draft.id) onClose(); else leave();
  });
  const saveCopy = (p: TeamPrompt) => act(async () => {
    const words = p.text.slice(0, PROMPT_LIMITS.words);
    await c.prompts.save({ title: p.name.slice(0, PROMPT_LIMITS.title), words, folder: "", blanks: blanksIn(words) });
    say(`Saved “${p.name}” to your prompts`);
  });

  if (draft) {
    const off = busy || !live || !draft.text.trim() || !draft.name.trim();
    const back = start !== undefined && !draft.id ? onClose : leave;
    return <Dialog key="form" title={draft.id ? "Change prompt" : `Share a prompt with ${team}`} width={520} onClose={back}
      footer={<><Button disabled={busy} onClick={back}>Cancel</Button><Button kind="primary" disabled={off} onClick={() => void save()}>{busy ? "Saving…" : draft.id ? "Save changes" : "Share prompt"}</Button></>}>
      <div class="tc-share">
        <Field label="Name" value={draft.name} disabled={busy} onInput={(name) => setDraft({ ...draft, name: name.slice(0, PROMPT_NAME_CHARS) })} placeholder="Weekly update" />
        <TextArea label="Prompt" rows={7} value={draft.text} disabled={busy} onInput={(text) => setDraft({ ...draft, text: text.slice(0, PROMPT_CHARS) })} placeholder="What should the agent do?" />
        <p class="tc-says" data-tells>Everyone in {team} can read this and use it in their own chats.</p>
        {!live && !busy && <p class="tc-note" role="status">{desk.state === "loading" ? `Connecting to ${team}…` : "You are offline. You can share this when you are back online."}</p>}
        {error && <Banner tone="danger" role="alert">{error}</Banner>}
      </div>
    </Dialog>;
  }

  const row = (p: TeamPrompt) => {
    const mine = desk.mine(p);
    return <li key={p.id} data-flip-key={p.id} class="tc-tip">
      <Avatar name={p.by.name} size={24} />
      <div>
        <p class="tc-who"><strong>{p.name}</strong><small>{mine ? "You" : p.by.name} · {ago(p.at, Date.now())}</small></p>
        <Words text={p.text} />
        {asking === p.id ? <div class="tc-acts">
          <Button size="sm" kind="danger" label={`Remove for everyone: ${p.name}`} disabled={busy || !live} onClick={() => void act(async () => { await desk.remove(p.id); say(`Removed “${p.name}”`); if (alive.current) setAsking(undefined); })}>Remove for everyone</Button>
          <Button size="sm" disabled={busy} onClick={() => setAsking(undefined)}>Keep it</Button>
        </div> : <div class="tc-acts">
          <Button size="sm" label={`Use ${p.name}`} title="Puts it in your message box. You send it." onClick={() => onUse(p.text)}>Use</Button>
          <Button size="sm" kind="ghost" label={`Save a copy of ${p.name}`} title="Saves a personal copy in your Prompt Library to edit and reuse." disabled={busy} onClick={() => void saveCopy(p)}>Save a copy</Button>
          {may && mine && <Button size="sm" kind="ghost" label={`Change ${p.name}`} disabled={busy || !live} onClick={() => { setError(""); setDraft({ id: p.id, name: p.name, text: p.text }); }}>Change…</Button>}
          {may && desk.mayRemove(p) && <Button size="sm" kind="ghost" label={`Remove ${p.name}`} disabled={busy || !live} onClick={() => setAsking(p.id)}>Remove…</Button>}
        </div>}
      </div>
    </li>;
  };
  const add = () => { setError(""); setDraft({ name: "", text: "" }); };
  const some = desk.prompts.length > 0;
  return <Dialog key="list" title="Team prompts" sub={some ? "Type / in an empty message box to find these." : undefined} class="tc-dialog" width={560} onClose={onClose}
    footer={<><Button onClick={onClose}>Close</Button>{may && some && <Button kind="primary" icon="share" disabled={!live} onClick={add}>Share a prompt</Button>}</>}>
    {desk.state === "loading" ? <EmptyPanel size="compact" kind="loading" title="Opening team prompts" />
      : desk.state === "failed" ? <EmptyPanel size="compact" kind="error" title="Team prompts can't be opened right now" body="Check your connection, then try again." action={{ label: "Try again", icon: "refresh", onClick: desk.retry }} />
        : desk.state === "removed" ? <EmptyPanel size="compact" icon="lock" title="You no longer have access" body={`Ask someone in ${team} if you need these prompts.`} />
          : !some ? <EmptyPanel size="compact" icon="pin" title="No team prompts yet" body={may ? `Share a prompt that works well, and everyone in ${team} finds it by typing / in an empty message box.` : `Prompts that people in ${team} share show up here.`} action={may ? { label: "Share a prompt", icon: "plus", onClick: add } : undefined} />
            : <div class="tc-share">
              {desk.state === "offline" && <Banner tone="warn" icon="cloudoff" role="status">You are offline. You can use these, and change them when you are back online.</Banner>}
              {error && <Banner tone="danger" role="alert" onDismiss={() => setError("")}>{error}</Banner>}
              {(desk.prompts.length >= FILTER_FROM || query) && <Field ariaLabel="Filter team prompts" icon="search" value={query} onInput={setQuery} placeholder="Filter by name, word or person" />}
              <ul ref={list} class="tc-tips">{shown.map(row)}</ul>
              {!shown.length && <p class="tc-quiet" role="status">No prompt matches “{query.trim()}”.</p>}
            </div>}
  </Dialog>;
}

function Words({ text }: { text: string }) {
  const [full, setFull] = useState(false);
  const long = text.length > LONG || text.split("\n").length > 3;
  return <>
    <p class={long && !full ? "tc-plain cut few" : "tc-plain"}>{text}</p>
    {long && <LinkButton size="sm" onClick={() => setFull((v) => !v)}>{full ? "Show less" : "Show all of it"}</LinkButton>}
  </>;
}
