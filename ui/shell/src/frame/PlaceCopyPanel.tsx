// "Copy to another workspace" (Labs; docs/design/copy-to-workspace.md): the panel that asks where to. Two trays stand side by side, this
// workspace's with the paper in it and the other one's; choosing one leans the paper over, and "Copy here" carries it across. The two lines
// over the button are what the person decides on: what the copy has, and what stays. Mounted once, in FrameOverlays.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, RadioGroup, Select, reducedMotion } from "@mini/kit";
import { type CopyPlace, copyWords, heldWords, plural, TEAM_WORDS, TEAM_WORDS_MANY } from "../state/placeCopy";
import { projectsIn } from "../state/projectsStore";
import { closePlaceAsk, copyHere, placeAsk } from "./placeCopyFrames";
import { WorkspaceMosaic } from "./sidebar/WorkspaceMosaic";
import "./placeCopy.css";

/** Workspaces listed before "Show all". */
const SHOWN = 6;
/** As long as the paper's way across (placeCopy.css). */
const CROSSING_MS = 480;
const kindWords = (p: CopyPlace) => (p.team ? "Team" : "Personal");
const sizeWords = (bytes: number) => (bytes < 1000 ? `${bytes} B` : bytes < 999_500 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

export function PlaceCopyMount() {
  const ask = placeAsk.value;
  return ask ? <Panel key={ask.id} ask={ask} /> : null;
}

function Panel({ ask }: { ask: NonNullable<typeof placeAsk.value> }) {
  const { from, to, held } = ask.places;
  const ready = to.filter((p) => p.folder), only = ready.length === 1 && to.length === 1 ? ready[0] : undefined;
  const [chosen, choose] = useState<CopyPlace | undefined>(only);
  const [project, setProject] = useState("");
  const [all, showAll] = useState(false);
  const [going, setGoing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const many = ask.items.length > 1, [first] = ask.items, words = copyWords(ask);
  const projects = chosen ? projectsIn(chosen.context.workspace) : [];
  const pick = (p: CopyPlace) => { choose(p); setProject(""); };
  const go = () => {
    if (!chosen || going || !copyHere(chosen, project || undefined)) return;
    if (reducedMotion()) { closePlaceAsk(); return; }
    setGoing(true);
    timer.current = setTimeout(closePlaceAsk, CROSSING_MS);
  };
  const title = many ? plural(ask.items.length, "item") : first?.title ?? "";
  return (
    <Dialog title="Copy to another workspace" sub={[title, ...(ask.files === 1 && !many && first?.kind === "file" ? [] : [plural(ask.files, "file")]), sizeWords(ask.bytes)].join(" · ")} width={440} first={only ? ".df .primary" : '[role="radio"]:not(:disabled)'} onClose={closePlaceAsk}
      footer={<><Button kind="ghost" onClick={closePlaceAsk}>Cancel</Button><Button kind="primary" disabled={!chosen || going} onClick={go}>Copy here</Button></>}>
      <div class="plc-trays" data-to={going ? "there" : chosen ? "leaning" : undefined}>
        <span class={many ? "plc-paper many" : "plc-paper"} aria-hidden="true"><Icon name={!many && first?.kind === "dir" ? "folder" : "file"} size={13} /><span>{title}</span></span>
        <Tray place={from} words="From" />
        <Tray place={chosen} words="To" />
      </div>
      {!only && <RadioGroup label="Workspace to copy to" class="plc-list">
        {(all ? to : to.slice(0, SHOWN)).map((p) => (
          // biome-ignore lint/a11y/useSemanticElements: a row of the kit's RadioGroup, which keeps the arrow keys
          <button key={p.context.workspace} type="button" role="radio" class="plc-row" aria-checked={chosen === p} disabled={!p.folder || going} onClick={() => pick(p)}>
            <WorkspaceMosaic seed={p.context.workspace} /><span class="plc-name">{p.name}</span>
            <span class="plc-kind">{p.folder ? p.team && p.org ? `Team, ${p.org}` : kindWords(p) : "No folder on this computer yet"}</span>
          </button>
        ))}
      </RadioGroup>}
      {!only && !all && to.length > SHOWN && <Button size="sm" kind="ghost" onClick={() => showAll(true)}>{`Show all ${to.length}`}</Button>}
      {projects.length > 0 && <div class="plc-project"><Select label="Also put it in a project" value={project} disabled={going} onChange={setProject} options={[{ value: "", label: "No project" }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} /></div>}
      <dl class="plc-words">
        <dt>Goes along</dt><dd>{words.along}</dd>
        <dt>Stays here</dt><dd>{words.stays}</dd>
      </dl>
      {chosen?.team && <p class="plc-note">{many ? TEAM_WORDS_MANY : TEAM_WORDS}</p>}
      {held > 0 && <p class="plc-note">{heldWords(from.org)}</p>}
    </Dialog>
  );
}

function Tray({ place, words }: { place: CopyPlace | undefined; words: string }) {
  return (
    <div class={place ? "plc-tray" : "plc-tray empty"}>
      <div class="plc-front">
        <span class="sr-only">{words}: </span>
        <strong title={place?.name}>{place?.name ?? "Choose a workspace"}</strong>
        {place && <small>{kindWords(place)}</small>}
      </div>
    </div>
  );
}
