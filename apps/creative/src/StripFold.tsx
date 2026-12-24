// The way to put a strip above the board away: folded to its first line, by the same button at the same end, and opened again there.
import { IconButton } from "@mini/kit";

export function StripFold({ what, folded, onFold }: { /** "the days", "the tables". */ what: string; folded: boolean; onFold: (folded: boolean) => void }) {
  return <IconButton icon={folded ? "down" : "up"} label={`${folded ? "Show" : "Fold"} ${what}`} expanded={!folded} onClick={() => onFold(!folded)} />;
}
