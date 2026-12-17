# free.eviephillips.com: free resources (lead magnets)

Cloudflare Pages project `rested-free`, root directory `free`, no build command, output `/`.
DNS: GoDaddy CNAME `free` → `rested-free.pages.dev`.

| Page | What it is | Community |
|---|---|---|
| `/joy/` | Stack Your Joy: free mini lesson. Steps 1–2 open, email unlocks prayer + prompt. | the rested (not Builders' Circle) |
| `/` | For now sends visitors to `/joy/`. Later becomes the hub of free resources. | — |

- Saves across devices through `rested-lesson-saves` → `/api/rested-lead` (KV keys `lead:`), separate from member lesson saves.
- Emails (your plan + pick-up link) are sent by GoHighLevel. The webhook URL goes in `GHL_LEAD_WEBHOOK` in `lesson-saves/functions/api/rested-lead.js`. Tag: `rested | lead | stack your joy`. Events: `signup`, `resume` (both carry `resume_url`).
- Links: add `?src=email` / `?src=manychat`; the Share button uses `?src=share`. The Join button passes it on as utm_source.
- Never push without Evie's yes.

## Arrival paths (Dec 16)

| Link | Who | What she sees |
|---|---|---|
| `/joy/` (no params), `?src=share` | Anyone, shared links | Full sign-up card first: first name + email + mobile required, email consent, optional text consent. API `start`, GHL event `signup`. |
| `/joy/?src=manychat&mc={{user_id}}` | ManyChat "joy" DM (name + email already sent to GHL) | Lesson unlocks right away. Phone-only pop-up (optional text consent). API `arrive` keyed `lead:mc:<id>`. |
| `/joy/?src=email&cid={{contact.id}}` | GHL "Here's your Stack Your Joy lesson" email | Same as ManyChat, keyed `lead:cid:<id>`. |

- `mc` / `cid` are removed from the address bar on load, so a copied link never carries them. Never put name, email or phone in a URL.
- Pop-up: not on arrival. First shown once step 2 is done (she adds a habit stack or scrolls to step 3); if she taps Maybe later, it shows once more when she reaches step 5, then never again on that device (`rested-joy-phone-ask`). Submit sends API `phone` → GHL event `phone_added`.
- Cross-device: a `cid` link always opens her saved work (only she has her email). A `mc` link on a second device gets GHL event `resume` with `resume_url` (max 3/hour), and the page tells her to check her email.
- A ManyChat link and an email link are two separate saves for the same person unless the email link also carries `mc`.

## What the GHL workflow needs

1. Contact custom field `manychat_id`.
2. Inbound webhook matches the contact by `mc` → `manychat_id` (ManyChat arrivals, `phone_added`, `resume`), by `cid` → contact id, or by `email` (`signup`). Never create a duplicate when one matches.
3. `phone_added`: add `phone` and `sms_consent` (+ `sms_consent_text`, `consent_at`) to that same contact.
4. `resume`: email `resume_url` ("Pick up where you left off").
5. "Here's your Stack Your Joy lesson" email, starting "Hi {{contact.first_name}}," with a button to `https://free.eviephillips.com/joy/?src=email&cid={{contact.id}}`.
6. Texts only to contacts with `sms_consent` = true.
7. Every event carries `tag` = `rested | lead | stack your joy`, `community` = the rested, `lead_magnet` = Stack Your Joy, `source`, `mc`, `cid`.

## Change (Dec 17): no phone pop-up
- The phone-only pop-up is gone. ManyChat/email arrivals are never asked for a phone number.
- In its place, a "Don't stack it alone" pop-up invites everyone to join the rested (join.eviephillips.com, utm_medium=joy-popup). It appears right after she adds her habit stack (or scrolls to step 3); copying the prompt or saving the receipt also triggers it if she skipped; at most once per visit and twice per device (`rested-joy-join-ask`).
- Mobile number on the full sign-up card is now optional (text consent still needs a number). The API `phone` action / `phone_added` event stays in the code but nothing calls it now.
