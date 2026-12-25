# NitroSense for Linux

A native, modern, and fully functional alternative to Acer NitroSense designed specifically for Linux (Ubuntu/Debian). It allows you to control fan speeds, customize RGB keyboard lighting, monitor real-time temperatures, and sync power profiles on Acer Nitro series laptops.

![Dashboard](docs/dashboard.png)

> **Beta:** tested on Ubuntu and Debian with simulated hardware. On a real AN515-57, temperatures, load and fan control work; the RPM reading added in 1.1.2 and RGB lighting still need confirmation. If you have a Nitro, please report how it goes in [Issues](https://github.com/Antony-EQ/NitroSense-Linux/issues).

## Features

- **Fan Control**: Auto, Max, and Custom modes via NBFC. Shows real RPM when the kernel (`acer` hwmon) or the NBFC profile provides them, otherwise the fan percentage reported by NBFC.
- **RGB Keyboard Customization**: For RGB models only: per-zone colors (4 zones), five effects (Breathing, Neon, Wave, Shifting, Zoom), brightness, speed and direction via the `facer` module.
- **Real-time Monitoring**: Temperature, load, GPU clock, RAM and temperature history for Intel and AMD CPUs, and NVIDIA and AMD GPUs.
- **Power Plans**: Switch between power saver, balanced and performance through Linux Power Profiles.
- **Dedicated "N" Key Support**: Launch the app globally by pressing the physical NitroSense button on your keyboard.
- **Modern Interface**: An angular orange-on-black UI inspired by recent NitroSense versions, built with React and Tauri.

## Screenshots

Taken in simulated mode. The interface is in Spanish.

| Monitoring | RGB lighting |
|---|---|
| ![Fan speed and temperature history](docs/monitoring.png) | ![Color, effects and keyboard preview](docs/lighting.png) |

| Automatic setup | Settings |
|---|---|
| ![Banner with the automatic setup button](docs/setup.png) | ![Settings](docs/settings.png) |

---

## Installation

Supported: Ubuntu 22.04 / 24.04 / 26.04, Debian 12 / 13 and derivatives such as Linux Mint (64-bit).

### Graphical

1. Download the latest `.deb` from [Releases](https://github.com/Antony-EQ/NitroSense-Linux/releases) (betas are marked **Pre-release**) and open it with your software installer.
2. Open **NitroSense** and click **Configurar automáticamente**. It asks for your password and sets up everything.

### Terminal

```bash
curl -fsSL https://raw.githubusercontent.com/Antony-EQ/NitroSense-Linux/main/install.sh | bash
```
Or, with a package you already have: `./install.sh NitroSense_1.1.2_amd64.deb`. Add `--rgb` only if your keyboard changes color.

### What the setup does

- Installs [NBFC-Linux](https://github.com/nbfc-linux/nbfc-linux) and selects the profile whose name **exactly** matches your model. If there is none it stops: a similar profile could write to the wrong registers.
- Corrects the AN515-57 and AN517-52 profiles, which always report 100% fan speed, by enabling a fixed copy. The original profile is not modified.
- Tests reading in read-only mode before enabling fan control.
- Binds the "N" key on GNOME. On other desktops, bind the `nitrosense` command in your keyboard settings.

The log is saved in `/var/log/nitrosense-setup.log`.

### RGB keyboards

Some Nitro laptops (including some AN515-57 units) have a fixed-color keyboard, and the firmware does not report which one you have. RGB is therefore off by default: enable **Mi teclado cambia de color (RGB)** in Settings only if yours is RGB. To remove the driver: `sudo bash /usr/lib/nitrosense/setup.sh remove-rgb`.

### Secure Boot

The RGB driver requires Secure Boot to be disabled in the BIOS (F2 on boot). Fan control may require it too; the setup tells you if it does.

---

## Development (Build from Source)

This application is extremely lightweight, built with **Tauri (Rust)** on the backend and **React (TypeScript)** on the frontend.

**Requirements:**
- Node.js (v18+)
- Rust (`curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`)
- WebKit libraries: `sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libssl-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev`

**Run in development mode:**
```bash
npm install
npm run tauri dev
```

**Simulated mode (no Acer or Linux required):**

In a browser, on any OS and without Rust, the UI always runs against a simulated laptop:
```bash
npm install
npm run dev
```
Open `http://localhost:1420`. Add `?fail=` with a comma-separated list of `cpu`, `gpu`, `rpm`, `fans`, `profile`, `power`, `rgb`, `setup` to simulate missing hardware, e.g. `http://localhost:1420/?fail=rpm,rgb`.

To run the desktop app in simulated mode on Linux: `NITROSENSE_SIMULATE=1 npm run tauri dev`.

**Backend tests (no Acer required):**
```bash
cd src-tauri && cargo test
```

**Build the final .deb package:**
```bash
npm run tauri build
```
*(The `.deb` file will be generated in `src-tauri/target/release/bundle/deb/`)*

---
**Disclaimer:** This is an open-source project driven by the community and is not officially affiliated with Acer Inc. Modifying your system's hardware cooling profiles is at your own risk.
