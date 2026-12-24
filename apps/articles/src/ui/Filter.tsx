// A search field that appears only once a list is long enough to need one.
import { Field, IconButton } from "@mini/kit";
export const LONG = 8;
/** A "Clear search" button goes with the words it clears: the keyboard goes back to the field first. */
export const focusFilter = () => document.querySelector<HTMLElement>(".filter input")?.focus();
export function Filter({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only catches Escape on its way out of the field inside
    <div class="filter" onKeyDown={(e) => { if (e.key === "Escape" && value) { e.preventDefault(); e.stopPropagation(); onChange(""); } }}>
      <Field value={value} onInput={onChange} placeholder={label} ariaLabel={label} icon="search" type="search"
        trailing={value ? <IconButton icon="x" label="Clear search" size={13} onClick={() => { focusFilter(); onChange(""); }} /> : undefined} />
    </div>
  );
}
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}+/gu, "").toLocaleLowerCase();
export const has = (query: string, ...text: (string | undefined)[]): boolean => {
  const hay = fold(text.filter(Boolean).join(" "));
  return fold(query).split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
};
