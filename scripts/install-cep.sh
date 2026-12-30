#!/usr/bin/env bash
set -euo pipefail

# With --debug the panels can be inspected in a browser, at the ports in cep/.debug.
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EXT_DIR="$HOME/Library/Application Support/Adobe/CEP/extensions/com.artofufuk.ductus"

echo "Building Ductus panel..."
(cd "$REPO_ROOT" && npm run build --workspace=@ductus/host-jsx && npm run build --workspace=@ductus/panel)

echo "Enabling Adobe CEP PlayerDebugMode (CSXS 10-17)..."
for v in 10 11 12 13 14 15 16 17; do
  defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1
done

echo "Installing Ductus CEP bundle into $EXT_DIR..."
rm -rf "$EXT_DIR"
rm -rf "$HOME/Library/Caches/CSXS/cep_cache/"*_com.artofufuk.ductus "$HOME/Library/Caches/CSXS/cep_cache/"*_com.artofufuk.ductus.*
mkdir -p "$EXT_DIR/CSXS" "$EXT_DIR/client" "$EXT_DIR/host"
cp "$REPO_ROOT/cep/CSXS/manifest.xml" "$EXT_DIR/CSXS/manifest.xml"
if [ "${1:-}" = "--debug" ]; then cp "$REPO_ROOT/cep/.debug" "$EXT_DIR/.debug"; fi
cp -R "$REPO_ROOT/cep/icons" "$EXT_DIR/icons"
cp -R "$REPO_ROOT/packages/panel/dist/"* "$EXT_DIR/client/"
cp "$REPO_ROOT/packages/host-jsx/dist/index.jsx" "$EXT_DIR/host/index.jsx"

INSTALLED="/Library/Application Support/Adobe/CEP/extensions/com.artofufuk.ductus"
if [ -d "$INSTALLED" ]; then
  echo "Note: Ductus is also installed from Ductus-macOS.pkg. Illustrator shows the newer of the two; to try this one, remove the other:"
  echo "  sudo rm -r \"$INSTALLED\""
fi

echo "Done. Restart Adobe Illustrator and open: Window > Extensions > Ductus"
