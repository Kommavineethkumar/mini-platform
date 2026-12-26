// What the host asks the Browser for other apps' website data and website APIs (`web.data`, `web.api`; crates/mini-host/src/webdata.rs and
// webapi.rs), on its own: a third, small worker. A call loads its whole file before it runs, and worker.ts is far larger than one read needs.
// worker.ts has it too, for a build without this file. Import nothing here that a read does not need.
import { apiHostCall } from "./siteApi/worker";
import { hostCall } from "./siteData/worker";

export default { ...hostCall, ...apiHostCall };
