# One-time VDI setup

Do this once, as root, on the VDI. After that, GitHub Actions handles the deploys (`.github/workflows/ci.yml`).

**The deploy runs only on a push to `master`.** Branches and pull requests only run the tests and the build; they never publish.

Layout: binaries in `/opt/despensa/production/{releases,current}`, data in `/var/lib/despensa/production`, configuration in `/etc/despensa/production.env`. The app listens on `127.0.0.1:8002`.

## 1. Users and directories

```bash
useradd --system --home /var/lib/despensa --shell /usr/sbin/nologin despensa
useradd --create-home --shell /bin/bash deploy

install -d -o deploy -g deploy /opt/despensa/production /opt/despensa/production/releases # the deploy creates the current link inside production
install -d -o despensa -g despensa -m 750 /var/lib/despensa/production
install -d /etc/despensa
```

## 2. Configuration

`/etc/despensa/production.env`:

```
DESPENSA_ADDR=127.0.0.1:8002
DESPENSA_DB_PATH=/var/lib/despensa/production/despensa.db
DESPENSA_BACKUP_DIR=/var/lib/despensa/production/backups
```

**Registration.** The site is public, so registration is closed by default: only the **first account** is created without a code; after that nobody can sign up. To invite another person, generate a code on the server and pass it to them however you prefer.

**One time only**, install the script somewhere only root can change (the copy that comes with each deploy belongs to the deploy user; running it with `sudo` would give root to whoever had the CI deploy key):

```bash
sudo install -m 755 -o root -g root /opt/despensa/production/current/invite.sh /usr/local/sbin/despensa-invite
```

Then, for each invite:

```bash
sudo despensa-invite       # valid for 24h
sudo despensa-invite 2h    # or another duration: 30m, 2h, 3d... (from 5m to 7d)
```

The script only reads the service configuration and runs the program of the running version as the `despensa` user, so the installed copy stays valid across future deploys; reinstall it only if `scripts/invite.sh` itself changes. Never run the copy inside `/opt/despensa/production/` with `sudo`.

It prints a single line, for example `Código: K3J9-XQ2M-7PRT (vale até 15/11/2026 às 14:30, uso único)`. The code works for **one** sign-up and expires at the time shown; while there is a valid code, the sign-in screen shows the "Código de convite" (Invite code) field (uppercase, lowercase, spaces and dashes do not matter). There is no need to restart the service, and the code is not stored anywhere (the database keeps only a hash). Codes used or expired for more than 7 days are deleted automatically. The installed copy always uses the binary of the running version.

`DESPENSA_INVITE_CODE` is no longer needed. It still works as an alternative (a fixed code of at least 8 characters, valid for any number of sign-ups while it is in the file, and requiring a service restart when added or removed); if you use it, **remove the line** and restart when everyone has an account.

`DESPENSA_COOKIE_SECURE` stays at the default (`true`), so access must be over HTTPS (step 4).

The file holds secrets (the invite code, if you use that variant). Make it readable by root only; systemd reads it as root before starting the app as the `despensa` user, so the app still receives the variables:

```bash
chown root:root /etc/despensa/production.env
chmod 600 /etc/despensa/production.env
```

## 3. systemd

```bash
install -m 644 deploy/despensa@.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable despensa@production   # only starts after the first deploy
```

Minimum permission for the deploy user to restart only this service, in `/etc/sudoers.d/despensa-deploy` (validate with `visudo -c`):

```
deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart despensa@production
```

The unit is already hardened: the app only writes to `/var/lib/despensa/production`, has no root capabilities, only opens IPv4/IPv6 and local network sockets, and can only make the common system calls of services. None of this gets in the way of what it does: serving HTTP and reading and writing SQLite. It calls no external service.

If the service does not start, `journalctl -u despensa@production -n 50 --no-pager` shows the reason. The CI deploy only swaps the binary; **the unit and the permissions are not updated automatically**, so after a change to `deploy/despensa@.service`, run `install -m 644 deploy/despensa@.service /etc/systemd/system/`, `systemctl daemon-reload` and `systemctl restart despensa@production`, then `curl -fsS http://127.0.0.1:8002/healthz; echo`.

## 4. HTTPS (Caddy)

Add this block for despensa to the Caddyfile on the VDI and reload Caddy (`systemctl reload caddy`). Caddy forwards `text/event-stream` without buffering, so SSE works with no extra settings.

```
despensa.<domain> {
	reverse_proxy 127.0.0.1:8002
}
```

## 5. CI SSH key

```bash
ssh-keygen -t ed25519 -N '' -f ci_deploy -C despensa-ci
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
cat ci_deploy.pub >> /home/deploy/.ssh/authorized_keys
ssh-keyscan -t ed25519 <vdi-ip>     # the output becomes the DEPLOY_KNOWN_HOSTS secret
```

On GitHub, under Settings → Secrets and variables → Actions, create:

| Secret | Value |
|---|---|
| `DEPLOY_HOST` | IP or name of the VDI |
| `DEPLOY_SSH_KEY` | contents of `ci_deploy` (private) |
| `DEPLOY_KNOWN_HOSTS` | output of `ssh-keyscan` |

Delete `ci_deploy` from the server afterwards.

Optional, but recommended: create the repository **variable** (not a secret) `PUBLIC_URL` with the public address, for example `https://despensa.<domain>`. After each deploy, CI calls `$PUBLIC_URL/healthz` through the same path as users (DNS, TLS and Caddy), and the job fails if it does not respond. Without `DEPLOY_HOST` the deploy job does nothing. To require manual approval before each deploy, configure required reviewers on the `production` environment (Settings → Environments).

## 6. Backup

The app writes a daily backup under `DESPENSA_BACKUP_DIR` and keeps the newest `DESPENSA_BACKUP_KEEP` (14). It lives on the same disk as the VDI, so copy it somewhere else from time to time.

## First deploy

Merge into `master`. The `scripts/remote-deploy.sh` script activates the new release and rolls back on its own to the previous one if `/healthz` does not respond within 10 seconds.
