// A deck of words as a file the person saves: Markdown or blocks, in the look of the team whose workspace this is. Needs a
// page. Import it when it is asked for (`await import("@mini/deck/save")`), so an app that offers slides opens no slower.
import { flow, type Block } from "./flow";
import { pptx, PPTX_TYPE } from "./index";
import { lookOfTeam } from "./look";
import { markdownBlocks } from "./markdown";

export interface SlidesToSave { title: string; /** Markdown, or blocks already read. */ words: string | readonly Block[]; team?: Parameters<typeof lookOfTeam>[0]; /** Speaker notes by the heading of their slide; "" for the first. */ notes?: readonly { title: string; words: string }[] }

/** "Q3 plan: draft" as "Q3 plan draft.pptx": what every system takes as a file name. */
export function slidesName(title: string): string {
  const name = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 80).trim();
  return `${name || "Slides"}.pptx`;
}

/** Saves the deck; answers the name it was saved under, or null when this page may not save a file. */
export async function saveSlides({ title, words, team, notes = [] }: SlidesToSave): Promise<string | null> {
  const look = await lookOfTeam(team), name = slidesName(title);
  const slides = flow(title.trim() || "Slides", typeof words === "string" ? markdownBlocks(words) : words, look?.accent ? { accent: look.accent } : {});
  for (const n of notes) { const s = slides.find((x) => x.title === n.title && !x.notes) ?? slides[0]; if (s) s.notes = s.notes ? `${s.notes}\n\n${n.words}` : n.words; }
  const bytes = pptx({ title, slides, ...(look ? { look } : {}) });
  try {
    const url = URL.createObjectURL(new Blob([bytes], { type: PPTX_TYPE })), a = document.createElement("a");
    a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return name;
  } catch {
    return null;
  }
}
