// "Team guidelines": how a team works, written once. A person reads them here and turns them on for their own agent, and only what
// they read is followed: when a teammate changes them, this shows what changed first. docs/design/agent-shared-chats.md
import { ago, Avatar, Banner, Button, Checkbox, Dialog, EmptyPanel, TextArea, Toggle } from "@mini/kit";
import type { CollabScope } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { diffLines } from "../../core/diff";
import { GUIDE_CHARS, type Guide, type Kept } from "../../core/team/guide";
import { shareWords } from "../../core/team/jobs";
import type { Controller } from "../controller";
import { follow, useTeamGuide } from "./guideDesk";
import { teamName } from "./rooms";
import "./team.css";

interface Draft { text: string; /** What the person had in front of them. */ from: string; over: number; use: boolean }

export function TeamGuide({ c, scope, kept, onKept, onClose }: { c: Controller; scope: CollabScope; /** What this device follows. */ kept: Kept | undefined; onKept: () => void; onClose: () => void }) {
  const desk = useTeamGuide(c, scope), team = teamName(scope), now = desk.now;
  const [draft, setDraft] = useState<Draft>();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  // The question takes the place of its button, so the keyboard goes to the safe answer, and back afterwards.
  const acts = useRef<HTMLDivElement>(null), asked = useRef(false);
  useEffect(() => {
    if (asking || asked.current) [...(acts.current?.querySelectorAll("button") ?? [])].pop()?.focus();
    asked.current = asking;
  }, [asking]);
  const live = desk.state === "live", may = !desk.readOnly;
  const say = (words: string) => { try { c.mini.ui.toast(words); } catch { /* outside the shell */ } };
  const act = async (work: () => Promise<void>) => {
    if (busy) return;
    setError("");
    setBusy(true);
    try { await work(); } catch (e) { if (alive.current) setError(shareWords(e)); } finally { if (alive.current) setBusy(false); }
  };
  const use = (guide: Guide | undefined) => act(async () => { await follow(c, scope, guide); onKept(); });
  const write = () => { setError(""); setAsking(false); setDraft({ text: now?.guide.text ?? "", from: now?.guide.text ?? "", over: now?.seq ?? 0, use: !now || !!kept }); };
  const save = () => act(async () => {
    if (!draft) return;
    const guide = await desk.write(draft.text, draft.over);
    // The person just wrote these, so there is nothing for them to read again.
    if (draft.use) { await follow(c, scope, guide); onKept(); }
    say(draft.over ? "Changed the team guidelines" : `Shared guidelines with ${team}`);
    if (alive.current) setDraft(undefined);
  });

  if (draft) {
    const moved = live && (now?.seq ?? 0) !== draft.over, text = draft.text.trim();
    const off = busy || !live || moved || !text || text === draft.from;
    const leave = () => { setError(""); setDraft(undefined); };
    return <Dialog key="form" title={draft.over ? "Change team guidelines" : `Write guidelines for ${team}`} width={560} onClose={leave}
      footer={<><Button disabled={busy} onClick={leave}>Cancel</Button><Button kind="primary" disabled={off} onClick={() => void save()}>{busy ? "Saving…" : draft.over ? "Save changes" : "Share guidelines"}</Button></>}>
      <div class="tc-share">
        <TextArea label="Guidelines" rows={9} value={draft.text} disabled={busy} onInput={(words) => setDraft({ ...draft, text: words.slice(0, GUIDE_CHARS) })} placeholder={"Write dates as 24 December.\nKeep replies to customers under 100 words."} />
        {draft.text.length > GUIDE_CHARS - 300 && <p class="tc-note" role="status">{draft.text.length >= GUIDE_CHARS ? "That is all that fits." : `Room for ${GUIDE_CHARS - draft.text.length} more characters.`}</p>}
        <p class="tc-says">Everyone in {team} can read these, and people who can edit here can change them. Nobody’s agent follows them until that person turns them on.</p>
        {moved ? <Banner tone="warn" role="alert" action={<Button size="sm" onClick={() => setDraft({ ...draft, from: now?.guide.text ?? "", over: now?.seq ?? 0 })}>Go on with mine</Button>}>
          {now ? `${now.guide.by.name} changed these while you were writing. Saving yours replaces what they wrote.` : "Someone removed these while you were writing. Saving yours shares them again."}
        </Banner> : null}
        {moved && now && <Changes from={draft.from} to={now.guide.text} />}
        <Checkbox checked={draft.use} disabled={busy} onChange={(on) => setDraft({ ...draft, use: on })} label="Use them in my own chats too" />
        {!live && !busy && <p class="tc-note" role="status">{desk.state === "loading" ? `Connecting to ${team}…` : "You're offline. You can share this when you're connected."}</p>}
        {error && <Banner tone="danger" role="alert">{error}</Banner>}
      </div>
    </Dialog>;
  }

  const same = !!kept && !!now && kept.text === now.guide.text, known = desk.state === "live" || desk.state === "offline";
  const shown = now?.guide ?? (kept && !known ? kept : undefined);
  // The team's are gone, or these were changed, and this person's agent still goes by what they read.
  const gone = known && !now && !!kept;
  return <Dialog key="read" title="Team guidelines" class="tc-dialog" width={560} onClose={onClose}
    footer={<><Button onClick={onClose}>Close</Button>{may && now && !asking && <Button disabled={!live || busy} onClick={write}>Change…</Button>}</>}>
    {desk.state === "loading" && !kept ? <EmptyPanel size="compact" kind="loading" title="Opening team guidelines" />
      : desk.state === "failed" && !kept ? <EmptyPanel size="compact" kind="error" title="Team guidelines can't be opened right now" body="Check your connection, then try again." action={{ label: "Try again", icon: "refresh", onClick: desk.retry }} />
        : desk.state === "removed" && !kept ? <EmptyPanel size="compact" icon="lock" title="You no longer have access" body={`Ask someone in ${team} if you need these guidelines.`} />
          : known && !now && !kept ? <EmptyPanel size="compact" icon="doc" title="No team guidelines yet" body={may ? `Write down once how ${team} works, like how to word things or what to check. Each person chooses if their agent follows it.` : `Guidelines that people in ${team} write show up here.`} action={may ? { label: "Write guidelines", icon: "plus", onClick: write } : undefined} />
            : <div class="tc-share">
              {desk.state === "offline" && <Banner tone="warn" icon="cloudoff" role="status">You're offline. These may have changed since.</Banner>}
              {error && <Banner tone="danger" role="alert" onDismiss={() => setError("")}>{error}</Banner>}
              <div class="tc-guide-on">
                <div><strong>Use in my chats</strong><p class="tc-says">Your agent follows these in your own chats in {team}, from your next message. They never let it do more without asking you.</p></div>
                <Toggle on={!!kept} label="Use in my chats" disabled={busy || (!kept && !now)} onChange={(on) => void use(on ? now?.guide : undefined)} />
              </div>
              {gone && <Banner tone="warn" role="status">The team no longer has guidelines here. Your agent still follows the ones you turned on.</Banner>}
              {kept && now && !same && <Banner tone="info" role="status" action={<Button size="sm" kind="primary" disabled={busy} onClick={() => void use(now.guide)}>Use the new ones</Button>}>
                {desk.mine(now.guide.by) ? "You" : now.guide.by.name} changed these {ago(now.guide.at, Date.now())}. Your agent still follows the ones you read before.
              </Banner>}
              {kept && now && !same && <Changes from={kept.text} to={now.guide.text} />}
              {(gone ? kept : shown) && !(kept && now && !same) && <Words guide={(gone ? kept : shown)!} you={desk.mine((gone ? kept : shown)!.by)} />}
              {may && now && <div ref={acts} class="tc-acts">{asking ? <>
                <Button size="sm" kind="danger" disabled={busy || !live} onClick={() => void act(async () => { await desk.remove(now.seq); say("Removed the team guidelines"); if (alive.current) setAsking(false); })}>Remove for everyone</Button>
                <Button size="sm" disabled={busy} onClick={() => setAsking(false)}>Keep them</Button>
              </> : <Button size="sm" kind="ghost" disabled={busy || !live} onClick={() => setAsking(true)}>Remove…</Button>}</div>}
            </div>}
  </Dialog>;
}

function Words({ guide, you }: { guide: Guide; you: boolean }) {
  return <section class="tc-guide" aria-label="The guidelines">
    <p class="tc-who"><Avatar name={guide.by.name} size={20} /><strong>{you ? "You" : guide.by.name}</strong><small>wrote this {ago(guide.at, Date.now())}</small></p>
    <p class="tc-plain">{guide.text}</p>
  </section>;
}

/** Line by line, with what went and what came. Each says which in words too. */
function Changes({ from, to }: { from: string; to: string }) {
  const rows = useMemo(() => diffLines(from ? from.split("\n") : [], to ? to.split("\n") : []), [from, to]);
  return <section class="tc-guide" aria-label="What changed">
    {rows.map((r, i) => !r.line.trim() ? null : r.kind === "equal" ? <p key={i}>{r.line}</p>
      : r.kind === "insert" ? <p key={i} class="in"><span class="tc-sign">Added</span><ins>{r.line}</ins></p> : <p key={i} class="out"><span class="tc-sign">Removed</span><del>{r.line}</del></p>)}
  </section>;
}
