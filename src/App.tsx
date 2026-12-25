import { useState, useEffect, useRef } from "react";
import type { Backend, Sensors, SetupPart, SystemInfo } from "./backend";
import { KeyboardPreview } from "./Keyboard";
import { Dial, Emblem, FanGauge, Frame, HISTORY_LEN, MonitorGraph, NO_DATA, Ring, Tile } from "./widgets";
import "./App.css";

type View = "home" | "monitor" | "lighting" | "settings";

interface ToastItem { id: number; message: string; removing: boolean; error: boolean; }

const POWER_MODES = [
  { mode: "power-saver", label: "Ahorro" },
  { mode: "balanced", label: "Equilibrio" },
  { mode: "performance", label: "Rendimiento" },
];

const FAN_MODES = [
  { mode: "auto", label: "Auto" },
  { mode: "max", label: "Máximo" },
  { mode: "custom", label: "Manual" },
];

function App({ backend, initialInfo }: { backend: Backend; initialInfo: SystemInfo }) {
  const [info, setInfo] = useState(initialInfo);
  const [settingUp, setSettingUp] = useState<SetupPart | null>(null);
  // El firmware no indica si el teclado es RGB: por defecto, solo si ya hay driver
  const [rgbKeyboard, setRgbKeyboard] = useState(() => {
    const saved = localStorage.getItem("rgbKeyboard");
    return saved === null ? initialInfo.rgbDriver : saved === "true";
  });
  const [view, setView] = useState<View>("home");
  const [fanMode, setFanMode] = useState<string | null>(null);
  const [customFanSpeed, setCustomFanSpeed] = useState(75);
  const [powerMode, setPowerMode] = useState<string | null>(null);
  const [powerError, setPowerError] = useState(false);

  const [sensors, setSensors] = useState<Sensors | null>(null);
  const [cpuHistory, setCpuHistory] = useState<(number | null)[]>(new Array(HISTORY_LEN).fill(null));
  const [gpuHistory, setGpuHistory] = useState<(number | null)[]>(new Array(HISTORY_LEN).fill(null));

  const [useFahrenheit, setUseFahrenheit] = useState(false);
  const [autoStart, setAutoStart] = useState(false);

  const [rgbEffect, setRgbEffect] = useState<number | null>(null);
  const [selectedColor, setSelectedColor] = useState(() => localStorage.getItem("rgbColor") ?? "#ff0000");

  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const toastId = useRef(0);
  const fanTimer = useRef<number>();
  const rgbTimer = useRef<number>();

  // Toast: aparece 2.2s (los errores 5s), sale con animación
  const showToast = (message: string, error = false) => {
    const id = ++toastId.current;
    setToasts(prev => [...prev, { id, message, removing: false, error }]);
    setTimeout(() => {
      setToasts(prev => prev.map(t => t.id === id ? { ...t, removing: true } : t));
      setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 320);
    }, error ? 5000 : 2200);
  };

  // Ejecuta una orden y avisa si falla. Devuelve si tuvo éxito.
  const attempt = async (action: Promise<void>) => {
    try {
      await action;
      return true;
    } catch (e) {
      showToast(String(e), true);
      return false;
    }
  };

  // Lectura de sensores cada 2 s, sin solapar lecturas lentas
  useEffect(() => {
    let busy = false;
    let active = true;
    const poll = async () => {
      if (busy) return;
      busy = true;
      let next: Sensors | null = null;
      try {
        next = await backend.getSensors();
      } catch (e) {
        console.error("Sensor read failed:", e);
      }
      busy = false;
      if (!active) return;
      setSensors(next);
      setCpuHistory(p => [...p.slice(1), next?.cpuTemp ?? null]);
      setGpuHistory(p => [...p.slice(1), next?.gpuTemp ?? null]);
    };
    poll();
    const id = setInterval(poll, 2000);
    return () => { active = false; clearInterval(id); };
  }, [backend]);

  const sendFanMode = (mode: string, speed: number) =>
    attempt(backend.setFanSpeed(mode === "auto" ? null : mode === "max" ? 100 : speed));

  // Restaurar estado al arrancar
  useEffect(() => {
    if (rgbKeyboard && info.rgbDriver && localStorage.getItem("rgbColor")) applyRgbColor(selectedColor);
    backend.getPowerMode().then(setPowerMode).catch(() => setPowerError(true));

    const fm = localStorage.getItem("fanMode");
    const fs = parseInt(localStorage.getItem("customFanSpeed") ?? "75", 10);
    setCustomFanSpeed(fs);
    if (fm && info.fansReady) sendFanMode(fm, fs).then(ok => { if (ok) setFanMode(fm); });

    setUseFahrenheit(localStorage.getItem("useFahrenheit") === "true");
    setAutoStart(localStorage.getItem("autoStart") === "true");
  }, []);

  // El modo solo se marca como activo si la orden funcionó
  const applyFanMode = async (mode: string) => {
    clearTimeout(fanTimer.current);
    if (!await sendFanMode(mode, customFanSpeed)) return;
    setFanMode(mode);
    localStorage.setItem("fanMode", mode);
    showToast(`Ventilador: ${FAN_MODES.find(m => m.mode === mode)?.label}`);
  };

  // Al arrastrar solo se envía el último valor
  const changeFanSpeed = (speed: number) => {
    setCustomFanSpeed(speed);
    localStorage.setItem("customFanSpeed", String(speed));
    clearTimeout(fanTimer.current);
    fanTimer.current = window.setTimeout(() => sendFanMode("custom", speed), 200);
  };

  const applyPowerMode = async (mode: string, label: string) => {
    if (!await attempt(backend.setPowerMode(mode))) return;
    setPowerMode(mode);
    setPowerError(false);
    showToast(`Plan de energía: ${label}`);
  };

  const applyRgbColor = (hex: string) => {
    setSelectedColor(hex);
    setRgbEffect(null);
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    clearTimeout(rgbTimer.current);
    rgbTimer.current = window.setTimeout(() => {
      attempt(backend.setRgbColor(r, g, b)).then(ok => { if (ok) localStorage.setItem("rgbColor", hex); });
    }, 150);
  };

  const applyRgbEffect = async (mode: number, speed: number, label: string) => {
    // Desactivar el efecto devuelve el teclado al color estático
    if (rgbEffect === mode) return applyRgbColor(selectedColor);
    clearTimeout(rgbTimer.current);
    if (!await attempt(backend.setRgbEffect(mode, speed))) return;
    setRgbEffect(mode);
    showToast(`Efecto: ${label}`);
  };

  const runSetup = async (part: SetupPart) => {
    setSettingUp(part);
    try {
      showToast(await backend.setup(part));
    } catch (e) {
      showToast(String(e), true);
    }
    setInfo(await backend.getInfo());
    setSettingUp(null);
  };

  const setupButton = (part: SetupPart) => (
    <button className="primary" disabled={settingUp !== null} onClick={() => runSetup(part)}>
      {settingUp === part ? "Configurando… puede tardar unos minutos" : "Configurar automáticamente"}
    </button>
  );

  // Sin un modo elegido aquí, se muestra "Auto" solo si NBFC lo confirma
  const shownFanMode = fanMode ?? (sensors?.fanAuto ? "auto" : null);

  const unit = useFahrenheit ? "°F" : "°C";
  const toUnit = (t: number | null | undefined) =>
    t == null ? null : Math.round(useFahrenheit ? (t * 9) / 5 + 32 : t);
  const formatTemp = (t: number | null) => (t === null ? NO_DATA : `${toUnit(t)}°`);
  const whole = (v: number | null | undefined) => (v == null ? null : Math.round(v));

  const powerLabel = POWER_MODES.find(m => m.mode === powerMode)?.label ?? NO_DATA;

  const fanTile = (label: string, fan: Sensors["cpuFan"] | undefined) =>
    fan?.rpm != null || fan?.percent == null
      ? <Tile label={label} value={fan?.rpm ?? null} unit="RPM" />
      : <Tile label={label} value={whole(fan.percent)} unit="% vent." />;

  const colorPresets = [
    { hex: "#ff0000", label: "Rojo" },
    { hex: "#ff4400", label: "Naranja" },
    { hex: "#ffcc00", label: "Amarillo" },
    { hex: "#00ff00", label: "Verde" },
    { hex: "#00d2ff", label: "Cyan" },
    { hex: "#8800ff", label: "Violeta" },
    { hex: "#ff00ff", label: "Magenta" },
    { hex: "#ffffff", label: "Blanco" },
  ];

  const effects = [
    { mode: 2, speed: 3, label: "Neón" },
    { mode: 3, speed: 5, label: "Ola de color" },
    { mode: 1, speed: 4, label: "Respiración" },
    { mode: 4, speed: 5, label: "Desplazamiento" },
  ];

  const settingsList = [
    {
      key: "coolboost",
      title: "CoolBoost™",
      desc: "No disponible: todavía no hay soporte en Linux para esta función.",
      checked: false,
      disabled: true,
      onChange: () => {},
    },
    {
      key: "fahrenheit",
      title: "Mostrar en Fahrenheit",
      desc: "Cambiar la unidad de temperatura de °C a °F.",
      checked: useFahrenheit,
      onChange: (v: boolean) => {
        setUseFahrenheit(v);
        localStorage.setItem("useFahrenheit", String(v));
      },
    },
    {
      key: "rgb",
      title: "Mi teclado cambia de color (RGB)",
      desc: "Actívalo solo si tu teclado es RGB. Algunas Nitro, como ciertas AN515-57, tienen un color fijo.",
      checked: rgbKeyboard,
      onChange: (v: boolean) => {
        setRgbKeyboard(v);
        localStorage.setItem("rgbKeyboard", String(v));
      },
    },
    {
      key: "autostart",
      title: "Inicio automático",
      desc: "Abrir NitroSense al iniciar sesión.",
      checked: autoStart,
      onChange: async (v: boolean) => {
        if (!await attempt(backend.setAutostart(v))) return;
        setAutoStart(v);
        localStorage.setItem("autoStart", String(v));
        showToast(`Inicio automático ${v ? "activado" : "desactivado"}`);
      },
    },
  ];

  const views: { id: View; label: string }[] = [
    { id: "home", label: "Inicio" },
    { id: "monitor", label: "Supervisión" },
    ...(rgbKeyboard ? [{ id: "lighting" as const, label: "Iluminación" }] : []),
    { id: "settings", label: "Ajustes" },
  ];

  return (
    <div className="app">
      <div className="toasts" role="status">
        {toasts.map(t => (
          <div key={t.id} className={`toast ${t.error ? "error" : ""} ${t.removing ? "removing" : ""}`}>
            {t.message}
          </div>
        ))}
      </div>

      <header className="topbar">
        <nav className="nav">
          {views.map(({ id, label }) => (
            <button key={id} className={view === id ? "active" : ""} onClick={() => setView(id)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="brand"><b>NITRO</b>SENSE</div>
        <div className="badges">
          {info.simulated && <span className="badge sim">Simulación</span>}
          <span className="badge">{info.model ?? "Modelo desconocido"}</span>
        </div>
      </header>

      {!info.fansReady && (
        <div className="setup-banner">
          <span>Falta configurar el control de ventiladores. Se instalará todo y te pedirá tu contraseña.</span>
          {setupButton("fans")}
        </div>
      )}

      {view === "home" && (
        <main className="home">
          <Frame className="gpu-panel" bracket="right">
            <Dial label="GPU" caption="Frecuencia" value={whole(sensors?.gpuClockMhz)} unit="MHz" max={3000} />
            <div className="usage">
              {([["GPU", sensors?.gpuLoad], ["CPU", sensors?.cpuLoad]] as const).map(([label, load]) => (
                <div key={label}>
                  <div className="usage-bar"><i style={{ height: `${load ?? 0}%` }} /></div>
                  <span>Uso {label}</span>
                  <b>{load == null ? NO_DATA : `${Math.round(load)}%`}</b>
                </div>
              ))}
            </div>
          </Frame>

          <section className="center">
            <span className="mode-caption">Modo del sistema</span>
            <span className="mode-name">{powerLabel}</span>
            <Emblem />
          </section>

          <Frame className="temps" bracket="left" title="Temperatura">
            <Ring label="GPU" celsius={sensors?.gpuTemp ?? null} value={toUnit(sensors?.gpuTemp)} unit={unit} />
            <Ring label="CPU" celsius={sensors?.cpuTemp ?? null} value={toUnit(sensors?.cpuTemp)} unit={unit} />
            <Ring label="Sistema" celsius={sensors?.systemTemp ?? null} value={toUnit(sensors?.systemTemp)} unit={unit} />
          </Frame>

          <aside className="sidebar">
            <section className="card">
              <h2>Perfil</h2>
              <div className="card-body">
                <h3>Energía</h3>
                <div className="segmented">
                  {POWER_MODES.map(({ mode, label }) => (
                    <button key={mode} aria-pressed={powerMode === mode} onClick={() => applyPowerMode(mode, label)}>
                      {label}
                    </button>
                  ))}
                </div>
                {powerError && <p className="note">No se pudo leer el plan actual</p>}
                <h3>Ventiladores</h3>
                <div className="segmented">
                  {FAN_MODES.map(({ mode, label }) => (
                    <button key={mode} aria-pressed={shownFanMode === mode} onClick={() => applyFanMode(mode)}>
                      {label}
                    </button>
                  ))}
                </div>
                {shownFanMode === "custom" && (
                  <label className="fan-speed">
                    <input
                      type="range" min="0" max="100" value={customFanSpeed}
                      aria-label="Velocidad de los ventiladores"
                      onChange={e => changeFanSpeed(parseInt(e.target.value, 10))}
                    />
                    <b>{customFanSpeed}%</b>
                  </label>
                )}
              </div>
            </section>

            <section className="card">
              <h2>Supervisión</h2>
              <div className="card-body tiles">
                <Tile label="GPU" value={toUnit(sensors?.gpuTemp)} unit={unit} />
                {fanTile("GPU", sensors?.gpuFan)}
                <Tile label="CPU" value={toUnit(sensors?.cpuTemp)} unit={unit} />
                {fanTile("CPU", sensors?.cpuFan)}
                <Tile label="Sistema" value={toUnit(sensors?.systemTemp)} unit={unit} />
                <Tile label="RAM" value={whole(sensors?.ramPercent)} unit="%" />
              </div>
              <button className="card-more" onClick={() => setView("monitor")}>Detalles <span aria-hidden>→</span></button>
            </section>
          </aside>
        </main>
      )}

      {view === "monitor" && (
        <main className="page monitor">
          <Frame className="fans" title="Ventiladores">
            <FanGauge label="CPU" fan={sensors?.cpuFan} />
            <FanGauge label="GPU" fan={sensors?.gpuFan} maxRpm={5500} />
          </Frame>
          <Frame className="graphs">
            <MonitorGraph label="CPU" history={cpuHistory} temp={sensors?.cpuTemp ?? null}
              load={sensors?.cpuLoad ?? null} format={formatTemp} />
            <MonitorGraph label="GPU" history={gpuHistory} temp={sensors?.gpuTemp ?? null}
              load={sensors?.gpuLoad ?? null} format={formatTemp} />
          </Frame>
        </main>
      )}

      {view === "lighting" && !info.rgbDriver && (
        <main className="page">
          <section className="card narrow">
            <h2>Falta el driver del teclado RGB</h2>
            <div className="card-body">
              <p>Se descargará y compilará para tu equipo. Secure Boot debe estar desactivado en la BIOS.</p>
              {setupButton("rgb")}
            </div>
          </section>
        </main>
      )}

      {view === "lighting" && info.rgbDriver && (
        <main className="page lighting">
          <section className="card">
            <h2>Color fijo</h2>
            <div className="card-body swatches">
              {colorPresets.map(({ hex, label }) => (
                <button
                  key={hex} title={label} aria-label={label} style={{ background: hex }}
                  aria-pressed={selectedColor === hex && rgbEffect === null}
                  onClick={() => applyRgbColor(hex)}
                />
              ))}
              <input type="color" value={selectedColor} title="Color personalizado"
                aria-label="Color personalizado" onChange={e => applyRgbColor(e.target.value)} />
            </div>
          </section>
          <section className="card">
            <h2>Efectos</h2>
            <div className="card-body effects">
              {effects.map(({ mode, speed, label }) => (
                <button key={mode} aria-pressed={rgbEffect === mode} onClick={() => applyRgbEffect(mode, speed, label)}>
                  {label}
                </button>
              ))}
            </div>
          </section>
          <section className="card preview">
            <h2>Vista previa del teclado</h2>
            <div className="card-body"><KeyboardPreview color={selectedColor} effect={rgbEffect} /></div>
          </section>
        </main>
      )}

      {view === "settings" && (
        <main className="page">
          <section className="card narrow">
            <h2>Ajustes</h2>
            <div className="card-body">
              {settingsList.map(({ key, title, desc, checked, disabled, onChange }) => (
                <label key={key} className={`setting ${disabled ? "disabled" : ""}`}>
                  <span><b>{title}</b><small>{desc}</small></span>
                  <input type="checkbox" checked={checked} disabled={disabled}
                    onChange={e => onChange(e.target.checked)} />
                </label>
              ))}
            </div>
          </section>
          <p className="version">NitroSense for Linux v1.1.0 · Proyecto independiente, no afiliado a Acer</p>
        </main>
      )}
    </div>
  );
}

export default App;
