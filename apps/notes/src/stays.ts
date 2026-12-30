// What a note's Markdown file does not hold. A picture or a recording is a file of its own in the workspace, and the note only names it:
// whoever takes notes out hears where those stay (docs/design/bring-and-keep.md, "Say what does not come along"). Pure.
import { count } from "./bring/model";
import type { Note } from "./core";
import { isPictureCover } from "./look/model";
import { picturesOf } from "./pictures/model";
import { recordingsOf } from "./recordings/model";

/** What the notes in a file show and the file does not hold: "3 pictures stay in your Pictures folder." "" for none. */
export function stayWords(notes: readonly { text: string; look?: Note["look"] }[]): string {
  const pictures = new Set<string>(), sounds = new Set<string>();
  for (const n of notes) {
    for (const p of picturesOf(n.text)) pictures.add(p.path);
    for (const r of recordingsOf(n.text)) sounds.add(r.path);
    if (isPictureCover(n.look?.cover)) pictures.add(n.look.cover);
  }
  const all = pictures.size + sounds.size, things = [...(pictures.size ? [count(pictures.size, "picture")] : []), ...(sounds.size ? [count(sounds.size, "voice recording")] : [])];
  return all ? `${things.join(" and ")} ${all === 1 ? "stays" : "stay"} in your ${pictures.size && sounds.size ? "Pictures and Recordings folders" : pictures.size ? "Pictures folder" : "Recordings folder"}.` : "";
}
