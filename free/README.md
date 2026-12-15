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
