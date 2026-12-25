mod hardware;

use hardware::{Hardware, Sensors};
use serde::Serialize;
use std::fs;
use std::path::Path;
use tauri::State;

// `command(async)` ejecuta cada comando fuera del hilo principal, para que un
// nvidia-smi o nbfc lento no congele la ventana.

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SystemInfo {
    model: Option<String>,
    simulated: bool,
    fans_ready: bool,
    rgb_driver: bool,
}

/// Con NITROSENSE_SIMULATE=1, o fuera de Linux, la interfaz usa su simulador
/// (src/backend.ts) y no envía ninguna orden al hardware.
fn is_simulated() -> bool {
    !cfg!(target_os = "linux") || std::env::var("NITROSENSE_SIMULATE").is_ok_and(|v| v == "1")
}

#[tauri::command(async)]
fn get_system_info(hw: State<'_, Hardware>) -> SystemInfo {
    SystemInfo {
        model: hw.model(),
        simulated: is_simulated(),
        fans_ready: hw.fans_ready(),
        rgb_driver: hw.rgb_driver(),
    }
}

#[tauri::command(async)]
fn run_setup(hw: State<'_, Hardware>, part: &str) -> Result<String, String> {
    hw.setup(part)
}

#[tauri::command(async)]
fn get_sensors(hw: State<'_, Hardware>) -> Sensors {
    hw.sensors()
}

#[tauri::command(async)]
fn set_fan_speed(hw: State<'_, Hardware>, speed: Option<u8>) -> Result<(), String> {
    hw.set_fan_speed(speed)
}

#[tauri::command(async)]
fn get_power_mode(hw: State<'_, Hardware>) -> Result<String, String> {
    hw.power_mode()
}

#[tauri::command(async)]
fn set_power_mode(hw: State<'_, Hardware>, mode: &str) -> Result<(), String> {
    hw.set_power_mode(mode)
}

#[tauri::command(async)]
fn set_rgb_color(hw: State<'_, Hardware>, r: u8, g: u8, b: u8) -> Result<(), String> {
    hw.set_rgb_color(r, g, b)
}

#[tauri::command(async)]
fn set_rgb_effect(hw: State<'_, Hardware>, mode: u8, speed: u8) -> Result<(), String> {
    hw.set_rgb_effect(mode, speed)
}

#[tauri::command(async)]
fn toggle_autostart(enable: bool) -> Result<(), String> {
    let home = std::env::var_os("HOME").ok_or("No se encontró la carpeta personal")?;
    let dir = Path::new(&home).join(".config/autostart");
    let file = dir.join("nitrosense.desktop");
    let fail = |e: std::io::Error| format!("No se pudo cambiar el inicio automático: {e}");

    if enable {
        fs::create_dir_all(&dir).map_err(fail)?;
        let entry = "[Desktop Entry]\n\
                     Type=Application\n\
                     Exec=nitrosense\n\
                     Hidden=false\n\
                     NoDisplay=false\n\
                     X-GNOME-Autostart-enabled=true\n\
                     Name=NitroSense\n\
                     Comment=Acer Nitro Fan and RGB Control\n";
        fs::write(file, entry).map_err(fail)
    } else if file.exists() {
        fs::remove_file(file).map_err(fail)
    } else {
        Ok(())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(Hardware::system())
        .invoke_handler(tauri::generate_handler![
            get_system_info,
            run_setup,
            get_sensors,
            set_fan_speed,
            get_power_mode,
            set_power_mode,
            set_rgb_color,
            set_rgb_effect,
            toggle_autostart
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
