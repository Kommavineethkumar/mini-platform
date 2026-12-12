// A team frame link is a view-only locator, not proof of identity or permission. Its decoder does not
// open a view, fetch a URL or resolve an account. Keep this spelling separate from Canvas's local links.

export const TEAM_FRAME_APP = "dev.mini.canvas";
export const TEAM_FRAME_VIEW = "team-frame";
const PREFIX = `mini://open?app=${TEAM_FRAME_APP}&view=${TEAM_FRAME_VIEW}&share=`;
const VERSION = "v1.";
const HEX = "[0-9a-f]";
const PAYLOAD = new RegExp(`^(${HEX}{64})\\.(org_${HEX}{32})\\.(ws_${HEX}{32})\\.(prj_${HEX}{32})\\.([a-z0-9]{1,16}:[0-9]{1,9})$`);

// All characters are ASCII. The five field widths are fixed except for the frame.
export const TEAM_FRAME_LINK_MAX_LENGTH = PREFIX.length + VERSION.length + 64 + 36 + 35 + 36 + 26 + 4;

export interface TeamFrameLocation {
  /**
   * Lowercase SHA-256 hex from trusted Shell code: UTF-8 domain tag "mini.team-frame.portal-base.v1",
   * a NUL separator, then the exact enrolled base already normalized when the account is connected.
   * Bind the full scheme, host, port and configured base path; do not equate aliases. The identity
   * producer must validate the enrolled base (no userinfo, query or fragment). This format has no
   * URL and never discovers or connects to another address. The digest is not secret.
   */
  portalFingerprint: string;
  orgId: string;
  workspaceId: string;
  projectId: string;
  frameId: string;
}

function readPayload(payload: string): TeamFrameLocation | null {
  const m = PAYLOAD.exec(payload);
  if (!m) return null;
  const [, portalFingerprint, orgId, workspaceId, projectId, frameId] = m;
  if (!portalFingerprint || !orgId || !workspaceId || !projectId || !frameId) return null;
  return { portalFingerprint, orgId, workspaceId, projectId, frameId };
}

export function encodeTeamFrameLink(target: TeamFrameLocation): string | null {
  const { portalFingerprint, orgId, workspaceId, projectId, frameId } = target;
  // Bound the encoder too, before joining the fields. The decoder does not need the caller's trust.
  if (typeof portalFingerprint !== "string" || portalFingerprint.length !== 64 ||
      typeof orgId !== "string" || orgId.length !== 36 ||
      typeof workspaceId !== "string" || workspaceId.length !== 35 ||
      typeof projectId !== "string" || projectId.length !== 36 ||
      typeof frameId !== "string" || frameId.length > 26) return null;
  const payload = `${portalFingerprint}.${orgId}.${workspaceId}.${projectId}.${frameId}`;
  if (!PAYLOAD.test(payload)) return null;
  return `${PREFIX}${VERSION}${payload}`;
}

export function decodeTeamFrameLink(input: unknown): TeamFrameLocation | null {
  if (typeof input !== "string" || input.length > TEAM_FRAME_LINK_MAX_LENGTH || !input.startsWith(PREFIX + VERSION)) return null;
  return readPayload(input.slice(PREFIX.length + VERSION.length));
}
