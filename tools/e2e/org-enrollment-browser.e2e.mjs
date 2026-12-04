// CUT-E AC-1. From the repo root with target/debug/mini, built ui/shell/dist and Chrome:
// MINI_SHOTS=/tmp/enrollment node tools/e2e/org-enrollment-browser.e2e.mjs
// External: supply MINI_SETUP_CODE in the environment for a fresh selected server, then run
// MINI_SHOTS=/tmp/enrollment node tools/e2e/org-enrollment-browser.e2e.mjs https://portal.example.org
// This creates the server's first operator, org, workspace and invited member. On an external
// server supply MINI_OPERATOR_PASSWORD to retain operator access. The report identifies its email.
// In D4 CI, d4_invite.py supplies MINI_E2E_PORTAL_URL, the CA and the leaf pin.
// Local rehearsal is not D4. Enrollment happens on the invite page, followed by shell sign-in.
import { runEnrollment } from "./enrollment-lib.mjs";

await runEnrollment({ shellWalk: true });
