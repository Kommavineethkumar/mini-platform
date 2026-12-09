// Comments to the Agent (Labs): the composer that opens beside a shape, the numbered pins of queued comments, the
// "N annotations" pill and its tray. The rules (keys, labels, hand-off params, the queue) are in annotate.ts; App.tsx says
// which shape to comment on, where shapes are, and places the pins on every paint so they follow drags, pans and zooms.
import type { Ref } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini, type Kv } from "@mini/sdk";
import { Button, Checkbox, IconButton, Kbd, formatShortcut } from "@mini/kit";
import {
  MAX_ANNOTATION, MAX_QUEUE, enqueue, keyAction, launchChat, launchNow, launchQueued, readQueue, removeIds, storedQueue, toggle,
  type Action, type AgentLaunch, type Annotation, type Picture, type Target,
} from "./annotate";
import type { ShapeId } from "./model";
import type { Viewport } from "./tools";

export interface AnnotateStorage { kv: Kv; workspace: string; key: string }

const COMPOSER_W = 280;
const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const count = (n: number) => `${n} ${n === 1 ? "annotation" : "annotations"}`;
let seq = 0;
const newId = () => `a${Date.now().toString(36)}${(++seq).toString(36)}`;

/** Hand a launch to the Agent. False (and the reason shown) when Mini would not open it: no grant, no Agent, no host. */
function handOff(launch: AgentLaunch, done: string, onError: (msg: string) => void): boolean {
  try { mini.ui.openView(launch); }
  catch (e) { onError(`Could not open the Agent: ${explain(e)}`); return false; }
  try { mini.ui.toast(done); } catch { /* a host without toasts: the Agent opening says enough */ }
  return true;
}

export function AnnotateLayer({ storage, composeFor, onComposeClose, describe, picture, vp, stageWidth, pinsRef, placePins, onError }: {
  /** Where this person's queue for this board is kept; without it the queue lives only as long as the view. */
  storage?: AnnotateStorage;
  /** The shape the composer is open for, or null. */
  composeFor: ShapeId | null;
  onComposeClose: () => void;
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
  const [draft, setDraft] = useState("");
  const queueRef = useRef<Annotation[]>([]);
  const loaded = useRef(!storage);
  /** Writes go one after another, so the last one written is the last change made. */
  const writes = useRef<Promise<unknown>>(Promise.resolve());

  // The component is keyed by its storage key: one board's queue, read once.
  useEffect(() => {
    if (!storage) return;
    let live = true;
    storage.kv.get<unknown>(storage.key, storage.workspace).then((raw) => {
      if (!live) return;
      const kept = readQueue(raw), mine = queueRef.current.filter((a) => !kept.some((k) => k.id === a.id));
      loaded.current = true;
      // Anything queued before the read came back is kept after what was stored.
      setQueue(mine.length ? readQueue(storedQueue([...kept, ...mine])) : kept, mine.length > 0);
    }, () => { if (live) { loaded.current = true; onError("This device could not read your queued comments."); } });
    return () => { live = false; };
  }, []);

  const setQueue = (next: Annotation[], persist = true) => {
    queueRef.current = next;
    setQueueState(next);
    if (!persist || !storage || !loaded.current) return;
    const { kv, key, workspace } = storage;
    writes.current = writes.current.then(() => kv.set(key, storedQueue(next), workspace)).catch(() => onError("This device could not keep your queued comments."));
  };

  // A pin just rendered is placed before it is shown.
  useLayoutEffect(() => placePins(), [queue]);

  // The composer opens empty for each shape.
  useEffect(() => setDraft(""), [composeFor]);
  useEffect(() => {
    if (composeFor === null && !trayOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (composeFor !== null) onComposeClose(); else setTrayOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [composeFor, trayOpen]);
  useEffect(() => { if (!queue.length) setTrayOpen(false); }, [queue.length]);

  const run = (action: Action) => {
    const text = draft.trim();
    if (!text || composeFor === null) return;
    const t = describe(composeFor);
    if (!t) { onError("That shape is no longer on the canvas."); onComposeClose(); return; }
    if (action === "queue") {
      const next = enqueue(queueRef.current, t, text, newId(), Date.now());
      if (!next) { onError(`You can queue up to ${MAX_QUEUE} comments. Send or remove some first.`); return; }
      setQueue(next);
    } else if (!handOff((action === "now" ? launchNow : launchChat)(t, text, picture?.([{ n: 1, shape: t.shape }])), action === "now" ? "Sent to the Agent" : "Added to the Agent chat", onError)) {
      return; // the comment stays in the composer
    }
    setDraft("");
    onComposeClose();
  };

  const sendChecked = () => {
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
    if (!handOff(launchQueued(items, image), `Sent ${n} ${n === 1 ? "comment" : "comments"} to the Agent`, onError)) return;
    setQueue(removeIds(queueRef.current, picked.map((a) => a.id)));
  };

  const at = composeFor !== null ? describe(composeFor) : null;
  const checked = queue.filter((a) => a.checked).length;
  const pos = at && {
    left: Math.max(8, Math.min((at.rect.x + at.rect.w - vp.x) * vp.zoom + 12, stageWidth() - COMPOSER_W - 8)),
    top: Math.max(8, (at.rect.y - vp.y) * vp.zoom),
  };
  return (
    <>
      <div ref={pinsRef} class="annot-pins">
        {queue.map((a) => (
          <button key={a.id} type="button" class="annot-pin" data-shape={a.shape} aria-label={`Annotation #${a.n}: ${a.text}`} onClick={() => setTrayOpen(true)}>{a.n}</button>
        ))}
      </div>
      {queue.length > 0 && (
        <div class="annot-dock">
          <Button size="sm" icon="agent" class="annot-pill" expanded={trayOpen} haspopup="dialog" label={`${count(queue.length)} for the Agent`} onClick={() => setTrayOpen(!trayOpen)}>
            {count(queue.length)}
          </Button>
          {trayOpen && (
            <section class="annot-tray" role="dialog" aria-label="Annotations for the Agent">
              <header class="annot-head">
                <span>{count(queue.length)}</span>
                <IconButton icon="send" label={checked ? `Send ${checked} checked to the Agent` : "Send to the Agent: check a comment first"} disabled={!checked} onClick={sendChecked} />
              </header>
              <ul class="annot-list">
                {queue.map((a) => {
                  const gone = !describe(a.shape);
                  return (
                    <li key={a.id} class="annot-row" data-gone={gone ? "" : undefined}>
                      <Checkbox checked={a.checked} onChange={() => setQueue(toggle(queueRef.current, a.id))} label={a.text}
                        sub={`#${a.n} · ${a.label}${gone ? " · shape removed" : ""}`} />
                      <IconButton icon="x" label={`Remove #${a.n}`} onClick={() => setQueue(removeIds(queueRef.current, [a.id]))} />
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      )}
      {at && pos && (
        <div key={composeFor} class="annot-composer" role="dialog" aria-label={`Comment for the Agent on ${at.label}`} style={{ left: pos.left, top: pos.top, width: COMPOSER_W }}>
          <textarea class="inp" aria-label="Comment for the Agent" rows={3} maxLength={MAX_ANNOTATION} value={draft} placeholder={`About ${at.label}`}
            ref={(el) => { if (el && !el.dataset.focused) { el.dataset.focused = "1"; el.focus(); } }}
            onInput={(e) => setDraft((e.currentTarget as HTMLTextAreaElement).value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onComposeClose(); return; }
              const action = keyAction(e);
              if (action) { e.preventDefault(); run(action); }
            }} />
          <p class="annot-hint">
            <Kbd>{formatShortcut("Enter")}</Kbd> send now · <Kbd>{formatShortcut("Mod+Enter")}</Kbd> queue · <Kbd>{formatShortcut("Mod+Shift+Enter")}</Kbd> add to chat
          </p>
          <div class="annot-actions">
            <Button size="sm" kind="ghost" label="Add to the Agent chat" disabled={!draft.trim()} onClick={() => run("chat")}>Add to chat</Button>
            <Button size="sm" kind="ghost" label="Queue for the Agent" disabled={!draft.trim()} onClick={() => run("queue")}>Queue</Button>
            <Button size="sm" kind="primary" icon="send" label="Send to the Agent now" disabled={!draft.trim()} onClick={() => run("now")}>Send</Button>
          </div>
        </div>
      )}
    </>
  );
}
