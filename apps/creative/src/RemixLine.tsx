// Remix (Labs; remix.ts): the session's invitation to take it somewhere new, the credit a remix keeps under its title, and
// the family tree of every remix, drawn as it grows. Off unless Creative's `labsRemix` setting is on.
//
// The feel: a remix is offered, not copied. The invitation shows the cards that would come along as a small fanned deck that
// re-deals as the choice changes, and leaves with a swoop when the remix starts; the new session deals its cards in. The
// tree draws its lines a generation at a time, and lights the path from any session back to the first one.

import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Avatar, Button, Dialog, Field, Icon, motionLevel, Radio, Segmented } from "@mini/kit";
import { KIND_ICON, KIND_LABEL, KINDS, LANES, LIMITS, oneLine, remixedFrom, type Board, type Card, type Entry, type Kind, type Person, type RemixFrom, type SessionInfo } from "./model";
import {
  CARRY_TEXT,
  cardCount,
  cardsToCarry,
  carryChoices,
  creditText,
  familyOf,
  freshRemix,
  FRESH_MS,
  makersOf,
  pathUp,
  remixCards,
  remixesOf,
  remixFrom,
  remixLab,
  remixTitle,
  type Carry,
  type FamilyNode,
} from "./remix";
import "./remix.css";

/** Creative's `labsRemix` setting, followed live. */
export function useRemixLab(): boolean {
  const [on, setOn] = useState(() => { try { return remixLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(remixLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** What a new remix is made of, ready to write. */
export interface RemixStart { title: string; kind: Kind; from: RemixFrom; cards: { id: string; card: Card }[] }

/** What the session screen needs from the list to offer remixes and draw the family. */
export interface RemixHooks {
  entries: readonly Entry<SessionInfo>[];
  me: string;
  /** Whether a new session can be listed here; the invitation is offered only then. */
  canStart: boolean;
  start: (remix: RemixStart) => Promise<void>;
  open: (session: string) => void;
  /** This session was just made as a remix on this device: its cards deal in. */
  arrived: boolean;
}

interface Source { session: string; title: string; kind: Kind }

const newCardId = (): string => {
  try { return crypto.randomUUID(); } catch { return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`; }
};

const KIND_ITEMS = KINDS.map((k) => ({ value: k, label: <span class="remix-kind-item"><Icon name={KIND_ICON[k]} size={13} />{KIND_LABEL[k]}</span> }));

/** A row of faces, the first few makers, overlapped. Words always say the same names beside it. */
function Faces({ people, max = 4 }: { people: readonly Person[]; max?: number }) {
  return (
    <span class="remix-faces" aria-hidden="true">
      {people.slice(0, max).map((p, i) => <span key={p.id} class="remix-face" style={{ "--i": i } as never}><Avatar name={p.name} size={18} /></span>)}
    </span>
  );
}

// ---------------------------------------------------------------- under the title

/**
 * Under the session's title: where this session came from (with its makers) or how many times it was remixed, a fresh
 * remix by someone else as it happens, and the invitation to remix it.
 */
export function RemixLine({ source, board, votesShown, loaded, hooks }: { source: Source; board: Board; votesShown: boolean; loaded: boolean; hooks: RemixHooks }) {
  const [inviting, setInviting] = useState(false);
  const [tree, setTree] = useState(false);
  const info = useMemo(() => hooks.entries.find((e) => e.id === source.session)?.value, [hooks.entries, source.session]);
  const remixes = useMemo(() => remixesOf(hooks.entries, source.session).length, [hooks.entries, source.session]);
  const [now, setNow] = useState(() => Date.now());
  const fresh = useMemo(() => freshRemix(hooks.entries, source.session, hooks.me, now), [hooks.entries, source.session, hooks.me, now]);
  // A fresh remix stops being news after a while: look again then, so the line goes quietly.
  useEffect(() => {
    setNow(Date.now());
  }, [hooks.entries]);
  useEffect(() => {
    if (!fresh) return;
    const t = setTimeout(() => setNow(Date.now()), Math.max(1000, fresh.info.at + FRESH_MS - Date.now()));
    return () => clearTimeout(t);
  }, [fresh]);

  const from = remixedFrom(info);
  return (
    <div class={from || remixes > 0 || fresh ? "remix-line" : "remix-line remix-plain"}>
      {from && (
        <button type="button" class={`remix-credit ${from.kind}`} onClick={() => setTree(true)} aria-haspopup="dialog">
          <Icon name="branch" size={13} />
          <span class="remix-credit-words">
            <span class="remix-credit-of">Remix of {from.title}</span>
            {from.people > 0 && <span class="remix-credit-by"> · made by {creditText(from.makers, from.people, hooks.me)}</span>}
          </span>
          {from.makers.length > 0 && <Faces people={from.makers} max={3} />}
        </button>
      )}
      {!from && remixes > 0 && (
        <button type="button" class="remix-credit" onClick={() => setTree(true)} aria-haspopup="dialog">
          <Icon name="branch" size={13} />
          <span class="remix-credit-words">{remixes === 1 ? "Remixed once" : `Remixed ${remixes} times`}</span>
        </button>
      )}
      {from && remixes > 0 && <span class="remix-more muted">{remixes === 1 ? "Remixed once since" : `Remixed ${remixes} times since`}</span>}
      {fresh && (
        <button type="button" key={fresh.id} class={`remix-fresh ${fresh.info.kind}`} onClick={() => hooks.open(fresh.id)}>
          <span class="remix-fresh-dot" aria-hidden="true" />
          <span>{`${fresh.info.by.name} just remixed this`}</span>
          <span class="remix-fresh-go">Open theirs</span>
        </button>
      )}
      {/* Said once, politely, when someone else remixes this session while it is open. */}
      <span class="remix-told" role="status">{fresh ? `${fresh.info.by.name} just remixed this session.` : ""}</span>
      {hooks.canStart && loaded && (
        <Button kind="ghost" size="sm" icon="branch" class="remix-go" onClick={() => setInviting(true)}>Remix</Button>
      )}
      {inviting && <RemixInvite source={source} board={board} votesShown={votesShown} me={hooks.me} onStart={hooks.start} onClose={() => setInviting(false)} />}
      {tree && <FamilyTree entries={hooks.entries} focus={source.session} me={hooks.me} onOpen={(id) => { setTree(false); if (id !== source.session) hooks.open(id); }} onClose={() => setTree(false)} />}
    </div>
  );
}

// ---------------------------------------------------------------- the invitation

const DECK_SHOWN = 5;

/** The invitation to remix: what comes along, what kind the new session is, its title, and who stays credited. */
export function RemixInvite({ source, board, votesShown, me, onStart, onClose }: { source: Source; board: Board; votesShown: boolean; me: string; onStart: (r: RemixStart) => Promise<void>; onClose: () => void }) {
  const choices = useMemo(() => carryChoices(board, votesShown), [board, votesShown]);
  const [carry, setCarry] = useState<Carry>(choices[0] ?? "none");
  const [kind, setKind] = useState<Kind>(source.kind);
  const [title, setTitle] = useState(() => remixTitle(source.title));
  const [busy, setBusy] = useState(false);
  const [going, setGoing] = useState(false);
  const [problem, setProblem] = useState<string>();
  const makers = useMemo(() => makersOf(board), [board]);
  const carried = useMemo(() => cardsToCarry(board, choices.includes(carry) ? carry : (choices[0] ?? "none")), [board, carry, choices]);
  // The deck deals again when the choice changes: a new key per choice restarts its motion.
  const deal = useRef(0);
  const lastCarry = useRef(carry);
  if (lastCarry.current !== carry) { lastCarry.current = carry; deal.current++; }
  const credit = creditText(makers, makers.length, me);
  const trimmed = title.trim();
  const titleProblem = trimmed === "" ? "Give the remix a title." : trimmed.length > LIMITS.title ? `Keep the title under ${LIMITS.title} characters.` : undefined;

  const start = async () => {
    if (busy || titleProblem) return;
    setBusy(true); setProblem(undefined);
    const plan: RemixStart = { title: trimmed, kind, from: remixFrom(source, board, carried.length), cards: remixCards(carried, source.kind, kind, newCardId) };
    // The deck leaves first, so the new session's cards seem to arrive from it.
    if (motionLevel() === "full") { setGoing(true); await new Promise((r) => setTimeout(r, 220)); }
    try {
      await onStart(plan);
    } catch (e) {
      setGoing(false); setBusy(false);
      setProblem(`The remix could not be started: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const shown = carried.slice(0, DECK_SHOWN);
  const rest = carried.length - shown.length;
  return (
    <Dialog title="Remix this session" sub="Take it somewhere new. Everyone who wrote here stays credited." class="creative-remix" width={500} onClose={busy ? undefined : onClose}
      footer={<>
        <Button kind="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button kind="primary" icon="branch" onClick={() => { void start(); }} disabled={busy || !!titleProblem}>{busy ? "Starting…" : "Start my remix"}</Button>
      </>}>
      <div class={`remix-invite ${kind}`}>
        <div class={`remix-deck${going ? " going" : ""}${shown.length === 0 ? " empty" : ""}`} aria-hidden="true">
          <div key={deal.current} class="remix-deck-cards" style={{ "--n": Math.max(1, shown.length) } as never}>
            {shown.length === 0
              ? LANESHINTS.map((_, i) => <span key={i} class="remix-deck-card lane-only" style={{ "--i": i } as never} />)
              : shown.map((v, i) => (
                <span key={v.id} class="remix-deck-card" style={{ "--i": i } as never}>
                  <span class="remix-deck-text">{oneLine(v.card.text, 60)}</span>
                  <span class="remix-deck-by">{v.card.by?.id === me ? "you" : v.card.by?.name}</span>
                </span>
              ))}
          </div>
          <span class="remix-deck-count">{shown.length === 0 ? "Fresh lanes" : rest > 0 ? `${cardCount(carried.length)}, ${rest} more under these` : cardCount(carried.length)}</span>
        </div>
        {choices.length > 1 && (
          <fieldset class="remix-carry">
            <legend class="lbl">What comes along</legend>
            {choices.map((c) => <Radio key={c} name="remix-carry" checked={carry === c} onChange={() => setCarry(c)} label={CARRY_TEXT[c].title} sub={CARRY_TEXT[c].sentence} />)}
          </fieldset>
        )}
        <div class="remix-kind">
          <span class="lbl">What it becomes</span>
          <Segmented items={KIND_ITEMS} value={kind} onChange={setKind} label="Kind of session" />
          {kind !== source.kind && carried.length > 0 && <p class="muted remix-kind-note">{`Cards start in ${LANES[kind][0]?.title ?? "the first lane"}, ready to sort again.`}</p>}
        </div>
        <Field label="Title" value={title} onInput={setTitle} onEnter={() => { void start(); }} error={trimmed.length > LIMITS.title ? titleProblem : undefined} />
        {makers.length > 0 && (
          <p class="remix-credit-note">
            <Faces people={makers} />
            <span>{`Credit stays with ${credit}.`}</span>
          </p>
        )}
        {problem && <p class="remix-problem" role="alert">{problem}</p>}
      </div>
    </Dialog>
  );
}

const LANESHINTS = [0, 1, 2];

// ---------------------------------------------------------------- the family tree

const NODE_W = 176;
const NODE_H = 60;
const COL = 196;
const ROW = 100;

/** "How this session travelled": every remix of the first session, a generation per row, lines drawn as they grew. */
export function FamilyTree({ entries, focus, me, onOpen, onClose }: { entries: readonly Entry<SessionInfo>[]; focus: string; me: string; onOpen: (id: string) => void; onClose: () => void }) {
  const family = useMemo(() => familyOf(entries, focus), [entries, focus]);
  const [lit, setLit] = useState<string>(focus);
  const path = useMemo(() => new Set(family ? pathUp(family, lit) : []), [family, lit]);
  if (!family) {
    return (
      <Dialog title="How this session travelled" onClose={onClose} width={440} class="creative-remix-tree">
        <p class="muted">No remixes yet. Start one, and it shows up here with credit to this session.</p>
      </Dialog>
    );
  }
  const rootTitle = family.nodes.find((n) => n.id === family.root)?.title ?? "This session";
  const others = family.nodes.length - 1;
  const width = family.width * COL;
  const height = family.depth * ROW - (ROW - NODE_H);
  const at = (n: FamilyNode) => ({ x: n.x * COL + (COL - NODE_W) / 2, y: n.depth * ROW });
  const byId = new Map(family.nodes.map((n) => [n.id, n]));
  const sub = `${rootTitle} has ${others === 1 ? "one remix" : `${others} remixes`} so far${family.more > 0 ? `, and ${family.more} more not shown` : ""}.`;
  return (
    <Dialog title="How this session travelled" sub={sub} onClose={onClose} width={Math.min(760, Math.max(440, width + 48))} class="creative-remix-tree">
      <div class="remix-tree-scroll">
        <div class="remix-tree" style={{ width: `${width}px`, height: `${height}px` }}>
          <svg class="remix-tree-lines" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
            {family.nodes.map((n) => {
              const p = n.parent ? byId.get(n.parent) : undefined;
              if (!p) return null;
              const a = at(p), b = at(n);
              const px = a.x + NODE_W / 2, py = a.y + NODE_H, nx = b.x + NODE_W / 2, ny = b.y;
              const mid = (py + ny) / 2;
              return <path key={n.id} class={`remix-tree-line ${n.kind}${path.has(n.id) ? " lit" : ""}`} style={{ "--g": n.depth } as never}
                d={`M ${px} ${py} C ${px} ${mid}, ${nx} ${mid}, ${nx} ${ny}`} pathLength={1} />;
            })}
          </svg>
          <ol class="remix-tree-nodes">
            {family.nodes.map((n) => {
              const p = at(n);
              const here = n.id === focus;
              const who = n.by ? (n.by.id === me ? "you" : n.by.name) : undefined;
              const meta = !n.listed ? "No longer listed here"
                : n.depth === 0 ? `Started by ${who}`
                : `${who === "you" ? "You" : who} · ${cardCount(n.carried ?? 0)} carried`;
              return (
                <li key={n.id} class={`remix-node ${n.kind}${here ? " here" : ""}${n.depth === 0 ? " first" : ""}${path.has(n.id) ? " lit" : ""}${n.listed ? "" : " ghost"}`}
                  style={{ left: `${p.x}px`, top: `${p.y}px`, width: `${NODE_W}px`, "--g": n.depth } as never}>
                  <button type="button" class="remix-node-btn" disabled={!n.listed} aria-current={here ? "page" : undefined}
                    onMouseEnter={() => setLit(n.id)} onMouseLeave={() => setLit(focus)} onFocus={() => setLit(n.id)} onClick={() => onOpen(n.id)}
                    aria-label={`${n.title}. ${KIND_LABEL[n.kind]}. ${meta}${here ? ". You are here" : ""}`}>
                    <span class="remix-node-tile"><Icon name={KIND_ICON[n.kind]} size={14} /></span>
                    <span class="remix-node-words">
                      <span class="remix-node-title">{oneLine(n.title, 40)}</span>
                      <span class="remix-node-meta">{here ? "You are here" : meta}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </Dialog>
  );
}
