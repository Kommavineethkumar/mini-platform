# QR codes: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Makes a QR code from a link, some text, your Wi-Fi, a contact or a UPI payment. Save it as a picture, or keep it to show again. Its id is `dev.mini.qrcodes`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Draw a QR code](#draw-a-qr-code) | Makes a QR code and returns the text in it and its picture as SVG. | Reads |
| [List saved QR codes](#list-saved-qr-codes) | Lists the QR codes the person saved, newest first. | Reads |
| [Save a QR code](#save-a-qr-code) | Keeps a QR code under a name on this computer, so it can be shown again. | Changes |
| [Change a saved QR code](#change-a-saved-qr-code) | Changes a saved QR code, such as a new Wi-Fi password or another name, and keeps the rest as it was. | Changes |
| [Bring back a QR code](#bring-back-a-qr-code) | Brings back a QR code deleted within the last day, or puts one back as it was before its last change; then the change before that one can be taken back. | Changes |
| [Delete a saved QR code](#delete-a-saved-qr-code) | Deletes a saved QR code. | Deletes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `share.url` (Make a QR code) and `share.text` (Make a QR code).

## Draw a QR code

`qrcodes.make.v1`

Makes a QR code and returns the text in it and its picture as SVG. Use this when the person wants a QR code for a link, some text, Wi-Fi, a contact, a phone number, an email, a text message or a UPI payment. With the id or name of a saved code alone, it draws that one; a saved Wi-Fi code then answers with its password. Nothing is saved.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("qrcodes.make.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `kind` | "text", "wifi", "contact", "phone", "email", "sms", "upi" | What the code is for; a link or text when left out. |
| `text` | string | For text: the link or text itself. A link starts with https://. |
| `network` | string | For wifi: the network's name. |
| `password` | string | For wifi: its password, exactly as it is. |
| `security` | "wpa", "wep", "none" | For wifi: “wpa” for nearly every network (when left out), “none” for one without a password. |
| `person` | string | For contact: the person's name. |
| `company` | string | For contact: where they work. |
| `website` | string | For contact: their website. |
| `phone` | string | For contact, phone and sms: the number, best with its country code. |
| `email` | string | For contact and email: the address. |
| `subject` | string | For email: the subject. |
| `message` | string | For email and sms: the message to begin with. |
| `upi` | string | For upi: the UPI ID that gets the money, like asha@okbank. |
| `payee` | string | For upi: the name of who gets the money. |
| `amount` | string | For upi: rupees, like 250 or 99.50. The payer chooses when it is left out. |
| `note` | string | For upi: what the payment is for. |
| `id` | string | Draw this saved code instead. |
| `name` | string | Draw the saved code with this name instead. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string | Exactly what a phone reads from the code. |
| `svg` | string | The picture, as an SVG document. |
| `name` | string | The saved code's name. |
| `kind` | "text", "wifi", "contact", "phone", "email", "sms", "upi" | For a saved code: what it is for. |
| `fields` | object | For a saved code: what was filled in, by the names this action takes. |

## List saved QR codes

`qrcodes.list.v1`

Lists the QR codes the person saved, newest first. Use this when they ask which codes they have, or to find the id of one.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("qrcodes.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `query` | string | Words from the name or what it is for. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `summary` | string | Like “3 saved codes”. |
| `codes` | list of objects |  |
| `codes[].id` | string |  |
| `codes[].name` | string |  |
| `codes[].kind` | "text", "wifi", "contact", "phone", "email", "sms", "upi" |  |
| `codes[].detail` | string | Like “Wi-Fi · Home”. A Wi-Fi password is never in it. |

## Save a QR code

`qrcodes.save.v1`

Keeps a QR code under a name on this computer, so it can be shown again. Use this only when the person asks to save or keep it: a Wi-Fi password is kept with the code.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("qrcodes.save.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string | What to call it; a fitting name is chosen when left out. At most 80 characters. |
| `kind` | "text", "wifi", "contact", "phone", "email", "sms", "upi" | What the code is for; a link or text when left out. |
| `text` | string | For text: the link or text itself. A link starts with https://. |
| `network` | string | For wifi: the network's name. |
| `password` | string | For wifi: its password, exactly as it is. |
| `security` | "wpa", "wep", "none" | For wifi: “wpa” for nearly every network (when left out), “none” for one without a password. |
| `person` | string | For contact: the person's name. |
| `company` | string | For contact: where they work. |
| `website` | string | For contact: their website. |
| `phone` | string | For contact, phone and sms: the number, best with its country code. |
| `email` | string | For contact and email: the address. |
| `subject` | string | For email: the subject. |
| `message` | string | For email and sms: the message to begin with. |
| `upi` | string | For upi: the UPI ID that gets the money, like asha@okbank. |
| `payee` | string | For upi: the name of who gets the money. |
| `amount` | string | For upi: rupees, like 250 or 99.50. The payer chooses when it is left out. |
| `note` | string | For upi: what the payment is for. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `already` | boolean | It was there already, so nothing was added. undo is null then. |
| `code` | object |  |
| `code.id` | string |  |
| `code.name` | string |  |
| `code.kind` | "text", "wifi", "contact", "phone", "email", "sms", "upi" |  |
| `code.detail` | string | Like “Wi-Fi · Home”. A Wi-Fi password is never in it. |
| `undo` | object or null | How to take this change back: one of this app's own actions and its input, with what it does in words. |

## Change a saved QR code

`qrcodes.change.v1`

Changes a saved QR code, such as a new Wi-Fi password or another name, and keeps the rest as it was. For a day it can be put back. A picture already printed or sent still holds what it held before: say so.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("qrcodes.change.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The code's id, from the list of saved codes. |
| `name` | string | A new name; it keeps the one it has when left out. At most 80 characters. |
| `kind` | "text", "wifi", "contact", "phone", "email", "sms", "upi" | What the code is for, when that changes: then give everything that goes in it. |
| `text` | string | For text: the link or text itself. A link starts with https://. |
| `network` | string | For wifi: the network's name. |
| `password` | string | For wifi: its password, exactly as it is. |
| `security` | "wpa", "wep", "none" | For wifi: “wpa” for nearly every network (when left out), “none” for one without a password. |
| `person` | string | For contact: the person's name. |
| `company` | string | For contact: where they work. |
| `website` | string | For contact: their website. |
| `phone` | string | For contact, phone and sms: the number, best with its country code. |
| `email` | string | For contact and email: the address. |
| `subject` | string | For email: the subject. |
| `message` | string | For email and sms: the message to begin with. |
| `upi` | string | For upi: the UPI ID that gets the money, like asha@okbank. |
| `payee` | string | For upi: the name of who gets the money. |
| `amount` | string | For upi: rupees, like 250 or 99.50. The payer chooses when it is left out. |
| `note` | string | For upi: what the payment is for. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `code` | object |  |
| `code.id` | string |  |
| `code.name` | string |  |
| `code.kind` | "text", "wifi", "contact", "phone", "email", "sms", "upi" |  |
| `code.detail` | string | Like “Wi-Fi · Home”. A Wi-Fi password is never in it. |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in words. |

## Bring back a QR code

`qrcodes.restore.v1`

Brings back a QR code deleted within the last day, or puts one back as it was before its last change; then the change before that one can be taken back.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("qrcodes.restore.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | Its id, from the answer of the delete or the change. |
| `change` | string | Which change or delete to take back, from its undo; the last one when left out. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `code` | object |  |
| `code.id` | string |  |
| `code.name` | string |  |
| `code.kind` | "text", "wifi", "contact", "phone", "email", "sms", "upi" |  |
| `code.detail` | string | Like “Wi-Fi · Home”. A Wi-Fi password is never in it. |

## Delete a saved QR code

`qrcodes.delete.v1`

Deletes a saved QR code. It can be brought back for a day. A code already printed or sent keeps working.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("qrcodes.delete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The code's id, when you have it from another answer. |
| `name` | string | Its name, or enough of it to fit only one. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string |  |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in words. |
