# Deploy to Azure Container Apps

Tracked by [Ticket#155](https://github.com/fjdvm/brenraphaels-authentication-microservice/issues/155) (Spec#138). Replaces the ACR-based plan in #31.

Every push to `main` runs `.github/workflows/container.yml`: typecheck, tests, build the image, smoke-test it against a disposable Postgres (health, gateway secret, one authenticated upload request), then apply pending migrations, push to GHCR and deploy Container App `file-storage` in `rg-brenraphaels` / `cae-brenraphaels` with **min 1, max 2 replicas**, so one replica is always warm and requests do not hit cold starts.

## Malware scanner sidecar

Every confirmed or replaced file is scanned by ClamAV before it can become Active (spec #37, ticket #42, [upload checks](../upload-checks.md)). `scripts/azure-deploy.sh` runs it as a **second container named `clamav`** in the same Container App revision, so the app reaches it on `127.0.0.1:3310`:

| | |
| --- | --- |
| Image | `docker.io/clamav/clamav:1.4` (clamd plus freshclam, which updates the signature database on its own) |
| Size | 1 vCPU and 2 GiB for the scanner, next to the app's 0.25 vCPU and 0.5 GiB: **1.25 vCPU and 2.5 GiB per replica**, and min 1 / max 2 replicas, so up to twice that while scaling out. This is the added cost the owner approves |
| Limits | `CLAMD_CONF_StreamMaxLength` and `CLAMD_CONF_MaxFileSize` are `26M`, above the 25 MB upload cap |
| Probes | TCP on 3310. The startup probe waits up to five minutes for the signatures to load |
| App settings | `CLAMAV_HOST=127.0.0.1`, `CLAMAV_PORT=3310`, `CLAMAV_TIMEOUT_MS=30000` (plain environment variables, set by the script) |

`CLAMAV_HOST` is required: without it the app does not start, because no upload could become Active unscanned. While the scanner is down, confirm answers 503 `scanner-unavailable` and `GET /health` shows `scanner: "unavailable"`, but the service stays healthy. The deploy workflow's last step checks that both containers exist and prints the health answer.

To check it after a deploy: upload and confirm the EICAR test string (it must be rejected as `malware`) and a clean file (it must become Active); stop the `clamav` container and confirm that confirm answers 503, then restart it and confirm that confirm succeeds.

## Repository secrets and variables

| Name | Kind | Value |
| --- | --- | --- |
| `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` | secret | OIDC login (Ticket#141) |
| `GHCR_PULL_TOKEN`, `GHCR_USERNAME` | secret / variable | read:packages pull token (Ticket#141) |
| `DATABASE_URL` | secret | Neon pooled connection (runtime) |
| `DATABASE_URL_UNPOOLED` | secret | Neon direct connection (migrations, run in CI) |
| `FILE_STORAGE_URL` | variable | Azure HTTPS base address used by nightly cleanup |
| `GATEWAY_SECRET`, `CRON_SECRET` | secret | see [configuration](../configuration.md) |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | secret | R2 API token |
| `R2_PUBLIC_BUCKET`, `R2_PRIVATE_BUCKET`, `R2_PUBLIC_BASE_URL` | variable | bucket names and public address |

Secrets become Container App secrets referenced by env vars of the same name. No data moves: the database stays on Neon and Files stay in R2.

## Cleanup

The daily `/cron/cleanup` call comes from `.github/workflows/cleanup.yml` at 03:00 UTC with `Authorization: Bearer $CRON_SECRET`. It can also be dispatched manually. See [cleanup](../cleanup.md) for configuration and recovery.

## Switching callers

The workflow prints the app's default `*.azurecontainerapps.io` address. Callers move to `files.buildwrite.me` in a later cutover ticket.
