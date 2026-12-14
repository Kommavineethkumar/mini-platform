// A day or a time in this computer's words, from one formatter kept per kind (round two hundred and eighty, moved here in round two
// hundred and eighty-three so the earned leash's dates use it too). Pure: no import, no effect; a formatter is made only when the
// first date of its kind is written.

/**
 * Round two hundred and eighty: a day or a time in this computer's words, as `toLocaleDateString([], o)` writes it, from one
 * formatter made the first time it is needed and kept. `toLocaleDateString` with options builds a new formatter on every call,
 * and the ledger writes several dates for each line on every draw and every key typed in its search (its chips, its end, its
 * Details), so 300 lines took over a tenth of a second a key. A value that is not a time is written as before ("Invalid Date").
 */
export function dateWords(o: Intl.DateTimeFormatOptions, time = false): (ms: number) => string {
  let f: Intl.DateTimeFormat | undefined;
  return (ms) => {
    if (!Number.isFinite(ms)) return time ? new Date(ms).toLocaleTimeString([], o) : new Date(ms).toLocaleDateString([], o);
    f ??= new Intl.DateTimeFormat(undefined, o);
    return f.format(ms);
  };
}
