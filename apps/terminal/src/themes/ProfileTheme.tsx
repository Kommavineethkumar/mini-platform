// A profile's own theme, in the profile's form: the list of every theme, and a look at the one that is picked.
import { ThemePreview } from "./ThemePreview";
import { colorsOf, galleryItems, isThemeId, picks, themeById } from "./registry";
import { isOwnId } from "./model";
import { LINES } from "./sample";
import "./preview.css";

export function ProfileTheme({ value, dark, onChange }: { value: string; dark: boolean; onChange: (id: string) => void }) {
  const items = galleryItems(dark, dark), own = items.filter((i) => i.own);
  const gone = isOwnId(value) && !themeById(value);
  const shown = value && !gone && isThemeId(value) ? value : picks()[dark ? "dark" : "light"];
  return (
    <div class="pfield">
      <label class="pfield"><span>Theme</span>
        <select class="inp" value={value} onChange={(e) => onChange(e.currentTarget.value)}>
          <option value="">Same as other terminals</option>
          {gone && <option value={value}>A deleted theme</option>}
          {!!own.length && <optgroup label="Yours">{own.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</optgroup>}
          <optgroup label="From Mini">{items.filter((i) => !i.own).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</optgroup>
        </select>
      </label>
      <ThemePreview colors={colorsOf(shown, dark)} lines={LINES.files.slice(0, 4)} />
      <span class="muted">New tabs of this profile open in it.</span>
    </div>
  );
}
