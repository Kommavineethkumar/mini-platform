// "Team shelf" on the home page: the first things a workspace or project is working from, one line each. Which ones is `shelfShown`
// (state/homeTeam.ts); the shelf itself is state/teamShelf.ts, and changing it is the sheet's.
import { AppIcon, Button } from "@mini/kit";
import { api } from "../api/client";
import { openShelf, type ShelfRow } from "../state/teamShelf";
import { focusFrontView } from "./focusReturn";
import { HomeSection } from "./HomeSection";

export function HomeShelf({ rows, more }: { rows: readonly ShelfRow[]; more: boolean }) {
  if (!rows.length) return null;
  return (
    <HomeSection title="Team shelf" name="shelf" more={more && <Button size="sm" kind="ghost" onClick={() => openShelf()}>See the shelf</Button>}>
      <ul class="home-list">
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" class="home-row" onClick={() => { if (r.open()) focusFrontView(); }}>
              <span class="home-row-icon"><AppIcon src={api.iconUrl(r.appId)} size={18} fallback="box" /></span>
              <span class="home-row-text">
                <span class="home-row-title">{r.title}</span>
                <span class="home-row-sub">{r.note ?? `${r.app}, kept by ${r.by}`}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </HomeSection>
  );
}
