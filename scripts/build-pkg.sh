#!/usr/bin/env bash
set -euo pipefail

# Builds Ductus-macOS.pkg from a staged CEP extension folder.
if [ "$#" -lt 2 ]; then
  echo "Usage: $0 <staged-cep-dir> <output-pkg>" >&2
  exit 1
fi

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STAGED_DIR="$1"
OUTPUT_PKG="$2"
VERSION="$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).version' "$REPO_ROOT/package.json")"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

mkdir -p "$WORK_DIR/scripts" "$WORK_DIR/resources" "$(dirname "$OUTPUT_PKG")"

cat > "$WORK_DIR/scripts/preinstall" <<'EOF'
#!/bin/sh
rm -rf "/Library/Application Support/Adobe/CEP/extensions/com.artofufuk.ductus"
exit 0
EOF

# Illustrator loads panels without a developer certificate only for users who
# have CEP's debug mode on, which is a setting of each user and version of CEP. A
# copy in the user's own folder (scripts/install-cep.sh) would hide this one.
cat > "$WORK_DIR/scripts/postinstall" <<'EOF'
#!/bin/sh
is_regular_user() {
  case "$1" in
    ""|root|loginwindow) return 1 ;;
    *) return 0 ;;
  esac
}

# As the user and not as root: everything in there can be changed by the user,
# also into links to places that only root may touch. rm deletes a link itself
# and never what it leads to. A copy that was put there with sudo stays.
remove_old_copy() {
  sudo -n -u "$1" /bin/sh -c '
    cd / || exit
    rm -rf "$1/Library/Application Support/Adobe/CEP/extensions/com.artofufuk.ductus"
    rm -rf "$1/Library/Caches/CSXS/cep_cache/"*_com.artofufuk.ductus "$1/Library/Caches/CSXS/cep_cache/"*_com.artofufuk.ductus.*
  ' sh "$2" >/dev/null 2>&1
  if [ -e "$2/Library/Application Support/Adobe/CEP/extensions/com.artofufuk.ductus" ]; then
    echo "Ductus: an older copy in the folder of $1 could not be removed. Illustrator may show that one: $2/Library/Application Support/Adobe/CEP/extensions/com.artofufuk.ductus"
  fi
}

configure_user() {
  TARGET_USER="$1"
  USER_HOME="$(dscl . -read "/Users/$TARGET_USER" NFSHomeDirectory 2>/dev/null | sed -e 's/^NFSHomeDirectory://' -e 's/^ *//' | tr -d '\n')"
  if [ -z "$USER_HOME" ] && [ -d "/Users/$TARGET_USER" ]; then
    USER_HOME="/Users/$TARGET_USER"
  fi
  USER_UID="$(id -u "$TARGET_USER" 2>/dev/null || true)"
  if [ -n "$USER_HOME" ] && [ -d "$USER_HOME" ]; then
    remove_old_copy "$TARGET_USER" "$USER_HOME"
  fi
  if [ -n "$USER_UID" ]; then
    for v in 10 11 12 13 14 15 16 17; do
      launchctl asuser "$USER_UID" sudo -u "$TARGET_USER" defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1 >/dev/null 2>&1 \
        || sudo -u "$TARGET_USER" defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1 >/dev/null 2>&1 \
        || true
    done
    killall -u "$TARGET_USER" cfprefsd >/dev/null 2>&1 || true
    for v in 10 11 12 13 14 15 16 17; do
      launchctl asuser "$USER_UID" sudo -u "$TARGET_USER" defaults read "com.adobe.CSXS.$v" PlayerDebugMode >/dev/null 2>&1 \
        || sudo -u "$TARGET_USER" defaults read "com.adobe.CSXS.$v" PlayerDebugMode >/dev/null 2>&1 \
        || true
    done
  fi
}

CONSOLE_USER="$(stat -f '%Su' /dev/console 2>/dev/null || true)"
if is_regular_user "$CONSOLE_USER"; then
  configure_user "$CONSOLE_USER"
elif is_regular_user "${SUDO_USER:-}"; then
  configure_user "$SUDO_USER"
elif is_regular_user "${USER:-}"; then
  configure_user "$USER"
else
  for dir in /Users/*; do
    [ -d "$dir" ] || continue
    BASE="$(basename "$dir")"
    case "$BASE" in
      Shared|Guest|.*) continue ;;
    esac
    CAND_UID="$(id -u "$BASE" 2>/dev/null || true)"
    if [ -n "$CAND_UID" ] && [ "$CAND_UID" -ge 500 ] 2>/dev/null; then
      configure_user "$BASE"
    fi
  done
fi
exit 0
EOF

chmod +x "$WORK_DIR/scripts/preinstall" "$WORK_DIR/scripts/postinstall"

cat > "$WORK_DIR/resources/welcome.html" <<EOF
<!doctype html>
<html>
  <body style="font-family: -apple-system, sans-serif; font-size: 13px;">
    <p>This installs Ductus $VERSION for Adobe Illustrator 2021 to 2027.</p>
    <p>If an older version is installed, it will be replaced.</p>
  </body>
</html>
EOF

cat > "$WORK_DIR/resources/conclusion.html" <<'EOF'
<!doctype html>
<html>
  <body style="font-family: -apple-system, sans-serif; font-size: 13px;">
    <p>Ductus has been installed.</p>
    <p>Restart Adobe Illustrator and open <strong>Window &gt; Extensions &gt; Ductus</strong>.</p>
  </body>
</html>
EOF

cat > "$WORK_DIR/Distribution.xml" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
  <title>Ductus</title>
  <options customize="never" require-scripts="false" hostArchitectures="x86_64,arm64"/>
  <welcome file="welcome.html" mime-type="text/html"/>
  <conclusion file="conclusion.html" mime-type="text/html"/>
  <choices-outline>
    <line choice="default">
      <line choice="com.artofufuk.ductus.pkg"/>
    </line>
  </choices-outline>
  <choice id="default"/>
  <choice id="com.artofufuk.ductus.pkg" visible="false">
    <pkg-ref id="com.artofufuk.ductus.pkg"/>
  </choice>
  <pkg-ref id="com.artofufuk.ductus.pkg" version="$VERSION" onConclusion="none">component.pkg</pkg-ref>
</installer-gui-script>
EOF

pkgbuild \
  --root "$STAGED_DIR" \
  --identifier "com.artofufuk.ductus.pkg" \
  --version "$VERSION" \
  --install-location "/Library/Application Support/Adobe/CEP/extensions/com.artofufuk.ductus" \
  --scripts "$WORK_DIR/scripts" \
  "$WORK_DIR/component.pkg"

productbuild \
  --distribution "$WORK_DIR/Distribution.xml" \
  --resources "$WORK_DIR/resources" \
  --package-path "$WORK_DIR" \
  "$OUTPUT_PKG"

# What Installer would put on a Mac is the staged folder, file by file
pkgutil --expand-full "$OUTPUT_PKG" "$WORK_DIR/expanded"
diff -r "$STAGED_DIR" "$WORK_DIR/expanded/component.pkg/Payload" || {
  echo "build-pkg: the package differs from $STAGED_DIR" >&2
  exit 1
}

echo "build-pkg: wrote $OUTPUT_PKG"
