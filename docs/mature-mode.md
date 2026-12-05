# Optional mature-fantasy mode

The account-level switch is controlled by the server admin in **Admin → Accounts → Mature mode**.
All accounts default to off.

## What this implements
- SQLite `users.adult_mode_enabled` flag, added safely to existing databases at startup.
- `PUT /admin/users/:uid/adult-mode`, protected by the existing `requireAdmin` check.
- `/me` returns the authenticated account's flag.
- The web app applies `html[data-adult-mode="on"]` only when the authenticated `/me` response enables it.
- A dark plum / rose / violet visual skin, including a dice-area accent.

## Install / update
Replace the matching files in your checkout with the files from this package, preserving your existing data directory and `.env`. The database column is added automatically when the server starts; no manual SQL is needed.

## Content boundary
This is a mature visual theme and account-level feature gate. It does not bundle explicit sexual imagery or generate explicit sexual content. Any future mature media must be hosted separately and protected by server-side authorization; a browser CSS flag is not an access-control boundary.
