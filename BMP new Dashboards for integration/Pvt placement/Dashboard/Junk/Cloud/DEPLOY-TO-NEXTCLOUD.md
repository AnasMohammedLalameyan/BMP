# Deploy the Private Placement dashboard on the cloud (bmpcloud.in)

Goal: everyone — office and remote — opens **one link, `https://bmpcloud.in/ppcms/`**, and shares one live dataset. No local server, no VPN, no per-PC setup.

This is a **one-time** job for whoever administers the `bmpcloud.in` server (it runs Nextcloud on Apache + PHP, which is all we need).

---

## What to copy
From the `Private Placement` folder, copy these into a new web folder served at `https://bmpcloud.in/ppcms/`:

```
ppcms/
  index.html
  .htaccess            <- routes /api/* to api.php (needs mod_rewrite, which Nextcloud has)
  api.php              <- the shared-data endpoint (stores everyone's data)
  supporting files/    <- app.js, styles.css, vendor/  (the whole folder)
```

Do **not** copy: `serve-pp.ps1`, the `.cmd` files, the `.url`, `Reference/`, `Test/` — those were only for the old office-LAN setup.

## Steps
1. **Place the folder.** Put the four items above into the web area so the URL `https://bmpcloud.in/ppcms/` serves `index.html`. (On a standard Nextcloud host this is typically a folder in the web root, or an Apache alias — your call as admin.)
2. **Confirm PHP + rewrite.** PHP is already running (Nextcloud uses it). `.htaccess`/`mod_rewrite` are already enabled for Nextcloud, so the `/api/*` rule works as-is. The `RewriteBase /ppcms/` line assumes the app lives at `/ppcms/` — change it if you use a different path.
3. **Writable data folder.** `api.php` auto-creates `ppcms/data/` on first use (it stores `ppcms-data.json` + backups there and drops a deny-all `.htaccess`). Just make sure the web-server user can write inside `ppcms/`. Nothing else to configure.
4. **Lock it down (important — confidential data).** Protect the whole `/ppcms/` folder with a password at the web-server level (HTTP Basic auth via `.htpasswd`), so only staff can reach it:
   - Create a credential:  `htpasswd -c /path/to/ppcms/.htpasswd bmpstaff`
   - Add to `ppcms/.htaccess` (top): `AuthType Basic` / `AuthName "BMP Private Placement"` / `AuthUserFile /path/to/ppcms/.htpasswd` / `Require valid-user`
   - Everyone enters this once per device; the browser remembers it. (This is on top of the app's own firm-password login.)

## Verify it works
- Open `https://bmpcloud.in/ppcms/` — you should see the login; sign in with your `@bmpandco.com` email + firm password.
- The top-right pill should read **● Shared**.
- On a second device (ideally one outside the office), open the same URL, sign in, and confirm a matter added on one device appears on the other within a few seconds.

## After it's live
- Give everyone the single bookmark: **`https://bmpcloud.in/ppcms/`** (office and remote alike).
- Back up `ppcms/data/ppcms-data.json` like any firm document (the `backups/` subfolder also keeps recent snapshots automatically).
- The old office server (`serve-pp.ps1` / `Setup Sharing.cmd`) is no longer needed once everyone uses the cloud link.
