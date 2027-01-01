# Deploy Islamic Inchad

The Docker image uses SQLite at `/app/data/DATABASE.DB`. Audio and admin settings also live under `/app/data`. Mount a persistent volume there. Use one application instance per volume.

The included `deploy-seed` folder contains a snapshot of the song catalogue and its audio files. On the first start with an empty volume, the server copies them into the volume. Existing volumes are preserved. The snapshot contains no admin credentials. Keep the package private if the included audio is private.

## Render

Put this folder at the root of a private Git repository, or set the service root to this folder and adjust the Blueprint path accordingly. Create a Blueprint from `render.yaml`. The included Starter plan and 5 GB disk incur hosting costs. Review pricing before creating resources.

Provide `SAFA_ADMIN_USERNAME` and a new `SAFA_ADMIN_PASSWORD` of at least 12 characters in Render's secret environment settings. Set `SAFA_PUBLIC_URL` to the final HTTPS origin for email links. The app initializes the admin on the first start. The image includes only the prepared song snapshot and excludes local credentials.

For Gmail recovery, add `SAFA_SMTP_USER` and `SAFA_SMTP_APP_PASSWORD` as secret environment variables and save the recovery address in the admin dashboard.

## Docker

Build with `docker build -t islamic-inchad .`. Set the admin variables in a private environment file and run with a volume, for example `docker run --env-file .env -p 8000:8000 -v inchad-data:/app/data islamic-inchad`.

Back up the volume regularly. For later migrations, transfer the database and uploads through a private channel and remove any readable admin credentials from the database copy.
