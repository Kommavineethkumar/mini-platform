// A phone that is not paired (no token, no code in the link, or revoked): type the code shown in Mini.
import { useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { LinkSource } from "../client";

export function PairEntry({ source, error }: { source: LinkSource; error?: string }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await source.pair(code); } catch (x) { setErr(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  };
  return (
    <main class="pair-entry">
      <form class="pair-card" onSubmit={(e) => void submit(e)} aria-label="Pair Remote">
        <span class="pair-logo"><Icon name="qr" size={22} /></span>
        <span class="muted">MINI / REMOTE CONTROL · Pair Remote</span>
        <h1>Your Mini, wherever you are.</h1>
        <p class="muted">In Mini, open Remote and choose <strong>Pair a phone</strong>. Scan the code, or type it here.</p>
        {(err || error) && <p class="field-err" role="alert">{err ?? error}</p>}
        <input class="code-input" type="text" inputMode="text" autoComplete="one-time-code" autoCapitalize="characters" spellcheck={false}
          aria-label="Pairing code" placeholder="XXXX · XXXX" maxLength={128} required value={code} onInput={(e) => setCode(e.currentTarget.value.toUpperCase())} />
        <button type="submit" class="big-btn" disabled={busy || !code.trim()}>{busy ? "Connecting securely…" : "Connect to your computer"}</button>
        <p class="muted">Keep Mini open and your computer awake. If your code has expired, create a new one on your desktop.</p>
      </form>
    </main>
  );
}
