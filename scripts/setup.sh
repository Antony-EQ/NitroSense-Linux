#!/bin/bash
# Configura el hardware para NitroSense. Lo ejecuta la app (con pkexec) o install.sh (con sudo).
#   setup.sh fans        instala NBFC y activa el perfil exacto de este modelo
#   setup.sh rgb         instala el driver facer (solo teclados RGB)
#   setup.sh remove-rgb  quita el driver facer
set -Eeuo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export DEBIAN_FRONTEND=noninteractive

NBFC_VERSION=1.3.0
NBFC_URL=https://github.com/nbfc-linux/nbfc-linux/releases/download/$NBFC_VERSION
FACER_URL=https://github.com/JafarAkhondali/acer-predator-turbo-and-rgb-keyboard-linux-module.git
FACER_COMMIT=e97bb6354e4366c0d97121bedec19d536323108d
FACER_DIR=/opt/turbo-fan
LOG=/var/log/nitrosense-setup.log
DMI=${NITROSENSE_DMI:-/sys/class/dmi/id}

[ "$(id -u)" -eq 0 ] || { echo "Este script necesita permisos de administrador (sudo)" >&2; exit 1; }

# El detalle va al registro; el usuario solo ve el progreso y el error final.
exec 3>&1 4>&2 >>"$LOG" 2>&1
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
trap 'echo "Falló un paso de la configuración. Detalles en $LOG" >&4' ERR
say() { echo "==> $*" >&3; echo "==> $*"; }
die() { echo "$*" >&4; echo "ERROR: $*"; exit 1; }

apt_install() {
    apt-get -o DPkg::Lock::Timeout=120 update ||
        say "Aviso: no se pudieron actualizar todos los repositorios"
    apt-get -o DPkg::Lock::Timeout=120 install -y "$@" ||
        die "No se pudieron instalar los paquetes necesarios. Detalles en $LOG"
}

secure_boot() {
    local var
    for var in /sys/firmware/efi/efivars/SecureBoot-*; do
        [ -e "$var" ] && [ "$(od -An -t u1 -j 4 -N 1 "$var" | tr -d ' ')" = 1 ] && return 0
    done
    return 1
}

check_model() {
    local vendor
    vendor=$(cat "$DMI/sys_vendor" 2>/dev/null || true)
    MODEL=$(cat "$DMI/product_name" 2>/dev/null || true)
    case "$vendor/$MODEL" in
        [Aa]cer*/*Nitro*) say "Modelo detectado: Acer $MODEL" ;;
        *) die "Este equipo no es una Acer Nitro (${vendor:-?} ${MODEL:-?}). No se cambió nada" ;;
    esac
}

install_nbfc() {
    if command -v nbfc >/dev/null; then
        say "NBFC ya está instalado"
        return
    fi
    [ "$(dpkg --print-architecture)" = amd64 ] || die "Solo hay soporte para equipos de 64 bits (amd64)"
    local codename file sum
    codename=$(. /etc/os-release; echo "${UBUNTU_CODENAME:-${DEBIAN_CODENAME:-${VERSION_CODENAME:-}}}")
    case "$codename" in
        jammy)    file=ubuntu-jammy     sum=ffc9d2b93fe09918c643afd0c7ce99bf041d6dc10eec2c10a539893330f715a7 ;;
        noble)    file=ubuntu-noble     sum=914a34c24a6d59f571881120938c064b75ddcb7cc2ddce831bd435c0b2e8a5f0 ;;
        resolute) file=ubuntu-resolute  sum=4ab479e91ad926a3ed3e524a33a7f16e77dec46d9d359f8d8b98639875f846a2 ;;
        bookworm) file=debian-bookworm  sum=70768587d539b0649d7b1b9065834da51da983e09e090a4804be4e9f5b06a910 ;;
        trixie)   file=debian-trixie    sum=473fe644e0a20988dd207cd99fb572aaa0d00752ed5dfefa2b136e7605be25c1 ;;
        *) die "No hay un paquete de NBFC para esta distribución (${codename:-desconocida}). Compatibles: Ubuntu 22.04/24.04/26.04, Debian 12/13 y derivadas como Mint" ;;
    esac
    say "Descargando NBFC $NBFC_VERSION"
    curl -fsSL --retry 3 -o "$TMP/nbfc.deb" "$NBFC_URL/${file}-nbfc-linux_${NBFC_VERSION}_amd64.deb" ||
        die "No se pudo descargar NBFC. Revisa tu conexión a internet"
    echo "$sum  $TMP/nbfc.deb" | sha256sum -c - || die "La descarga de NBFC no es válida. No se instaló"
    chmod 755 "$TMP"
    say "Instalando NBFC"
    apt_install "$TMP/nbfc.deb"
}

nbfc_responds() {
    local i
    for i in $(seq 15); do
        nbfc status -a && return 0
        sleep 1
    done
    return 1
}

# Los perfiles AN515-57 y AN517-52 no declaran el rango de lectura: el registro
# guarda RPM, pero NBFC lo compara con 100 e informa siempre 100%. Se activa una
# copia corregida; el original no se toca. El máximo se fija en 7500 RPM.
fix_profile() {
    local fixed
    fixed=$(python3 - <<'PY'
import json, os
folders = ["/var/lib/nbfc/configs", "/usr/share/nbfc/configs"]
selected = json.load(open("/etc/nbfc/nbfc.json"))["SelectedConfigId"].removesuffix(".json")
paths = [os.path.join(folder, selected + ".json") for folder in folders]
profile = json.load(open(next(p for p in paths if os.path.exists(p))))
words = profile.get("ReadWriteWords", False)
changed = False
for fan in profile["FanConfigurations"]:
    if fan.get("ReadRegister") in (19, 21) and fan.get("ReadWords", words):
        if not (fan.get("IndependentReadMinMaxValues") and fan.get("MaxSpeedValueRead", 0) > 255):
            fan.update(IndependentReadMinMaxValues=True, MinSpeedValueRead=0, MaxSpeedValueRead=7500)
            changed = True
if changed:
    name = os.path.basename(selected) + " (NitroSense)"
    os.makedirs(folders[0], exist_ok=True)
    path = os.path.join(folders[0], name + ".json")
    with open(path, "w") as f:
        json.dump(profile, f, indent=1)
    os.chmod(path, 0o644)
    print(name)
PY
    ) || { say "Aviso: no se pudo revisar el perfil de NBFC"; return 0; }
    [ -n "$fixed" ] || return 0
    nbfc config --set "$fixed" || die "No se pudo activar el perfil corregido. Detalles en $LOG"
    say "Lectura de velocidad corregida para este modelo"
}

setup_fans() {
    check_model
    install_nbfc
    if grep -qs '"SelectedConfigId"' /etc/nbfc/nbfc.json; then
        say "Se conserva el perfil de NBFC que ya estaba configurado"
    else
        # Solo el nombre exacto: un perfil parecido puede escribir en registros equivocados.
        local profile="Acer ${MODEL#Acer }"
        # Sin -q: cerraría la tubería antes de tiempo y pipefail lo vería como error.
        nbfc config --list | grep -Fx -- "$profile" ||
            die "NBFC no tiene un perfil para $profile. No se activó el control de ventiladores para no arriesgar el equipo"
        nbfc config --set "$profile" || die "No se pudo activar el perfil $profile. Detalles en $LOG"
        say "Perfil activado: $profile"
    fi

    fix_profile

    local hint=""
    if secure_boot; then hint=" Secure Boot está activado y suele ser la causa: desactívalo en la BIOS (F2 al encender)"; fi

    say "Probando la lectura sin tocar los ventiladores"
    systemctl stop nbfc_service || true
    if ! { nbfc start --read-only && nbfc_responds; }; then
        nbfc stop || true
        die "NBFC no pudo leer los ventiladores.$hint Detalles en $LOG"
    fi
    nbfc stop || true

    say "Activando el control de ventiladores"
    if ! { systemctl enable nbfc_service && systemctl restart nbfc_service && nbfc_responds; }; then
        systemctl disable --now nbfc_service || true
        die "El servicio de ventiladores no arrancó.$hint Detalles en $LOG"
    fi
    say "Control de ventiladores listo"
}

remove_rgb() {
    if [ -f "$FACER_DIR/install_service.sh" ]; then
        (cd "$FACER_DIR" && bash ./install_service.sh remove) || true
    fi
    rmmod facer || true
    modprobe acer_wmi || true
}

setup_rgb() {
    check_model
    if secure_boot; then
        die "Secure Boot bloquea el driver RGB. Desactívalo en la BIOS (F2 al encender) y vuelve a intentarlo"
    fi
    say "Instalando herramientas de compilación"
    apt_install build-essential git rsync kmod "linux-headers-$(uname -r)"
    say "Descargando el driver RGB"
    git clone "$FACER_URL" "$TMP/facer" || die "No se pudo descargar el driver RGB. Revisa tu conexión a internet"
    git -C "$TMP/facer" checkout --detach "$FACER_COMMIT"
    say "Compilando el driver RGB"
    # El servicio compila en segundo plano: solo cuenta como listo si aparece el dispositivo.
    (cd "$TMP/facer" && bash ./install_service.sh) || true
    local i
    for i in $(seq 90); do
        [ -e /dev/acer-gkbbl-static-0 ] && { say "Driver RGB listo"; return; }
        sleep 1
    done
    journalctl -u turbo-fan -n 80 --no-pager || true
    remove_rgb
    die "El driver RGB no funcionó en este equipo y se desinstaló. Detalles en $LOG"
}

echo "--- $(date) $*"
case "${1:-}" in
    fans) setup_fans ;;
    rgb) setup_rgb ;;
    remove-rgb) remove_rgb; say "Driver RGB desinstalado" ;;
    *) die "Uso: setup.sh fans|rgb|remove-rgb" ;;
esac
