#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EXT_DIR="$HOME/Library/Application Support/Adobe/CEP/extensions/com.artofufuk.ductus"

echo "Building Ductus panel..."
(cd "$REPO_ROOT" && npm run build --workspace=@ductus/panel)

echo "Enabling Adobe CEP PlayerDebugMode (CSXS 11-13)..."
defaults write com.adobe.CSXS.11 PlayerDebugMode 1
defaults write com.adobe.CSXS.12 PlayerDebugMode 1
defaults write com.adobe.CSXS.13 PlayerDebugMode 1

echo "Installing symlinks into $EXT_DIR..."
rm -rf "$EXT_DIR"
mkdir -p "$EXT_DIR"
ln -s "$REPO_ROOT/cep/CSXS" "$EXT_DIR/CSXS"
ln -s "$REPO_ROOT/cep/.debug" "$EXT_DIR/.debug"
ln -s "$REPO_ROOT/packages" "$EXT_DIR/packages"

echo "Done. Restart Adobe Illustrator and open: Window > Extensions > Ductus"
