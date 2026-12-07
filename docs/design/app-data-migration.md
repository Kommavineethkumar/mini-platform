# App data during update probation

Each probation belongs to one app ID and install scope. For a workspace install the host captures that workspace’s `app:<id>:<workspace>` KV rows. User, project and org installs can run across workspaces, so their snapshot covers every `app:<id>:` namespace. Every snapshot includes the app’s shared person-wide KV namespace (`app:<id>:~person`) and the single `core:app-settings` entry keyed by the app ID. Settings and person-wide data are shared across installs, and workspace data is shared by installs serving the same workspace. Rollback discards intervening writes to this shared data too.

Immediately before activating a packaged update, the host takes a consistent snapshot in the transaction that switches the install record and grants. The snapshot is stored under the probation key in the host KV namespace `core:update-data`. A 16 MiB serialized snapshot limit bounds storage per probation. A capture or persistence failure refuses the update and keeps the previous install active.

Rollback replaces the captured data range, including deleting keys created during probation, and restores the previous install and grants. A successful start, expiry at the 24-hour sweep, or uninstall deletes the snapshot. Probations created by older hosts retain their original rollback behavior.

Apps must also keep stored data forward-compatible for one version. N+1 adds keys and fields while preserving the names and types N reads. N ignores unknown keys and fields. Release tests check representative N+1 writes against N’s read requirements and exercise N’s reader.
