// Settings that the project's example has and the open .env has not (Terminal's line after a pull sends the person here): their names,
// and one press that adds them at the end of the file, for the person to fill in and save. Only names are compared and shown; a value
// comes from the example alone, and only one that is plainly not a secret (ui/kit/src/envNames.ts).
import { Banner, Button } from "@mini/kit";
import { addedLines, envNames, type EnvRow, missingRows } from "@mini/kit/src/envNames";
import { mini } from "@mini/sdk";
import type { EditorView } from "@codemirror/view";
import { useEffect, useMemo, useState } from "preact/hooks";
import { basename } from "../paths";
import type { Missing } from "./useCameIn";

const SHOWN = 6;
const listOf = (names: readonly string[]): string => {
  const some = names.slice(0, SHOWN), more = names.length - some.length;
  return more ? `${some.join(", ")} and ${more} more` : some.length > 1 ? `${some.slice(0, -1).join(", ")} and ${some.at(-1)}` : some[0] ?? "";
};

/** `text`: the file as it is in the Editor now. */
export function MissingSettings({ missing, view, text, onDone }: { missing: Missing; view(): EditorView | null; text: string; onDone(): void }) {
  const [example, setExample] = useState<string | null>(null);
  useEffect(() => {
    let here = true;
    mini.fs.read(missing.example).then((t) => { if (here) setExample(t); }, () => { if (here) onDone(); });
    return () => { here = false; };
  }, [missing.example]);
  const rows = useMemo((): EnvRow[] => {
    if (example === null) return [];
    const all = missingRows(example, envNames(text)), only = missing.names && new Set(missing.names);
    return only ? all.filter((r) => only.has(r.name)) : all;
  }, [example, text, missing.names]);
  const n = rows.length;
  // Written by hand, or there already: nothing is left to say.
  useEffect(() => { if (example !== null && !n) onDone(); }, [example, n]);
  if (!n) return null;
  const add = () => {
    const v = view();
    if (!v) return;
    const { doc } = v.state, insert = addedLines(doc.toString(), rows), blank = /=(?=\r?\n|$)/.exec(insert);
    // To the first one that has no value yet, or behind the last.
    v.dispatch({ changes: { from: doc.length, insert }, selection: { anchor: doc.length + (blank ? blank.index + 1 : insert.length) }, scrollIntoView: true, userEvent: "input" });
    onDone();
    v.focus();
  };
  return (
    <Banner class="ed-ext" layout="bleed" role="status" icon="info" action={<>
      <Button size="sm" title="Adds a line for each. You fill in the values and save" onClick={add}>Add {n === 1 ? "it" : "them"} at the end</Button>
      <Button size="sm" kind="ghost" onClick={onDone}>Not now</Button>
    </>}>
      {basename(missing.example)} has {n === 1 ? "a setting" : `${n} settings`} that {n === 1 ? "is" : "are"} not in here: <bdi>{listOf(rows.map((r) => r.name))}</bdi>.
    </Banner>
  );
}
