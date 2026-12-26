// The strip at the foot of someone's first terminal (firstTries.ts). A press types the command and stops there: Enter is the person's.
// It goes when they type something of their own, and for good after the first command.
import { Button, IconButton } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { firstTries, offerFirstTries, pressedEnter, typedByPerson, type FirstTry } from "./firstTries";
import type { OsKind } from "./settings";
import "./firstTries.css";

export interface FirstTriesDeps {
  os: OsKind;
  /** Rejects when it cannot be read: then nothing is offered. */
  read(): Promise<unknown>;
  save(state: "open" | "done"): void;
  /** Puts a line at the prompt without Enter. */
  insert(command: string): void;
  /** Takes back what `insert` put there. */
  erase(length: number): void;
}

export function useFirstTries(d: FirstTriesDeps) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<FirstTry | null>(null);
  /** `offered`: until the first command, also while the strip is out of the way. */
  const now = useRef({ offered: false, ours: false });
  const done = () => { if (!now.current.offered) return; now.current.offered = false; setOpen(false); d.save("done"); };
  /** What the press itself sends is not the person typing. */
  const quietly = (send: () => void) => { now.current.ours = true; try { send(); } finally { now.current.ours = false; } };
  const pick = (t: FirstTry) => {
    if (picked?.id !== t.id) quietly(() => { if (picked) d.erase(picked.command.length); d.insert(t.command); });
    setPicked(t);
  };
  return {
    /** Once the tabs of the last visit were read. */
    async begin(used: boolean) {
      let kept: unknown;
      try { kept = await d.read(); } catch { return; }
      if (offerFirstTries(kept, used)) { now.current.offered = true; setOpen(true); d.save("open"); }
    },
    typed(data: string) {
      if (!now.current.offered || now.current.ours) return;
      if (pressedEnter(data)) done();
      else if (typedByPerson(data)) setOpen(false); // not marked: a stray key is not a first command
    },
    /** A command ran here. */
    ran: done,
    strip: open && (
      <section class="first-tries" aria-label="Things to try">
        <div class="first-tries-head">
          <p role="status">{picked ? "It is typed for you. Press Enter to run it." : "New to a terminal? Pick one to have it typed for you. None of these changes anything."}</p>
          <IconButton icon="x" label="Hide things to try" onClick={done} />
        </div>
        <div class="first-tries-list">
          {firstTries(d.os).map((t) => (
            <Button key={t.id} pressed={picked?.id === t.id} label={`${t.label}: ${t.command}`} onClick={() => pick(t)}><span class="first-try"><span>{t.label}</span><code>{t.command}</code></span></Button>
          ))}
        </div>
      </section>
    ),
  };
}
