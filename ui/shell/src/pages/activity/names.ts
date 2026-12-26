// "Notes, Board and 2 more": a few names in a sentence (pure).

/** At most `max` names; the rest are counted. */
export function listNames(names: readonly string[], max = 3): string {
  const told = names.length > max ? [...names.slice(0, max - 1), `${names.length - max + 1} more`] : names;
  return told.length < 2 ? told[0] ?? "" : `${told.slice(0, -1).join(", ")} and ${told[told.length - 1]}`;
}
