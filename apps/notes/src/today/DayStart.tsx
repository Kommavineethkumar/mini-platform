// Over an open day's note: how the day was, and while nothing is written yet, a question to start from. Both are changes to the
// note's own text, made the way typing makes them.
import { useRef, useState } from "preact/hooks";
import { Button, Popover } from "@mini/kit";
import { MoodFace, MoodPick } from "./MoodFace";
import type { Mood } from "./mood";
import { questionFor } from "./questions";

const WIDTH = 304;

export function DayStart({ day, mood, empty, disabled, onMood, onQuestion }: {
  day: string; mood: Mood | undefined; /** Nothing is written yet. */ empty: boolean; disabled: boolean;
  onMood: (mood: Mood | null) => void; onQuestion: (question: string) => void;
}) {
  const [open, setOpen] = useState<{ what: "mood" | "question"; x: number; y: number } | null>(null);
  const [more, setMore] = useState(0);
  const box = useRef<HTMLSpanElement>(null);
  const toggle = (what: "mood" | "question") => (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setOpen((o) => (o?.what === what ? null : { what, x: Math.max(8, Math.min(r.right - WIDTH, window.innerWidth - WIDTH - 8)), y: r.bottom + 4 }));
  };
  const question = questionFor(day, more);
  return (
    <span ref={box} class="day-start-in">
      {empty && <Button size="sm" kind="ghost" disabled={disabled} haspopup="dialog" expanded={open?.what === "question"} onClick={toggle("question")}>Start from a question</Button>}
      <Button size="sm" kind="ghost" class="day-mood" disabled={disabled} haspopup="dialog" expanded={open?.what === "mood"} label={mood ? `Mood: ${mood}` : undefined} onClick={toggle("mood")}>
        {mood ? <><MoodFace mood={mood} size={18} /><span>{mood}</span></> : "Mood"}
      </Button>
      {open?.what === "mood" && (
        <Popover role="dialog" x={open.x} y={open.y} width={WIDTH} label="Mood of the day" onClose={() => setOpen(null)}>
          <div class="day-pop"><MoodPick mood={mood} onPick={(m) => { setOpen(null); onMood(m); }} /></div>
        </Popover>
      )}
      {open?.what === "question" && (
        <Popover role="dialog" x={open.x} y={open.y} width={WIDTH} label="A question to start from" onClose={() => setOpen(null)}>
          <div class="day-pop">
            <p class="day-question" role="status">{question}</p>
            <div class="day-pop-acts"><Button size="sm" kind="primary" onClick={() => { setOpen(null); onQuestion(question); }}>Use this question</Button><Button size="sm" onClick={() => setMore((n) => n + 1)}>Another question</Button></div>
          </div>
        </Popover>
      )}
    </span>
  );
}
