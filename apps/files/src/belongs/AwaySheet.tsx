// Put files away: each loose file under the folder that already holds others like it. Everything is shown before anything moves.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Banner, Button, Checkbox, EmptyPanel, Icon, Sheet, Spinner } from "@mini/kit";
import { api, explain } from "../api";
import { fileIcon } from "../core";
import { parentPath } from "../policy";
import { leaveWords } from "../tidy";
import { type Entry, looseFiles, moveWords, plural } from "../tidy/plan";
import { type AwayGroup, awayPlan, type Known } from "./like";
import { lookAround } from "./look";
import "../tidy/tidy.css";
import "./belongs.css";

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
interface Read { loose: Entry[]; alone?: string; files: Known[]; all: boolean }

export function AwaySheet({ folder, onAway, onClose }: {
  folder: string;
  /** Start moving. Answers why it could not start, in words, or nothing. */
  onAway: (moves: { path: string; to: string }[]) => string | undefined;
  onClose: () => void;
}) {
  const [read, setRead] = useState<Read>();
  const [failed, setFailed] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [refused, setRefused] = useState("");
  /** What the person ticked or left out; a file not in it stands as the plan has it. */
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map());
  const here = folder ? leaf(folder) : "Workspace";

  useEffect(() => {
    let live = true;
    setRead(undefined); setFailed("");
    (async () => {
      const over: string[] = [];
      for (let at = folder; at;) { at = parentPath(at); over.push(at); }
      const [reply, above] = await Promise.all([api.list(folder, true, true),
        Promise.all(over.map(async (path) => ({ path, names: (await api.list(path, true, true).catch(() => undefined))?.entries?.map((entry) => entry.name) ?? [] })))]);
      if (!Array.isArray(reply?.entries)) throw new Error("Files could not read this folder.");
      const alone = leaveWords(folder, reply.entries, above), loose = alone ? [] : looseFiles(reply.entries);
      const around = loose.length ? await lookAround(() => !live, 15_000) : { files: [], ended: "all" };
      if (live) setRead({ loose, alone, files: around.files, all: around.ended === "all" });
    })().catch((e) => { if (live) setFailed(explain(e)); });
    return () => { live = false; };
  }, [folder, attempt]);

  const { groups, none } = useMemo(() => read ? awayPlan(read.loose, read.files) : { groups: [], none: [] }, [read]);
  const goes = (file: AwayGroup["files"][number]) => chosen.get(file.path) ?? !file.note;
  const moves = groups.flatMap((group) => group.files.filter(goes).map((file) => ({ path: file.path, to: group.folder })));
  const choose = (paths: readonly string[], on: boolean) => setChosen((before) => new Map([...before, ...paths.map((path) => [path, on] as const)]));
  const unsure = groups.some((group) => group.files.some((file) => file.note));

  return <Sheet title="Put files where they belong" sub={`Finds the folders that already hold files named like the ones in ${here}. Only names are compared.`} width={520} scrim onClose={onClose}
    footer={read && !groups.length ? <Button onClick={onClose}>Close</Button> : <><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!moves.length} onClick={() => setRefused(onAway(moves) ?? "")}>{moveWords(moves)}</Button></>}>
    {failed && <Banner tone="danger" role="alert" action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Retry</Button>}>{failed}</Banner>}
    {refused && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setRefused("")}>{refused}</Banner>}
    {!read && !failed && <p class="tidy-wait" role="status"><Spinner /> Looking through your folders…</p>}
    {read && <>
      {groups.length > 0 && <p class="tidy-say" role="status">{moves.length ? "Nothing moves until you press Move, and one Undo puts it all back." : "Nothing is ticked, so nothing would move."}{unsure ? " Files that may not belong are not ticked." : ""}</p>}
      {read.alone ? <EmptyPanel size="compact" icon="folder" title="This folder stays as it is" body={read.alone} />
        : !read.loose.length ? <EmptyPanel size="compact" icon="folder" title="No loose files here" body="Everything here stays where it is." />
        : !groups.length && <EmptyPanel size="compact" icon="folder" title="No place found for these files" body="No other folder holds two or more files with names like these. Tidy this folder can sort them by kind or month." />}
      {!read.all && <p class="tidy-say">There are more folders than Files could look through.</p>}
      {groups.map((group) => {
        const taking = group.files.filter(goes).length, name = group.folder.split("/").join(" / ");
        return <section key={group.folder} class={`tidy-group${taking ? "" : " left"}`} aria-label={name}>
          <div class="tidy-head">
            <Checkbox checked={taking > 0} onChange={() => choose(group.files.map((file) => file.path), !taking)} label={<span class="sr-only">Move files into {name}</span>} />
            <Icon name="folder" size={14} /><h3 class="away-folder" title={group.folder}>{name}</h3>
            <span class="toolbar-grow" />
            <span class="tidy-count">{taking === group.files.length ? plural(taking, "file") : `${taking} of ${plural(group.files.length, "file")}`}</span>
          </div>
          <p class="away-why">Holds {plural(group.like, "file")} named like {group.files.length === 1 ? "this one" : "these"}</p>
          <ul>{group.files.map((file) => <li key={file.path} class={goes(file) ? undefined : "left"}>
            <Checkbox checked={goes(file)} onChange={(on) => choose([file.path], on)}
              label={<span class="tidy-file"><Icon name={fileIcon({ kind: "file", name: file.name })} size={14} /><span class="tidy-file-name" title={file.name}>{file.name}</span>{file.note && <span class="away-note">{file.note}</span>}</span>} />
          </li>)}</ul>
        </section>;
      })}
      {groups.length > 0 && none.length > 0 && <details class="tidy-stay">
        <summary>{plural(none.length, "file stays", "files stay")}, because no folder holds files like {none.length === 1 ? "it" : "them"}</summary>
        <ul>{none.map((name) => <li key={name}>{name}</li>)}</ul>
      </details>}
    </>}
  </Sheet>;
}
