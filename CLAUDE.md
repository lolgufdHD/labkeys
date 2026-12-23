# LabKeys

Subtitle in the interface: "HomeLab Management". Self-hosted web app for a small homelab: a public status page and, behind a login, people, their access, services and maintenance windows. One admin, about ten people.

## Rules
- Ask the maintainer before every push. A version tag publishes the image.
- No sample data in the app. LabKeys starts empty.
- README, code and commits in English. Keep details of real homelabs out of the repository; private notes belong in `CLAUDE.local.md` (ignored by git).

## Structure
Node.js without framework or build step. Dependencies: nodemailer, simplewebauthn (passkeys), qrcode-generator, Roboto Flex.
- `server.js`: routes, sending mail. `auth.js`: password, sessions, 2FA, passkeys. `store.js`: validation and storage (JSON files in `/data`, daily backup). `monitor.js`: polls `/metrics` of Uptime Kuma every minute and keeps the history.
- `public/shared.js`: mail text and date logic for browser and server. `public/app.js`: interface. `V` holds the sections, `FORMS`/`SUBMIT` the forms in the side sheet, `panel()` draws the sheet, `change()` saves with undo.
- Style: Material 3 Expressive. Colour roles are at the top of `public/app.css`, each as `light-dark(light, dark)`.
- Data model: `s` services (id, name, host, note, monitor), `p` people (id, name, group, mail, note, a), `p.a[serviceId]` access (use, admin, user, note), `w` maintenance (id, title, date, from, to, s = service ids, note, notified). Add new fields to `normalize()` too, otherwise they are dropped.
- The whole data set is saved with its `rev`. The server answers 409 if `rev` is outdated.

## Languages
- Interface texts are written in place as `_('Deutsch', 'English')`; switching the language reloads the page.
- The server only speaks English. German for its messages is in `public/errors.de.js`; a test checks that none is missing.

## Must stay this way
- Without login the API only returns `publicStatus()`: no people, addresses, access, hosts or number of affected people.
- When measurements stop, LabKeys shows "unknown" after three minutes, never "up".
- Secrets (Kuma key, 2FA secret) never go back to the browser once saved. Changes to the login need a recently confirmed password (`requireFresh`).
- Uptime Kuma is set up in the interface, not with environment variables.
- Always escape input with `e()`. Check light, dark and phone width.
