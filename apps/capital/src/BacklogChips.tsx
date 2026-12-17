// Chip filters for the Backlog: rounded toggles with a count; pressing the lit chip turns it off.
import "./BacklogFind.css";

export function ChipGroup({ label, values, counts, selected, onSelect }: { label: string; values: readonly string[]; counts: Record<string, number>; selected: string; onSelect: (value: string) => void }) {
  const visible = values.filter(value => counts[value] > 0 || value === selected);
  if (visible.length === 0) return null;
  return <fieldset class="backlog-chips" aria-label={label}>
    {visible.map(value => <button key={value} type="button" class="backlog-chip" aria-pressed={selected === value} onClick={() => onSelect(selected === value ? "All" : value)}>
      {value}<span class="backlog-chip-count">{counts[value] ?? 0}</span>
    </button>)}
  </fieldset>;
}
