#!/usr/bin/env bash
# Create or update the file-storage Container App with min 1 replica so the API is always
# warm (no cold starts). Secrets come from the environment and are never echoed.
# Required: IMAGE, GHCR_USERNAME, GHCR_PULL_TOKEN, DATABASE_URL, GATEWAY_SECRET, CRON_SECRET,
# R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_PUBLIC_BUCKET, R2_PRIVATE_BUCKET, R2_PUBLIC_BASE_URL.
set -euo pipefail

RG="${AZURE_RESOURCE_GROUP:-rg-brenraphaels}"
ENV_NAME="${AZURE_CONTAINERAPPS_ENV:-cae-brenraphaels}"
APP="${AZURE_APP_NAME:-file-storage}"

for v in IMAGE GHCR_USERNAME GHCR_PULL_TOKEN DATABASE_URL GATEWAY_SECRET CRON_SECRET \
  R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_PUBLIC_BUCKET R2_PRIVATE_BUCKET R2_PUBLIC_BASE_URL; do
  [ -n "${!v:-}" ] || { echo "Missing required value: $v" >&2; exit 1; }
done

SECRETS=(
  "database-url=$DATABASE_URL" "gateway-secret=$GATEWAY_SECRET" "cron-secret=$CRON_SECRET"
  "r2-access-key-id=$R2_ACCESS_KEY_ID" "r2-secret-access-key=$R2_SECRET_ACCESS_KEY"
  "ghcr-pull-token=$GHCR_PULL_TOKEN"
)

if az containerapp show -n "$APP" -g "$RG" >/dev/null 2>&1; then
  az containerapp secret set -n "$APP" -g "$RG" --secrets "${SECRETS[@]}" >/dev/null
  az containerapp registry set -n "$APP" -g "$RG" --server ghcr.io \
    --username "$GHCR_USERNAME" --password "$GHCR_PULL_TOKEN" >/dev/null
  # The app has two containers (file-storage and the clamav sidecar), so the image and size flags must name the one they change.
  az containerapp update -n "$APP" -g "$RG" --container-name "$APP" --image "$IMAGE" \
    --min-replicas 1 --max-replicas 2 --cpu 0.25 --memory 0.5Gi >/dev/null
else
  az containerapp create -n "$APP" -g "$RG" --environment "$ENV_NAME" --image "$IMAGE" \
    --registry-server ghcr.io --registry-username "$GHCR_USERNAME" \
    --registry-password "$GHCR_PULL_TOKEN" \
    --ingress external --target-port 8080 --transport auto \
    --min-replicas 1 --max-replicas 2 --cpu 0.25 --memory 0.5Gi \
    --secrets "${SECRETS[@]}" >/dev/null
fi

# Env vars and health probes need YAML. The exported template holds only secretref names.
YAML=$(mktemp)
trap 'rm -f "$YAML"' EXIT
az containerapp show -n "$APP" -g "$RG" -o json > "$YAML"
python3 - "$YAML" <<'PY'
import json, os, sys
path = sys.argv[1]
app = json.load(open(path))
plain = {"PORT": "8080", "CLAMAV_HOST": "127.0.0.1", "CLAMAV_PORT": "3310", "CLAMAV_TIMEOUT_MS": "30000"}
for name in ("R2_ACCOUNT_ID", "R2_PUBLIC_BUCKET", "R2_PRIVATE_BUCKET", "R2_PUBLIC_BASE_URL"):
    plain[name] = os.environ[name]
refs = {"DATABASE_URL": "database-url", "GATEWAY_SECRET": "gateway-secret", "CRON_SECRET": "cron-secret",
        "R2_ACCESS_KEY_ID": "r2-access-key-id", "R2_SECRET_ACCESS_KEY": "r2-secret-access-key"}
container = app["properties"]["template"]["containers"][0]
container["env"] = ([{"name": k, "value": v} for k, v in plain.items()]
                    + [{"name": k, "secretRef": v} for k, v in refs.items()])
# The malware scanner runs beside the app in the same revision, reached on localhost. clamd's stream limit is raised above the
# 25 MB upload cap, and freshclam (in the image) keeps the signature database current. 1 vCPU and 2 GiB make the revision
# 1.25 vCPU / 2.5 GiB in total, a valid Container Apps combination. It needs time to load its signatures, so its startup probe is patient.
clamav = {
    "name": "clamav", "image": "docker.io/clamav/clamav:1.4",
    "resources": {"cpu": 1.0, "memory": "2Gi"},
    "env": [{"name": "CLAMD_CONF_StreamMaxLength", "value": "26M"}, {"name": "CLAMD_CONF_MaxFileSize", "value": "26M"},
            {"name": "CLAMD_CONF_MaxScanSize", "value": "64M"}],
    "probes": [{"type": "Startup", "tcpSocket": {"port": 3310}, "periodSeconds": 10, "failureThreshold": 30, "timeoutSeconds": 5},
               {"type": "Liveness", "tcpSocket": {"port": 3310}, "periodSeconds": 30, "failureThreshold": 3, "timeoutSeconds": 5}],
}
app["properties"]["template"]["containers"] = [container] + [c for c in app["properties"]["template"]["containers"][1:] if c["name"] != "clamav"] + [clamav]

def probe(kind, **kw):
    return {"type": kind, "httpGet": {"path": "/health", "port": 8080, "scheme": "HTTP"},
            "timeoutSeconds": 5, **kw}
container["probes"] = [
    probe("Startup", periodSeconds=3, failureThreshold=20, initialDelaySeconds=1),
    probe("Liveness", periodSeconds=30, failureThreshold=3, initialDelaySeconds=10),
    probe("Readiness", periodSeconds=10, failureThreshold=3, initialDelaySeconds=2),
]
json.dump(app, open(path, "w"))
PY
az containerapp update -n "$APP" -g "$RG" --yaml "$YAML" >/dev/null

FQDN=$(az containerapp show -n "$APP" -g "$RG" --query properties.configuration.ingress.fqdn -o tsv)
echo "Deployed https://$FQDN"
echo "fqdn=$FQDN" >> "${GITHUB_OUTPUT:-/dev/null}"
