// A name is taken where files are going: both are shown, and the person says what happens to each one, or to all of them at once.
import { Button, Dialog, Icon, Segmented } from "@mini/kit";
import { useState } from "preact/hooks";
import { fileIcon, fileTone, formatBytes, rowTime } from "../core";
import { leafName } from "../pick/usePicks";
import type { Taken } from "./jobs";
import { placeName } from "./Pane";

interface Facts { kind: string; size: number; mtime?: number | null }
export interface Clash extends Facts { path: string; there: Facts; /** It can't take the other one's place: one is a folder and one a file, or one is inside the other. */ noReplace?: true }

const WORDS: Record<Taken, string> = { both: "Keep both", replace: "Replace", skip: "Skip" };
const facts = (it: Facts) => [it.kind === "dir" ? "Folder" : formatBytes(it.size), rowTime(it.mtime)].filter(Boolean).join(", ");
const newer = (a: Facts, b: Facts) => a.kind !== "dir" && !!a.mtime && !!b.mtime && a.mtime > b.mtime;

export function TakenDialog({ verb, clashes, folder, rest, onGo, onClose }: { verb: "Copy" | "Move"; clashes: readonly Clash[]; folder: string; /** How many go without a question. */ rest: number; onGo(taken: Map<string, Taken>): void; onClose(): void }) {
  const [chosen, setChosen] = useState<ReadonlyMap<string, Taken>>(() => new Map(clashes.map((c) => [c.path, "both"])));
  const choices = (c: Clash): Taken[] => c.noReplace ? ["both", "skip"] : ["both", "replace", "skip"];
  const one = new Set(chosen.values()), all = one.size === 1 ? [...one][0] as Taken : undefined;
  const setAll = (taken: Taken) => setChosen(new Map(clashes.map((c) => [c.path, choices(c).includes(taken) ? taken : "both"])));
  const going = rest + [...chosen.values()].filter((t) => t !== "skip").length, replaced = [...chosen.values()].filter((t) => t === "replace").length;
  const n = clashes.length, place = placeName(folder);
  return <Dialog title={n === 1 ? `“${leafName(clashes[0]?.path ?? "")}” is already in ${place}` : `${n} names are already taken in ${place}`} width={600} onClose={onClose}
    footer={<><span class="two-taken-foot">{replaced ? `${replaced === 1 ? "The one that is there goes" : `The ${replaced} that are there go`} to Trash. Undo brings ${replaced === 1 ? "it" : "them"} back.` : ""}</span>
      <Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!going} onClick={() => onGo(new Map(chosen))}>{going ? `${verb} ${going === 1 ? "1 item" : `${going} items`}` : verb}</Button></>}>
    {n > 1 && <div class="two-taken-all"><span>For all of them</span><Segmented kind="choice" label="For all of them" value={all as Taken} onChange={setAll} items={(["both", "replace", "skip"] as const).map((value) => ({ value, label: WORDS[value] }))} /></div>}
    <ul class="two-taken">{clashes.map((c) => { const name = leafName(c.path); return <li key={c.path}>
      <span class={`ficon tone-${fileTone({ kind: c.kind, name })}`} aria-hidden="true"><Icon name={fileIcon({ kind: c.kind, name })} size={16} /></span>
      <div class="two-taken-what"><strong>{name}</strong>
        <span><b>Coming</b> {facts(c)}{newer(c, c.there) && <em>Newer</em>}</span>
        <span><b>There now</b> {facts(c.there)}{newer(c.there, c) && <em>Newer</em>}</span></div>
      <Segmented kind="choice" label={`What to do with ${name}`} value={chosen.get(c.path) ?? "both"} onChange={(taken) => setChosen(new Map(chosen).set(c.path, taken))} items={choices(c).map((value) => ({ value, label: WORDS[value] }))} />
    </li>; })}</ul>
  </Dialog>;
}
