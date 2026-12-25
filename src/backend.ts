import { invoke, isTauri } from "@tauri-apps/api/core";

// null = el dato no se pudo leer. Nunca se sustituye por un valor inventado.
export interface Fan { rpm: number | null; percent: number | null; }

export interface Sensors {
  cpuTemp: number | null;
  gpuTemp: number | null;
  cpuLoad: number | null;
  gpuLoad: number | null;
  gpuClockMhz: number | null;
  systemTemp: number | null;
  ramPercent: number | null;
  cpuFan: Fan;
  gpuFan: Fan;
  fanAuto: boolean | null;
}

export interface SystemInfo {
  model: string | null;
  simulated: boolean;
  fansReady: boolean;
  /** El perfil de NBFC no sabe leer la velocidad; setup("fans") lo corrige */
  fansOutdated: boolean;
  rgbDriver: boolean;
}

/** Los números son los del driver facer; los colores, "#rrggbb". */
export interface Lighting {
  /** 0 fijo, 1 respiración, 2 neón, 3 ola, 4 desplazamiento, 5 zoom */
  mode: number;
  /** Las 4 zonas, de izquierda a derecha (solo en modo fijo) */
  zones: string[];
  /** Color de los efectos que lo admiten */
  color: string;
  /** 0 a 100 */
  brightness: number;
  /** 1 a 9 */
  speed: number;
  /** 1 hacia la izquierda, 2 hacia la derecha */
  direction: number;
}

const toRgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

export type SetupPart = "fans" | "rgb";

export interface Backend {
  getInfo(): Promise<SystemInfo>;
  /** Instala y configura esa parte; devuelve el mensaje para el usuario. */
  setup(part: SetupPart): Promise<string>;
  getSensors(): Promise<Sensors>;
  /** null = control automático */
  setFanSpeed(speed: number | null): Promise<void>;
  getPowerMode(): Promise<string>;
  setPowerMode(mode: string): Promise<void>;
  setLighting(lighting: Lighting): Promise<void>;
  setAutostart(enable: boolean): Promise<void>;
}

const realBackend: Backend = {
  getInfo: () => invoke("get_system_info"),
  setup: part => invoke("run_setup", { part }),
  getSensors: () => invoke("get_sensors"),
  setFanSpeed: speed => invoke("set_fan_speed", { speed }),
  getPowerMode: () => invoke("get_power_mode"),
  setPowerMode: mode => invoke("set_power_mode", { mode }),
  setLighting: ({ zones, color, ...rest }) =>
    invoke("set_lighting", { lighting: { ...rest, zones: zones.map(toRgb), color: toRgb(color) } }),
  setAutostart: enable => invoke("toggle_autostart", { enable }),
};

/**
 * Laptop simulada. La temperatura sigue a la carga y baja con el ventilador.
 * `fail` apaga partes para ver los errores: cpu, gpu, rpm, fans,
 * profile, power, rgb, setup. Como la AN515-57 de teclado fijo, empieza sin driver RGB.
 */
export function createSimulator(fail: Set<string> = new Set()): Backend {
  let fanSpeed: number | null = null;
  let power = "balanced";
  let rgbDriver = false;
  const cpu = { temp: 48, load: 12, fan: 25, maxRpm: 6000 };
  const gpu = { temp: 42, load: 5, fan: 20, maxRpm: 5500 };

  const step = (part: typeof cpu) => {
    const drift = (Math.random() - 0.5) * 16 + (Math.random() < 0.06 ? 45 : 0);
    part.load = Math.min(100, Math.max(2, part.load * 0.9 + 2 + drift));
    const wanted = fanSpeed ?? Math.min(100, Math.max(20, (part.temp - 35) * 1.6));
    part.fan += (wanted - part.fan) * 0.4;
    const heat = power === "performance" ? 0.55 : power === "power-saver" ? 0.3 : 0.45;
    const target = 42 + part.load * heat - part.fan * 0.1;
    part.temp += (target - part.temp) * 0.25;
  };

  const fan = (part: typeof cpu): Fan =>
    fail.has("fans") || fail.has("profile")
      ? { rpm: null, percent: null }
      : {
          rpm: fail.has("rpm") ? null : Math.round((part.fan / 100) * part.maxRpm),
          percent: part.fan,
        };

  const guard = (part: string, message: string) => {
    if (fail.has(part)) throw `${message} (fallo simulado)`;
  };

  return {
    async getInfo() {
      return { model: "Nitro AN515-57", simulated: true, fansReady: !fail.has("fans"), fansOutdated: fail.has("profile"), rgbDriver };
    },
    async setup(part) {
      await new Promise(done => setTimeout(done, 2500));
      guard("setup", "No se pudo descargar. Revisa tu conexión a internet");
      if (part === "rgb") {
        rgbDriver = true;
        return "Driver RGB listo";
      }
      fail.delete("fans");
      fail.delete("profile");
      return "Ventiladores y tecla N configurados";
    },
    async getSensors() {
      step(cpu);
      step(gpu);
      return {
        cpuTemp: fail.has("cpu") ? null : cpu.temp,
        cpuLoad: fail.has("cpu") ? null : cpu.load,
        gpuTemp: fail.has("gpu") ? null : gpu.temp,
        gpuLoad: fail.has("gpu") ? null : gpu.load,
        gpuClockMhz: fail.has("gpu") ? null : 300 + gpu.load * 14,
        systemTemp: fail.has("cpu") ? null : 30 + (cpu.temp + gpu.temp) * 0.08,
        ramPercent: 38 + cpu.load * 0.12,
        cpuFan: fan(cpu),
        gpuFan: fan(gpu),
        fanAuto: fail.has("fans") ? null : fanSpeed === null,
      };
    },
    async setFanSpeed(speed) {
      guard("fans", "nbfc no está instalado");
      fanSpeed = speed;
    },
    async getPowerMode() {
      guard("power", "powerprofilesctl no está instalado");
      return power;
    },
    async setPowerMode(mode) {
      guard("power", "powerprofilesctl no está instalado");
      power = mode;
    },
    async setLighting() { guard("rgb", "El driver RGB (facer) no está instalado"); },
    async setAutostart() {},
  };
}

/** En un navegador siempre simula; en la app lo decide Rust (NITROSENSE_SIMULATE). */
export async function connectBackend(): Promise<Backend> {
  if (isTauri()) {
    const info = await invoke<SystemInfo>("get_system_info");
    if (!info.simulated) return realBackend;
  }
  const fail = new URLSearchParams(window.location.search).get("fail");
  return createSimulator(new Set(fail?.split(",")));
}
