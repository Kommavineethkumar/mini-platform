// The scripts Play's menu offers to bring back: the last few, and the others in place after "More…".
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { MenuItem, MenuSep } from "@mini/kit";
import { HISTORY_SHOWN, scriptTitle } from "../core/playHistory";

export function EarlierScripts({ scripts, onPick }: { scripts: readonly string[]; onPick(script: string): void }) {
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // The pressed row is gone, so the keyboard goes on to the first script that came for it.
  useLayoutEffect(() => { if (all) box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]')[HISTORY_SHOWN]?.focus(); }, [all]);
  if (!scripts.length) return null;
  return (
    <div ref={box} class="mo-earlier">
      <MenuSep />
      <div class="mo-menu-head">Earlier scripts</div>
      {scripts.slice(0, all ? undefined : HISTORY_SHOWN).map((script) => <MenuItem key={script} icon="history" onClick={() => onPick(script)}>{scriptTitle(script)}</MenuItem>)}
      {!all && scripts.length > HISTORY_SHOWN && <MenuItem icon="more" onClick={() => setAll(true)}>{`${scripts.length - HISTORY_SHOWN} more…`}</MenuItem>}
    </div>
  );
}
