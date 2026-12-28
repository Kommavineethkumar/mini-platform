// The card a frame's mark opens while teammates were asked to look at it (useFrameLooks.tsx): one line that says where it stands, each
// person with what they said, and the one thing to do next. And the list of people to ask.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ago, Avatar, Button, Checkbox, Dialog, ErrorNote, Field, Icon, LinkButton, Popover } from "@mini/kit";
import type { Askable } from "./asks";
import { canAskAgain, LIMITS, looksWords, names, tallyOf, waitsForMe, type Person, type Round, type Says } from "./frameLooks";
import type { ShapeId } from "./model";
import "./lookCard.css";

const ICON: Record<Says | "none" | "said", string> = { good: "check", changes: "edit", none: "clock", said: "chat" };
const lower = (s: string): string => (/^(Just|Yesterday)/.test(s) ? `${s.charAt(0).toLowerCase()}${s.slice(1)}` : s);

export function LookCard(p: {
  x: number; y: number; round: Round; name: string; says: string; me: string;
  /** Someone who may only view the board sees who said what, and is offered nothing. */
  canEdit: boolean; online: boolean;
  comments: number; untold: boolean; drafts: Map<ShapeId, string>;
  answer(says: Says | null, line: string): Promise<boolean>;
  again: (() => Promise<string | null>) | null;
  tell(): Promise<void>; openComments(): void; agree(): void; change(): void; onClose(): void;
}) {
  const { round: r } = p, t = tallyOf(r), mine = r.people.find((x) => x.id === p.me), waits = waitsForMe(r, p.me);
  const [line, setLine] = useState<string | null>(p.drafts.get(r.frame) ?? null), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const acts = useRef<HTMLDivElement>(null), live = useRef(true), moved = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const type = (text: string | null) => { if (text === null) p.drafts.delete(r.frame); else p.drafts.set(r.frame, text); moved.current = true; setLine(text); };
  const run = async (what: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setProblem(null); moved.current = true;
    const out = await what();
    if (!live.current) return;
    setBusy(false);
    if (typeof out === "string") setProblem(out);
  };
  // What was pressed may be gone once its press has gone through, or turned into a field: the keyboard goes to what stands there now.
  useLayoutEffect(() => {
    if (!moved.current || busy) return;
    moved.current = false;
    const at = document.activeElement;
    if (at && at !== document.body && at.isConnected && acts.current?.contains(at) && !(at as HTMLButtonElement).disabled) return;
    acts.current?.querySelector<HTMLElement>("input, button:not(:disabled)")?.focus({ preventScroll: true });
  }, [line, busy, p.says]);
  const say = (says: Says | null, words = "") => run(async () => { if (await p.answer(says, words)) type(null); });
  const asked = [{ id: r.by, name: r.byName }, ...(r.sender ? [r.sender] : [])].map((x) => ({ name: x.id === p.me ? "you" : x.name }));
  const answered = mine?.look && !mine.look.earlier && !mine.look.chat ? mine.look.says : null, now = mine?.look && !mine.look.earlier ? mine.look.says : null;
  const again = p.canEdit && p.again && canAskAgain(r, p.me) ? p.again : null, agree = p.canEdit && t.allGood && !waits;
  return (
    <Popover x={p.x} y={p.y} width={304} role="dialog" ownPlace label={`Who looked at “${p.name}”`} onClose={p.onClose}>
      <div class="look-card">
        <p class="look-sum" role="status">{p.says}</p>
        <p class="look-by">Asked by {names(asked)}, {lower(ago(r.at))}.{r.changed ? " It has changed since." : ""}</p>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul role="list" aria-label="Asked to look">
          {r.people.map((x) => (
            <li key={x.id}>
              <Avatar name={x.name} size={22} />
              <span class="look-who"><b>{x.id === p.me ? `${x.name} (you)` : x.name}</b></span>
              <span class="look-says" data-says={x.look ? x.look.earlier ? "none" : x.look.says ?? "said" : "none"}>
                <Icon name={ICON[x.look ? x.look.says ?? "said" : "none"]} size={12} />{looksWords(x.look)}{x.look?.earlier ? ", earlier version" : ""}{x.look?.pending ? ", not sent yet" : ""}
              </span>
              {x.look?.line && <span class="look-line">{x.look.line}</span>}
            </li>
          ))}
        </ul>
        {p.untold && <p class="look-note" role="status">They have not been told yet. {p.canEdit && <LinkButton size="inline" onClick={() => void run(p.tell)}>Tell them</LinkButton>}</p>}
        {p.comments > 0 && <p class="look-note"><LinkButton size="inline" onClick={p.openComments}>{p.comments === 1 ? "1 comment is still open" : `${p.comments} comments are still open`}</LinkButton></p>}
        {!p.canEdit && waits && <p class="look-note">Your access is view only, so you cannot answer here.</p>}
        <ErrorNote error={problem} />
        {p.canEdit && <div ref={acts} class="look-do">
          {mine && line !== null ? (
            // Escape closes the card, and the words are there when it opens again.
            <form onSubmit={(e) => { e.preventDefault(); void say("changes", line); }}>
              <Field label="What needs changing (optional)" value={line} onInput={(v) => { p.drafts.set(r.frame, v.slice(0, LIMITS.line)); setLine(v.slice(0, LIMITS.line)); }} disabled={busy} />
              <div class="look-acts"><Button size="sm" kind="primary" type="submit" busy={busy} disabled={busy}>Say it needs changes</Button><Button size="sm" kind="ghost" onClick={() => type(null)}>Cancel</Button></div>
            </form>
          ) : (
            <div class="look-acts">
              {mine && now !== "good" && <Button size="sm" kind={waits ? "primary" : undefined} icon="check" busy={busy} disabled={busy} onClick={() => void say("good")}>Looks good</Button>}
              {mine && <Button size="sm" disabled={busy} onClick={() => { moved.current = true; setLine(p.drafts.get(r.frame) ?? (now === "changes" ? mine.look?.line ?? "" : "")); }}>{now === "changes" ? "Edit your line…" : "Needs changes…"}</Button>}
              {answered && <Button size="sm" kind="ghost" disabled={busy} onClick={() => void say(null)}>Take back</Button>}
              {agree && <Button size="sm" kind="primary" icon="check" disabled={busy} onClick={p.agree}>Mark as agreed</Button>}
              {again && <Button size="sm" kind={waits ? undefined : "primary"} icon="users" busy={busy} disabled={busy || !p.online} onClick={() => void run(again)}>Ask again</Button>}
              <Button size="sm" kind="ghost" haspopup="menu" disabled={busy} onClick={p.change}>Change the mark…</Button>
            </div>
          )}
          {again && !p.online && <p class="look-note" role="status">You are offline. You can ask again when you are back.</p>}
        </div>}
      </div>
    </Popover>
  );
}

/** More people than this get a field to find one by name. */
const MANY = 8;

export function AskForLook(p: {
  name: string; where: string; people: readonly Askable[] | "loading" | "failed" | null; load(): void; online: boolean;
  /** Who was asked before: they are ticked already. */
  was: readonly Person[];
  /** Somebody else's round goes on: who is in it stays in it. */
  stays: boolean;
  /** Who is told of these: not those who were asked already and have the frame as it was. */
  tells(people: Person[]): readonly Person[];
  /** Why nobody was asked, or null. */
  ask(people: Person[]): Promise<string | null>;
  onClose(): void;
}) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(p.was.map((x) => x.id))), [find, setFind] = useState("");
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), box = useRef<HTMLFieldSetElement>(null), live = useRef(true);
  useEffect(() => { live.current = true; if (p.people === null) p.load(); return () => { live.current = false; }; }, []);
  const list = Array.isArray(p.people) ? p.people : null, chosen = (list ?? []).filter((x) => picked.has(x.person.id)), picks = chosen.map((x): Person => ({ id: x.person.id, name: x.person.name })), n = chosen.length ? p.tells(picks).length : 0;
  const fixed = (id: string) => p.stays && p.was.some((x) => x.id === id);
  // The people come after the dialog opened: the keyboard goes to the first of them, unless it went somewhere already.
  useEffect(() => { const at = document.activeElement; if (list?.length && (!at || at === document.body || at.closest(".look-ask-foot"))) box.current?.querySelector<HTMLElement>("input")?.focus(); }, [!!list]);
  const q = find.trim().toLowerCase(), shown = (list ?? []).filter((x) => !q || `${x.label} ${x.person.name}`.toLowerCase().includes(q));
  const go = async () => {
    if (busy || !n || !p.online) return;
    setBusy(true); setProblem(null);
    const why = await p.ask(picks);
    if (!live.current) return;
    if (why) { setBusy(false); setProblem(why); } else p.onClose();
  };
  return (
    <Dialog title="Ask for a look" sub={`They say whether “${p.name}” looks good or needs changes.`} width={420} onClose={p.onClose} footer={<>
      <Button class="look-ask-foot" onClick={p.onClose}>{busy ? "Close" : "Cancel"}</Button>
      <Button kind="primary" busy={busy} disabled={busy || !n || !p.online} onClick={() => void go()}>{busy ? "Asking…" : n > 1 ? `Ask ${n} teammates` : "Ask"}</Button>
    </>}>
      <fieldset ref={box} class="look-ask">
        <legend>Who should look</legend>
        {(list?.length ?? 0) > MANY && <Field ariaLabel="Find a person" placeholder="Find a person" value={find} onInput={setFind} />}
        {shown.map((x) => <Checkbox key={x.person.id} checked={picked.has(x.person.id)} disabled={busy || fixed(x.person.id) || (!picked.has(x.person.id) && chosen.length >= LIMITS.people)} label={x.label}
          onChange={(on) => setPicked((s) => { const next = new Set(s); if (on) next.add(x.person.id); else next.delete(x.person.id); return next; })} />)}
        {(p.people === "loading" || p.people === null) && <p role="status">Finding the people here…</p>}
        {p.people === "failed" && <p role="status">The people here could not be read. <LinkButton size="inline" onClick={p.load}>Try again</LinkButton></p>}
        {list && !list.length && <p role="status">Nobody else in {p.where} can answer yet. Add a teammate who may edit first.</p>}
        {q && list && list.length > 0 && !shown.length && <p role="status">Nobody here has that name.</p>}
      </fieldset>
      <p class="look-note">They are told in their inbox. Everyone on this board can see the answers.</p>
      {!p.online && <p class="look-note" role="status">You are offline. You can ask when you are back.</p>}
      <ErrorNote error={problem} />
    </Dialog>
  );
}
