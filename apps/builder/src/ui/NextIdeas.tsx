// What to improve next, under a finished change (core/nextIdeas.ts, docs/design/builder-ideas.md): each idea with why it fits this app.
// One press makes it, the same way as a change the person types, so Undo and every check are the same. An idea can be put in the box
// to change its words first, or turned down for good. Under the app (docked) only the best one shows until the rest are asked for.
import { Button, IconButton } from "@mini/kit";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { Idea } from "../core/ideas";

export interface NextIdeasProps {
  ideas: readonly Idea[];
  onMake: (idea: Idea) => void;
  /** Puts it in the box. */
  onWords: (idea: Idea) => void;
  /** Turns it down for this app, or takes that back. Absent: it cannot be kept, so it is not offered. */
  onPass?: (key: string, down: boolean) => void;
  /** One at first, with a way to the rest. */
  short?: boolean;
}

export function NextIdeas({ ideas, onMake, onWords, onPass, short = false }: NextIdeasProps) {
  const [all, setAll] = useState(false);
  const [downed, setDowned] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  const said = useId();
  // The row that was pressed is gone: the keyboard goes to what takes it back, and from there to the row again.
  const back = useRef<string | null>(null);
  useEffect(() => { if (downed) box.current?.querySelector<HTMLElement>(".bd-next-down button")?.focus({ preventScroll: true }); }, [downed]);
  useEffect(() => {
    const at = ideas.findIndex((i) => i.key === back.current);
    if (at < 0) return;
    back.current = null;
    (box.current?.querySelectorAll<HTMLElement>(".bd-next-row")[at] ?? box.current)?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }, [ideas]);
  if (ideas.length === 0 && !downed) return null;
  const shown = short && !all ? ideas.slice(0, 1) : ideas;
  return (
    // Inside the chat's live log, but not news: what the change did is read out, and these are there when the person looks.
    <section ref={box} class="bd-next" aria-label="Ideas for this app" aria-live="off">
      {ideas.length > 0 && <p class="bd-next-h">Ideas for this app</p>}
      {shown.length > 0 && (
        <ul class="bd-next-list">
          {shown.map((idea) => (
            <li key={idea.key} class="bd-next-row">
              <span class="bd-next-words">
                <span class="bd-next-ask">{idea.ask}</span>
                {idea.why && <span class="bd-next-why">{idea.why}</span>}
              </span>
              <span class="bd-next-acts">
                <span class="bd-next-more">
                  {idea.id !== "gained" && idea.id !== "renewed" && <IconButton icon="edit" size={12} label={`Change the words first: ${idea.ask}`} title="Change the words first" onClick={() => onWords(idea)} />}
                  {onPass && <IconButton icon="x" size={12} label={`Not for this app: ${idea.ask}`} title="Not for this app" onClick={() => { onPass(idea.key, true); setDowned(idea.key); }} />}
                </span>
                {idea.id === "renewed"
                  ? <Button size="sm" label={idea.ask} onClick={() => { setDowned(null); onMake(idea); }}>Look at it</Button>
                  : <Button size="sm" label={`Make it: ${idea.ask}`} onClick={() => { setDowned(null); onMake(idea); }}>Make it</Button>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {short && ideas.length > 1 && (
        <Button kind="ghost" size="sm" class="bd-next-all" expanded={all} onClick={() => setAll(!all)}>{all ? "Show one" : `${ideas.length - 1} more ${ideas.length === 2 ? "idea" : "ideas"}`}</Button>
      )}
      {downed && onPass && (
        <p class="bd-next-down">
          <span id={said}>Builder won't suggest that for this app again.</span>
          <Button kind="ghost" size="sm" describedBy={said} onClick={() => { back.current = downed; onPass(downed, false); setDowned(null); }}>Undo</Button>
        </p>
      )}
    </section>
  );
}
