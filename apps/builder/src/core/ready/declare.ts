// The declaration of an app's tables as text: compose.ts writes it, core/fieldsEdit.ts writes it again after a change by hand. Pure.

const part = (o: object) => Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(", ");

/** A line for each table's words and one for its fields, so a change to one of them is a change of one line. */
export function tablesText(tables: object): string {
  const all = Object.entries(tables).map(([name, { fields, ...said }]) => `  ${JSON.stringify(name)}: { ${part(said)},\n    "fields": { ${part(fields)} } }`);
  // Nothing in it can close the element it stands in.
  return `{\n${all.join(",\n")}\n}`.replace(/</g, "\\u003c");
}

/** Goes into the script of an app with a web address in it, and only there: Mini says of an app with `mini.open` that it opens websites. */
export const WEBSITE = `/** A web address as a button: Mini shows the address and opens it in the browser. */
function website(url) {
  if (!url) return "";
  const said = make("span", "sub");
  return make("span", "", button(url.replace(/^https?:\\/\\/(www\\.)?/, ""), "quiet link", async () => { said.textContent = await mini.open(/^https?:/.test(url) ? url : "https://" + url); }), said);
}`;
