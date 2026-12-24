// The password of a login that is being added. A site wants the same one, and once it is saved Vault cannot read it back, so it
// can be looked at and copied while it is still being typed here. Shown no longer than the generator shows one.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";

const SHOWN_MS = 15_000;

export function NewPassword({ value, describedBy, suggest, hideSignal, fleeting, onInput, onLeave, onCopy }: {
  value: string;
  describedBy?: string;
  /** Suggest password. */
  suggest: ComponentChildren;
  /** Changes each time the app is hidden: a password on show is covered then. */
  hideSignal: number;
  /** Another app would take Vault's place, and the copy goes with it. */
  fleeting: boolean;
  onInput: (value: string) => void;
  onLeave: () => void;
  onCopy: (text: string) => Promise<boolean>;
}) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => { setShown(false); setCopied(false); }, [hideSignal]);
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(false), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  // Another password is not the one that was copied. An emptied field is typed in covered again.
  useEffect(() => { setCopied(false); if (!value) setShown(false); }, [value]);
  return <>
    <label class="field">Password
      <div class="input-action">
        <input required type={shown ? "text" : "password"} autoComplete="new-password" autoCapitalize="none" spellcheck={false} aria-describedby={describedBy} value={value} onFocusOut={onLeave} onInput={e => onInput(e.currentTarget.value)} />
        {suggest}
      </div>
    </label>
    {value && <div class="new-password">
      <button type="button" class="inline-btn" aria-label={shown ? "Hide password" : "Show password"} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</button>
      <button type="button" class="inline-btn" aria-label="Copy password" onClick={() => void onCopy(value).then(ok => setCopied(ok))}>{copied ? "Copied" : "Copy"}</button>
      <span role="status">{copied ? fleeting ? "It is cleared after a minute, or when another app takes Vault’s place." : "It is cleared after a minute." : ""}</span>
    </div>}
  </>;
}
