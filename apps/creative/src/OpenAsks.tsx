// Open asks on Creative's home (Labs: `labsAsks`; asks.ts says what an ask is). One quiet section above the sessions:
// "Ask for help" opens a one-line ask with four kinds of help to pick from; the asks people posted sit below it as small
// cards, each with the faces of the people who hopped in and one clear next step for the person looking.
//
// Motion, all off under reduced motion: a new ask rises in; a face that hops in springs onto the card; the thin line along
// the card's foot fills toward the hands the ask wants and the card warms when it is ready; an ask that is started turns live
// with one ripple, and its live dot keeps a slow pulse while it is on.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Field, Icon, IconButton, peerHue, peerInitials, rovingNext, Spinner, useCollabRoom, useFieldId } from "@mini/kit";
import { mini } from "@mini/sdk";
import {
  agoText, ASK_MAX, ASKS_ROOM, ASKS_SHOWN, asksLab, asksOf, HELP_ICON, HELP_KIND, HELP_LABEL, HELP_VERB, HELPS, hueOf, inId, isHelp, newAsk, newAskId,
  standText, startPlan, startText, validAskEntry, type AskItem, type AskView, type Help,
} from "./asks";
import { oneLine, roomOf, validItem, type Opening, type Person, type SessionInfo } from "./model";
import { explain, ME, useRoom, type Room } from "./rooms";
import { UndoNotice, useUndo } from "./undo";
import "./asks.css";
import { onDevice } from "./kept";

/** Creative's own `labsAsks` setting, followed live. */
export function useAsksLab(): boolean {
  const [on, setOn] = useState(() => { try { return asksLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(asksLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** Where this device remembers the kind of help the person last asked for. */
export const ASK_HELP_KEY = "mini.creative.askHelp";
function rememberedHelp(): Help {
  try { const saved = onDevice.getItem(ASK_HELP_KEY); if (isHelp(saved)) return saved; } catch { /* storage is off */ }
  return "ideas";
}

const HELP_ITEMS = HELPS.map((h) => ({ value: h }));

/** The four kinds of help as one row of chips; arrow keys move the choice (one Tab stop). */
function HelpChoice({ value, onChange }: { value: Help; onChange: (h: Help) => void }) {
  const group = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const key = e.key === "ArrowDown" ? "ArrowRight" : e.key === "ArrowUp" ? "ArrowLeft" : e.key;
    const next = rovingNext(HELP_ITEMS, value, key);
    if (!next) return;
    e.preventDefault();
    onChange(next.value);
    group.current?.querySelector<HTMLElement>(`[data-help="${next.value}"]`)?.focus();
  };
  return (
    <div ref={group} role="radiogroup" aria-label="What would help" class="ask-helps" onKeyDown={onKeyDown}>
      {HELPS.map((h) => (
        // biome-ignore lint/a11y/useSemanticElements: pills in a roving radio group, the same pattern as Home's kind picker
        <button key={h} type="button" role="radio" data-help={h} class={`ask-help-pick ${HELP_KIND[h]}`} aria-checked={h === value} tabIndex={h === value ? 0 : -1}
          onClick={() => onChange(h)}>
          <Icon name={HELP_ICON[h]} size={12} />{HELP_LABEL[h]}
        </button>
      ))}
    </div>
  );
}

/** A person who is not necessarily here: their initials in a stable colour, their name for the ear. */
function Face({ person, hop }: { person: Person; hop?: boolean }) {
  return (
    <li class={`ask-face${hop ? " hop" : ""}`} title={person.name}>
      <span class="peer-chip" data-peer-hue={peerHue(hueOf(person.id))} role="img" aria-label={person.name}>{peerInitials(person.name)}</span>
    </li>
  );
}

const FACES_MAX = 4;

function AskCard({ v, now, fresh, hopped, wentLive, busy, canWrite, onIn, onStart, onOpen, onSorted, onTakeDown }: {
  v: AskView; now: number; fresh: boolean; hopped: ReadonlySet<string>; wentLive: boolean; busy: boolean; canWrite: boolean;
  onIn: (v: AskView) => void; onStart: (v: AskView) => void; onOpen: (v: AskView) => void; onSorted: (v: AskView) => void; onTakeDown: (v: AskView) => void;
}) {
  const { ask, helpers, want, state, mine, imIn } = v;
  const live = state === "live";
  const fill = Math.min(1, helpers.length / want);
  const shown = helpers.slice(0, FACES_MAX);
  const who = mine ? "You" : ask.by.name.trim() || "Someone";
  const textId = `ask-text-${v.id.slice(2)}`;
  return (
    <li class={`ask-card ${HELP_KIND[ask.help]} ${state}${mine ? " mine" : ""}${imIn ? " in" : ""}${fresh ? " rise" : ""}${wentLive ? " went-live" : ""}`}
      data-ask={v.id} style={{ "--ask-fill": String(fill) }} aria-labelledby={textId}>
      <div class="ask-top">
        <span class="ask-who"><b>{who}</b><span class="muted"> · {agoText(ask.at, now)}</span></span>
        <span class="grow" />
        {live
          ? <span class="live-mark ask-live"><span class="live-dot" aria-hidden="true" />Live</span>
          : <span class="kind-chip ask-help"><Icon name={HELP_ICON[ask.help]} size={12} />{HELP_LABEL[ask.help]}</span>}
      </div>
      <p id={textId} class="ask-text">{ask.text}</p>
      <div class="ask-foot">
        {helpers.length > 0 && (
          <ul class="ask-faces presence-stack" aria-hidden="true">
            {shown.map((p) => <Face key={p.id} person={p} hop={hopped.has(p.id)} />)}
            {helpers.length > shown.length && <li class="ask-face"><span class="presence-more">+{helpers.length - shown.length}</span></li>}
          </ul>
        )}
        <span class="ask-stand">{standText(v)}</span>
        <span class="grow" />
        {mine && !live && canWrite && <>
          <IconButton icon="x" label="Take this ask down" size={14} onClick={() => onTakeDown(v)} />
          <Button kind={state === "ready" ? "primary" : ""} size="sm" class="ask-go" busy={busy} disabled={busy} onClick={() => onStart(v)}>
            {busy ? <><Spinner size={12} color="currentColor" /> Starting…</> : startText(v)}
          </Button>
        </>}
        {mine && live && <>
          {canWrite && <Button kind="ghost" size="sm" icon="check" onClick={() => onSorted(v)}>Sorted</Button>}
          <Button kind="primary" size="sm" class="ask-go" onClick={() => onOpen(v)}>Open</Button>
        </>}
        {!mine && live && <Button kind={imIn ? "primary" : ""} size="sm" class="ask-go" onClick={() => onOpen(v)}>{imIn ? "Hop in" : "Join"}</Button>}
        {!mine && !live && canWrite && (
          <Button kind={imIn ? "" : "primary"} size="sm" class="ask-go ask-in" pressed={imIn} icon={imIn ? "check" : HELP_ICON[ask.help]}
            title={imIn ? "Press again to step back" : undefined} onClick={() => onIn(v)}>
            {imIn ? "You're in" : HELP_VERB[ask.help]}
          </Button>
        )}
      </div>
      <span class="ask-meter" aria-hidden="true" />
    </li>
  );
}

export interface AsksProps {
  /** The sessions list of this workspace or project: a started ask is listed there. */
  list: Room<SessionInfo> | null;
  now: number;
  /** `note`: said once in the session as it opens. */
  onOpen: (o: Opening, note?: string) => void;
}

/** Open asks: post one, see the others, hop in on one, and start a live session with the people who did. */
export function Asks({ list, now, onOpen }: AsksProps) {
  const { room, error } = useRoom<AskItem>(ASKS_ROOM, validAskEntry);
  const rs = useCollabRoom<AskItem, unknown>(room);
  const self: Person = room?.scope.self ?? ME;
  const views = useMemo(() => asksOf(rs.entries, self, now), [rs.entries, self.id, now]);
  const canWrite = !!room && !rs.readOnly && rs.status !== "loading";
  const personal = room?.scope.kind === "personal";

  const [composing, setComposing] = useState(false);
  const [text, setText] = useState("");
  const [help, setHelp] = useState<Help>(rememberedHelp);
  const [posting, setPosting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const formId = useFieldId("ask-form");
  const form = useRef<HTMLFormElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const chooseHelp = (h: Help) => { setHelp(h); try { onDevice.setItem(ASK_HELP_KEY, h); } catch { /* storage is off */ } };
  useEffect(() => { if (composing) form.current?.querySelector<HTMLInputElement>("input")?.focus(); }, [composing]);
  const closeForm = () => { setComposing(false); setText(""); opener.current?.focus(); };

  // What moved since the last look: asks that are new, faces that hopped in, asks that turned live. The first look moves
  // nothing; after it, each of these plays once. The asker also hears who hopped in on their ask.
  const seen = useRef<{ ready: boolean; asks: Set<string>; helpers: Map<string, Set<string>>; live: Set<string> }>({ ready: false, asks: new Set(), helpers: new Map(), live: new Set() });
  const [said, setSaid] = useState("");
  const moved = useMemo(() => {
    const s = seen.current;
    const fresh = new Set<string>(), hops = new Map<string, Set<string>>(), wentLive = new Set<string>();
    const heard: string[] = [];
    for (const v of views) {
      const before = s.helpers.get(v.id);
      if (s.ready) {
        if (!s.asks.has(v.id)) fresh.add(v.id);
        const hopped = new Set(v.helpers.filter((h) => before && !before.has(h.id)).map((h) => h.id));
        if (hopped.size) hops.set(v.id, hopped);
        if (v.mine && before) for (const h of v.helpers) if (!before.has(h.id)) heard.push(`${h.name} is in on your ask`);
        if (v.state === "live" && !s.live.has(v.id)) wentLive.add(v.id);
      }
    }
    if (rs.status !== "loading") {
      s.ready = true;
      s.asks = new Set(views.map((v) => v.id));
      s.helpers = new Map(views.map((v) => [v.id, new Set(v.helpers.map((h) => h.id))]));
      s.live = new Set(views.filter((v) => v.state === "live").map((v) => v.id));
    }
    return { fresh, hops, wentLive, heard };
  }, [views, rs.status]);
  useEffect(() => { if (moved.heard.length) setSaid(moved.heard.join(". ")); }, [moved]);

  const { offer: undoOffer, offerUndo, undo, drop: dropUndo, hold: holdUndo } = useUndo<AskItem>(room);

  const post = async () => {
    if (!room || !canWrite || posting) return;
    const ask = newAsk(text, help, self, Date.now());
    if (!ask) return;
    setPosting(true);
    setNotice(null);
    try {
      await room.update(newAskId(crypto.randomUUID()), ask);
      setComposing(false);
      setText("");
      opener.current?.focus();
    } catch (e) {
      setNotice(`Your ask could not be posted: ${explain(e)}`);
    } finally {
      setPosting(false);
    }
  };

  const toggleIn = (v: AskView) => {
    if (!room || !canWrite || v.mine) return;
    const id = inId(v.id, self.id);
    const done = v.imIn ? room.remove(id) : room.update(id, { t: "in", ask: v.id, by: self, at: Date.now() });
    done.catch((e: unknown) => setNotice(`That did not go through: ${explain(e)}`));
  };

  const open = (v: AskView) => {
    if (!v.ask.session) return;
    onOpen({ session: v.ask.session, title: v.ask.title ?? oneLine(v.ask.text, 60), kind: HELP_KIND[v.ask.help] });
  };

  // Starting an ask lists a session of its kind, puts the ask on its board as the first question, marks the ask started
  // (so the people who were in see Hop in) and opens the session. Only the listing has to land; the rest is said if it fails.
  const start = async (v: AskView) => {
    if (!room || !list || !canWrite || starting) return;
    setStarting(v.id);
    setNotice(null);
    const plan = startPlan(v.ask, list.scope.self ?? self, Date.now(), Math.random());
    try {
      await list.update(plan.session, plan.info);
    } catch (e) {
      setStarting(null);
      setNotice(`The session could not be started: ${explain(e)}`);
      return;
    }
    let note: string | undefined;
    try {
      const r = await mini.collab.room<unknown, unknown>(roomOf(plan.session), { validate: validItem });
      try { await r.update(crypto.randomUUID(), plan.card); } finally { r.close(); }
    } catch { note = "This session is new, but your ask could not be put on its board. Add it as the first card."; }
    try { await room.update(v.id, plan.ask); } catch { note ??= "This session is new, but your ask still shows as waiting, so the people who offered to help do not see that it started. Tell them yourself."; }
    setStarting(null);
    // The session covers this screen, so what did not get there is said in it.
    onOpen({ session: plan.session, title: plan.info.title, kind: plan.info.kind }, ...(note ? [note] : []));
  };

  const sorted = (v: AskView) => {
    if (!room || !canWrite) return;
    const before = room.get(v.id);
    room.update(v.id, { ...v.ask, sorted: Date.now() }).then(() => {
      if (before) offerUndo(room, { text: "Marked sorted", items: [], restore: async () => { await room.update(v.id, before.value); return true; } });
    }, (e: unknown) => setNotice(`That did not go through: ${explain(e)}`));
  };

  const takeDown = (v: AskView) => {
    if (!room || !canWrite) return;
    const items = rs.entries.filter((e) => e.id === v.id || (e.value as AskItem | undefined)?.t === "in" && (e.value as { ask: string }).ask === v.id)
      .sort((a, b) => (a.id === v.id ? -1 : b.id === v.id ? 1 : 0)).map((e) => ({ id: e.id, value: e.value }));
    const offered = offerUndo(room, { text: "Ask taken down", items });
    Promise.all(items.map((i) => room.remove(i.id))).catch((e: unknown) => {
      if (offered()) dropUndo();
      setNotice(`The ask could not be taken down: ${explain(e)}`);
    });
  };

  const shown = all ? views : views.slice(0, ASKS_SHOWN);
  const hidden = views.length - shown.length;

  // Someone who may only look has nothing to do under an empty list, so it stays away until somebody asks.
  if (room && rs.status !== "loading" && !canWrite && !error && !notice && views.length === 0) return null;

  return (
    <section class="asks" aria-labelledby={`${formId}-h`}>
      <header class="asks-head">
        <h2 id={`${formId}-h`}>Open asks{views.length > 0 && <span class="section-count" aria-hidden="true">{views.length}</span>}</h2>
        <span class="grow" />
        {canWrite && !composing && (
          <Button kind="ghost" size="sm" icon="hand" class="ask-for-help"
            onClick={(e) => { opener.current = e.currentTarget as HTMLElement; setComposing(true); }}>Ask for help</Button>
        )}
      </header>

      {error ? <p class="asks-hint muted" role="alert">{error}</p>
        : notice ? <Banner class="creative-notice" tone="danger" role="alert" onDismiss={() => setNotice(null)}>{notice}</Banner>
        : undoOffer ? <UndoNotice text={undoOffer.text} onUndo={() => { void undo(); }} onDismiss={dropUndo} hold={holdUndo} />
        : null}

      {composing && (
        <form ref={form} class="ask-form" onSubmit={(e) => { e.preventDefault(); void post(); }}
          onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closeForm(); } }}>
          <Field ariaLabel="What do you need help with?" value={text} onInput={(t) => setText(t.slice(0, ASK_MAX))}
            placeholder="I need help with…" icon="hand" />
          <HelpChoice value={help} onChange={chooseHelp} />
          <div class="ask-form-go">
            <span class="muted ask-form-hint">{personal ? "Asks here stay on this device." : `People answer with “${HELP_VERB[help]}”.`}</span>
            <span class="grow" />
            <Button kind="ghost" size="sm" onClick={closeForm}>Cancel</Button>
            <Button kind="primary" size="sm" type="submit" busy={posting} disabled={posting || text.trim() === ""}>Post ask</Button>
          </div>
        </form>
      )}

      {!room && !error && <p class="asks-hint muted"><Spinner size={12} /> Opening…</p>}
      {room && rs.status !== "loading" && views.length === 0 && !composing && (
        <p class="asks-hint muted">{canWrite ? "Stuck on something? Ask, and people can hop in to help." : "No open asks right now."}</p>
      )}
      {views.length > 0 && (
        <ul class="ask-list" aria-label="Open asks">
          {shown.map((v) => (
            <AskCard key={v.id} v={v} now={now} fresh={moved.fresh.has(v.id)} hopped={moved.hops.get(v.id) ?? new Set()} wentLive={moved.wentLive.has(v.id)}
              busy={starting === v.id} canWrite={canWrite} onIn={toggleIn} onStart={(x) => { void start(x); }} onOpen={open} onSorted={sorted} onTakeDown={takeDown} />
          ))}
        </ul>
      )}
      {hidden > 0 && <Button kind="ghost" size="sm" class="more-rows" onClick={() => setAll(true)}>Show {hidden} more</Button>}
      <p class="sr-only" aria-live="polite">{said}</p>
    </section>
  );
}
