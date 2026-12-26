// A mood as a small drawn face. The word is always beside it or in its name: the face and its colour never say it alone.
import { MOODS, type Mood } from "./mood";

const MOUTH: Record<Mood, string> = {
  Great: "M7.4 13.2c1 3.6 8.2 3.6 9.2 0z",
  Good: "M8 14c1.7 2.3 6.3 2.3 8 0",
  Okay: "M8.3 15h7.4",
  Low: "M8.3 15.9c1.7-1.5 5.7-1.5 7.4 0",
  Hard: "M7.8 16c.9-1.7 1.9-1.7 2.8 0s1.9 1.7 2.8 0 1.9-1.7 2.8 0",
};
export function MoodFace({ mood, size = 20 }: { mood: Mood; size?: number }) {
  return (
    <svg class="mood-face" data-mood={mood} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10" class="mood-disc" />
      {mood === "Great" ? <path d="M7.2 10.2c.6-1.7 2.4-1.7 3 0M13.8 10.2c.6-1.7 2.4-1.7 3 0" class="mood-line" />
        : mood === "Hard" ? <path d="M7.3 9.3l2.7 1.2M16.7 9.3L14 10.5" class="mood-line" />
          : <><circle cx="8.7" cy="10" r="1.25" class="mood-eye" /><circle cx="15.3" cy="10" r="1.25" class="mood-eye" /></>}
      <path d={MOUTH[mood]} class={mood === "Great" ? "mood-eye" : "mood-line"} />
    </svg>
  );
}

/** Five moods to pick one from. Pressing the one that is on takes it away. */
export function MoodPick({ mood, disabled, label = "Mood", onPick }: { mood: Mood | undefined; disabled?: boolean; label?: string; onPick: (mood: Mood | null) => void }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: buttons that can also be switched off are no radio group
    <div class="mood-pick" role="group" aria-label={label}>
      {MOODS.map((m) => (
        <button key={m} type="button" class="mood-one" aria-pressed={mood === m} disabled={disabled} title={mood === m ? "Press again to take it away" : undefined} onClick={() => onPick(mood === m ? null : m)}>
          <MoodFace mood={m} size={26} /><span>{m}</span>
        </button>
      ))}
    </div>
  );
}
