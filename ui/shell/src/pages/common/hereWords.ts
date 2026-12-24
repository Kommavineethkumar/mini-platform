// The capability sentences are shared (sdk/types/capabilities.ts) and written for a Mac: "Keep its own data on this Mac". On
// another computer the Library says "this computer". A folder an app names by its manifest variable reads as words too.
const onMac = (): boolean => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");

/** A shared sentence in this computer's words: "this Mac" off a Mac is "this computer", and "${workspace}" is never shown raw. */
export function hereWords(text: string, mac: boolean = onMac()): string {
  const said = text.replace(/\$\{workspace\}/g, "this workspace’s folder").replace(/\$\{home\}/g, "your home folder");
  return mac ? said : said.replace(/\bthis Mac\b/g, "this computer").replace(/\bThis Mac\b/g, "This computer");
}

/** An example of a full path to a file in Downloads, in the shape this computer uses. */
export function examplePath(file: string, platform: string = typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent || ""): string {
  if (/Mac|iPhone|iPad/.test(platform)) return `/Users/you/Downloads/${file}`;
  if (/Win/.test(platform)) return `C:\\Users\\you\\Downloads\\${file}`;
  return `/home/you/Downloads/${file}`;
}
