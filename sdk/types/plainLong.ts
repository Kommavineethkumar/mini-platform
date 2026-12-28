// The long text of a record (docs/design/builder-app-long-text.md) in plain words, for the places that show it without its headings, lists
// and links: the launcher, a record's name, a line of a list, a .csv. What counts as a mark is what the app's page draws as one
// (apps/builder/src/core/app/longText.ts); anything else stays as it was typed. A line stays a line, so two texts can be held together
// line by line. Serialised into made apps with `toString()`: nothing outside its own body.

/** `file`: the text is kept or looked in, so a link keeps its address beside its words. */
export function plainLong(given: string, file = false): string {
  const at = (s: string): string => {
    try {
      const u = new URL(/^https?:/i.test(s) ? s : `https://${s}`);
      return u.username || u.password || u.href.length > 2000 ? "" : u.href;
    } catch {
      return "";
    }
  };
  return given.split(/\r\n?|\n/).map((line) => {
    const head = /^ {0,3}#{1,3}[ \t]+(\S.*)$/.exec(line);
    return (head?.[1] ? head[1].replace(/[ \t]+#+[ \t]*$/, "") : line.replace(/^([ \t]*)[-*\u2013](?=[ \t]+\S)/, "$1\u2022"))
      .replace(/\[([^[\]\n]{1,300})\]\(((?:https?:\/\/|www\.|[a-z\d-]+(?:\.[a-z\d-]+)*\.[a-z]{2,}(?=[/?#)]))(?:[^\s()]|\([^\s()]*\))*)\)/gi, (all, words: string, to: string) => {
        const url = at(to), says = /^\s*(?:https?:|www\.|[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:[/\s]|$))/i.test(words) && at(words.trim());
        // Words that are an address themselves say where it goes, or would mislead.
        return !url ? all : says === url ? words : says !== false ? url : file ? `${words} (${/^(?:https?:|www\.)/i.test(to) ? to : url})` : words;
      });
  }).join("\n");
}

/**
 * A long text that comes back from a file with plain words, with what was typed wherever its lines are still the same: an import that changes
 * one line of a note leaves the headings and links of the others. A file that has the marks itself says exactly what it says.
 */
export function typedAgain(given: string, was: string, plain: (s: string, file?: boolean) => string): string {
  const bare = (s: string) => plain(s, true).trimEnd(), typed = new Map<string, string[]>(), lines = given.split(/\r\n?|\n/), had = new Set(lines.map((l) => l.trimEnd()));
  for (const line of was.split("\n")) {
    const words = bare(line);
    if (words !== line.trimEnd() && had.has(line.trimEnd())) return given;
    const all = typed.get(words);
    if (all) all.push(line);
    else typed.set(words, [line]);
  }
  return lines.map((l) => typed.get(l.trimEnd())?.shift() ?? l).join("\n");
}
