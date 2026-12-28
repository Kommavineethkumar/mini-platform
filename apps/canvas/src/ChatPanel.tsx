// The canvas's chat panel: the room's channel (chat.ts), a composer with @ suggestions of the people here and in the
// channel, sends that wait offline, and the read mark kept while the panel is open and the window is shown.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, EmptyState, ErrorNote, Icon, IconButton, Spinner, motionLevel, useScrollEdges, useTeamWords, LinkButton } from "@mini/kit";
import { mini, type Kv } from "@mini/sdk";
import { addressParts, noticeText, userAddress, type Address } from "@mini/types";

/** Someone on the canvas now (a room peer). */
type Peer = { id: string; name: string };
import { encodeMentions, mentionQuery, rowKey, segments, suggest, type Person } from "./chat";
import { useCanvasChat, type CanvasChat } from "./panelHooks";
import { usePanelLeaves } from "./panelLeaves";
export { useCanvasChat, type CanvasChat };

/** Today's messages say the time; an older one says its day too. */
export const chatTime = (at: number, now = Date.now()) => {
  const d = new Date(at), clock = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date(now).toDateString() ? clock : `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${clock}`;
};
/** Messages one person sends within this long read as one run, with their name said once. */
const RUN_MS = 5 * 60_000;
type Item = CanvasChat["items"][number];
export const continuesRun = (before: Item | undefined, m: Item) => !!before && !before.notice && !m.notice && !m.pending && !before.pending &&
  !!m.from && before.from === m.from && m.at - before.at < RUN_MS && new Date(m.at).toDateString() === new Date(before.at).toDateString();

function Body({ text, names, me }: { text: string; names: CanvasChat["names"]; me: Address | null }) {
  const mark = useTeamWords(mini.words), seen = new Set<string>();
  return (
    <p class="chat-body">
      {segments(text).map((s, i) => ("mention" in s
        ? <span key={i} class="mention" data-me={s.mention === me ? "" : undefined}>@{names[s.mention] ?? "someone"}</span>
        : mark(s.text, seen)))}
    </p>
  );
}

type SavedDraft = { v: 1; id: string; text: string; picked: Person[] };
type HeldSend = { v: 1; attemptId: string; conversation: string; author: Address; original: string; submitted: SavedDraft; consumesDraft: boolean };
const validDraft = (value: SavedDraft) => value.v === 1 && typeof value.id === "string" &&
  typeof value.text === "string" && Array.isArray(value.picked) &&
  value.picked.every(p => p && typeof p.name === "string" && addressParts(p.address)?.kind === "user");
type DraftStorage = { kv: Kv; workspace: string; key: string };

export function ChatPanel({ chat, peers, onClose, draftStorage, readingVisible = true, closeRequest, opens }: {
  chat: CanvasChat; peers: readonly Peer[]; onClose: () => void; draftStorage?: DraftStorage;
  /** Presentation and History leave Chat mounted but keep its messages out of view. */
  readingVisible?: boolean;
  /** What a line opens: the comment it told someone of (useAsks.ts), or the frame somebody was asked to look at (useFrameLooks.tsx). */
  opens?: ((clientId: string | undefined) => { label: string; act: () => void } | null) | undefined;
  /** Toolbar dismissal goes through the same draft review as the header. */
  closeRequest?: { current?: (() => void) | undefined };
}) {
  const leaves = usePanelLeaves<HTMLElement>();
  const [draft, setDraft] = useState("");
  const [picked, setPicked] = useState<Person[]>([]);
  const currentDraft = useRef<{ text: string; picked: Person[] }>({ text: "", picked: [] });
  const editDraft = (text: string, people = currentDraft.current.picked) => {
    currentDraft.current = { text, picked: people };
    setDraft(text);
    setPicked(people);
  };
  type Query = ReturnType<typeof mentionQuery>;
  const [query, paintQuery] = useState<Query>(null);
  const currentQuery = useRef<Query>(null);
  const [activeAddress, paintActive] = useState<Address | null>(null);
  const currentActive = useRef<Address | null>(null);
  const setActive = (address: Address | null) => {
    currentActive.current = address;
    paintActive(address);
  };
  const setQuery = (next: Query) => {
    currentQuery.current = next;
    paintQuery(next);
    setActive(null);
  };
  const heading = useRef<HTMLSpanElement>(null);
  const retryHistory = chat.retryHistory;
  const currentHistoryRetry = useRef(retryHistory);
  currentHistoryRetry.current = retryHistory;
  const input = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const list = useRef<HTMLOListElement>(null);
  const followingLatest = useRef(true);
  const readingNow = useRef(readingVisible);
  readingNow.current = readingVisible;
  const [saved, setSaved] = useState<SavedDraft>();
  const [held, setHeld] = useState<HeldSend>();
  const [confirmedAttempt, setConfirmedAttempt] = useState<string>();
  const deliveryConfirmed = !!held && confirmedAttempt === held.attemptId;
  const [restored, setRestored] = useState(false);
  const savedHint = useId();
  const [loaded, setLoaded] = useState(!draftStorage);
  const [readFailure, showReadFailure] = useState<symbol>();
  const activeReadFailure = useRef<symbol>();
  const setReadFailure = (failure?: symbol) => {
    activeReadFailure.current = failure;
    showReadFailure(failure);
  };
  const [readAttempt, setReadAttempt] = useState(0);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const closed = useRef(false);
  const live = useRef(false), writing = useRef(false), dismissal = useRef(false);
  const { kv, workspace, key } = draftStorage ?? {};

  const holdKey = key && `${key}:sending`;

  useEffect(() => {
    live.current = true;
    let reading = true;
    if (kv && workspace && key && holdKey) {
      void (async () => {
        const pending = await kv.get<HeldSend>(holdKey, workspace);
        const value = await kv.get<SavedDraft>(key, workspace);
        if (!reading) return;
        if (pending != null && (pending.v !== 1 || typeof pending.attemptId !== "string" ||
          typeof pending.original !== "string" || typeof pending.conversation !== "string" ||
          addressParts(pending.author)?.kind !== "user" || typeof pending.consumesDraft !== "boolean" ||
          !pending.submitted || !validDraft(pending.submitted))) throw new Error("Invalid send hold.");
        if (value != null && !validDraft(value)) throw new Error("Invalid saved draft.");
        setHeld(pending ?? undefined);
        if (value != null) {
          setSaved(value);
          if (!(pending?.consumesDraft && value.id === pending.original)) {
            editDraft(value.text, value.picked);
          }
        }
        setLoaded(true);
      })().catch(() => { if (reading) setReadFailure(Symbol()); });
    }
    return () => { reading = false; live.current = false; };
  }, [kv, workspace, key, holdKey, readAttempt]);

  const write = async (work: () => Promise<void>) => {
    if (!loaded || closed.current || writing.current || !live.current) return;
    writing.current = true; setBusy(true); setProblem(undefined);
    try { await work(); }
    catch (e) { if (live.current) setProblem(e instanceof Error ? e.message : "The saved draft could not be changed."); }
    finally { writing.current = false; if (live.current) setBusy(false); }
  };
  const replace = async (next: SavedDraft | undefined) => {
    if (!kv || !workspace || !key || await kv.compareExchange?.(key, saved, next, workspace) !== true) {
      throw new Error("The saved draft could not be changed. Reopen chat to check for a newer copy.");
    }
    if (live.current) { setSaved(next); setRestored(false); }
  };
  const availableDraft = held?.consumesDraft && saved?.id === held.original ? undefined : saved;
  const matchesDraft = (copy: SavedDraft, composer = { text: draft, picked }) =>
    composer.text === copy.text && encodeMentions(composer.text, composer.picked) === encodeMentions(copy.text, copy.picked);
  const saveDraft = () => !composing.current && write(async () => {
    const { text, picked } = currentDraft.current;
    if (chat.canWrite && text.trim()) await replace({ v: 1, id: crypto.randomUUID(), text, picked });
  });
  const discardDraft = () => write(async () => {
    if (!availableDraft) return;
    const composer = currentDraft.current;
    await replace(undefined);
    if (live.current && currentDraft.current === composer && matchesDraft(availableDraft, composer)) { editDraft("", []); setQuery(null); }
  });
  const close = () => {
    if (closed.current || writing.current) return;
    closed.current = true;
    onClose();
  };
  type CloseReview = { draft: typeof currentDraft.current };
  const [closeReview, showCloseReview] = useState<CloseReview>();
  const activeCloseReview = useRef<CloseReview>();
  const retireCloseReview = () => { activeCloseReview.current = undefined; showCloseReview(undefined); };
  useLayoutEffect(() => {
    retireCloseReview();
    return () => { activeCloseReview.current = undefined; };
  }, [chat.identity, kv, workspace, key]);
  useLayoutEffect(() => {
    if (!input.current) composing.current = false;
    if (closeReview && currentDraft.current !== closeReview.draft) retireCloseReview();
  });
  const requestClose = () => {
    // Composition can start before the first input event. Do not treat that editor as clean.
    if (closed.current || writing.current || !live.current || (composing.current && input.current)) return;
    const current = currentDraft.current;
    if (!loaded || !current.text.trim() || (availableDraft && matchesDraft(availableDraft, current))) { close(); return; }
    const review = { draft: current };
    activeCloseReview.current = review;
    showCloseReview(review);
  };
  useLayoutEffect(() => {
    if (!closeRequest) return;
    closeRequest.current = requestClose;
    return () => { if (closeRequest.current === requestClose) closeRequest.current = undefined; };
  });
  const dismissRefusal = async (clientId: string) => {
    if (closed.current || dismissal.current || writing.current || !loaded || !live.current) return;
    dismissal.current = true;
    setDismissing(true); setProblem(undefined);
    try {
      if (!await chat.dismissRefusal(clientId)) {
        if (live.current) setProblem("Mini couldn't dismiss this refusal. Reopen chat to check it.");
      } else if (held?.attemptId === clientId) {
        await settle(held, "dismissed");
      }
    } catch {
      if (live.current) setProblem("Mini couldn't dismiss this refusal. Reopen chat to check it.");
    } finally { dismissal.current = false; if (live.current) setDismissing(false); }
  };
  const editable = loaded && !busy;
  const useSavedDraft = () => {
    const field = input.current;
    // The browser may already hold an unfinished composition before the first input event reaches us.
    if (closed.current || !live.current || !editable || writing.current || !chat.canWrite || !availableDraft ||
        !field?.isConnected || composing.current || field.value.length || currentDraft.current.text.length) return;
    editDraft(availableDraft.text, availableDraft.picked);
    setQuery(null);
    setRestored(true);
    field.focus();
  };

  // People to mention: whoever is on the canvas now, and everyone in its chat.
  const people = useMemo(() => {
    const byAddress = new Map<Address, Person>();
    for (const [address, name] of Object.entries(chat.names) as [Address, string][]) if (addressParts(address)?.kind === "user") byAddress.set(address, { address, name });
    for (const p of peers) { const address = userAddress(p.id); if (address) byAddress.set(address, { address, name: p.name }); }
    if (chat.me) byAddress.delete(chat.me);
    return [...byAddress.values()];
  }, [chat.names, peers, chat.me]);
  const options = query ? suggest(people, query.query) : [];
  const active = activeAddress === null ? (options.length ? 0 : -1) : options.findIndex(p => p.address === activeAddress);

  // A new message below someone's reading position hasn't been seen just because chat is open.
  const markReadAtEnd = () => {
    if (!closed.current && readingNow.current && followingLatest.current && document.visibilityState !== "hidden") chat.markRead();
  };
  // A new message glides into view only for a reader already at the newest one; anyone reading further up keeps their
  // place and gets a quiet "New messages" button at the bottom, gone once they reach the end. Opening the chat, showing
  // it again and less motion all jump straight there. The log (role="log") already says new messages politely.
  const [newBelow, setNewBelow] = useState(false);
  const gliding = useRef(false);
  const toLatest = (el: HTMLOListElement, glide: boolean) => {
    gliding.current = glide && motionLevel() === "full" && typeof el.scrollTo === "function";
    if (gliding.current) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    else el.scrollTop = el.scrollHeight;
  };
  const updateFollowing = (el: HTMLOListElement) => {
    if (!readingNow.current) return;
    const atEnd = el.scrollHeight - el.clientHeight - el.scrollTop <= 8;
    // On its way down to the newest message, the glide is still following it.
    if (gliding.current && !atEnd) return;
    gliding.current = false;
    const wasFollowing = followingLatest.current;
    followingLatest.current = atEnd;
    if (atEnd) setNewBelow(false);
    if (!wasFollowing && atEnd) markReadAtEnd();
  };
  /** The reader took the scroll in hand: a glide under way is theirs to stop. */
  const readerScrolls = () => { gliding.current = false; };
  const showNewest = () => {
    const el = list.current;
    if (!el || closed.current) return;
    setNewBelow(false);
    followingLatest.current = true;
    toLatest(el, true);
    markReadAtEnd();
    // The button goes with the press: focus moves on to the message box (or the title) rather than to nothing.
    const field = input.current;
    (field && !field.disabled ? field : heading.current)?.focus({ preventScroll: true });
  };
  useEffect(() => {
    markReadAtEnd();
    document.addEventListener("visibilitychange", markReadAtEnd);
    return () => document.removeEventListener("visibilitychange", markReadAtEnd);
  }, [chat.items, chat.status, readingVisible]);
  useLayoutEffect(() => { followingLatest.current = true; setNewBelow(false); }, [chat.identity, chat.status]);
  const lastRow = useRef<{ view: string; visible: boolean; key: string | undefined; peerSeq: number } | null>(null);
  useLayoutEffect(() => {
    const el = list.current, last = chat.items.at(-1);
    const view = JSON.stringify([chat.identity, chat.status]);
    const before = lastRow.current?.view === view ? lastRow.current : null;
    // Pending sends stay at the end of the log. Only a new confirmed teammate sequence means new messages below.
    const peerSeq = chat.items.reduce((max, message) => !message.pending && !message.notice && message.from && message.from !== chat.me
      ? Math.max(max, message.seq) : max, 0);
    // Keep the last presented peer sequence while this same chat is parked. Returning to another
    // chat still starts quietly, and only a continuously visible log animates a changed tail.
    lastRow.current = { view, visible: readingVisible, key: last && rowKey(last),
      peerSeq: readingVisible ? Math.max(before?.peerSeq ?? 0, peerSeq) : before?.peerSeq ?? peerSeq };
    if (!el || !readingVisible) return;
    const arrived = !!last && !!before?.visible && before.key !== lastRow.current.key;
    if (followingLatest.current) toLatest(el, arrived);
    else if (before && peerSeq > before.peerSeq) setNewBelow(true);
  }, [chat.identity, chat.status, chat.items, readingVisible]);
  // The log is the "ready" branch only, so the status is part of the key: the box is attached when the branch appears.
  useScrollEdges(list, `${chat.status}:${chat.items.length}`);

  const typed = (el: HTMLTextAreaElement) => {
    editDraft(el.value);
    setRestored(false);
    setQuery(mentionQuery(el.value, el.selectionStart ?? el.value.length));
  };
  const dismissMovedQuery = (el: HTMLTextAreaElement) => {
    const reviewed = currentQuery.current;
    if (!reviewed || composing.current) return;
    const end = reviewed.start + reviewed.query.length + 1;
    if (el.selectionStart !== end || el.selectionEnd !== end) setQuery(null);
  };
  const pick = (p: Person, reviewed: Query) => {
    const el = input.current;
    if (!el || !reviewed || currentQuery.current !== reviewed) return;
    const { text, picked } = currentDraft.current;
    const caret = el.selectionStart ?? text.length;
    const liveQuery = mentionQuery(text, caret);
    if (liveQuery?.start !== reviewed.start || liveQuery.query !== reviewed.query) return;
    const next = `${text.slice(0, reviewed.start)}@${p.name} ${text.slice(caret)}`;
    editDraft(next, picked.some(person => person.address === p.address) ? picked : [...picked, p]);
    setQuery(null);
    const edited = currentDraft.current;
    const at = reviewed.start + p.name.length + 2;
    setTimeout(() => {
      if (input.current === el && currentDraft.current === edited && el.ownerDocument.activeElement === el) el.setSelectionRange(at, at);
    }, 0);
  };
  const settle = async (attempt: HeldSend, result: "confirmed" | "read_only" | "not_started" | "dismissed") => {
    if (!kv || !workspace || !key || !holdKey) return;
    if (result === "confirmed" && live.current) setConfirmedAttempt(attempt.attemptId);
    const stored = await kv.get<HeldSend>(holdKey, workspace);
    if (stored && stored.attemptId !== attempt.attemptId) {
      throw new Error("This device has a newer send to check. Reopen chat to see it.");
    }
    const copy = await kv.get<SavedDraft>(key, workspace);
    if (!stored) {
      // Another view may already have finalized this attempt while this panel was opening.
      if (live.current) {
        setSaved(current => current?.id === attempt.original ? copy ?? undefined : current);
        setHeld(current => current?.attemptId === attempt.attemptId ? undefined : current);
      }
      return;
    }
    if (copy?.id === attempt.original) {
      const next = (result === "confirmed" || result === "dismissed") && attempt.consumesDraft ? undefined
        : result === "read_only" ? attempt.submitted : copy;
      if (next !== copy) {
        if (await kv.compareExchange?.(key, copy, next, workspace)) {
          if (live.current) setSaved(current => current?.id === copy.id ? next : current);
        } else if ((await kv.get<SavedDraft>(key, workspace))?.id === attempt.original) {
          throw new Error("Mini couldn't update the saved draft. Check this send again.");
        }
      }
    }
    if (!await kv.compareExchange?.(holdKey, stored, undefined, workspace)) {
      const remaining = await kv.get<HeldSend>(holdKey, workspace);
      if (remaining?.attemptId === attempt.attemptId) {
        throw new Error(result === "confirmed"
          ? "Portal confirmed this send, but Mini couldn’t clear it from this device. Check again without sending."
          : "Mini couldn’t clear this saved send from this device. Reopen chat to check it.");
      }
      if (remaining) throw new Error("This device has a newer send to check. Reopen chat to see it.");
    }
    if (live.current) setHeld(current => current?.attemptId === attempt.attemptId ? undefined : current);
  };
  const checkSend = () => write(async () => {
    if (!held) return;
    if (deliveryConfirmed) { await settle(held, "confirmed"); return; }
    const receipt = await chat.readSendReceipt(held.attemptId, held.conversation, held.author);
    if (receipt?.clientId === held.attemptId && receipt.conversationId === held.conversation && receipt.from === held.author) {
      await settle(held, "confirmed");
    } else if (live.current) {
      setProblem("Portal has not confirmed this send. The text is still on this device.");
    }
  });
  const submit = () => !composing.current && !activeCloseReview.current && write(async () => {
    const { text, picked } = currentDraft.current;
    const encoded = encodeMentions(text, picked);
    const body = encoded.trim();
    if (!chat.canWrite || !body || held) return;
    let attempt: HeldSend | undefined;
    if (saved && kv && workspace && key && holdKey && chat.conversation && chat.me) {
      const submitted: SavedDraft = { v: 1, id: crypto.randomUUID(), text, picked };
      attempt = { v: 1, attemptId: submitted.id, conversation: chat.conversation.id, author: chat.me, original: saved.id, submitted,
        consumesDraft: text === saved.text && encoded === encodeMentions(saved.text, saved.picked) };
      if (await kv.compareExchange?.(holdKey, undefined, attempt, workspace) !== true) {
        throw new Error("Reopen this chat to check the previous send before sending again.");
      }
      if ((await kv.get<SavedDraft>(key, workspace))?.id !== saved.id || !live.current) {
        await settle(attempt, "not_started");
        throw new Error("The saved draft changed. Reopen chat to check the newer copy.");
      }
      setHeld(attempt);
    }
    if (!live.current) return;
    editDraft("", []); setQuery(null);
    void chat.send(body, attempt?.attemptId).then(async outcome => {
      if (!attempt || !outcome) return;
      try { await settle(attempt, outcome); }
      catch (error) { if (live.current) setProblem(error instanceof Error ? error.message : "Mini couldn’t clear the saved copy on this device."); }
    }).catch(() => { if (live.current && attempt) setProblem("Mini couldn't confirm this send. Check its status before sending again."); });
  });
  const onKey = (e: KeyboardEvent) => {
    if (composing.current || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && !e.shiftKey && e.repeat) { e.preventDefault(); return; }
    if (e.key === "Escape" && e.repeat) { e.preventDefault(); e.stopPropagation(); return; }
    const reviewed = currentQuery.current;
    const choices = reviewed ? suggest(people, reviewed.query) : [];
    if (choices.length) {
      // Back-tab and a composing line break should never choose a teammate.
      if (e.shiftKey && (e.key === "Tab" || e.key === "Enter")) { setQuery(null); return; }
      const address = currentActive.current;
      const index = address === null ? 0 : choices.findIndex(p => p.address === address);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        // Modified arrows belong to the text field's native selection and caret commands.
        if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        const next = index < 0 ? (e.key === "ArrowDown" ? 0 : choices.length - 1)
          : (index + (e.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length;
        const nextChoice = choices[next];
        if (nextChoice) setActive(nextChoice.address);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); if (index >= 0) pick(choices[index], reviewed); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setQuery(null); return; }
    }
    if (reviewed && currentActive.current !== null && !e.shiftKey && (e.key === "Enter" || e.key === "Tab")) { e.preventDefault(); return; }
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void submit(); }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); requestClose(); }
  };

  return (
    <aside ref={leaves} class="chat" aria-label="Chat" data-mini-region="chat" data-mini-region-label="Chat" onKeyDown={(e) => {
      // Escape closes Chat (on a phone, the cover) as its close button does, unless a field, list or dialog used it.
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || composing.current || e.repeat || closeReview) return;
      e.preventDefault();
      e.stopPropagation();
      requestClose();
    }}>
      <header class="chat-head" data-mini-region="chat/header" data-mini-region-label="Chat header">
        <span ref={heading} class="chat-title" role="heading" aria-level={2} tabIndex={-1}>Chat</span>
        <IconButton icon="x" label="Close chat" onClick={requestClose} disabled={busy} />
      </header>
      {closeReview && <Dialog alert title="Close without keeping your message?"
        onClose={() => { if (activeCloseReview.current === closeReview) retireCloseReview(); }}
        footer={<>
          <Button onClick={() => { if (activeCloseReview.current === closeReview) retireCloseReview(); }}>Keep chat open</Button>
          <Button kind="danger" onClick={() => {
            if (activeCloseReview.current !== closeReview || currentDraft.current !== closeReview.draft ||
                !live.current || writing.current || composing.current) return;
            retireCloseReview();
            close();
          }}>Discard message and close</Button>
        </>}>
        <p>Closing will discard the text in this message box. Nothing will be sent.</p>
      </Dialog>}
      <ErrorNote error={chat.error} />
      {retryHistory && <Button type="button" size="sm" onClick={event => {
        const source = event.currentTarget as HTMLButtonElement | null, title = heading.current;
        if (closed.current || !live.current || currentHistoryRetry.current !== retryHistory || !source?.isConnected) return;
        if (title?.isConnected && title.ownerDocument.activeElement === source) title.focus({ preventScroll: true });
        retryHistory();
      }}>Retry reading chat</Button>}
      {problem && <p role="alert" class="chat-note">{problem}</p>}
      {readFailure && <div class="chat-note">
        <p role="alert">This device could not read the saved draft.</p>
        <Button type="button" size="sm" onClick={event => {
          if (closed.current || activeReadFailure.current !== readFailure) return;
          const source = event.currentTarget, title = heading.current;
          // The retry control disappears while the local draft is read again.
          if (readingNow.current && source instanceof HTMLButtonElement && source.isConnected && title?.isConnected && title.ownerDocument.hasFocus() &&
              title.ownerDocument.activeElement === source) title.focus({ preventScroll: true });
          setReadFailure();
          setReadAttempt(n => n + 1);
        }}>Retry reading draft</Button>
      </div>}
      {held && !chat.refusals.some(row => row.clientId === held.attemptId) && <div class="chat-note" style={{ flexDirection: "column", alignItems: "stretch" }}>
        <p>{deliveryConfirmed ? "Delivered. Retry to clear the saved copy on this device without sending again."
          : "This send is not confirmed. Copy your text, or check again without sending."}</p>
        <textarea class="inp" aria-label={deliveryConfirmed ? "Confirmed chat send" : "Unconfirmed chat send"} rows={2} readOnly value={held.submitted.text} />
        <Button type="button" size="sm" disabled={!editable || (!deliveryConfirmed && chat.status !== "ready")}
          onClick={() => void checkSend()}>{deliveryConfirmed ? "Retry cleanup" : "Check send"}</Button>
      </div>}
      {availableDraft && <p role="status" class="chat-note">{(!chat.canWrite || matchesDraft(availableDraft)) ? (restored ? "Saved draft restored to the message box. Not sent." : "Draft saved on this device") : "Draft has unsaved changes"}</p>}
      {chat.status === "loading" && <p class="chat-note"><Spinner /> Opening the chat</p>}
      {chat.status === "outside" && <p class="chat-note">You can read this chat once someone who edits the board adds you or mentions you.</p>}
      {chat.status === "ready" && (
        // The "New messages" button sits beside the log, not in it, so the log does not read it out as a message.
        <div class="chat-log-wrap">
          <div class="chat-log" role="log" aria-label="Messages" data-mini-region="chat/messages" data-mini-region-label="Chat messages">
            {!chat.items.length && <div class="chat-note panel-empty"><EmptyState icon="users" title="No messages yet" sub="Say something to the people on this board." /></div>}
            <ol ref={list} class="mini-scroll-fade" onScroll={(e) => updateFollowing(e.currentTarget)}
              onWheel={readerScrolls} onPointerDown={readerScrolls} onTouchStart={readerScrolls} onKeyDown={readerScrolls}>
              {chat.items.filter(m => !m.pending || !chat.refusals.some(row => row.clientId === m.clientId)).map((m, i, rows) => {
                // The portal's own line ("not delivered"): not something anyone here wrote.
                if (m.notice) return <li key={rowKey(m)} class="chat-note" role="note"><Icon name="warn" size={12} /> {noticeText(m.notice)}</li>;
                const run = continuesRun(rows[i - 1], m);
                const comment = m.pending ? null : opens?.(m.clientId);
                const mine = m.from === chat.me, failed = m.pending ? chat.failed[m.clientId] : undefined;
                return (
                  <li key={rowKey(m)} class="chat-msg" data-pending={m.pending ? "" : undefined} data-mine={mine ? "" : undefined} data-run={run ? "" : undefined}>
                    <div class={run ? "chat-meta sr-only" : "chat-meta"}>
                      <span class="chat-who">{mine ? "You" : (m.from && chat.names[m.from]) ?? "Someone"}</span>
                      {m.pending
                        ? <span class="chat-state">{failed ? <><Icon name="warn" size={12} /> Not sent: {failed}</> : <><Icon name="clock" size={12} /> Waiting to send</>}</span>
                        : <time class="num">{chatTime(m.at)}</time>}
                    </div>
                    <Body text={m.body} names={chat.names} me={chat.me} />
                    {comment && <Button size="sm" kind="ghost" class="flush" icon="chat" onClick={comment.act}>{comment.label}</Button>}
                  </li>
                );
              })}
            </ol>
          </div>
          {newBelow && <Button type="button" size="sm" icon="down" class="chat-new" onClick={showNewest}>New messages</Button>}
        </div>
      )}
      {chat.status === "ready" && chat.refusals.length > 0 && <section aria-label="Refused messages on this device">
        {chat.refusals.map(row => <div class="chat-note" key={row.clientId} style={{ flexDirection: "column", alignItems: "stretch" }}>
          <p>Not sent: this chat is read-only. Only you can copy this text on this device.</p>
          <textarea class="inp" aria-label="Refused message text" rows={2} readOnly
            value={segments(row.body).map(s => "mention" in s ? `@${chat.names[s.mention] ?? s.mention}` : s.text).join("")} />
          <Button type="button" size="sm" disabled={dismissing || !editable} onClick={() => void dismissRefusal(row.clientId)}>Dismiss refused message</Button>
        </div>)}
      </section>}
      {chat.status === "ready" && chat.canWrite && availableDraft && !matchesDraft(availableDraft) &&
        <div class="chat-note" style={{ flexDirection: "column", alignItems: "stretch" }}>
          <p id={savedHint}>Use saved draft fills an empty message box. It does not send.</p>
          <textarea class="inp" aria-label="Saved unsent chat draft" aria-describedby={savedHint} rows={2} readOnly value={availableDraft.text} />
          <Button type="button" size="sm" aria-describedby={savedHint} disabled={!editable || !!draft.length} onClick={useSavedDraft}>Use saved draft</Button>
        </div>}
      {chat.status === "ready" && (chat.canWrite ? (
        <form class="chat-compose" style={draftStorage ? { flexDirection: "column", alignItems: "stretch" } : undefined} data-mini-region="chat/composer" data-mini-region-label="Chat message box" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <div class="chat-input">
            <textarea ref={input} class="inp" rows={2} aria-label="Message" placeholder="Message, @ to mention" value={draft} disabled={!editable}
              role="combobox" aria-autocomplete="list" aria-expanded={options.length > 0} aria-controls="chat-people"
              aria-activedescendant={active >= 0 ? `chat-person-${active}` : undefined}
              onCompositionStart={() => {
                composing.current = true;
                if (activeCloseReview.current) retireCloseReview();
              }}
              onCompositionEnd={(e) => {
                const field = e.currentTarget;
                if (closed.current || field !== input.current) return;
                // A close click can beat the trailing input event. Stage the finished field first.
                if (field.value !== currentDraft.current.text) {
                  editDraft(field.value);
                  setRestored(false);
                  setQuery(null);
                }
                composing.current = false;
              }}
              onInput={(e) => typed(e.currentTarget)} onKeyDown={onKey}
              onClick={(e) => dismissMovedQuery(e.currentTarget)}
              onKeyUp={(e) => { if (!e.isComposing && e.keyCode !== 229) dismissMovedQuery(e.currentTarget); }}
              onBlur={() => setQuery(null)} />
            {options.length > 0 && (
              <ul id="chat-people" class="chat-people" role="listbox" aria-label="People">
                {options.map((p, i) => (
                  <li key={p.address} id={`chat-person-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); pick(p, query); }}>{p.name}</li>
                ))}
              </ul>
            )}
          </div>
          <div class="chat-send">
            <Button type="submit" kind="primary" size="sm" disabled={!editable || !!held || !draft.trim()}>Send</Button>
          </div>
          {/* Send stands alone; keeping a draft on this device waits here, open by itself when there is a draft or a problem. */}
          {(draftStorage || availableDraft) && (
            <details class="set-disc chat-draft-opts" open={!!availableDraft || !!problem}>
              <summary>Draft options</summary>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-1)" }}>
                {draftStorage && <Button type="button" size="sm" disabled={!editable || !draft.trim()} onClick={() => void saveDraft()}>Save draft on this device</Button>}
                {availableDraft && <Button type="button" size="sm" disabled={!editable} onClick={() => void discardDraft()}>Discard saved draft</Button>}
              </div>
            </details>
          )}
        </form>
      ) : <>
        <p class="chat-note">You can read this chat but not write in it. <LinkButton onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</LinkButton></p>
        {availableDraft && <div class="chat-note" style={{ flexDirection: "column", alignItems: "stretch" }}>
          <textarea class="inp" aria-label="Saved unsent chat draft" rows={2} readOnly value={availableDraft.text} />
          <Button type="button" size="sm" disabled={!editable} onClick={() => void discardDraft()}>Discard saved draft</Button>
        </div>}
      </>)}
    </aside>
  );
}
