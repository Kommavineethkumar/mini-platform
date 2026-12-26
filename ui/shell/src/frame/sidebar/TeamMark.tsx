// An organisation's mark beside its name: its logo, or the organisation icon in its colour, or the plain icon. Decoration
// only: the name is always written next to it. No import of the store, so the theme frames can draw it too.
import { useEffect, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { OrgNode } from "@mini/types";
import { logoSrc, lookOf } from "../../state/teamLook";

export function TeamMark({ org, size = 14 }: { org: Pick<OrgNode, "name" | "color" | "logoSvg">; size?: number }) {
  const { color, logoSvg } = lookOf(org);
  // A logo that cannot be drawn gives way to the icon instead of a broken picture.
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [logoSvg]);
  if (logoSvg && !broken) return <img class="team-mark" alt="" aria-hidden="true" width={size} height={size} src={logoSrc(logoSvg)} onError={() => setBroken(true)} />;
  return color ? <span class="team-mark" aria-hidden="true" style={{ width: size, height: size, background: color }} /> : <Icon name="org" size={size - 1} />;
}
