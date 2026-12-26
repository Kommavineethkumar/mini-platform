// Go through photos (Labs): the end. What was chosen, and what should happen to it now. Nothing has been touched until the button here.
import { useEffect, useId, useMemo, useState } from "preact/hooks";
import { Banner, Button, Icon, Radio } from "@mini/kit";
import { countUp, type Choice, type Choosing } from "./choose";
import type { Photo } from "./photo";
import type { Pictures } from "./pictures";
import { besideWords, buttonWords, called, chosenAs, folderFor, freeFolder, placeOf, planFinal, plural, weight, type Final, type Way } from "./plan";

const GROUPS: { choice: Choice; words: string; icon: string }[] = [{ choice: "keep", words: "kept", icon: "check" }, { choice: "leave", words: "left out", icon: "minus" }, { choice: "unsure", words: "not sure", icon: "more" }];

/** The first few photos of a group, small. */
function Few({ photos, pictures }: { photos: readonly Photo[]; pictures: Pictures }) {
  const [bad, setBad] = useState<ReadonlySet<string>>(new Set()), [, again] = useState(0), some = photos.filter((photo) => photo.kind === "photo" && !bad.has(photo.path)).slice(0, 4), ids = some.map((photo) => photo.path).join("\n");
  useEffect(() => {
    const backs = some.map((photo) => pictures.small(photo, 200, (shown) => { if ("url" in shown) again((n) => n + 1); else setBad((was) => new Set([...was, photo.path])); })), frees = some.map((photo) => pictures.hold(photo));
    return () => { for (const back of backs) back(); for (const free of frees) free(); };
  }, [ids]);
  return <span class="ph-few" aria-hidden="true">{some.map((photo) => { const url = pictures.ready(photo)?.url ?? pictures.quick(photo); return <i key={photo.path} class="ph-one">{url && <img class="ph-little" src={url} alt="" draggable={false} />}</i>; })}</span>;
}

export function Finish({ folder, photos, state, there, pictures, busy, onDo, onSee, onGoOn }: {
  folder: string; photos: readonly Photo[]; state: Choosing; there: readonly { name: string; kind: string }[]; pictures: Pictures; busy: boolean;
  /** Start. Answers why it could not, in words, or nothing. */ onDo: (final: Final) => string | undefined;
  onSee: (choice: Choice) => void; onGoOn: () => void;
}) {
  const counts = countUp(state, photos);
  const ways: Way[] = [...(counts.keep ? ["copy", "move"] as const : []), ...(counts.leave ? ["trash"] as const : [])];
  const [chosen, setWay] = useState<Way>("copy"), way = ways.includes(chosen) ? chosen : ways[0], [refused, setRefused] = useState("");
  const wrongId = useId(), [name, setName] = useState(() => freeFolder(there.map((entry) => entry.name)));
  const goal = folderFor(folder, name, there), wrong = way !== "trash" && "problem" in goal ? goal.problem : "";
  const final = useMemo(() => way && planFinal(way, state, photos, "to" in goal ? goal.to : undefined), [way, state, photos, name]);
  const kept = chosenAs(state, photos, "keep"), left = chosenAs(state, photos, "leave"), along = final ? final.files.length - final.photos.length : 0;
  const stay = [counts.unsure ? `${called(chosenAs(state, photos, "unsure"))} you were not sure of` : "", counts.todo ? `${plural(counts.todo, "photo")} you have not looked at` : ""].filter(Boolean).join(" and ");
  const field = <span class="ph-into">
    <label><span>New folder in {placeOf(folder)}</span><input class="inp" value={name} aria-invalid={!!wrong} aria-describedby={wrong ? wrongId : undefined} onInput={(e) => setName(e.currentTarget.value)} onFocus={(e) => e.currentTarget.select()} /></label>
    {wrong ? <span id={wrongId} class="ph-wrong" role="alert"><Icon name="warn" size={12} />{wrong}</span> : "exists" in goal && goal.exists && <span>This folder is there already. They join what is in it.</span>}
  </span>;
  return <div class="ph-finish">
    <div class="ph-sum">
      <h2>{counts.todo ? `You have looked at ${photos.length - counts.todo} of ${plural(photos.length, "photo")}` : `You have been through all ${plural(photos.length, "photo")}`}</h2>
      <ul class="ph-groups">{GROUPS.filter(({ choice }) => counts[choice]).map(({ choice, words, icon }) => <li key={choice}>
        <button type="button" onClick={() => onSee(choice)} aria-label={`${counts[choice]} ${words}. ${choice === "unsure" ? "Look at them again" : "See them"}`}>
          <Few photos={chosenAs(state, photos, choice)} pictures={pictures} />
          <strong><span class="ph-mark" data-mark={choice} aria-hidden="true"><Icon name={icon} size={12} /></span>{counts[choice].toLocaleString("en-US")} {words}</strong>
          <span class="ph-see">{choice === "unsure" ? "Look again" : "See them"}</span>
        </button>
      </li>)}</ul>
      {counts.todo > 0 && <p class="ph-rest">{plural(counts.todo, "photo")} to go. <Button size="sm" onClick={onGoOn}>Go on</Button></p>}
      {ways.length > 0 ? <form class="ph-ways" onSubmit={(e) => { e.preventDefault(); if (final && !wrong && !busy) setRefused(onDo(final) ?? ""); }}>
        <fieldset>
          <legend>What should happen now?</legend>
          {counts.keep > 0 && <><Radio name="ph-way" checked={way === "copy"} onChange={() => setWay("copy")} label="Copy the kept ones to a folder" sub={`${called(kept)}, ${weight(kept)}. This folder stays as it is.`} />{way === "copy" && field}
            <Radio name="ph-way" checked={way === "move"} onChange={() => setWay("move")} label="Move the kept ones to a folder" sub="The others stay here." />{way === "move" && field}</>}
          {counts.leave > 0 && <Radio name="ph-way" checked={way === "trash"} onChange={() => setWay("trash")} label="Move the ones you left out to Trash" sub={`${called(left)}, ${weight(left)}. They wait in Trash until you empty it.`} />}
        </fieldset>
        {(stay || along > 0) && <p class="ph-note">{[stay && `The ${stay} stay where they are.`, besideWords(along)].filter(Boolean).join(" ")}</p>}
        {refused && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setRefused("")}>{refused}</Banner>}
        <div class="ph-do"><span>No file has changed yet, and one Undo takes this back.</span><Button kind="primary" type="submit" disabled={!final?.photos.length || !!wrong || busy}>{final ? buttonWords(final) : "Done"}</Button></div>
      </form> : <p class="ph-note">Nothing was kept and nothing was left, so there is nothing to do yet.</p>}
    </div>
  </div>;
}
