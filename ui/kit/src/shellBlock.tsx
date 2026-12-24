// What stands beside a shell code block on a page (a README in the Editor or Files): Copy, and "Put in Terminal". The command waits at a
// prompt in the page's folder and nothing here runs it. A block of several commands is gone through one at a time: once the first is
// in Terminal, a row under the block offers the next, by its words.
import { useMemo, useState } from "preact/hooks";
import { Icon } from "./components";
import { shellCommands } from "./shellLines";
import { IconSwapButton } from "./tactile";
import "./shellBlock.css";

/** Puts `command` at a prompt. `steps` is one id for all commands of a block, so each goes to the terminal the one before it went to. False when it was not taken; whoever puts it says why. */
export type PutCommand = (command: string, steps: string) => Promise<boolean>;

/** The page's class for a block and what stands beside it. */
export const SHELL_BLOCK = "mk-shell";
export const isShellBlock = (code: string, lang: string): boolean => shellCommands(code, lang).length > 0;

let ids = 0;
const newSteps = () => `steps_${Date.now().toString(36)}_${++ids}`;

export function ShellBlockTools({ code, lang, put, copy }: { code: string; lang: string; /** Left out while there is no Terminal. */ put?: PutCommand; copy: (text: string) => Promise<boolean> }) {
  const all = useMemo(() => shellCommands(code, lang), [code, lang]);
  const [at, setAt] = useState<{ code: string; done: number; steps: string } | null>(null);
  const now = at?.code === code ? at : null, next = put && now ? all[now.done] : undefined;
  const send = async (i: number, steps: string) => {
    if (!put || !(await put(all[i], steps))) return false;
    setAt({ code, done: i + 1, steps });
    return true;
  };
  const what = all.length > 1 ? `Put the first of ${all.length} commands in Terminal` : "Put in Terminal";
  return <>
    <div class="mk-shell-tools">
      {put && <IconSwapButton icon="term" activeIcon="check" size={13} label={`${what}. It waits at the prompt; nothing runs until you press Enter there.`} activeLabel="Put in Terminal" onClick={() => send(0, newSteps())} />}
      <IconSwapButton icon="copy" activeIcon="check" size={13} label="Copy code" activeLabel="Copied" onClick={() => copy(code)} />
    </div>
    {next && now && <button type="button" class="mk-shell-next" title={`Put it in the same terminal: ${next}`} onClick={() => void send(now.done, now.steps)}>
      <Icon name="term" size={13} /><span>Next command:</span><span class="cmd">{next}</span><span class="of">{now.done + 1} of {all.length}</span>
    </button>}
  </>;
}
