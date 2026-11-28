#!/bin/bash
set -euo pipefail
umask 077

: "${MACOS_CERTIFICATE_BASE64:?Set the MACOS_CERTIFICATE_BASE64 secret}"
: "${MACOS_CERTIFICATE_PASSWORD:?Set the MACOS_CERTIFICATE_PASSWORD secret}"
: "${APPLE_NOTARY_KEY_BASE64:?Set the APPLE_NOTARY_KEY_BASE64 secret}"
: "${APPLE_NOTARY_KEY_ID:?Set the APPLE_NOTARY_KEY_ID secret}"
: "${APPLE_NOTARY_ISSUER_ID:?Set the APPLE_NOTARY_ISSUER_ID secret}"

signing_dir=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/tidy-grove-signing.XXXXXX")
keychain="$signing_dir/signing.keychain-db"
cleanup() {
  if [[ -f "$keychain" ]]; then
    security delete-keychain "$keychain" >/dev/null 2>&1 || true
  fi
  rm -rf "$signing_dir"
}
trap cleanup EXIT

certificate="$signing_dir/certificate.p12"
notary_key="$signing_dir/notary-key.p8"
printf '%s' "$MACOS_CERTIFICATE_BASE64" | /usr/bin/base64 -D > "$certificate"
printf '%s' "$APPLE_NOTARY_KEY_BASE64" | /usr/bin/base64 -D > "$notary_key"
unset MACOS_CERTIFICATE_BASE64 APPLE_NOTARY_KEY_BASE64

keychain_password=$(openssl rand -hex 32)
security create-keychain -p "$keychain_password" "$keychain"
security unlock-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings -lut 7200 "$keychain"
security import "$certificate" -k "$keychain" -P "$MACOS_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$keychain_password" "$keychain" >/dev/null
unset MACOS_CERTIFICATE_PASSWORD keychain_password
rm -f "$certificate"

identity=$(security find-identity -v -p codesigning "$keychain" |
  sed -nE 's/^[[:space:]]*[0-9]+\) ([[:xdigit:]]{40}) "Developer ID Application: .*/\1/p')
if [[ ! "$identity" =~ ^[[:xdigit:]]{40}$ ]]; then
  echo "The certificate must contain one valid Developer ID Application identity." >&2
  exit 1
fi

TIDY_GROVE_DEVELOPER_ID="$identity" \
  TIDY_GROVE_SIGNING_KEYCHAIN="$keychain" \
  TIDY_GROVE_NOTARY_KEY_PATH="$notary_key" \
  npm run package:mac
