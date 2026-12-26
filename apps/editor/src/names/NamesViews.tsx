// The small pieces of "Go to where a name is defined" that sit in the Editor's own chrome. The lists themselves load when first opened.
import { useEffect, useState } from "preact/hooks";
import { Icon, ToolbarButton, formatShortcut, isApplePlatform } from "@mini/kit";
import type { Finding } from "../desk/finding";
import { LateFind, LateRename, LateUses } from "./lists";
import type { Names } from "./useNames";
import "./names.css";

/** The list that is open, if one is. */
export function NamesPanel({ names, front, desk, held, onFiles }: { names: Names; front: string | null; desk?: Finding; held?: string; onFiles(q: string): void }) {
  const { panel } = names;
  if (!panel) return null;
  if (panel.kind === "rename") return <LateRename panel={panel} names={names} onFail={names.close} />;
  return panel.kind === "find" ? <LateFind q={panel.q} names={names} near={front} desk={desk} held={held} onFiles={onFiles} onFail={names.close} /> : <LateUses panel={panel} names={names} front={front} onFail={names.close} />;
}

/** What the bar over a selection offers when what is selected is one name. A leaf that follows the selection by itself. */
export function NameActions({ names, follow }: { names: Names; follow: { subscribe(fn: () => void): () => void } }) {
  const [name, setName] = useState(names.picked);
  useEffect(() => { const look = () => setName(names.picked()); look(); return follow.subscribe(look); }, [names.picked, follow]);
  if (!name) return null;
  return <>
    <ToolbarButton size="sm" kind="ghost" title={`Go to where ${name} is defined (${formatShortcut("F12")})`} onClick={() => void names.define()}>Definition</ToolbarButton>
    <ToolbarButton size="sm" kind="ghost" title={`See everywhere ${name} is used (${formatShortcut("Shift+F12")})`} onClick={() => void names.uses()}>Uses</ToolbarButton>
    <span class="names-rule" aria-hidden="true" />
  </>;
}

/** "Back to lang.ts" in the status bar, once there is somewhere to go back to. */
export function NamesBack({ names }: { names: Names }) {
  const { before } = names;
  if (!before) return null;
  return <button type="button" class="sb ed-names-back" title={`Back to ${before.name}, line ${before.line.toLocaleString()} (${formatShortcut(isApplePlatform() ? "Ctrl+-" : "Alt+Left")})`} onClick={names.step}><Icon name="left" size={12} /><span>Back<span class="to"> to {before.name}</span></span></button>;
}
