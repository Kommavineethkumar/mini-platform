// Chip filters for the Backlog: rounded toggles with a count; pressing the lit chip turns it off.
import "./BacklogFind.css";

export function ChipGroup({ label, name, values, show = value => value, counts, selected, onSelect }: { label: string; /** Shown over the chips where their words alone do not say what they sort by. */ name?: string; values: readonly string[]; /** A value as it reads on its chip. */ show?: (value: string) => string; counts: Record<string, number>; selected: string; onSelect: (value: string) => void }) {
  const visible = values.filter(value => counts[value] > 0 || value === selected);
  if (visible.length === 0) return null;
  return <fieldset class="backlog-chips" aria-label={label}>
    {name && <span class="backlog-chips-name" aria-hidden="true">{name}</span>}
    {visible.map(value => <button key={value} type="button" class="backlog-chip" aria-pressed={selected === value} onClick={() => onSelect(selected === value ? "All" : value)}>
      {show(value)}<span class="backlog-chip-count">{counts[value] ?? 0}</span>
    </button>)}
  </fieldset>;
}
