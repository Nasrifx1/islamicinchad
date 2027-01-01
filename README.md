# Islamic Inchad

Website for listening to Islamic songs and nasheeds. It uses Node.js and its built-in SQLite support for the shared song catalogue, plus local server storage for audio files. No third-party packages are needed.

## Start the website

1. Install Node.js 22.13 or newer.
2. Double-click `start-islamic-inchad.bat`, or open PowerShell in this folder and run `node server.mjs`.
3. On first launch, create an admin username and a password of at least 12 characters.
4. Open [http://127.0.0.1:8000](http://127.0.0.1:8000); use **Library** and **About** in the header to open their pages.

Keep the server process running while people use the site. Visitors can listen to and download the shared songs. Only an admin who signs in through **Upload a song** can add or remove songs. Open `/admin` directly to enter the studio dashboard.

## Admin password recovery by email

1. Sign in to `/admin` once and save a recovery email in **Recovery email**.
2. Copy `.env.example` to `.env`. Add the Gmail address used to send mail and a Google App Password as `SAFA_SMTP_USER` and `SAFA_SMTP_APP_PASSWORD` (do not use your normal Gmail password). Gmail App Passwords require 2-Step Verification.
3. Restart the server. The login page’s **Forgot password?** link sends a single-use reset link, valid for 20 minutes, to the saved recovery email.

Keep `.env` private. It is excluded from Git. For a deployed site, set `SAFA_PUBLIC_URL` to its HTTPS origin so emailed links use the right address.

## Where the data lives

- `data/DATABASE.DB` — song titles, artists, styles, moods, and file records (SQLite format).
- `data/DATABASE.DB` → `admin_credentials` table — admin username and readable password, as requested.
- `data/uploads/` — uploaded audio files (up to 50 MB each).
- `data/admin.json` — salted password hash for the administrator; it does not contain the password.
- `.env` — private Gmail SMTP credentials for password recovery (optional until email recovery is enabled).

Back up the whole `data` folder to preserve the library and admin setup. It is excluded from Git.

The readable password in `DATABASE.DB` means anyone who can open that file can sign in as admin. Keep the data folder private and do not share or publish the database.

## Hosting on a network

By default, the server listens only on this computer (`127.0.0.1`). To let other devices reach it on a trusted local network, set `SAFA_HOST=0.0.0.0` before starting it and use this computer's LAN address. For a public Internet deployment, put the app behind HTTPS and a production web server, set `SAFA_HTTPS=1`, and protect/back up the `data` folder. The built-in Node server is intended for a small personal site, not high-traffic hosting.

## If you forget the admin password

Stop the server, move `data/admin.json` somewhere safe as a backup, then start the server again to create a new admin login. This does not remove the song database or uploaded audio.
