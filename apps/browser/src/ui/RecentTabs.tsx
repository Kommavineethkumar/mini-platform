// The list Ctrl+Tab draws: your last few tabs, newest first, the one that would open highlighted. It only shows rows; useRecentTabs.ts
// owns the keys and the timing. Clicking a row opens that tab.
import { displayHost } from "../core/url";
import type { Tab } from "../core/types";
import { SiteTile, titleOf } from "./common";

export function RecentTabs({ rows, index, onPick }: { rows: readonly Tab[]; index: number; onPick: (id: string) => void }) {
  const current = rows[index];
  return (
    <>
    <div class="br-recent" role="listbox" tabIndex={-1} aria-label="Recent tabs" aria-activedescendant={current ? `recent-${current.id}` : undefined}>
      {rows.map((t, i) => {
        const title = titleOf(t), host = displayHost(t.url);
        return (
          <button type="button" key={t.id} id={`recent-${t.id}`} role="option" tabIndex={-1} aria-selected={i === index} class="br-recent-row"
            onPointerDown={(e) => e.preventDefault()} onClick={() => onPick(t.id)}>
            <SiteTile url={t.url} title={t.title} size={20} />
            <span class="br-recent-title">{title}</span>
            {host && host.toLowerCase() !== title.toLowerCase() ? <span class="br-recent-host">{host}</span> : null}
          </button>
        );
      })}
    </div>
    {/* The list never takes focus (Control's key-up must keep arriving), so aria-activedescendant is not read out: this line is. */}
    <div class="br-recent-live" role="status" aria-live="polite">{current ? `${titleOf(current)}, ${index + 1} of ${rows.length}` : ""}</div>
    </>
  );
}
