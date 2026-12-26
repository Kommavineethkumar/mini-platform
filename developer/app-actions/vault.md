# Vault: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Keep logins, API keys and private notes locked on this computer, make strong passwords, and get your 2FA codes. Its id is `dev.mini.vault`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Save a login](#save-a-login) | Saves one login for a website: a new login when the vault has none for that site and sign-in name, or a new password for the one it has when the password differs. | Changes |

## Save a login

`vault.login.save.v1`

Saves one login for a website: a new login when the vault has none for that site and sign-in name, or a new password for the one it has when the password differs. Mini asks the person before anything is written, and the answer never holds the password. Used by the Browser's Save login offer; agents may not save logins.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("vault.login.save.v1", { site: "…", password: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `site` (needed) | string | The website the login is for, such as example.com. |
| `username` | string | The sign-in name, such as an email address. May be empty. |
| `password` (needed) | string | The password to keep. It is never logged or sent back. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `status` | string | created, updated or unchanged. |
| `id` | string |  |
| `name` | string |  |
| `site` | string |  |
| `username` | string |  |
