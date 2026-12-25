#!/bin/bash
# Asigna la tecla N (NitroSense) para abrir la app en GNOME. Se ejecuta sin sudo.
set -euo pipefail

SCHEMA=org.gnome.settings-daemon.plugins.media-keys
KEY_PATH=/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/custom-nitrosense/
BINDING="$SCHEMA.custom-keybinding:$KEY_PATH"

if ! command -v gsettings >/dev/null || ! gsettings list-schemas | grep -Fx "$SCHEMA" >/dev/null; then
    echo "asígnala en los atajos de teclado de tu escritorio con el comando: nitrosense" >&2
    exit 1
fi

current=$(gsettings get "$SCHEMA" custom-keybindings)
case "$current" in
    *"'$KEY_PATH'"*) ;;
    "@as []" | "[]" | "") gsettings set "$SCHEMA" custom-keybindings "['$KEY_PATH']" ;;
    *) gsettings set "$SCHEMA" custom-keybindings "${current%]}, '$KEY_PATH']" ;;
esac

gsettings set "$BINDING" name NitroSense
gsettings set "$BINDING" command nitrosense
# Si ya elegiste otra tecla para este atajo, se respeta.
if [ "$(gsettings get "$BINDING" binding)" = "''" ]; then
    gsettings set "$BINDING" binding XF86Launch3
fi
echo "Tecla N asignada. Si no responde, cámbiala en Configuración > Teclado > Atajos personalizados."
