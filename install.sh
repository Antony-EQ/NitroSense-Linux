#!/bin/bash
# Instala NitroSense y configura los ventiladores.
#   ./install.sh                  última versión publicada en GitHub (incluye betas)
#   ./install.sh archivo.deb      un paquete local
#   añade --rgb si tu teclado cambia de color
set -euo pipefail

main() {
    local repo=Antony-EQ/NitroSense-Linux rgb=0 deb="" arg url
    for arg in "$@"; do
        case "$arg" in
            --rgb) rgb=1 ;;
            *.deb) deb=$arg ;;
            *) echo "Opción desconocida: $arg" >&2; exit 1 ;;
        esac
    done
    [ "$(id -u)" -ne 0 ] || { echo "Ejecútalo sin sudo; te pedirá la contraseña cuando haga falta" >&2; exit 1; }
    command -v apt-get >/dev/null || { echo "Solo funciona en Ubuntu, Debian y derivadas" >&2; exit 1; }

    # Global: la trampa EXIT se ejecuta cuando main ya terminó.
    TMP=$(mktemp -d)
    trap 'rm -rf "$TMP"' EXIT
    chmod 755 "$TMP"
    sudo apt-get update || true
    if [ -z "$deb" ]; then
        command -v curl >/dev/null || sudo apt-get install -y curl ca-certificates
        # La lista va de más nueva a más antigua; /releases/latest omitiría las betas.
        url=$(curl -fsSL "https://api.github.com/repos/$repo/releases?per_page=10" |
            grep -o 'https://[^"]*/releases/download/[^"]*_amd64\.deb' | sed -n 1p) || true
        [ -n "$url" ] || { echo "No se encontró el paquete .deb en GitHub" >&2; exit 1; }
        echo "==> Descargando $url"
        curl -fL --retry 3 -o "$TMP/nitrosense.deb" "$url"
    else
        cp -- "$deb" "$TMP/nitrosense.deb"
    fi
    sudo apt-get install -y "$TMP/nitrosense.deb"

    local dir=/usr/lib/nitrosense failed=0
    [ -f "$dir/setup.sh" ] || { echo "Esta versión del paquete no incluye la configuración automática" >&2; exit 1; }
    sudo bash "$dir/setup.sh" fans || failed=1
    if [ "$rgb" = 1 ]; then sudo bash "$dir/setup.sh" rgb || failed=1; fi
    bash "$dir/bind_nitro_key.sh" || true

    if [ "$failed" = 1 ]; then
        echo "NitroSense se instaló, pero falta configurar algo (mira el error de arriba)." >&2
        exit 1
    fi
    echo "Listo. Abre NitroSense desde el menú de aplicaciones."
}

main "$@"
