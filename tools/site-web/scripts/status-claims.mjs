// The homepage's release status, checked against what the installers really are.
//   - the hero says plainly that the release is a beta and that the installers are not signed, next to the Download button
//   - the macOS and Windows cards each say what the person will see on first open
//   - nothing on the page calls the installers signed or notarized without a "not" in front

const text = (fragment) => fragment.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** Returns the problems with the homepage's status copy. */
export function checkStatusClaims(html) {
  const problems = [];
  const hero = /<section class="hero"[\s\S]*?<\/section>/.exec(html);
  const fine = hero && /<p class="fine">([\s\S]*?)<\/p>/.exec(hero[0]);
  if (!fine) {
    problems.push("the hero has no status line under the Download button");
  } else {
    const line = text(fine[1]);
    if (!/\bbeta\b/i.test(line)) problems.push("the hero status line does not say the release is a beta");
    if (!/not notarized or code-signed/i.test(line)) problems.push("the hero status line does not say the installers are not notarized or code-signed");
    if (!/macOS/.test(line) || !/Windows/.test(line)) problems.push("the hero status line does not name macOS and Windows as the systems that may warn");
  }
  const card = (name) => new RegExp(`<h3>${name}</h3>([\\s\\S]*?)</article>`).exec(html);
  const mac = card("macOS");
  const windows = card("Windows");
  if (!mac || !/unidentified developer/i.test(text(mac[1]))) problems.push("the macOS card does not say macOS may report an unidentified developer");
  if (!windows || !/unsigned/i.test(text(windows[1])) || !/SmartScreen/.test(text(windows[1]))) problems.push("the Windows card does not say the installer is unsigned and may trigger SmartScreen");
  const body = text(html);
  for (const m of body.matchAll(/(.{0,12})\b(notarized|code-signed)\b/gi)) {
    // "not notarized or code-signed": a "not" earlier in the same clause covers the match; a bare "or" does not.
    if (!/\bnot\b[^.;:]*$/i.test(body.slice(Math.max(0, m.index - 40), m.index + m[1].length))) problems.push(`the page says "${m[0].trim()}" without saying the installers are not`);
  }
  return problems;
}
