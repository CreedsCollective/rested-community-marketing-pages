# the rested · lesson saves

Cross-device saving for the interactive lessons in Kajabi (The Rested Woman 101, Contract with God,
Victory Challenge, Builders' Toolkit 101). Its own Cloudflare Pages project, separate from the websites.

| | |
|---|---|
| Cloudflare Pages project | `rested-lesson-saves` (root directory `lesson-saves`, output `public`) |
| Address | https://rested-lesson-saves.pages.dev |
| Storage | Workers KV namespace `rested-saves`, bound as `RESTED_SAVES` |
| Script members load | https://rested-lesson-saves.pages.dev/rested-sync.js |
| Where it's installed | Kajabi → Settings → Site details → Header Page Scripts |

- `public/rested-sync.js` adds the "Save across devices" card at the top of every lesson page
  (email + 4-digit PIN) and copies every lesson save to the member's record: keys starting `rested-` or `prd-victory` (Victory Challenge), plus `wcw` (Builders' pre-work).
- `functions/api/rested-save.js` stores it. PINs are hashed; 10 wrong PINs an hour locks that email for the hour.
- Save codes inside lessons still work as a backup.
- Never push without Evie's yes.
