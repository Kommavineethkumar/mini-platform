// Local runs are pre-D4 rehearsals. d4_invite.py supplies the closed Docker Portal and TLS configuration.
// MINI_SHOTS=/tmp/invite node tools/e2e/invite-page.e2e.mjs
import { runEnrollment } from "./enrollment-lib.mjs";

await runEnrollment({ shellWalk: false });
