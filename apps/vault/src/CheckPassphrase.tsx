// "Check an older passphrase": Vault used to pick passphrases from 71 words, and cannot read the saved ones to say which those are.
// So the person copies one here from Settings. What is typed stays in this field until it is closed or Vault is hidden: it is
// not kept, saved or sent, and the answer never repeats it.
import { Disclosure } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { easyBecause } from "./easy";

export function CheckPassphrase({ id, hideSignal }: { id: string; /** Changes each time the app is hidden. */ hideSignal: number }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  useEffect(() => { setTyped(""); }, [hideSignal, open]);
  const why = easyBecause(typed.trim());
  return <Disclosure id={id} title="Check an older passphrase" sub="An earlier Vault picked from only 71 words" open={open} onToggle={setOpen}>
    <label class="field">Passphrase<input type="password" autoComplete="off" aria-describedby={`${id}-how`} value={typed} onInput={e => setTyped(e.currentTarget.value)} /></label>
    <p id={`${id}-how`} class="gen-worth">To copy one, open the login in Settings › Privacy and security › Vault and choose Show. It is compared here and not kept.</p>
    <p class={`check-answer${why ? " easy" : ""}`} role="status">{!typed.trim() ? "" : why ? `Easy to guess: ${why}. Open its login here and choose Change password.` : "This one is not from the 71 words."}</p>
  </Disclosure>;
}
