#!/usr/bin/env bash
# Builds dist/Inara.apk without Gradle: aapt2 -> javac -> d8 -> zip -> zipalign -> apksigner.
#   BT=/path/to/build-tools/35.x ANDROID_JAR=/path/to/android-35/android.jar bash tools/build-apk.sh
# Get them (once per cloud session):
#   curl -sSfLO https://dl.google.com/android/repository/build-tools_r35.0.1_linux.zip   (unzips to android-15/ = BT)
#   curl -sSfLO https://dl.google.com/android/repository/platform-35_r02.zip             (android-35/android.jar)
# Signing key: android/inara.keystore (NOT in git; on the PC and in his private Drive folder). Every update must be
# signed with it, or Android refuses to install it over her app. INARA_KEYSTORE=<path> to use a copy elsewhere.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
: "${BT:?set BT to an Android build-tools folder (aapt2, zipalign, lib/d8.jar, lib/apksigner.jar)}"
: "${ANDROID_JAR:?set ANDROID_JAR to platforms/android-35/android.jar}"
OUT=$ROOT/build
CODE=${INARA_CODE:-$(( 10000000 + ($(date -u +%s) - 1767225600) / 60 ))}  # minutes since 2026-01-01: always goes up
NAME=${INARA_NAME:-0.1.$(date -u +%Y%m%d.%H%M)}
KS=${INARA_KEYSTORE:-$ROOT/android/inara.keystore}
PASS=inarastories   # a personal sideload key, not a secret worth guarding; the keystore file itself is what matters

rm -rf "$OUT"; mkdir -p "$OUT"/{gen,classes,dex,stage/assets}
echo "- resources ($NAME, code $CODE)"
"$BT/aapt2" compile --dir android/res -o "$OUT/res.zip"
"$BT/aapt2" link -I "$ANDROID_JAR" --manifest android/AndroidManifest.xml --java "$OUT/gen" \
  -o "$OUT/base.apk" "$OUT/res.zip" --version-code "$CODE" --version-name "$NAME" --replace-version
echo "- java"
find android/src "$OUT/gen" -name '*.java' > "$OUT/sources.txt"
javac -nowarn -Xlint:-options -encoding UTF-8 -source 8 -target 8 \
  -bootclasspath "$ANDROID_JAR:$BT/core-lambda-stubs.jar" -classpath "$ANDROID_JAR" -d "$OUT/classes" @"$OUT/sources.txt"
echo "- dex"
java -cp "$BT/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib "$ANDROID_JAR" \
  --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')
echo "- package"
cp "$OUT/base.apk" "$OUT/unsigned.apk"
cp "$OUT/dex/classes.dex" "$OUT/stage/"
cp -r app/www "$OUT/stage/assets/www"
( cd "$OUT/stage" && zip -q "$OUT/unsigned.apk" classes.dex && zip -q -r "$OUT/unsigned.apk" assets )
"$BT/zipalign" -P 16 -f 4 "$OUT/unsigned.apk" "$OUT/aligned.apk" 2>/dev/null || "$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
if [ ! -e "$KS" ]; then
  # A new key makes an app that can't install over hers: only on purpose (the very first build).
  [ "${INARA_NEW_KEY:-}" = 1 ] || { echo "missing signing key $KS (copy android/inara.keystore from the PC; INARA_NEW_KEY=1 makes a new one)"; exit 1; }
  keytool -genkeypair -keystore "$KS" -storepass "$PASS" -keypass "$PASS" -alias inara -keyalg RSA -keysize 2048 \
    -validity 20000 -dname "CN=Inara" >/dev/null
fi
mkdir -p dist
java -jar "$BT/lib/apksigner.jar" sign --ks "$KS" --ks-pass pass:$PASS --key-pass pass:$PASS --out dist/Inara.apk "$OUT/aligned.apk"
java -jar "$BT/lib/apksigner.jar" verify dist/Inara.apk
rm -f dist/Inara.apk.idsig
echo "$NAME" > dist/version.txt
# what the app's updater reads from GitHub
printf '{"code": %s, "name": "%s", "size": %s}\n' "$CODE" "$NAME" "$(stat -c %s dist/Inara.apk)" > dist/version.json
ls -la dist/Inara.apk
