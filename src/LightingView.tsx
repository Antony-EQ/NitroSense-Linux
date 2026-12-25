import { useEffect, useRef, useState } from "react";
import type { Lighting } from "./backend";
import { KeyboardPreview, type KeyboardEffect } from "./Keyboard";

const EFFECTS: {
  mode: number; label: string; preview: KeyboardEffect; color?: boolean; direction?: boolean;
}[] = [
  { mode: 0, label: "Color fijo", preview: "static", color: true },
  { mode: 1, label: "Respiración", preview: "breathing", color: true },
  { mode: 2, label: "Neón", preview: "neon" },
  { mode: 3, label: "Ola de color", preview: "wave", direction: true },
  { mode: 4, label: "Desplazamiento", preview: "shifting", color: true, direction: true },
  { mode: 5, label: "Zoom", preview: "zoom", color: true },
];

const COLORS = [
  { hex: "#ff0000", label: "Rojo" },
  { hex: "#ff4400", label: "Naranja" },
  { hex: "#ffcc00", label: "Amarillo" },
  { hex: "#00ff00", label: "Verde" },
  { hex: "#00d2ff", label: "Cyan" },
  { hex: "#8800ff", label: "Violeta" },
  { hex: "#ff00ff", label: "Magenta" },
  { hex: "#ffffff", label: "Blanco" },
];

const STORAGE_KEY = "lighting";

const isColor = (v: unknown) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
const inRange = (v: unknown, min: number, max: number) => Number.isInteger(v) && Number(v) >= min && Number(v) <= max;

/** Lo guardado, o null si no hay nada o no es válido. */
export function savedLighting(): Lighting | null {
  // Hasta la 1.1.0 solo se guardaba un color
  const old = localStorage.getItem("rgbColor");
  try {
    const l = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Lighting | null;
    if (
      l && inRange(l.mode, 0, 5) && inRange(l.brightness, 0, 100) && inRange(l.speed, 1, 9) &&
      inRange(l.direction, 1, 2) && isColor(l.color) && l.zones?.length === 4 && l.zones.every(isColor)
    ) return l;
  } catch { /* se usa el valor antiguo o ninguno */ }
  return isColor(old) ? defaultLighting(old!) : null;
}

const defaultLighting = (color = "#ff0000"): Lighting =>
  ({ mode: 0, zones: Array(4).fill(color), color, brightness: 100, speed: 5, direction: 1 });

/** `apply` envía la iluminación al teclado y devuelve si funcionó. */
export function LightingView({ apply }: { apply: (lighting: Lighting) => Promise<boolean> }) {
  const [lighting, setLighting] = useState(() => savedLighting() ?? defaultLighting());
  const [zone, setZone] = useState<number | null>(null);
  const applied = useRef(lighting);
  const timer = useRef<number>();
  const pending = useRef<Lighting | null>(null);

  const send = async () => {
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    if (await apply(next)) {
      applied.current = next;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } else if (!pending.current) {
      // La pantalla vuelve a lo que el teclado tiene de verdad
      setLighting(applied.current);
    }
  };

  // Al salir de la vista no se pierde el último cambio
  useEffect(() => () => { clearTimeout(timer.current); send(); }, []);

  // Al arrastrar un control solo se envía el último valor
  const change = (patch: Partial<Lighting>) => {
    const next = { ...lighting, ...patch };
    setLighting(next);
    pending.current = next;
    clearTimeout(timer.current);
    timer.current = window.setTimeout(send, 150);
  };

  const effect = EFFECTS.find(e => e.mode === lighting.mode)!;
  const isStatic = lighting.mode === 0;
  const shown = isStatic ? (zone === null ? lighting.zones : [lighting.zones[zone]]) : [lighting.color];
  const pickColor = (hex: string) =>
    change(isStatic
      ? { zones: lighting.zones.map((c, i) => (zone === null || zone === i ? hex : c)) }
      : { color: hex });

  return (
    <main className="page lighting">
      <section className="card">
        <h2>Efecto</h2>
        <div className="card-body">
          <div className="effects">
            {EFFECTS.map(({ mode, label }) => (
              <button key={mode} aria-pressed={lighting.mode === mode} onClick={() => change({ mode })}>{label}</button>
            ))}
          </div>
          <label className="control">
            <span>Brillo</span>
            <input type="range" min="0" max="100" step="5" value={lighting.brightness}
              onChange={e => change({ brightness: Number(e.target.value) })} />
            <b>{lighting.brightness === 0 ? "Apagado" : `${lighting.brightness}%`}</b>
          </label>
          {!isStatic && (
            <label className="control">
              <span>Velocidad</span>
              <input type="range" min="1" max="9" value={lighting.speed}
                onChange={e => change({ speed: Number(e.target.value) })} />
              <b>{lighting.speed}</b>
            </label>
          )}
          {effect.direction && (
            <div className="control">
              <span>Dirección</span>
              <div className="segmented two">
                <button aria-pressed={lighting.direction === 1} onClick={() => change({ direction: 1 })}>← Izquierda</button>
                <button aria-pressed={lighting.direction === 2} onClick={() => change({ direction: 2 })}>Derecha →</button>
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="card">
        <h2>Color</h2>
        <div className="card-body">
          {isStatic && (
            <div className="segmented zones">
              <button aria-pressed={zone === null} onClick={() => setZone(null)}>Todo</button>
              {lighting.zones.map((c, i) => (
                <button key={i} aria-pressed={zone === i} onClick={() => setZone(i)}>
                  <i style={{ background: c }} />Zona {i + 1}
                </button>
              ))}
            </div>
          )}
          {effect.color ? (
            <div className="swatches">
              {COLORS.map(({ hex, label }) => (
                <button key={hex} title={label} aria-label={label} style={{ background: hex }}
                  aria-pressed={shown.every(c => c === hex)} onClick={() => pickColor(hex)} />
              ))}
              <input type="color" value={shown[0]} title="Color personalizado" aria-label="Color personalizado"
                onChange={e => pickColor(e.target.value)} />
            </div>
          ) : (
            <p>{effect.label} usa todos los colores.</p>
          )}
          {isStatic && <p className="hint">También puedes elegir la zona pulsando el teclado. Los límites entre zonas son aproximados.</p>}
        </div>
      </section>

      <section className="card preview">
        <h2>Vista previa del teclado</h2>
        <div className="card-body">
          <KeyboardPreview lighting={lighting} effect={effect.preview} zone={isStatic ? zone : null}
            onZone={isStatic ? setZone : undefined} />
        </div>
      </section>
    </main>
  );
}
