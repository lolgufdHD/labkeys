# LabKeys

HomeLab Management: a public status page and, behind a login, people, their access, services and maintenance windows. The interface is available in English and German. Made for a single admin and a small homelab.

## Run

1. Create a stack from [docker-compose.yml](docker-compose.yml) and set the variables from [.env.example](.env.example). Only `ADMIN_PASSWORD` is required.
2. The stack joins the Docker network of your cloudflared container (`CLOUDFLARED_NETWORK`, default `cloudflared`). Point the tunnel's public hostname at `http://labkeys:8080`. Without a tunnel, remove the two `tunnel` parts from the file and set `BIND_IP=0.0.0.0`.

Then log in, connect Uptime Kuma under "Settings", and add your services and people. LabKeys starts empty.

## Status

LabKeys reads `/metrics` of Uptime Kuma every minute, so the address must be reachable from the container. Create an API key in Uptime Kuma and enter both under "Settings"; the connection is tested before it is saved. If metrics can be switched on or off in your Kuma version, switch them on. Pick the matching monitor for each service in LabKeys.

After three minutes without an answer, monitored services show "unknown" instead of "up". History starts when LabKeys starts; it is not imported from Kuma. Outages during a planned maintenance do not count.

Visitors see service names, states, history and maintenance windows including their note. People, access, hosts and the number of affected people are only sent after login.

## Language

LabKeys follows the browser language and shows English for anything but German. The button at the top switches, and the choice is kept in that browser. Maintenance mails use the language the admin is using when sending; the text is shown before sending.

## Login

The admin logs in with `ADMIN_PASSWORD`. Under "Settings" you can add:

- **Two-factor authentication** with any authenticator app. You get ten single-use recovery codes.
- **Passkeys**, which replace password and code. They need HTTPS and are tied to the domain name you add them on; if the domain changes, add them again.

These changes ask for the password again if the last login is more than ten minutes old. Locked out? Set `RESET_2FA=true`, restart once, log in with the password, and remove the variable.

## Data

Everything is in the `/data` volume: `data.json` (services, people, maintenance), `status.json` (history), `settings.json` (Uptime Kuma address and API key) and `auth.json` (sessions, 2FA secret, passkeys). Treat the volume as secret. Before the first change of a day, `data.json` is copied to `backups/`; the last 14 copies are kept. To restore one, stop the container and copy it over `data.json`. These copies are in the same volume, so back up the volume too.

Changing `ADMIN_PASSWORD` logs out all sessions. 2FA and passkeys stay.

## Develop

Needs Node.js 24 or newer.

```sh
npm ci
npm test
ADMIN_PASSWORD=choose-a-long-one npm start
```

Pushing a tag such as `v0.3.0` makes GitHub Actions run the tests and publish `ghcr.io/lolgufdhd/labkeys` for amd64 and arm64.

## License

[MIT](LICENSE)
