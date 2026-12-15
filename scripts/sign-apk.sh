#!/usr/bin/env bash
# Signs the assembled APK with apksigner from the Android build-tools.
#
#   sign-apk.sh <apk> [signed-apk]
#
# Defaults to signing in place.
#
# The key is always the standard Android debug key - alias androiddebugkey, store
# and key password android - read from $HOME/.android/debug.keystore, the keystore
# Gradle itself uses for a debug build. When that file is missing it is generated
# with those same fixed parameters, so the signing path never depends on repository
# secrets and a release key can never reach this script. The key material itself is
# still a debug key generated on the machine, so builds signed on different machines
# or different CI runs are not signed by the same certificate: uninstall an older
# build before installing a newer one.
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

[ -n "${HOME:-}" ] || { echo "::error::HOME must be set to locate the debug keystore" >&2; exit 1; }

keytool=keytool
[ -x "${JAVA_HOME:-}/bin/keytool" ] && keytool="$JAVA_HOME/bin/keytool"

alias_name=androiddebugkey
store_pass=android
key_pass=$store_pass
ks="$HOME/.android/debug.keystore"

# Reuse the standard debug keystore when it is already there (Gradle creates this
# exact file for a debug build); otherwise create it with the debug key parameters.
if ! "$keytool" -list -keystore "$ks" -storepass "$store_pass" -alias "$alias_name" > /dev/null 2>&1; then
  rm -f "$ks"
  mkdir -p "$(dirname "$ks")"
  "$keytool" -genkeypair -keystore "$ks" -storepass "$store_pass" -keypass "$key_pass" \
    -alias "$alias_name" -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Android Debug,O=Android,C=US" > /dev/null
  echo "generated the standard debug keystore: $ks"
fi
echo "signing with the debug key: $alias_name"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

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
certs=$("$apksigner" verify --verbose --print-certs "$signed")
printf '%s\n' "$certs"
# The published APK has to carry the debug certificate and nothing else.
printf '%s\n' "$certs" | grep -q "certificate DN: CN=Android Debug" \
  || { echo "::error::the APK is not signed with the standard Android debug key" >&2; exit 1; }
"$zipalign" -c 4 "$signed" && echo "zipalign ok"
echo "::notice title=Signed APK::$(basename "$signed") is $(stat -c %s "$signed") bytes, signed with the debug key $alias_name"
