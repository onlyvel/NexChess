#!/usr/bin/env bash
# Signs the assembled APK with apksigner from the Android build-tools.
#
#   sign-apk.sh <apk> [signed-apk]
#
# Defaults to signing in place. A keystore passed through the environment is used
# when it exists, so the same script serves a local build and CI:
#
#   NEXCHESS_KEYSTORE_BASE64   base64 of a .jks/.keystore, as CI secrets deliver it
#   NEXCHESS_KEYSTORE_PATH     path to a keystore on disk
#   NEXCHESS_KEYSTORE_PASSWORD store password
#   NEXCHESS_KEY_ALIAS         key alias
#   NEXCHESS_KEY_PASSWORD      key password (defaults to the store password)
#
# With none of them set it generates a throw-away debug keystore, which keeps a
# plain `assembleDebug` output installable for testing.
set -euo pipefail

apk=${1:?usage: sign-apk.sh <apk> [signed-apk]}
signed=${2:-$apk}
[ -f "$apk" ] || { echo "::error::APK not found: $apk" >&2; exit 1; }

sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
[ -n "$sdk" ] || { echo "::error::ANDROID_HOME or ANDROID_SDK_ROOT must point at the SDK" >&2; exit 1; }
build_tools=$(ls -d "$sdk"/build-tools/* 2>/dev/null | sort -V | tail -1)
[ -n "$build_tools" ] || { echo "::error::no build-tools installed under $sdk/build-tools" >&2; exit 1; }
apksigner="$build_tools/apksigner"
zipalign="$build_tools/zipalign"
echo "build-tools: $build_tools"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

keytool=keytool
[ -x "${JAVA_HOME:-}/bin/keytool" ] && keytool="$JAVA_HOME/bin/keytool"

alias_name=${NEXCHESS_KEY_ALIAS:-}
store_pass=${NEXCHESS_KEYSTORE_PASSWORD:-}
if [ -n "${NEXCHESS_KEYSTORE_BASE64:-}" ]; then
  ks="$work/keystore.jks"
  printf '%s' "$NEXCHESS_KEYSTORE_BASE64" | base64 -d > "$ks"
elif [ -n "${NEXCHESS_KEYSTORE_PATH:-}" ]; then
  ks="$NEXCHESS_KEYSTORE_PATH"
else
  ks="$work/debug.keystore"
  alias_name=${alias_name:-androiddebugkey}
  store_pass=${store_pass:-android}
  "$keytool" -genkeypair -keystore "$ks" -storepass "$store_pass" -keypass "$store_pass" \
    -alias "$alias_name" -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Android Debug,O=Android,C=US" > /dev/null
  echo "no keystore in the environment: generated a debug keystore"
fi
[ -f "$ks" ] || { echo "::error::keystore not found: $ks" >&2; exit 1; }
: "${alias_name:?set NEXCHESS_KEY_ALIAS, or NEXCHESS_KEYSTORE_PATH to a keystore}"
: "${store_pass:?set NEXCHESS_KEYSTORE_PASSWORD, or NEXCHESS_KEYSTORE_PATH to a keystore}"
key_pass=${NEXCHESS_KEY_PASSWORD:-$store_pass}

# Gradle already signed the debug output with its own debug key. Signing that file
# again would leave two signers, so the old signature files are dropped first and
# zipalign runs on the unsigned copy.
cp "$apk" "$work/unsigned.apk"
zip -q -d "$work/unsigned.apk" "META-INF/*.RSA" "META-INF/*.SF" "META-INF/*.MF" "META-INF/*.DSA" > /dev/null 2>&1 || true

# apksigner refuses an unaligned APK, so align first and sign the aligned copy.
"$zipalign" -f -p 4 "$work/unsigned.apk" "$work/aligned.apk"
"$apksigner" sign \
  --ks "$ks" \
  --ks-key-alias "$alias_name" \
  --ks-pass "pass:$store_pass" \
  --key-pass "pass:$key_pass" \
  --out "$signed" \
  "$work/aligned.apk"

echo "== apksigner verify"
"$apksigner" verify --verbose --print-certs "$signed"
"$zipalign" -c 4 "$signed" && echo "zipalign ok"
echo "::notice title=Signed APK::$(basename "$signed") is $(stat -c %s "$signed") bytes, signed with $alias_name"
