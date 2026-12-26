// The start page (Labs) of an empty workspace: what to do first, as a few large plain choices.
import { KindTile, type HomeTone } from "@mini/kit";
import type { StartActs } from "./useStart";

export function FirstScreen({ acts }: { acts: StartActs }) {
  const ways: { icon: string; tone: HomeTone; title: string; words: string; go: () => void }[] = [
    { icon: "edit", tone: "blue", title: "New file", words: "Start with an empty page", go: acts.newFile },
    { icon: "upload", tone: "green", title: "Add files", words: "Copy some in from this computer", go: acts.addFiles },
    { icon: "folder", tone: "amber", title: "New folder", words: "Make a place for one thing", go: acts.newFolder },
    ...(acts.layout ? [{ icon: "layers", tone: "violet" as const, title: "Start from a layout", words: "Folders the way you always set them out", go: acts.layout.onSelect }] : []),
  ];
  return <ul class="start-first">{ways.map((w, i) => <li key={w.title}><button type="button" class={i ? undefined : "main"} onClick={w.go}><KindTile icon={w.icon} tone={w.tone} size="lg" /><strong>{w.title}</strong><span>{w.words}</span></button></li>)}</ul>;
}
