// Comments to the Agent (Labs): the composer that opens beside a shape, the numbered pins of queued comments, the
// "N annotations" pill and its tray. The rules (keys, labels, hand-off params, the queue) are in annotate.ts; App.tsx says
// which shape to comment on, where shapes are, and places the pins on every paint so they follow drags, pans and zooms.
import type { Ref } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { MiniApiError, mini, type Kv } from "@mini/sdk";
import { Button, Checkbox, Icon, IconButton, Kbd, formatShortcut, frameHidden } from "@mini/kit";
import { AgentReplies, readSent, sentByShape, sentLine, storedSent, type Sent, type SentState } from "./agentReplies";
import {
  MAX_ANNOTATION, MAX_QUEUE, enqueue, keyAction, launchChat, launchNow, launchQueued, readQueue, removeIds, renumber, storedQueue, toggle,
  type Action, type AgentLaunch, type Annotation, type Picture, type Target,
} from "./annotate";
import type { ShapeId } from "./model";
import type { Viewport } from "./tools";

/** `key` holds the queue; `sent` (when given) the comments already sent, whose pins follow the Agent's answer. */
export interface AnnotateStorage { kv: Kv; workspace: string; key: string; sent?: string }

const COMPOSER_W = 280;
const ANSWER_W = 320;
/** A sent comment's pin: what its newest send is doing, as an icon. */
const SENT_ICON: Record<SentState, string> = { finding: "agent", working: "agent", waiting: "shield", answered: "check", stopped: "warn", unknown: "agent" };
const agentCall = (): ((action: string, input: unknown) => Promise<unknown>) | undefined => {
  try { const c = (mini as { call?: (a: string, i?: unknown) => Promise<unknown> }).call; return typeof c === "function" ? (a, i) => c(a, i) : undefined; } catch { return undefined; }
};
const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const count = (n: number) => `${n} ${n === 1 ? "annotation" : "annotations"}`;
let seq = 0;
const newId = () => `a${Date.now().toString(36)}${(++seq).toString(36)}`;

const UNSUPPORTED_COMPARE = Symbol();
// The typed helper conflates an older host with a successful envelope missing its acknowledgment.
async function compareAnnotation({ kv, key, workspace }: AnnotateStorage, expected: unknown, next: ReturnType<typeof storedQueue>) {
  try {
    const swapped = typeof mini.cap === "function"
      ? (await mini.cap<{ swapped?: unknown }>("storage.kv", "compareExchange", {
          key, expected: expected === undefined ? { present: false } : { present: true, value: expected },
          replacement: { present: true, value: next }, expectedWorkspace: workspace,
        }))?.swapped
      : await kv.compareExchange?.(key, expected, next, workspace);
    return typeof swapped === "boolean" ? swapped : undefined;
  } catch (error) {
    if (error instanceof MiniApiError && error.code === "not_found" &&
      /^(?:storage\.kv has no operation compareExchange|unknown capability op storage\.kv\/compareExchange)\.?$/i.test(error.message)) return UNSUPPORTED_COMPARE;
    throw error;
  }
}

/** Persist only this append against the fresh queue, never a stale list painted in a different pane. */
async function appendAnnotation(storage: AnnotateStorage, item: Annotation, current: () => boolean) {
  const { kv, key, workspace } = storage;
  let legacy = false;
  for (let attempt = 0; attempt < 4 && current(); attempt++) {
    const raw = await kv.get<unknown>(key, workspace);
    if (!current()) return;
    const queue = readQueue(raw);
    if (queue.some(row => row.id === item.id)) return { queue, full: false };
    const stored = raw as { v?: unknown; items?: unknown } | null | undefined;
    if (stored != null && (stored.v !== 1 || !Array.isArray(stored.items) || stored.items.length !== queue.length)) {
      throw new Error("This pane could not safely read the saved queue.");
    }
    if (queue.length >= MAX_QUEUE) return { queue, full: true };
    const next = renumber([...queue, item]);
    if (legacy) {
      // Only the host's explicit unknown-operation response allows a fresh, guarded legacy append.
      await kv.set(key, storedQueue(next), workspace);
      return { queue: next, full: false };
    }
    const saved = await compareAnnotation(storage, raw, storedQueue(next));
    if (saved === true) return { queue: next, full: false };
    if (saved === UNSUPPORTED_COMPARE) legacy = true;
    else if (saved !== false) break; // An uncertain reply is not permission to append again.
  }
  throw new Error("Mini couldn’t confirm this annotation was saved. Queue again to check the same annotation.");
}

type TrayEdit = { kind: "check"; checked: boolean } | { kind: "remove" };
async function editAnnotation(storage: AnnotateStorage, reviewed: Annotation, edit: TrayEdit, current: () => boolean) {
  const { kv, key, workspace } = storage;
  let legacy = typeof mini.cap !== "function" && !kv.compareExchange;
  for (let attempt = 0; attempt < 4 && current(); attempt++) {
    const raw = await kv.get<unknown>(key, workspace);
    if (!current()) return;
    const queue = readQueue(raw), stored = raw as { v?: unknown; items?: unknown } | null | undefined;
    if (stored != null && (stored.v !== 1 || !Array.isArray(stored.items) || stored.items.length !== queue.length)) {
      throw new Error("This pane could not safely read the saved queue.");
    }
    const row = queue.find(item => item.id === reviewed.id);
    if (!row || row.created !== reviewed.created || row.shape !== reviewed.shape || row.text !== reviewed.text ||
        (edit.kind === "remove" && row.checked !== reviewed.checked)) {
      return { queue, changed: true };
    }
    if (edit.kind === "check" && row.checked === edit.checked) return { queue, changed: false };
    const next = edit.kind === "remove" ? removeIds(queue, [row.id])
      : queue.map(item => item === row ? { ...row, checked: edit.checked } : item);
    if (legacy) {
      // A proven older Host has no CAS. Keep its guarded read/write behavior, but never write the pane's old list.
      await kv.set(key, storedQueue(next), workspace);
      return { queue: next, changed: false };
    }
    const saved = await compareAnnotation(storage, raw, storedQueue(next));
    if (saved === true) return { queue: next, changed: false };
    if (saved === UNSUPPORTED_COMPARE) legacy = true;
    else if (saved !== false) break;
  }
  throw new Error(edit.kind === "remove" ? "Mini couldn’t confirm this annotation was removed." : "Mini couldn’t confirm this checkbox was saved.");
}

type QueueAppend = { item: Annotation; text: string; composerRevision: number };


/** Hand a launch to the Agent. False (and the reason shown) when Mini would not open it: no grant, no Agent, no host. */
function handOff(launch: AgentLaunch, done: string, onError: (msg: string) => void): boolean {
  try { mini.ui.openView(launch); }
  catch (e) { onError(`Could not open the Agent: ${explain(e)}`); return false; }
  try { mini.ui.toast(done); } catch { /* a host without toasts: the Agent opening says enough */ }
  return true;
}

export function AnnotateLayer({ storage, composeFor, onComposeClose, onComposerEscapeFocus, describe, picture, vp, stageWidth, pinsRef, placePins, onError }: {
  /** Where this person's queue for this board is kept; without it the queue lives only as long as the view. */
  storage?: AnnotateStorage;
  /** The shape the composer is open for, or null. */
  composeFor: ShapeId | null;
  onComposeClose: () => void;
  /** Give the board focus when the composer itself owns an ordinary Escape. */
  onComposerEscapeFocus?: (field: HTMLTextAreaElement) => void;
  /** The shape as it is now (label, kind, canvas bounds), or null once it is gone. */
  describe: (id: ShapeId) => Target | null;
  /** A picture of the board around these shapes, each marked with its number, or null when none can be drawn. */
  picture?: (marks: readonly { n: number; shape: ShapeId }[]) => Picture | null;
  vp: Viewport;
  stageWidth: () => number;
  /** The pins' box: App moves each pin onto its shape's top-left corner whenever it paints. */
  pinsRef: Ref<HTMLDivElement>;
  placePins: () => void;
  onError: (msg: string) => void;
}) {
  const [queue, setQueueState] = useState<Annotation[]>([]);
  const [trayOpen, setTrayOpen] = useState(false);
  const trayDock = useRef<HTMLDivElement>(null);
  const tray = useRef<HTMLElement>(null);
  const escapeFocus = useRef<{ owner: Element; opener: HTMLButtonElement }>();
  /** The shape whose sent comments and the Agent's answers are shown beside it, or null. */
  const [answerFor, setAnswerFor] = useState<ShapeId | null>(null);
  const [, bump] = useState(0);
  const sentWrites = useRef<Promise<unknown>>(Promise.resolve());
  const sentLoaded = useRef(false);
  const [sentReadFailed, setSentReadFailed] = useState(false);
  const [sentReadAttempt, retrySentRead] = useState(0);
  const saveSent = (list: readonly Sent[]) => {
    if (!storage?.sent || !sentLoaded.current) return;
    const { kv, sent, workspace } = storage;
    sentWrites.current = sentWrites.current.then(() => kv.set(sent, storedSent(list), workspace)).catch(() => onError("This device could not keep the Agent's answers."));
  };
  const replies = useMemo(() => new AgentReplies({
    call: agentCall(), now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    save: saveSent,
  }), []);
  useEffect(() => {
    const off = replies.onChange(() => bump((n) => n + 1));
    return () => { off(); replies.close(); };
  }, [replies]);
  useEffect(() => {
    if (!storage?.sent) return;
    let live = true;
    const { kv, sent, workspace } = storage;
    kv.get<unknown>(sent, workspace).then((raw) => {
      if (!live) return;
      const hasNew = replies.list.length > 0;
      sentLoaded.current = true;
      // A new hand-off can finish before the read. Merge its in-memory pin with the saved answers before persisting.
      replies.load(readSent(raw, Date.now()));
      if (hasNew) saveSent(replies.list);
    }, () => {
      if (!live) return;
      setSentReadFailed(true);
      onError("Could not read saved Agent answers. Retry before leaving to keep any new answer pins.");
    });
    return () => { live = false; };
  }, [sentReadAttempt]);
  const [draft, setDraft] = useState("");
  const field = useRef<HTMLTextAreaElement | null>(null);
  const recoveryField = useRef<HTMLTextAreaElement | null>(null);
  const composing = useRef(false);
  const consumed = useRef(false);
  const queueRef = useRef<Annotation[]>([]);
  const loaded = useRef(!storage);
  const [queueReadFailed, setQueueReadFailed] = useState(false);
  const [queueReadAttempt, retryQueueRead] = useState(0);
  /** Writes go one after another, so the last one written is the last change made. */
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const writeRevision = useRef(0);
  const [queueWrite, setQueueWrite] = useState<"pending" | "unconfirmed">();
  const trayFlight = useRef(false);
  const [trayWrite, setTrayWrite] = useState<"pending" | "unconfirmed">();
  const queueStatus = trayWrite ?? queueWrite;
  const mounted = useRef(true);
  const composerRevision = useRef(0);
  const appendFlight = useRef(false);
  const [appending, setAppending] = useState(false);
  const failedAppend = useRef<QueueAppend>();
  const [appendMessage, setAppendMessage] = useState<string>();
  useLayoutEffect(() => () => { mounted.current = false; writeRevision.current++; }, []);

  // This component is keyed by the board's storage key. An unread queue is not an empty one.
  useEffect(() => {
    if (!storage) return;
    let live = true;
    storage.kv.get<unknown>(storage.key, storage.workspace).then((raw) => {
      if (!live) return;
      loaded.current = true;
      setQueue(readQueue(raw), false);
    }, () => {
      if (!live) return;
      setQueueReadFailed(true);
      onError("This device could not read your queued comments.");
    });
    return () => { live = false; };
  }, [queueReadAttempt]);

  const setQueue = (next: Annotation[], persist = true) => {
    queueRef.current = next;
    setQueueState(next);
    if (!persist || !storage || !loaded.current) return;
    const { kv, key, workspace } = storage;
    const revision = ++writeRevision.current;
    setQueueWrite("pending");
    const attempt = writes.current.then(() => kv.set(key, storedQueue(next), workspace));
    writes.current = attempt.catch(() => onError("This device could not keep your queued comments."));
    void attempt.then(() => {
      if (writeRevision.current === revision) setQueueWrite(undefined);
    }, () => {
      if (writeRevision.current === revision) setQueueWrite("unconfirmed");
    });
  };

  const sent = sentByShape(replies.list);
  // A pin just rendered is placed before it is shown.
  useLayoutEffect(() => placePins(), [queue, replies.list]);

  // The composer opens empty for each shape, and an answer card gives way to it.
  useLayoutEffect(() => {
    composerRevision.current++; consumed.current = false; composing.current = false; setDraft("");
    if (composeFor !== null) setAnswerFor(null);
  }, [composeFor]);
  useEffect(() => {
    if (composeFor === null && !trayOpen && answerFor === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || composing.current || e.isComposing || e.keyCode === 229) return;
      if (composeFor !== null) onComposeClose();
      else if (answerFor !== null) setAnswerFor(null);
      else {
        const panel = tray.current, owner = panel?.ownerDocument.activeElement;
        const opener = trayDock.current?.querySelector<HTMLButtonElement>('button.annot-pill[aria-haspopup="dialog"][aria-expanded="true"]');
        if (owner && panel?.contains(owner) && opener) escapeFocus.current = { owner, opener };
        setTrayOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [composeFor, trayOpen, answerFor]);
  useLayoutEffect(() => {
    if (trayOpen) return;
    const request = escapeFocus.current;
    escapeFocus.current = undefined;
    if (!request) return;
    const { owner, opener } = request, doc = opener.ownerDocument;
    // A later focus choice wins; only the surviving queue disclosure belongs to this handoff.
    if (owner.isConnected || !opener.isConnected || !trayDock.current?.contains(opener) ||
        opener.getAttribute("aria-expanded") !== "false" || opener.disabled ||
        opener.closest("[inert], [hidden]") || frameHidden(doc) || !doc.hasFocus()) return;
    const active = doc.activeElement;
    if (!active || active === owner || active === doc.body) opener.focus({ preventScroll: true });
  }, [trayOpen]);
  const openAnswers = (shape: ShapeId) => {
    if (composeFor !== null) {
      // Do not repaint an active IME editor just to announce a blocked action.
      if (composing.current) return;
      const text = field.current?.value ?? draft;
      if (appendFlight.current || text.trim()) {
        if (text !== draft) setDraft(text);
        onError("Finish or close your current annotation before opening an answer.");
        return;
      }
    }
    onComposeClose();
    setTrayOpen(false);
    setAnswerFor(answerFor === shape ? null : shape);
  };
  const openAgent = () => {
    try { mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel" }); } catch (e) { onError(`Could not open the Agent: ${explain(e)}`); }
  };
  useEffect(() => { if (!queue.length) setTrayOpen(false); }, [queue.length]);

  const persistAppend = (store: AnnotateStorage, append: QueueAppend) => {
    appendFlight.current = true;
    setAppending(true);
    setAppendMessage(undefined);
    const attempt = writes.current.then(() => appendAnnotation(store, append.item, () => mounted.current));
    writes.current = attempt.catch(() => { /* The composer keeps this exact attempt. */ });
    void attempt.then(result => {
      if (!mounted.current || !result) return;
      setQueue(result.queue, false);
      if (result.full) {
        failedAppend.current = append;
        setAppendMessage(`You can queue up to ${MAX_QUEUE} comments. Your draft was kept.`);
        return;
      }
      failedAppend.current = undefined;
      if (composerRevision.current === append.composerRevision && field.current?.value === append.text) {
        setDraft("");
        onComposeClose();
      }
    }, error => {
      if (!mounted.current) return;
      failedAppend.current = append;
      setAppendMessage(explain(error));
    }).finally(() => {
      appendFlight.current = false;
      if (mounted.current) setAppending(false);
    });
  };
  const saveTrayEdit = (row: Annotation, edit: TrayEdit) => {
    if (appendFlight.current || trayFlight.current) return;
    if (!storage || (edit.kind === "check" && !storage.kv.compareExchange)) {
      if (edit.kind === "remove") setQueue(removeIds(queueRef.current, [row.id]));
      else if (queueRef.current.find(item => item.id === row.id)?.checked !== edit.checked) setQueue(toggle(queueRef.current, row.id));
      return;
    }
    // Don't replace an earlier unconfirmed legacy queue change with a fresh tray read.
    if (queueWrite || !loaded.current) return;
    trayFlight.current = true;
    setTrayWrite("pending");
    const attempt = writes.current.then(() => editAnnotation(storage, row, edit, () => mounted.current));
    writes.current = attempt.catch(() => { /* Keep the exact painted state when the receipt is uncertain. */ });
    void attempt.then(result => {
      if (!mounted.current || !result) return;
      setQueue(result.queue, false);
      setTrayWrite(undefined);
      if (result.changed) onError("That annotation changed in another pane. Nothing was changed here.");
    }, error => {
      if (!mounted.current) return;
      setTrayWrite("unconfirmed");
      onError(explain(error));
    }).finally(() => { trayFlight.current = false; });
  };
  const earlierAppend = failedAppend.current?.composerRevision !== composerRevision.current ? failedAppend.current : undefined;

  const run = (action: Action) => {
    const raw = field.current?.value;
    const text = raw?.trim();
    if (!raw || !text || composeFor === null || appendFlight.current || consumed.current || composing.current) return;
    const t = describe(composeFor);
    if (!t) { setDraft(raw); onError("That shape is no longer on the board. Your annotation was kept."); return; }
    if (action === "queue") {
      if (!loaded.current || trayFlight.current) return;
      if (storage?.kv.compareExchange) {
        const revision = composerRevision.current, prior = failedAppend.current;
        if (prior && (prior.composerRevision !== revision || prior.text !== raw)) {
          setAppendMessage("Copy or dismiss the previous draft before queuing another.");
          return;
        }
        const item = prior?.item ?? enqueue([], t, text, `a${crypto.randomUUID()}`, Date.now())?.[0];
        if (item) persistAppend(storage, { item, text: raw, composerRevision: revision });
        return;
      }
      const next = enqueue(queueRef.current, t, text, newId(), Date.now());
      if (!next) { onError(`You can queue up to ${MAX_QUEUE} comments. Send or remove some first.`); return; }
      consumed.current = true;
      setQueue(next);
    } else {
      const launch = (action === "now" ? launchNow : launchChat)(t, text, picture?.([{ n: 1, shape: t.shape }]));
      consumed.current = true;
      if (!handOff(launch, action === "now" ? "Sent to the Agent" : "Added to the Agent chat", onError)) {
        consumed.current = false; // The comment stays in the composer and can be retried.
        return;
      }
      // Sent now: its pin stays and brings the Agent's answer back. Added to the chat, nothing was sent yet.
      if (launch.params.prompt) replies.add({ id: newId(), items: [{ shape: t.shape, label: t.label, text }], prompt: launch.params.prompt, sentAt: Date.now() });
    }
    setDraft("");
    onComposeClose();
  };

  const sendChecked = () => {
    if (appendFlight.current || trayFlight.current) return;
    const picked = queueRef.current.filter((a) => a.checked);
    if (!picked.length) return;
    // A shape still on the canvas is described as it is now; a removed one as it was when queued.
    const items = picked.map((a) => {
      const now = describe(a.shape);
      return now ? { ...a, label: now.label, kind: now.kind, rect: now.rect, shapeText: now.text, frame: now.frame } : a;
    });
    const n = items.length;
    // The picture's numbers are the message's: 1, 2, 3 in the order sent, whatever the pins said.
    const image = picture?.(items.map((a, i) => ({ n: i + 1, shape: a.shape })));
    const launch = launchQueued(items, image);
    if (!handOff(launch, `Sent ${n} ${n === 1 ? "comment" : "comments"} to the Agent`, onError)) return;
    setQueue(removeIds(queueRef.current, picked.map((a) => a.id)));
    if (launch.params.prompt) replies.add({ id: newId(), items: items.map((a) => ({ shape: a.shape, label: a.label, text: a.text })), prompt: launch.params.prompt, sentAt: Date.now() });
  };

  const at = composeFor !== null ? describe(composeFor) : null;
  // Capture the editor that owns keyboard focus before it is replaced by the readonly recovery field.
  const editable = field.current;
  const recoverFrom = composeFor !== null && !at && draft.trim() && editable?.isConnected &&
    editable.dataset.annotationTarget === composeFor && editable.value === draft &&
    editable.ownerDocument.activeElement === editable ? editable : null;
  useLayoutEffect(() => {
    const recovery = recoveryField.current;
    if (!recoverFrom || recoverFrom.isConnected || !recovery?.isConnected || recovery.value !== draft) return;
    const doc = recoverFrom.ownerDocument;
    if (recovery.ownerDocument !== doc || doc.activeElement !== doc.body || !doc.hasFocus() ||
      frameHidden(doc) || recovery.closest("[hidden], [inert]")) return;
    recovery.focus({ preventScroll: true });
  }, [recoverFrom, draft]);
  const shown = answerFor !== null ? describe(answerFor) : null;
  const answers = answerFor !== null ? sent.get(answerFor) ?? [] : [];
  const cardPos = shown && {
    left: Math.max(8, Math.min((shown.rect.x + shown.rect.w - vp.x) * vp.zoom + 12, stageWidth() - ANSWER_W - 8)),
    top: Math.max(8, (shown.rect.y - vp.y) * vp.zoom),
  };
  const checked = queue.filter((a) => a.checked).length;
  const pos = at && {
    left: Math.max(8, Math.min((at.rect.x + at.rect.w - vp.x) * vp.zoom + 12, stageWidth() - COMPOSER_W - 8)),
    top: Math.max(8, (at.rect.y - vp.y) * vp.zoom),
  };
  return (
    <>
      <div ref={pinsRef} class="annot-pins">
        {queue.map((a) => (
          <div key={a.id} class="pin-at" data-shape={a.shape}>
            <button type="button" class="annot-pin" data-shape={a.shape} aria-label={`Annotation #${a.n}: ${a.text}`} onClick={() => setTrayOpen(true)}>{a.n}</button>
          </div>
        ))}
        {[...sent].map(([shape, list]) => {
          const newest = list[0] as Sent;
          const label = newest.items.find((i) => i.shape === shape)?.label ?? "this shape";
          return (
            <div key={`sent:${shape}`} class="pin-at" data-shape={shape}>
            <button type="button" class="annot-sent" data-shape={shape} data-state={newest.state} aria-expanded={answerFor === shape}
              aria-label={`The Agent on ${label}: ${sentLine(newest)}`} title={sentLine(newest)}
              onMouseDown={e => { if (composeFor !== null && composing.current) e.preventDefault(); }}
              onClick={() => openAnswers(shape)}>
              <Icon name={SENT_ICON[newest.state]} size={14} />
            </button>
            </div>
          );
        })}
      </div>
      {(queueReadFailed || sentReadFailed || queue.length > 0 || earlierAppend) && (
        <div ref={trayDock} class="annot-dock">
          {earlierAppend && <details class="chat-note">
            <summary>Copy previous annotation draft</summary>
            <textarea class="inp" aria-label="Previous annotation draft" rows={2} readOnly value={earlierAppend.text} />
            <Button size="sm" kind="ghost" onClick={() => {
              if (failedAppend.current !== earlierAppend) return;
              failedAppend.current = undefined; setAppendMessage(undefined); bump(n => n + 1);
            }}>Dismiss draft copy</Button>
          </details>}
          {queueReadFailed && <Button size="sm" class="annot-pill" label="Retry loading annotations" onClick={() => {
            setQueueReadFailed(false);
            retryQueueRead(n => n + 1);
          }}>Retry loading annotations</Button>}
          {sentReadFailed && <Button size="sm" label="Retry loading saved Agent answers" onClick={() => {
            setSentReadFailed(false);
            retrySentRead(n => n + 1);
          }}>Retry loading saved Agent answers</Button>}
          {queue.length > 0 && <>
            <Button size="sm" icon="agent" class="annot-pill" expanded={trayOpen} haspopup="dialog" label={`${count(queue.length)} for the Agent`} onClick={() => setTrayOpen(!trayOpen)}>
              {count(queue.length)}
            </Button>
            {trayOpen && (
              <section ref={tray} class="annot-tray" role="dialog" aria-label="Annotations for the Agent">
                <header class="annot-head">
                  <span>{count(queue.length)}</span>
                  <IconButton icon="send" label={checked ? `Send ${checked} checked to the Agent` : "Send to the Agent: check a comment first"} disabled={!checked || appending || trayWrite === "pending"} onClick={sendChecked} />
                </header>
                {queueStatus && <p role="status" class="chat-note">{queueStatus === "pending"
                  ? "Saving this queue on this device…"
                  : "Could not confirm this queue was saved on this device. Copy your text before leaving."}</p>}
                <ul class="annot-list">
                  {queue.map((a) => {
                    const gone = !describe(a.shape);
                    return (
                      <li key={a.id} class="annot-row" data-gone={gone ? "" : undefined}>
                        <Checkbox checked={a.checked} disabled={appending || trayWrite === "pending" || (!!storage?.kv.compareExchange && !!queueWrite)} onChange={checked => saveTrayEdit(a, { kind: "check", checked })} label={a.text}
                          sub={`#${a.n} · ${a.label}${gone ? " · shape removed" : ""}`} />
                        <IconButton icon="x" label={`Remove #${a.n}`} disabled={appending || trayWrite === "pending" || (!!storage && !!queueWrite)} onClick={() => saveTrayEdit(a, { kind: "remove" })} />
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </>}
        </div>
      )}
      {shown && cardPos && answers.length > 0 && answerFor !== null && (
        <section key={answerFor} class="annot-answer" role="dialog" aria-label={`The Agent on ${shown.label}`} style={{ left: cardPos.left, top: cardPos.top, width: ANSWER_W }}>
          <header class="annot-head">
            <span>The Agent on {shown.label}</span>
            <IconButton icon="x" label="Close the Agent's answers" onClick={() => setAnswerFor(null)} />
          </header>
          <ol class="annot-answers" aria-label="Comments you sent about this shape">
            {answers.slice(0, 3).map((s) => {
              const mine = s.items.filter((i) => i.shape === answerFor);
              const others = s.items.length - mine.length;
              return (
                <li key={s.id} class="annot-sent-item" data-state={s.state}>
                  {mine.map((i, k) => <p key={k} class="annot-said"><span class="annot-who">You</span> {i.text}</p>)}
                  {others > 0 && <p class="annot-hint">Sent together with {others} more {others === 1 ? "comment" : "comments"}.</p>}
                  <p class="annot-state" role="status">{sentLine(s)}</p>
                  {s.answer && <p class="annot-reply">{s.answer}</p>}
                </li>
              );
            })}
          </ol>
          <div class="annot-actions">
            <Button size="sm" kind="ghost" label={`Clear the Agent's answers on ${shown.label}`} onClick={() => { replies.forget(answerFor); setAnswerFor(null); }}>Clear</Button>
            <Button size="sm" kind="ghost" icon="agent" onClick={openAgent}>Open the Agent</Button>
          </div>
        </section>
      )}
      {composeFor !== null && !at && draft.trim() && (
        <section class="annot-composer" aria-label="Unsent annotation" style={{ left: 8, top: 8, width: COMPOSER_W, maxWidth: "calc(100% - 16px)" }}>
          <p class="annot-hint" role="status">This shape was removed. Your annotation was not sent. Copy it before closing.</p>
          <textarea ref={recoveryField} class="inp" aria-label="Private annotation for a removed shape" rows={3} value={draft} readOnly />
          <Button size="sm" kind="ghost" label="Close private annotation" onClick={onComposeClose}>Close</Button>
        </section>
      )}
      {at && pos && (
        <div key={composeFor} class="annot-composer" role="dialog" aria-label={`Comment for the Agent on ${at.label}`} style={{ left: pos.left, top: pos.top, width: COMPOSER_W }}>
          <textarea class="inp" aria-label="Comment for the Agent" data-annotation-target={composeFor} rows={3} maxLength={MAX_ANNOTATION} value={draft} placeholder={`About ${at.label}`}
            ref={(el) => { field.current = el; if (el && !el.dataset.focused) { el.dataset.focused = "1"; el.focus(); } }}
            onInput={(e) => { composerRevision.current++; setAppendMessage(undefined); setDraft(e.currentTarget.value); }}
            onCompositionStart={() => { composing.current = true; }}
            onCompositionEnd={(e) => { composing.current = false; composerRevision.current++; setAppendMessage(undefined); setDraft(e.currentTarget.value); }}
            onKeyDown={(e) => {
              if (e.defaultPrevented || composing.current || e.isComposing || e.keyCode === 229) return;
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                const source = e.currentTarget;
                if (source === field.current && source.isConnected && source.ownerDocument.activeElement === source) onComposerEscapeFocus?.(source);
                onComposeClose();
                return;
              }
              const action = keyAction(e);
              if (action) { e.preventDefault(); if (!e.repeat) run(action); }
            }} />
          <p class="annot-hint">
            <Kbd>{formatShortcut("Enter")}</Kbd> send now · <Kbd>{formatShortcut("Mod+Enter")}</Kbd> queue · <Kbd>{formatShortcut("Mod+Shift+Enter")}</Kbd> add to chat
          </p>
          {(appending || appendMessage) && <p class="annot-hint" role="status">{appending ? "Saving this annotation on this device…" : appendMessage}</p>}
          <div class="annot-actions">
            <Button size="sm" kind="ghost" label="Add to the Agent chat" disabled={appending || !draft.trim()} onClick={() => run("chat")}>Add to chat</Button>
            <Button size="sm" kind="ghost" label="Queue for the Agent" disabled={appending || trayWrite === "pending" || !loaded.current || !draft.trim()} onClick={() => run("queue")}>Queue</Button>
            <Button size="sm" kind="primary" icon="send" label="Send to the Agent now" disabled={appending || !draft.trim()} onClick={() => run("now")}>Send</Button>
          </div>
        </div>
      )}
    </>
  );
}
