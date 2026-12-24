// Paths and package sources as Settings shows them: an example in the shape this computer uses, and a home folder shortened to "~". Pure.

/** An example path for a package file. An unknown platform (a browser) gets the short form. */
export function packagePathExample(platform: string | undefined): string {
  if (platform === "macos") return "/Users/you/builds/notes-1.0.0.minipkg";
  if (platform === "windows") return "C:\\Users\\you\\builds\\notes-1.0.0.minipkg";
  return "~/builds/notes-1.0.0.minipkg";
}

/** "/Users/mia/.mini/mcp.json" reads "~/.mini/mcp.json". Only the usual home folders are known here; any other path is left whole. */
export const tildePath = (path: string): string => path.replace(/^(?:\/Users\/[^/]+|\/home\/[^/]+|\/root|[A-Za-z]:\\Users\\[^\\]+)(?=[\\/]|$)/, "~");

/** Where an installed app came from, in a table cell; the Library's `sourceText` is the whole phrase. */
export const sourceShort = (source: string): string =>
  source === "local" ? "Built in" : source === "file" ? "Package file" : source.startsWith("portal:") ? "Organisation" : source || "Unknown";
