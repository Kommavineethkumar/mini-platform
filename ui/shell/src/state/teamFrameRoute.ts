import { TEAM_FRAME_APP, TEAM_FRAME_VIEW } from "./teamFrameLink";

/** The Canvas team-frame reader is not an ordinary launchable or restorable app view. */
export const isTeamFrameReader = (appId: string, viewId: string | undefined): boolean =>
  appId === TEAM_FRAME_APP && viewId === TEAM_FRAME_VIEW;
