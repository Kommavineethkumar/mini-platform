// Pick several files (Labs): three plain ways to give many items new names, with every new name shown before any is given.
// Names from what is inside (Labs, inside/) adds a fourth, and opens this sheet with only that one for a whole folder.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Field, Icon, Segmented, Sheet } from "@mini/kit";
import { api, explain } from "../api";
import { InsideNames } from "../inside/InsideNames";
import { useInside } from "../inside/useInside";
import { useLabSwitch } from "../labSwitch";
import { useSwapped } from "../motion";
import { parentPath } from "../policy";
import { countItems } from "./job";
import { inOrder, planNames, type NamePlan, type PickedItem, type RenameRule, type RenameWay } from "./names";

const WAYS: { value: RenameWay; label: string }[] = [
  { value: "replace", label: "Replace words" }, { value: "add", label: "Add before or after" }, { value: "number", label: "Number them" },
];
/** With the fourth the first three are said shorter, so all of them fit a narrow pane; their fields say the rest. */
const FOUR: typeof WAYS = [{ value: "replace", label: "Replace" }, { value: "add", label: "Add" }, { value: "number", label: "Number" }, { value: "inside", label: "From what is inside" }];
const WHERE: { value: "before" | "after"; label: string }[] = [{ value: "before", label: "Before the name" }, { value: "after", label: "After the name" }];

export function RenameSheet({ items, only, onRename, onClose }: {
  items: PickedItem[];
  /** Only this way: the choice between them is not shown. */
  only?: "inside";
  /** Start renaming. Answers why it could not start, in words, or nothing. */
  onRename: (plans: NamePlan[]) => string | undefined;
  onClose: () => void;
}) {
  const four = useLabSwitch("labsNames");
  const [chosen, setWay] = useState<RenameWay>("replace");
  const way = only ?? (four || chosen !== "inside" ? chosen : "replace");
  const ways = useRef<HTMLDivElement>(null);
  useSwapped(ways, way, ":not(.pick-way)");
  const [refused, setRefused] = useState("");
  const [find, setFind] = useState("");
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const [where, setWhere] = useState<"before" | "after">("before");
  const [base, setBase] = useState("");
  const [from, setFrom] = useState("1");
  // Every name in the folders these items are in, read now, so a clash with something not shown is found too.
  const [inFolder, setInFolder] = useState<ReadonlyMap<string, readonly string[]>>();
  const [failed, setFailed] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed("");
    const folders = [...new Set(items.map((item) => parentPath(item.path)))];
    (async () => {
      const names = new Map<string, readonly string[]>();
      for (const folder of folders) {
        const reply = await api.list(folder, true);
        if (!live) return;
        if (!Array.isArray(reply?.entries)) throw new Error("Files could not read this folder.");
        names.set(folder, reply.entries.map((entry) => entry.name));
      }
      setInFolder(names);
    })().catch((e) => { if (live) setFailed(explain(e)); });
    return () => { live = false; };
  }, [items, attempt]);

  const inside = useInside(way === "inside", items, inFolder);
  const start = /^\d{1,6}$/.test(from.trim()) ? Number(from.trim()) : undefined;
  const rule: RenameRule = way === "replace" ? { way, find, to } : way === "add" ? { way, text, where } : way === "inside" ? { way, names: inside.names } : { way, name: base, from: start ?? 1 };
  const plans = useMemo(() => planNames(items, rule, inFolder ?? new Map()), [items, inFolder, way, find, to, text, where, base, start, inside.names]);
  const changing = plans.filter((plan) => !plan.same), wrong = plans.filter((plan) => plan.problem);
  const badStart = way === "number" && start === undefined;
  const ready = !!inFolder && !badStart && changing.length > 0 && !wrong.length;
  const go = () => { if (ready) setRefused(onRename(inOrder(changing).order) ?? ""); };
  const asked = way === "replace" ? !!find : way === "add" ? !!text : way === "inside" || !!base.trim();
  const say = failed ? "" : !inFolder ? "Checking the names in this folder…"
    : badStart ? ""
    : !asked ? way === "replace" ? "Type the words to look for." : way === "add" ? "Type the words to add." : "Type a name for all of them."
    : wrong.length ? `${wrong.length} ${wrong.length === 1 ? "name needs" : "names need"} another look before this can start.`
    : !changing.length ? way === "replace" ? `No name has “${find}” in it. Capital letters count.` : "These names stay as they are."
    : changing.length === items.length ? `${changing.length === 1 ? "The new name is" : `All ${changing.length} new names are`} free to use.` : `${changing.length} of ${items.length} change. The rest stay as they are.`;
  // What needs another look is listed first, so it is never below the fold.
  const listed = wrong.length ? [...wrong, ...plans.filter((plan) => !plan.problem)] : plans;
  return <Sheet title={only ? "Suggest better names" : `Rename ${countItems(items.length)}`} onClose={onClose} scrim width={way === "inside" ? 600 : four ? 480 : undefined}
    sub={way === "inside" ? "Files reads the start of each file, on this device, to see what it is. Nothing changes until you press Rename." : "The ending of a file, such as .md, stays as it is."}
    footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ready} onClick={go}>{changing.length ? `Rename ${changing.length}` : "Rename"}</Button></>}>
    {!only && <div ref={ways} class="pick-way"><Segmented kind="choice" label="How to rename" items={four ? FOUR : WAYS} value={way} onChange={setWay} /></div>}
    {refused && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setRefused("")}>{refused}</Banner>}
    {way !== "inside" && <div class="pick-fields">
      {way === "replace" && <><Field label="Words to look for" value={find} onInput={setFind} onEnter={go} /><Field label="Put instead" value={to} onInput={setTo} onEnter={go} hint="Leave empty to take the words out." /></>}
      {way === "add" && <><Field label="Words to add" value={text} onInput={setText} onEnter={go} hint="Add a space or a dash too, if you want one." /><Segmented kind="choice" label="Where to add them" items={WHERE} value={where} onChange={setWhere} /></>}
      {way === "number" && <><Field label="Name for all of them" value={base} onInput={setBase} onEnter={go} /><Field label="Start at" value={from} onInput={setFrom} onEnter={go} width={96} error={badStart ? "Enter a whole number." : undefined} /></>}
    </div>}
    {failed && <div class="error-note" role="alert"><Icon name="warn" size={13} /> {failed} <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Retry</Button></div>}
    {way === "inside" ? !failed && <InsideNames inside={inside} plans={plans} /> : <section class="pick-names" aria-label="New names">
      <p class="muted" role="status">{say}</p>
      <ul>{listed.map((plan) => <li key={plan.path} class={plan.problem ? "wrong" : plan.same ? "same" : undefined}>
        <span class="pick-old">{plan.name}</span>
        {asked && <><span class="pick-arrow"><Icon name="right" size={12} /><span class="sr-only">{plan.same ? "" : "becomes"}</span></span>
          <span class="pick-new">{plan.same ? "Stays the same" : plan.next || "No name"}</span></>}
        {plan.problem && <span class="pick-problem"><Icon name="warn" size={12} /> {plan.problem}</span>}
      </li>)}</ul>
    </section>}
  </Sheet>;
}
