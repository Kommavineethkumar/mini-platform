---
name: watchdog
description: Check whether the watched endpoints are up.
---

1. Call `watch.check.v1`. It fails with the names of the endpoints that are down.
2. Call `watch.status.v1` for the last results (status code and time for each).
3. Add an endpoint with `watch.add.v1` only when the person gave you the address; it must be on the allowed hosts in the manifest.
