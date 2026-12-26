// A phone that is not paired (no token, no code in the link, or revoked): type the code shown in Mini.
import { useEffect, useRef, useState } from "preact/hooks";
import { CodeInput, ConnectionPill, Icon, normalizeCode } from "@mini/kit";
import type { LinkSource } from "../client";
import { friendlyError, isUnreachable } from "../model";

/** Mini shows its code as XXXX-XXXX; the host compares the text, so the dash goes back in. */
export const CODE_LENGTH = 8;
export const formatCode = (value: string) => (value.length > 4 ? `${value.slice(0, 4)}-${value.slice(4)}` : value);

export function PairEntry({ source, error }: { source: LinkSource; error?: string }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const pairing = useRef(false);
  const [err, setErr] = useState<string | null>(null);
  // A refused code empties the boxes (a new key remounts them) and puts the cursor back in the first, so the next code starts clean.
  const [attempt, setAttempt] = useState(0);
  // The boxes stay red only until the first character of the next attempt; the message stays until that attempt is sent.
  const [typing, setTyping] = useState(false);
  // "Offline" is for a phone that cannot reach Mini (the browser is offline or the request never got an answer); a refused code is Mini answering.
  const [unreachable, setUnreachable] = useState(false);
  const [browserOffline, setBrowserOffline] = useState(() => globalThis.navigator?.onLine === false);
  useEffect(() => {
    const on = () => setBrowserOffline(false);
    const off = () => setBrowserOffline(true);
    globalThis.addEventListener("online", on);
    globalThis.addEventListener("offline", off);
    return () => { globalThis.removeEventListener("online", on); globalThis.removeEventListener("offline", off); };
  }, []);
  // Only a code that was typed here and refused is a mistake. That the computer stopped sharing is news, and says what to do next.
  const message = err ?? error ?? null, news = !err && !!error;
  const ready = code.length === CODE_LENGTH;
  const submit = async (value: string) => {
    if (pairing.current) return;
    pairing.current = true; setBusy(true); setErr(null); setTyping(false);
    try { await source.pair(formatCode(value)); setUnreachable(false); } catch (x) { setErr(friendlyError(x)); setUnreachable(isUnreachable(x)); setCode(""); setAttempt((n) => n + 1); } finally { pairing.current = false; setBusy(false); }
  };
  const change = (value: string) => { const next = normalizeCode(value, "alphanumeric", CODE_LENGTH); setCode(next); if (next) setTyping(true); };
  return (
    <main class="pair-entry">
      <form class="pair-card" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(code); }} aria-label="Connect this phone">
        <span class="pair-logo"><Icon name="qr" size={22} /></span>
        {browserOffline || unreachable
          ? <ConnectionPill state="offline" label="This phone" />
          : <span class="pair-status muted">Not connected yet</span>}
        <h1>Connect to your Mini</h1>
        <p class="muted">On your computer, open Remote and choose <strong>Connect a phone</strong>. Scan the code with this phone, or type it here.</p>
        <CodeInput key={attempt} label="Code from your computer" length={CODE_LENGTH} alphabet="alphanumeric" value={code} onChange={change} onComplete={(v) => void submit(v)}
          error={err && !typing ? true : undefined} autoFocus />
        {message && <p class={news ? "pair-err pair-news" : "field-err pair-err"} role="alert"><Icon name={news ? "info" : "warn"} size={14} />{message}</p>}
        <button type="submit" class="big-btn" disabled={busy || !ready}>{busy ? "Connecting…" : "Connect"}</button>
        <p class="muted">Keep Mini open and your computer awake. A code works for a few minutes. If it has run out, choose Get a new code on your computer.</p>
      </form>
    </main>
  );
}
