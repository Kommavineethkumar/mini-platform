// The versions that teammates suggest for an app, for its maker's window and beside the app itself.
import { ago, Avatar, Button } from "@mini/kit";
import type { TeamApp } from "../core/teamApps";

export interface TeamSuggestedProps {
  /** Newest first. */
  versions: readonly TeamApp[];
  onTry: (a: TeamApp) => void;
}

/** What still waits for the maker first, then what they have used. */
export function TeamSuggested({ versions, onTry }: TeamSuggestedProps) {
  if (!versions.length) return null;
  return (
    <ul class="bd-says" aria-label="Suggested versions">
      {[...versions.filter((a) => !a.used), ...versions.filter((a) => a.used)].map((a) => (
        <li key={a.key} class="bd-say" {...(a.used ? { "data-done": "" } : {})}>
          <Avatar name={a.face ?? a.by} size={24} />
          <div class="bd-say-body">
            <p><b>{a.by}</b> {a.mine ? "suggest" : "suggests"} a version <span class="muted small num">{ago(a.at)}{a.used ? `, used as version ${a.used.number}` : ""}</span></p>
            {a.question && <p class="bd-say-text">{a.question}</p>}
            <div class="bd-say-acts"><Button size="sm" label={`${a.mine ? "Open your version" : `Try the version from ${a.by}`}`} onClick={() => onTry(a)}>{a.mine ? "Open" : "Try it"}</Button></div>
          </div>
        </li>
      ))}
    </ul>
  );
}
