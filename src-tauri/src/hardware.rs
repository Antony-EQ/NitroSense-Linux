//! Acceso al hardware.
//!
//! Regla: si un dato no se puede leer se devuelve `None`, y si una orden falla
//! se devuelve `Err`. Nunca se inventa un valor de reemplazo.
//!
//! La raíz del sistema de archivos y la ejecución de comandos son inyectables
//! para poder probar todo esto sin una Acer.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

const RGB_SCRIPT: &str = "opt/turbo-fan/facer_rgb.py";
const RGB_DEVICE: &str = "dev/acer-gkbbl-static-0";
/// Los instala el paquete .deb (ver bundle.linux.deb.files en tauri.conf.json).
const SETUP_SCRIPT: &str = "usr/lib/nitrosense/setup.sh";
const NITRO_KEY_SCRIPT: &str = "usr/lib/nitrosense/bind_nitro_key.sh";

pub trait Runner: Send + Sync {
    /// Ejecuta un programa y devuelve su stdout, o un mensaje de error legible.
    fn run(&self, program: &str, args: &[&str]) -> Result<String, String>;
}

pub struct SystemRunner;

impl Runner for SystemRunner {
    fn run(&self, program: &str, args: &[&str]) -> Result<String, String> {
        let out = Command::new(program)
            .args(args)
            .output()
            .map_err(|e| match e.kind() {
                ErrorKind::NotFound => format!("{program} no está instalado"),
                _ => format!("No se pudo ejecutar {program}: {e}"),
            })?;
        if out.status.success() {
            return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
        }
        // La última línea es la útil: en un traceback de Python es la excepción.
        let stderr = String::from_utf8_lossy(&out.stderr);
        let detail = stderr.lines().rev().map(str::trim).find(|l| !l.is_empty());
        Err(match detail {
            Some(d) => format!("{program}: {d}"),
            None => format!("{program} falló ({})", out.status),
        })
    }
}

#[derive(Debug, Default, Clone, PartialEq, Serialize)]
pub struct Fan {
    /// RPM reales: del kernel (hwmon) o del registro que lee NBFC.
    pub rpm: Option<u32>,
    /// Porcentaje que informa NBFC.
    pub percent: Option<f32>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sensors {
    pub cpu_temp: Option<f32>,
    pub gpu_temp: Option<f32>,
    pub cpu_load: Option<f32>,
    pub gpu_load: Option<f32>,
    pub gpu_clock_mhz: Option<f32>,
    pub system_temp: Option<f32>,
    pub ram_percent: Option<f32>,
    pub cpu_fan: Fan,
    pub gpu_fan: Fan,
    /// `true` si NBFC controla todos los ventiladores en automático.
    pub fan_auto: Option<bool>,
}

/// Iluminación completa, con los valores del driver facer.
#[derive(Debug, Clone, Deserialize)]
pub struct Lighting {
    /// 0 fijo, 1 respiración, 2 neón, 3 ola, 4 desplazamiento, 5 zoom.
    pub mode: u8,
    /// Colores de las 4 zonas, de izquierda a derecha (solo modo fijo).
    pub zones: [[u8; 3]; 4],
    /// Color de los efectos que lo admiten.
    pub color: [u8; 3],
    /// 0 a 100; 0 apaga la luz.
    pub brightness: u8,
    /// 1 a 9.
    pub speed: u8,
    /// 1 hacia la izquierda, 2 hacia la derecha.
    pub direction: u8,
}

#[derive(Default)]
struct Gpu {
    temp: Option<f32>,
    load: Option<f32>,
    clock_mhz: Option<f32>,
}

#[derive(Debug, Default)]
struct NbfcFan {
    name: String,
    percent: Option<f32>,
    auto: Option<bool>,
}

/// Qué significa el porcentaje que NBFC calcula para un ventilador.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Scale {
    Percent,
    /// Las Nitro guardan las RPM en los registros 19 y 21: 100% son `max` RPM.
    Rpm { max: f32 },
    /// Igual, pero el perfil no declara el rango de lectura y NBFC lo recorta
    /// siempre a 100% (perfiles AN515-57 y AN517-52). setup.sh lo corrige.
    Broken,
}

pub struct Hardware {
    root: PathBuf,
    runner: Box<dyn Runner>,
    /// Última muestra de /proc/stat: (ocupado, total).
    last_cpu: Mutex<Option<(u64, u64)>>,
    /// Evita que dos órdenes al teclado o a los ventiladores se entremezclen.
    write_lock: Mutex<()>,
}

impl Hardware {
    pub fn system() -> Self {
        Self::new("/", Box::new(SystemRunner))
    }

    pub fn new(root: impl Into<PathBuf>, runner: Box<dyn Runner>) -> Self {
        Self {
            root: root.into(),
            runner,
            last_cpu: Mutex::new(None),
            write_lock: Mutex::new(()),
        }
    }

    fn read(&self, path: &str) -> Option<String> {
        read_trimmed(&self.root.join(path))
    }

    pub fn model(&self) -> Option<String> {
        self.read("sys/class/dmi/id/product_name")
            .filter(|s| !s.is_empty())
    }

    pub fn fans_ready(&self) -> bool {
        self.runner.run("nbfc", &["status", "-a"]).is_ok()
    }

    /// El perfil de NBFC en uso no sabe leer la velocidad de los ventiladores.
    pub fn fans_outdated(&self) -> bool {
        self.fan_scales().contains(&Scale::Broken)
    }

    fn fan_scales(&self) -> Vec<Scale> {
        let json = |path: &str| serde_json::from_str::<Value>(&self.read(path)?).ok();
        let Some(service) = json("etc/nbfc/nbfc.json") else { return vec![] };
        let id = service["SelectedConfigId"].as_str().unwrap_or("").trim_end_matches(".json");
        // Mismo orden de búsqueda que NBFC
        let profile = if id.starts_with('/') {
            json(&format!("{}.json", &id[1..]))
        } else {
            json(&format!("var/lib/nbfc/configs/{id}.json"))
                .or_else(|| json(&format!("usr/share/nbfc/configs/{id}.json")))
        };
        profile.as_ref().map(parse_fan_scales).unwrap_or_default()
    }

    /// El driver está cargado. No garantiza que el teclado sea RGB: el
    /// firmware no lo indica, por eso el usuario puede ocultarlo.
    pub fn rgb_driver(&self) -> bool {
        self.root.join(RGB_DEVICE).exists() && self.root.join(RGB_SCRIPT).exists()
    }

    /// Instala y configura una parte ("fans" o "rgb") pidiendo la contraseña.
    pub fn setup(&self, part: &str) -> Result<String, String> {
        if !["fans", "rgb"].contains(&part) {
            return Err(format!("Configuración desconocida: {part}"));
        }
        let script = self.root.join(SETUP_SCRIPT);
        if !script.exists() {
            return Err("Instala el paquete .deb para usar la configuración automática".into());
        }
        self.runner
            .run("pkexec", &["/bin/bash", &script.to_string_lossy(), part])
            .map_err(|e| {
                if e.contains("dismissed") {
                    "Configuración cancelada".into()
                } else {
                    e.trim_start_matches("pkexec: ").to_string()
                }
            })?;
        if part == "rgb" {
            return Ok("Driver RGB listo".into());
        }
        // El atajo es del usuario, no de root, y no es imprescindible.
        let key = self.root.join(NITRO_KEY_SCRIPT);
        Ok(match self.runner.run("bash", &[&key.to_string_lossy()]) {
            Ok(_) => "Ventiladores y tecla N configurados".into(),
            Err(e) => format!(
                "Ventiladores listos. Tecla N: {}",
                e.trim_start_matches("bash: ")
            ),
        })
    }

    pub fn sensors(&self) -> Sensors {
        let gpu = self.gpu();
        let nbfc = self
            .runner
            .run("nbfc", &["status", "-a"])
            .map(|s| parse_nbfc_status(&s))
            .unwrap_or_default();
        let scales = self.fan_scales();
        let autos: Option<Vec<bool>> = nbfc.iter().map(|f| f.auto).collect();

        Sensors {
            cpu_temp: self.cpu_temp(),
            gpu_temp: gpu.temp,
            cpu_load: self.cpu_load(),
            gpu_load: gpu.load,
            gpu_clock_mhz: gpu.clock_mhz,
            system_temp: self.system_temp(),
            ram_percent: self.read("proc/meminfo").and_then(|m| parse_meminfo(&m)),
            cpu_fan: self.fan(&nbfc, &scales, "cpu", 0),
            gpu_fan: self.fan(&nbfc, &scales, "gpu", 1),
            fan_auto: autos
                .filter(|a| !a.is_empty())
                .map(|a| a.iter().all(|&x| x)),
        }
    }

    fn hwmons(&self, names: &[&str]) -> Vec<PathBuf> {
        fs::read_dir(self.root.join("sys/class/hwmon"))
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                read_trimmed(&p.join("name")).is_some_and(|n| names.contains(&n.as_str()))
            })
            .collect()
    }

    fn hwmon(&self, names: &[&str]) -> Option<PathBuf> {
        self.hwmons(names).into_iter().next()
    }

    fn cpu_temp(&self) -> Option<f32> {
        self.hwmon(&["coretemp", "k10temp"])
            .and_then(|p| read_milli(&p.join("temp1_input")))
            // Solo la zona del procesador: thermal_zone0 suele ser otro sensor.
            .or_else(|| self.thermal_zone("x86_pkg_temp"))
    }

    /// Sensor de la placa: el tercero de acer-wmi o, si no, el de ACPI.
    fn system_temp(&self) -> Option<f32> {
        self.hwmon(&["acer"])
            .and_then(|p| read_milli(&p.join("temp3_input")))
            .or_else(|| self.thermal_zone("acpitz"))
    }

    fn thermal_zone(&self, kind: &str) -> Option<f32> {
        fs::read_dir(self.root.join("sys/class/thermal"))
            .ok()?
            .flatten()
            .map(|e| e.path())
            .find(|p| read_trimmed(&p.join("type")).as_deref() == Some(kind))
            .and_then(|p| read_milli(&p.join("temp")))
    }

    /// Carga entre esta lectura y la anterior; la primera no tiene referencia.
    fn cpu_load(&self) -> Option<f32> {
        let now = parse_proc_stat(&self.read("proc/stat")?)?;
        let prev = self.last_cpu.lock().unwrap().replace(now)?;
        let busy = now.0.checked_sub(prev.0)?;
        let total = now.1.checked_sub(prev.1).filter(|&t| t > 0)?;
        Some((busy as f32 / total as f32 * 100.0).clamp(0.0, 100.0))
    }

    fn gpu(&self) -> Gpu {
        // Con una NVIDIA, la GPU AMD es la integrada: no hay que confundirlas.
        if self.has_nvidia() {
            self.nvidia()
        } else {
            self.amdgpu()
        }
    }

    fn has_nvidia(&self) -> bool {
        fs::read_dir(self.root.join("sys/bus/pci/devices"))
            .into_iter()
            .flatten()
            .flatten()
            .any(|e| {
                let is = |file: &str, prefix: &str| {
                    read_trimmed(&e.path().join(file)).is_some_and(|v| v.starts_with(prefix))
                };
                is("vendor", "0x10de") && is("class", "0x03")
            })
    }

    /// Si hay integrada y dedicada, la dedicada es la que tiene más VRAM.
    fn amdgpu(&self) -> Gpu {
        let number = |p: &Path| read_trimmed(p)?.parse::<u64>().ok();
        let card = self
            .hwmons(&["amdgpu"])
            .into_iter()
            .max_by_key(|p| number(&p.join("device/mem_info_vram_total")).unwrap_or(0));
        let Some(card) = card else { return Gpu::default() };
        Gpu {
            temp: read_milli(&card.join("temp1_input")),
            load: number(&card.join("device/gpu_busy_percent")).map(|v| v as f32),
            clock_mhz: number(&card.join("freq1_input")).map(|hz| hz as f32 / 1e6),
        }
    }

    fn nvidia(&self) -> Gpu {
        let out = self.runner.run(
            "nvidia-smi",
            &[
                "--query-gpu=temperature.gpu,utilization.gpu,clocks.current.graphics",
                "--format=csv,noheader,nounits",
            ],
        );
        let Ok(out) = out else { return Gpu::default() };
        let mut values = out
            .lines()
            .next()
            .unwrap_or("")
            .split(',')
            .map(|v| v.trim().parse().ok());
        Gpu {
            temp: values.next().flatten(),
            load: values.next().flatten(),
            clock_mhz: values.next().flatten(),
        }
    }

    fn fan(&self, nbfc: &[NbfcFan], scales: &[Scale], label: &str, index: usize) -> Fan {
        // En acer-wmi, fan1 es CPU y fan2 es GPU.
        let rpm = self
            .hwmon(&["acer"])
            .and_then(|p| read_trimmed(&p.join(format!("fan{}_input", index + 1))))
            .and_then(|s| s.parse().ok());
        // En NBFC se busca por nombre; si los nombres no ayudan, por posición.
        let named = |l: &str| nbfc.iter().position(|f| f.name.to_lowercase().contains(l));
        let position = if named("cpu").is_some() || named("gpu").is_some() {
            named(label)
        } else {
            Some(index)
        };
        let percent = position.and_then(|i| nbfc.get(i)).and_then(|f| f.percent);
        match position.and_then(|i| scales.get(i)).unwrap_or(&Scale::Percent) {
            Scale::Percent => Fan { rpm, percent },
            Scale::Rpm { max } => Fan {
                rpm: rpm.or(percent.map(|p| (p / 100.0 * max).round() as u32)),
                percent,
            },
            Scale::Broken => Fan { rpm, percent: None },
        }
    }

    /// `None` devuelve el control automático a NBFC.
    pub fn set_fan_speed(&self, speed: Option<u8>) -> Result<(), String> {
        let _guard = self.write_lock.lock().unwrap();
        match speed {
            None => self.runner.run("nbfc", &["set", "-a"]),
            Some(s) => self
                .runner
                .run("nbfc", &["set", "-s", &s.min(100).to_string()]),
        }
        .map(drop)
    }

    pub fn power_mode(&self) -> Result<String, String> {
        let mode = self.runner.run("powerprofilesctl", &["get"])?;
        match mode.trim() {
            "" => Err("powerprofilesctl no devolvió ningún perfil".into()),
            m => Ok(m.to_string()),
        }
    }

    pub fn set_power_mode(&self, mode: &str) -> Result<(), String> {
        if !["performance", "balanced", "power-saver"].contains(&mode) {
            return Err(format!("Plan de energía desconocido: {mode}"));
        }
        self.runner.run("powerprofilesctl", &["set", mode]).map(drop)
    }

    fn rgb(&self, args: &[&str]) -> Result<(), String> {
        let script = self.root.join(RGB_SCRIPT);
        if !script.exists() {
            return Err("El driver RGB (facer) no está instalado".into());
        }
        let script = script.to_string_lossy();
        let mut full = vec![script.as_ref()];
        full.extend_from_slice(args);
        self.runner.run("python3", &full).map(drop)
    }

    pub fn set_lighting(&self, l: &Lighting) -> Result<(), String> {
        if l.mode > 5 || !(1..=2).contains(&l.direction) {
            return Err("Efecto de iluminación desconocido".into());
        }
        let _guard = self.write_lock.lock().unwrap();
        let brightness = l.brightness.min(100).to_string();
        if l.mode == 0 {
            for (zone, color) in (1..=4).zip(l.zones) {
                let (zone, [r, g, b]) = (zone.to_string(), color.map(|c| c.to_string()));
                self.rgb(&[
                    "-m", "0", "-z", &zone, "-b", &brightness, "-cR", &r, "-cG", &g, "-cB", &b,
                ])?;
            }
            return Ok(());
        }
        let [mode, speed, direction] =
            [l.mode, l.speed.clamp(1, 9), l.direction].map(|v| v.to_string());
        let [r, g, b] = l.color.map(|c| c.to_string());
        self.rgb(&[
            "-m", &mode, "-s", &speed, "-b", &brightness, "-d", &direction, "-cR", &r, "-cG", &g,
            "-cB", &b,
        ])
    }
}

fn read_trimmed(path: &Path) -> Option<String> {
    fs::read_to_string(path).ok().map(|s| s.trim().to_string())
}

fn read_milli(path: &Path) -> Option<f32> {
    read_trimmed(path)?.parse::<f32>().ok().map(|m| m / 1000.0)
}

fn parse_proc_stat(stat: &str) -> Option<(u64, u64)> {
    // user nice system idle iowait irq softirq steal (guest ya va incluido en user)
    let v: Vec<u64> = stat
        .lines()
        .next()?
        .strip_prefix("cpu ")?
        .split_whitespace()
        .take(8)
        .map(|n| n.parse().ok())
        .collect::<Option<_>>()?;
    let total: u64 = v.iter().sum();
    let idle = v.get(3)? + v.get(4).unwrap_or(&0);
    Some((total - idle, total))
}

fn parse_meminfo(info: &str) -> Option<f32> {
    let field = |name: &str| {
        let line = info.lines().find_map(|l| l.strip_prefix(name))?;
        line.split_whitespace().next()?.parse::<f32>().ok()
    };
    let total = field("MemTotal:").filter(|&t| t > 0.0)?;
    Some((1.0 - field("MemAvailable:")? / total) * 100.0)
}

fn parse_fan_scales(profile: &Value) -> Vec<Scale> {
    let words = profile["ReadWriteWords"].as_bool().unwrap_or(false);
    let fans = profile["FanConfigurations"].as_array();
    fans.into_iter()
        .flatten()
        .map(|f| {
            let rpm_register = matches!(f["ReadRegister"].as_u64(), Some(19 | 21));
            if !rpm_register || !f["ReadWords"].as_bool().unwrap_or(words) {
                return Scale::Percent;
            }
            let own_range = f["IndependentReadMinMaxValues"].as_bool().unwrap_or(false);
            match f["MaxSpeedValueRead"].as_f64() {
                Some(max) if own_range && max > 255.0 => Scale::Rpm { max: max as f32 },
                _ => Scale::Broken,
            }
        })
        .collect()
}

fn parse_nbfc_status(out: &str) -> Vec<NbfcFan> {
    let mut fans: Vec<NbfcFan> = Vec::new();
    for (key, value) in out.lines().filter_map(|l| l.split_once(':')) {
        let value = value.trim();
        if key.trim() == "Fan Display Name" {
            fans.push(NbfcFan {
                name: value.to_string(),
                ..Default::default()
            });
        } else if let Some(fan) = fans.last_mut() {
            match key.trim() {
                "Current Fan Speed" => fan.percent = value.parse().ok(),
                "Auto Control Enabled" => fan.auto = value.parse().ok(),
                _ => {}
            }
        }
    }
    fans
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::Arc;

    // Formato tomado de src/client/cmd_status.c de nbfc-linux.
    const NBFC: &str = "\
Read-only                : false
Selected Config Name     : Acer Nitro AN515-57

Fan Display Name         : CPU fan
Temperature              : 61.00
Critical Temperature     : 95.00
Auto Control Enabled     : true
Critical Mode Enabled    : false
Current Fan Speed        : 44.00
Target Fan Speed         : 47.00
Fan Speed Steps          : 100

Fan Display Name         : GPU fan
Temperature              : 50.00
Critical Temperature     : 95.00
Auto Control Enabled     : true
Critical Mode Enabled    : false
Current Fan Speed        : 35.50
Target Fan Speed         : 35.00
Fan Speed Steps          : 100
";

    type Calls = Arc<Mutex<Vec<String>>>;

    /// Responde según el programa; los que no figuran "no están instalados".
    struct FakeRunner {
        replies: Vec<(&'static str, Result<&'static str, &'static str>)>,
        calls: Calls,
    }

    impl Runner for FakeRunner {
        fn run(&self, program: &str, args: &[&str]) -> Result<String, String> {
            self.calls
                .lock()
                .unwrap()
                .push(format!("{program} {}", args.join(" ")));
            match self.replies.iter().find(|(p, _)| *p == program) {
                Some((_, r)) => r.map(String::from).map_err(String::from),
                None => Err(format!("{program} no está instalado")),
            }
        }
    }

    struct Fixture {
        root: PathBuf,
        hw: Hardware,
        calls: Calls,
    }

    impl Fixture {
        fn new(replies: Vec<(&'static str, Result<&'static str, &'static str>)>) -> Self {
            static N: AtomicU32 = AtomicU32::new(0);
            let root = std::env::temp_dir().join(format!(
                "nitrosense-test-{}-{}",
                std::process::id(),
                N.fetch_add(1, Ordering::Relaxed)
            ));
            let calls = Calls::default();
            let runner = FakeRunner {
                replies,
                calls: calls.clone(),
            };
            let hw = Hardware::new(&root, Box::new(runner));
            Self { root, hw, calls }
        }

        fn file(&self, path: &str, content: &str) {
            let p = self.root.join(path);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, content).unwrap();
        }
    }

    fn add_nvidia(f: &Fixture) {
        f.file("sys/bus/pci/devices/0000:01:00.0/vendor", "0x10de\n");
        f.file("sys/bus/pci/devices/0000:01:00.0/class", "0x030200\n");
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn sin_hardware_no_inventa_datos() {
        let f = Fixture::new(vec![]);
        assert_eq!(f.hw.sensors(), Sensors::default());
        assert_eq!(f.hw.model(), None);
        assert!(f.hw.power_mode().is_err());
    }

    #[test]
    fn lee_todos_los_sensores() {
        let f = Fixture::new(vec![("nvidia-smi", Ok("52, 17, 1410\n")), ("nbfc", Ok(NBFC))]);
        add_nvidia(&f);
        f.file("sys/class/hwmon/hwmon0/name", "nvme\n");
        f.file("sys/class/hwmon/hwmon12/name", "coretemp\n");
        f.file("sys/class/hwmon/hwmon12/temp1_input", "61500\n");
        f.file("sys/class/hwmon/hwmon3/name", "acer\n");
        f.file("sys/class/hwmon/hwmon3/fan1_input", "3120\n");
        f.file("sys/class/hwmon/hwmon3/fan2_input", "0\n");
        f.file("sys/class/hwmon/hwmon3/temp3_input", "39000\n");
        f.file("proc/meminfo", "MemTotal: 16000 kB\nMemFree: 1000 kB\nMemAvailable: 12000 kB\n");
        let s = f.hw.sensors();
        assert_eq!(s.cpu_temp, Some(61.5));
        assert_eq!((s.gpu_temp, s.gpu_load), (Some(52.0), Some(17.0)));
        assert_eq!(s.gpu_clock_mhz, Some(1410.0));
        assert_eq!((s.system_temp, s.ram_percent), (Some(39.0), Some(25.0)));
        assert_eq!(s.cpu_fan, Fan { rpm: Some(3120), percent: Some(44.0) });
        assert_eq!(s.gpu_fan, Fan { rpm: Some(0), percent: Some(35.5) });
        assert_eq!(s.fan_auto, Some(true));
    }

    fn select_profile(f: &Fixture, path: &str, range: &str) {
        f.file("etc/nbfc/nbfc.json", r#"{"SelectedConfigId": "Acer Nitro AN515-57"}"#);
        let fan = |reg| format!(r#"{{"ReadRegister": {reg}, "MaxSpeedValue": 100, {range}}}"#);
        f.file(
            &format!("{path}/Acer Nitro AN515-57.json"),
            &format!(
                r#"{{"ReadWriteWords": true, "FanConfigurations": [{}, {}]}}"#,
                fan(19),
                fan(21)
            ),
        );
    }

    #[test]
    fn perfil_sin_rango_no_muestra_un_100_falso() {
        let status: &str = "Fan Display Name : CPU fan\nCurrent Fan Speed : 100.00\n\
                            Fan Display Name : GPU fan\nCurrent Fan Speed : 100.00\n";
        let f = Fixture::new(vec![("nbfc", Ok(status))]);
        assert!(!f.hw.fans_outdated());
        let broken = r#""IndependentReadMinMaxValues": false, "MaxSpeedValueRead": 0"#;
        select_profile(&f, "usr/share/nbfc/configs", broken);
        assert!(f.hw.fans_outdated());
        let s = f.hw.sensors();
        assert_eq!((s.cpu_fan, s.gpu_fan), (Fan::default(), Fan::default()));
    }

    #[test]
    fn perfil_corregido_da_rpm_reales() {
        let status: &str = "Fan Display Name : CPU fan\nCurrent Fan Speed : 28.07\n\
                            Fan Display Name : GPU fan\nCurrent Fan Speed : 0.00\n";
        let f = Fixture::new(vec![("nbfc", Ok(status))]);
        let fixed = r#""IndependentReadMinMaxValues": true, "MaxSpeedValueRead": 7317"#;
        select_profile(&f, "var/lib/nbfc/configs", fixed);
        assert!(!f.hw.fans_outdated());
        let s = f.hw.sensors();
        assert_eq!((s.cpu_fan.rpm, s.gpu_fan.rpm), (Some(2054), Some(0)));
    }

    #[test]
    fn sin_rpm_del_kernel_solo_hay_porcentaje() {
        let f = Fixture::new(vec![("nbfc", Ok(NBFC))]);
        assert_eq!(f.hw.sensors().cpu_fan, Fan { rpm: None, percent: Some(44.0) });
    }

    #[test]
    fn un_solo_ventilador_cpu_no_se_repite_como_gpu() {
        let f = Fixture::new(vec![(
            "nbfc",
            Ok("Fan Display Name : CPU fan\nCurrent Fan Speed : 30.00\n"),
        )]);
        let s = f.hw.sensors();
        assert_eq!(s.cpu_fan.percent, Some(30.0));
        assert_eq!(s.gpu_fan.percent, None);
    }

    #[test]
    fn valor_gpu_no_soportado_es_none() {
        let f = Fixture::new(vec![("nvidia-smi", Ok("48, [N/A]\n"))]);
        add_nvidia(&f);
        let s = f.hw.sensors();
        assert_eq!((s.gpu_temp, s.gpu_load), (Some(48.0), None));
    }

    #[test]
    fn equipo_todo_amd() {
        let f = Fixture::new(vec![]);
        f.file("sys/class/hwmon/hwmon1/name", "k10temp\n");
        f.file("sys/class/hwmon/hwmon1/temp1_input", "55250\n");
        // Integrada y dedicada: debe elegir la dedicada
        for (n, vram, temp, busy) in [(2, "536870912", "41000", "3"), (3, "8573157376", "63000", "87")] {
            let dir = format!("sys/class/hwmon/hwmon{n}");
            f.file(&format!("{dir}/name"), "amdgpu\n");
            f.file(&format!("{dir}/temp1_input"), temp);
            f.file(&format!("{dir}/device/mem_info_vram_total"), vram);
            f.file(&format!("{dir}/device/gpu_busy_percent"), busy);
            f.file(&format!("{dir}/freq1_input"), "2100000000");
        }
        let s = f.hw.sensors();
        assert_eq!(s.cpu_temp, Some(55.25));
        assert_eq!((s.gpu_temp, s.gpu_load), (Some(63.0), Some(87.0)));
        assert_eq!(s.gpu_clock_mhz, Some(2100.0));
    }

    #[test]
    fn ryzen_con_nvidia_no_muestra_la_integrada() {
        let f = Fixture::new(vec![]);
        add_nvidia(&f);
        f.file("sys/class/hwmon/hwmon2/name", "amdgpu\n");
        f.file("sys/class/hwmon/hwmon2/temp1_input", "41000\n");
        assert_eq!(f.hw.sensors().gpu_temp, None);
    }

    #[test]
    fn configuracion_automatica() {
        let f = Fixture::new(vec![("pkexec", Ok("")), ("bash", Ok(""))]);
        assert!(f.hw.setup("fans").unwrap_err().contains(".deb"));
        f.file(SETUP_SCRIPT, "");
        assert!(f.hw.setup("otra; cosa").is_err());
        assert!(f.calls.lock().unwrap().is_empty());
        f.hw.setup("fans").unwrap();
        let calls = f.calls.lock().unwrap();
        assert!(calls[0].starts_with("pkexec /bin/bash ") && calls[0].ends_with("setup.sh fans"));
        assert!(calls[1].ends_with("bind_nitro_key.sh"));
    }

    #[test]
    fn configuracion_cancelada() {
        let f = Fixture::new(vec![(
            "pkexec",
            Err("pkexec: Error executing command as another user: Request dismissed"),
        )]);
        f.file(SETUP_SCRIPT, "");
        assert_eq!(f.hw.setup("rgb"), Err("Configuración cancelada".into()));
    }

    #[test]
    fn zona_termica_solo_si_es_del_cpu() {
        let f = Fixture::new(vec![]);
        f.file("sys/class/thermal/thermal_zone0/type", "acpitz\n");
        f.file("sys/class/thermal/thermal_zone0/temp", "27800\n");
        let s = f.hw.sensors();
        assert_eq!((s.cpu_temp, s.system_temp), (None, Some(27.8)));
        f.file("sys/class/thermal/thermal_zone5/type", "x86_pkg_temp\n");
        f.file("sys/class/thermal/thermal_zone5/temp", "58000\n");
        assert_eq!(f.hw.sensors().cpu_temp, Some(58.0));
    }

    #[test]
    fn carga_cpu_por_diferencia() {
        let f = Fixture::new(vec![]);
        f.file("proc/stat", "cpu  100 0 100 700 100 0 0 0 0 0\ncpu0 1 1 1 1\n");
        assert_eq!(f.hw.sensors().cpu_load, None);
        f.file("proc/stat", "cpu  120 0 105 770 105 0 0 0 0 0\n");
        assert_eq!(f.hw.sensors().cpu_load, Some(25.0));
    }

    #[test]
    fn ordenes_de_ventilador() {
        let f = Fixture::new(vec![("nbfc", Ok(""))]);
        f.hw.set_fan_speed(None).unwrap();
        f.hw.set_fan_speed(Some(60)).unwrap();
        f.hw.set_fan_speed(Some(200)).unwrap();
        assert_eq!(
            *f.calls.lock().unwrap(),
            ["nbfc set -a", "nbfc set -s 60", "nbfc set -s 100"]
        );
    }

    #[test]
    fn los_fallos_llegan_como_error() {
        let f = Fixture::new(vec![("nbfc", Err("nbfc: Service not running"))]);
        assert_eq!(
            f.hw.set_fan_speed(Some(50)),
            Err("nbfc: Service not running".into())
        );
        assert!(f.hw.set_power_mode("performance").is_err());
        assert!(f.hw.set_power_mode("turbo").is_err());
        assert!(f.hw.set_lighting(&lighting(0)).unwrap_err().contains("facer"));
    }

    fn lighting(mode: u8) -> Lighting {
        Lighting {
            mode,
            zones: [[1, 1, 1], [2, 2, 2], [3, 3, 3], [4, 5, 6]],
            color: [0, 210, 255],
            brightness: 60,
            speed: 7,
            direction: 2,
        }
    }

    #[test]
    fn cada_zona_lleva_su_color() {
        let f = Fixture::new(vec![("python3", Ok(""))]);
        f.file(RGB_SCRIPT, "");
        f.hw.set_lighting(&lighting(0)).unwrap();
        let calls = f.calls.lock().unwrap();
        assert_eq!(calls.len(), 4);
        assert!(calls[0].ends_with("-m 0 -z 1 -b 60 -cR 1 -cG 1 -cB 1"));
        assert!(calls[3].ends_with("-m 0 -z 4 -b 60 -cR 4 -cG 5 -cB 6"));
    }

    #[test]
    fn el_efecto_lleva_todos_sus_ajustes() {
        let f = Fixture::new(vec![("python3", Ok(""))]);
        f.file(RGB_SCRIPT, "");
        f.hw.set_lighting(&lighting(5)).unwrap();
        let extreme = Lighting { brightness: 255, speed: 0, ..lighting(3) };
        f.hw.set_lighting(&extreme).unwrap();
        assert!(f.hw.set_lighting(&lighting(6)).is_err());
        let calls = f.calls.lock().unwrap();
        assert_eq!(calls.len(), 2);
        assert!(calls[0].ends_with("-m 5 -s 7 -b 60 -d 2 -cR 0 -cG 210 -cB 255"));
        assert!(calls[1].contains("-m 3 -s 1 -b 100 -d 2"));
    }

    #[cfg(unix)]
    #[test]
    fn runner_real_distingue_fallos() {
        let r = SystemRunner;
        assert_eq!(r.run("echo", &["hola"]), Ok("hola\n".into()));
        assert_eq!(r.run("sh", &["-c", "echo malo >&2; exit 3"]), Err("sh: malo".into()));
        assert_eq!(
            r.run("no-existe-xyz", &[]),
            Err("no-existe-xyz no está instalado".into())
        );
    }
}
