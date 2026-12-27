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
VERSION="$(node -p "JSON.parse(require('node:fs').readFileSync('$REPO_ROOT/package.json','utf8')).version")"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

mkdir -p "$WORK_DIR/scripts" "$WORK_DIR/resources" "$(dirname "$OUTPUT_PKG")"

cat > "$WORK_DIR/scripts/preinstall" <<'EOF'
#!/bin/sh
rm -rf "/Library/Application Support/Adobe/CEP/extensions/com.artofufuk.ductus"
exit 0
EOF

cat > "$WORK_DIR/scripts/postinstall" <<'EOF'
#!/bin/sh
CONSOLE_USER="$(stat -f '%Su' /dev/console 2>/dev/null || true)"
if [ -n "$CONSOLE_USER" ] && [ "$CONSOLE_USER" != "root" ] && [ "$CONSOLE_USER" != "loginwindow" ]; then
  USER_HOME="$(dscl . -read "/Users/$CONSOLE_USER" NFSHomeDirectory 2>/dev/null | awk '{print $2}')"
  CONSOLE_UID="$(id -u "$CONSOLE_USER" 2>/dev/null || true)"
  if [ -n "$USER_HOME" ]; then
    rm -rf "$USER_HOME/Library/Application Support/Adobe/CEP/extensions/com.artofufuk.ductus"
    rm -rf "$USER_HOME/Library/Caches/CSXS/cep_cache/"*ductus* 2>/dev/null || true
  fi
  if [ -n "$CONSOLE_UID" ]; then
    for v in 10 11 12 13 14 15 16 17; do
      launchctl asuser "$CONSOLE_UID" sudo -u "$CONSOLE_USER" defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1 >/dev/null 2>&1 || true
    done
  fi
fi
exit 0
EOF

chmod +x "$WORK_DIR/scripts/preinstall" "$WORK_DIR/scripts/postinstall"

cat > "$WORK_DIR/resources/welcome.html" <<'EOF'
<!doctype html>
<html>
  <body style="font-family: -apple-system, sans-serif; font-size: 13px;">
    <p>This installs Ductus for Adobe Illustrator 2021 or later.</p>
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
  <welcome file="welcome.html"/>
  <conclusion file="conclusion.html"/>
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

echo "build-pkg: wrote $OUTPUT_PKG"
