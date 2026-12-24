#!/usr/bin/env bash
# Puts the Yathroam website online. Run it in Google Cloud Shell; safe to run again for updates.
set -euo pipefail
cd "$(dirname "$0")"
stop() { printf '\nSTOPPED: %s\n' "$1" >&2; exit 1; }
fb() { if command -v firebase >/dev/null; then firebase "$@"; else npx -y firebase-tools@latest "$@"; fi; }

# 1. Which project
P="${1:-}"
if [ -z "$P" ]; then
  mapfile -t FOUND < <(gcloud projects list --filter='projectId:yathroam* OR name:yathroam*' --format='value(projectId)')
  [ "${#FOUND[@]}" -gt 0 ] || mapfile -t FOUND < <(gcloud projects list --format='value(projectId)')
  echo 'Which project is the new Yathroam website for? Type its number and press Enter.'
  select P in "${FOUND[@]}"; do [ -n "$P" ] && break; done
fi
case "$P" in dostel*) stop 'That is the Dostel project. Choose the Yathroam one.';; '') stop 'No project was chosen.';; esac
gcloud projects describe "$P" >/dev/null 2>&1 || stop "Project '$P' was not found in this Google account."
echo "Using project: $P"

# 2. Services
echo 'Turning on the services it needs (about a minute)...'
gcloud services enable firestore.googleapis.com firebaserules.googleapis.com firebasehosting.googleapis.com identitytoolkit.googleapis.com firebase.googleapis.com --project "$P"

# 3. Login by email only, with public sign-up off. Nothing goes online until this is confirmed.
auth_config() { curl -sS -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: $P" -H 'Content-Type: application/json' "$@"; }
URL="https://identitytoolkit.googleapis.com/admin/v2/projects/$P/config"
auth_config -X PATCH "$URL?updateMask=signIn.email,client.permissions.disabledUserSignup" \
  -d '{"signIn":{"email":{"enabled":true,"passwordRequired":true}},"client":{"permissions":{"disabledUserSignup":true}}}' >/dev/null
auth_config "$URL" | python3 -c '
import json, sys
c = json.load(sys.stdin)
if "error" in c:
    sys.exit("Google said: " + c["error"].get("message", "unknown error"))
if not c.get("signIn", {}).get("email", {}).get("enabled"):
    sys.exit("Email/Password login is off.")
if not c.get("client", {}).get("permissions", {}).get("disabledUserSignup"):
    sys.exit("Public sign-up is still on.")
' || stop 'In the Firebase console open Authentication and press Get started, turn on Email/Password, then run this again.'

# 4. Database, in Mumbai
if ! gcloud firestore databases describe --database='(default)' --project "$P" >/dev/null 2>&1; then
  gcloud firestore databases create --database='(default)' --location=asia-south1 --type=firestore-native --project "$P" --quiet
fi

# 5. Web app settings
fb projects:list >/dev/null 2>&1 || fb login --no-localhost
app_id() { fb apps:list WEB --project "$P" --json | python3 -c 'import json,sys; r=json.load(sys.stdin).get("result") or []; print(r[0]["appId"] if r else "")'; }
APP="$(app_id)"
if [ -z "$APP" ]; then fb apps:create WEB Yathroam --project "$P" >/dev/null; APP="$(app_id)"; fi
[ -n "$APP" ] || stop 'The web app could not be created.'
fb apps:sdkconfig WEB "$APP" --project "$P" --json | python3 -c '
import json, sys
c = json.load(sys.stdin)["result"]["sdkConfig"]
json.dump({k: c[k] for k in ("apiKey", "authDomain", "projectId", "appId")}, open("public/config.json", "w"))'

# 6. Online
fb deploy --only firestore:rules,hosting --project "$P" --non-interactive
printf '\nDONE. Your website: https://%s.web.app\n' "$P"
