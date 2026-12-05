# Adult visual theme collection

The adult visual theme collection is opt-in per account. An administrator controls
`users.adult_mode_enabled` from Admin → Accounts. Existing accounts migrate to
`0` (disabled). The authenticated `/me` response exposes the flag for the current
account; the admin-only `PUT /admin/users/:uid/adult-mode` endpoint changes it.

Enabled accounts see five additional choices in Change the look → Page → Theme:

- Succubus After Dark
- Ecchi Dungeon Club
- Yandere Love Letter
- Monster Girl Café
- BONK! Tavern

The choices are intentionally over-the-top anime-comedy visual skins implemented
with local CSS. They do not bundle sexual artwork or create explicit campaign text.
The saved theme selection remains browser-local, like the other Look preferences.

The account flag is a feature-visibility control, not age verification. Any future
adult media endpoints must enforce authorization server-side and must not rely on
the theme picker or CSS.
