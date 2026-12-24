// What changed in a kept folder: three lists with a tick for each item, and the difference in a text or a picture under its row.
import { useEffect, useState } from "preact/hooks";
import { Button, Checkbox, Icon, Spinner } from "@mini/kit";
import { explain } from "../api";
import { fileIcon, formatBytes } from "../core";
import { parentPath, joinPath } from "../policy";
import { Picture } from "../compare/CompareSheet";
import { TextDiff } from "../compare/TextDiff";
import type { Side } from "../compare/compare";
import { compareFiles, readSide, type Compared } from "../compare/read";
import { copyOf, keyOf, leaf, plural, type ChangedItem, type ChangeKind, type KeptFolder } from "./keep";

const PARTS: { change: ChangeKind; title: string; note: string }[] = [
  { change: "changed", title: "Changed", note: "Ticked ones go back to how they were. The file that is there now goes to Trash." },
  { change: "gone", title: "Gone", note: "Ticked ones go back where they were." },
  { change: "new", title: "New", note: "These stay. Tick one to move it to Trash." },
];
/** Rows of a list before the rest wait behind one button. */
const SHOWN = 6;
const LINES = 400;
const NAMES = { left: "the kept file", right: "the current file" };

export function Changes({ kept, items, ticked, disabled, onTick }: {
  kept: KeptFolder; items: readonly ChangedItem[]; ticked: ReadonlySet<string>; disabled: boolean; onTick: (items: readonly ChangedItem[], on: boolean) => void;
}) {
  const [all, setAll] = useState<ReadonlySet<ChangeKind>>(new Set());
  const [open, setOpen] = useState<string>();
  return <>{PARTS.map(({ change, title, note }) => {
    const mine = items.filter((item) => item.change === change), every = mine.every((item) => ticked.has(keyOf(item)));
    if (!mine.length) return null;
    const shown = all.has(change) || mine.length <= SHOWN + 1 ? mine : mine.slice(0, SHOWN);
    return <section key={change} class="kept-part" aria-label={title}>
      <div class="kept-head"><Checkbox checked={every} disabled={disabled} onChange={() => onTick(mine, !every)} label={<><strong>{title}</strong><span class="sr-only">, all of them</span></>} /><span class="kept-count">{mine.length}</span></div>
      <p>{note}</p>
      <ul>{shown.map((item) => <li key={item.path}>
        <div class="kept-row">
          <Checkbox checked={ticked.has(keyOf(item))} disabled={disabled} onChange={(on) => onTick([item], on)} label={<span class="kept-file" title={item.path}>
            <Icon name={fileIcon({ kind: item.kind, name: item.path })} size={13} /><span class="kept-file-name">{leaf(item.path)}</span>{parentPath(item.path) && <span class="kept-in">{parentPath(item.path)}</span>}</span>} />
          {change === "changed" ? <Button size="sm" kind="ghost" label={`${open === item.path ? "Hide" : "See"} difference in ${leaf(item.path)}`} expanded={open === item.path} onClick={() => setOpen(open === item.path ? undefined : item.path)}>{open === item.path ? "Hide" : "See difference"}</Button>
            : <span class="kept-size">{item.kind === "dir" ? item.files === undefined ? "Empty folder" : plural(item.files, "file") : formatBytes(item.size)}</span>}
        </div>
        {change === "changed" && open === item.path && <Difference kept={copyOf(kept.id, item.path)} now={joinPath(kept.path, item.path)} />}
      </li>)}</ul>
      {shown.length < mine.length && <button type="button" class="kept-all" onClick={() => setAll((had) => new Set(had).add(change))}>Show {mine.length - shown.length} more</button>}
    </section>;
  })}</>;
}

function Difference({ kept, now }: { kept: string; now: string }) {
  const [found, setFound] = useState<{ sides: [Side, Side]; result: Compared }>();
  const [failed, setFailed] = useState("");
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const [limit, setLimit] = useState(LINES);
  useEffect(() => {
    let live = true;
    (async () => {
      const sides: [Side, Side] = [await readSide(kept), await readSide(now)];
      const result = await compareFiles(sides[0], sides[1], () => live);
      if (live) setFound({ sides, result });
    })().catch((e) => { if (live) setFailed(explain(e)); });
    return () => { live = false; };
  }, [kept, now]);
  if (failed) return <p class="kept-note" role="alert">{failed}</p>;
  if (!found) return <p class="kept-wait" role="status"><Spinner /> Comparing…</p>;
  const { sides, result } = found, rows = result.kind === "table" ? result.text.rows : result.kind === "text" ? result.rows : undefined;
  if (rows) return <div class="cmp kept-diff">
    <p class="kept-key"><span class="cmp-key left" aria-hidden="true">−</span> as it was kept <span class="cmp-key right" aria-hidden="true">+</span> as it is now</p>
    {rows.some((row) => row.kind !== "same") ? <section class="cmp-body" aria-label="Differences" /* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolled region has to be reachable with the keyboard */ tabIndex={0}>
      <TextDiff rows={rows} names={NAMES} at={0} open={open} onOpen={(from) => setOpen((had) => new Set(had).add(from))} limit={limit} onMore={() => setLimit((n) => n + LINES)} />
    </section> : <p class="kept-note">Every line reads the same. Only line endings or other marks that are not seen differ.</p>}
  </div>;
  if (result.kind === "pictures") return <div class="cmp kept-diff"><p class="kept-key">As it was kept, then as it is now</p><div class="cmp-pics">{sides.map((side) => <Picture key={side.path} side={side} />)}</div></div>;
  return <p class="kept-note">This is not a text file, so Files cannot show what is different. It was {formatBytes(sides[0].size)} and is {formatBytes(sides[1].size)} now.</p>;
}
