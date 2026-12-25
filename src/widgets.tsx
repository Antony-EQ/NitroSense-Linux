import type { ReactNode } from "react";
import type { Fan } from "./backend";

export const HISTORY_LEN = 80;
export const NO_DATA = "—";

/** Arco de circunferencia; los ángulos van en grados, 0 = arriba, sentido horario. */
function arc(c: number, r: number, from: number, to: number) {
  const at = (deg: number) => {
    const a = ((deg - 90) * Math.PI) / 180;
    return `${(c + r * Math.cos(a)).toFixed(2)} ${(c + r * Math.sin(a)).toFixed(2)}`;
  };
  return `M ${at(from)} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${at(to)}`;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Círculo de marcas que se encienden según `level` (0 a 1). */
function Ticks({ c, r, len, count, level, width }: {
  c: number; r: number; len: number; count: number; level: number; width: number;
}) {
  const lit = Math.round(clamp01(level) * count);
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <line
          key={i} x1={c} x2={c} y1={c - r} y2={c - r + len} strokeWidth={width}
          className={i < lit ? "tick lit" : "tick"}
          transform={`rotate(${(i / count) * 360 + 180} ${c} ${c})`}
        />
      ))}
    </>
  );
}

export function Frame({ children, className = "", title, bracket }: {
  children: ReactNode; className?: string; title?: string; bracket?: "left" | "right";
}) {
  return (
    <section className={`frame ${className}`}>
      <div className="frame-line" />
      <div className="frame-fill" />
      <div className="frame-hatch" />
      {bracket && <div className={`frame-bracket ${bracket}`} />}
      {title && <h2 className="frame-title">{title}</h2>}
      <div className="frame-body">{children}</div>
    </section>
  );
}

export function Dial({ label, caption, value, unit, max }: {
  label: string; caption: string; value: number | null; unit: string; max: number;
}) {
  const level = clamp01((value ?? 0) / max);
  return (
    <svg className="dial" viewBox="0 0 300 300" role="img" aria-label={`${label} ${caption}: ${value ?? "sin datos"} ${unit}`}>
      <Ticks c={150} r={146} len={7} count={90} level={level} width={2} />
      <path d={arc(150, 130, 35, 145)} className="dial-heavy" />
      <path d={arc(150, 130, 160, 250)} className="dial-heavy" />
      <path d={arc(150, 130, 262, 385)} className="dial-heavy dim" />
      <circle cx="150" cy="150" r="112" className="dial-core" />
      {level > 0 && <path d={arc(150, 112, 180, 180 + level * 359.9)} className="dial-value" />}
      <text x="150" y="112" className="t-label">{label}</text>
      <text x="150" y="136" className="t-caption">{caption}</text>
      <text x="150" y="184" className="t-value">{value ?? NO_DATA}</text>
      <text x="150" y="212" className="t-unit">{unit}</text>
    </svg>
  );
}

/** El anillo se llena de 0 a 100 °C, aunque el número se muestre en °F. */
export function Ring({ label, celsius, value, unit }: {
  label: string; celsius: number | null; value: number | null; unit: string;
}) {
  return (
    <figure className={`ring ${celsius !== null && celsius >= 85 ? "hot" : ""}`}>
      <svg viewBox="0 0 200 200" role="img" aria-label={`Temperatura ${label}: ${value ?? "sin datos"} ${unit}`}>
        <path d={arc(100, 96, 40, 140)} className="ring-side" />
        <path d={arc(100, 96, 220, 320)} className="ring-side" />
        <Ticks c={100} r={84} len={12} count={60} level={(celsius ?? 0) / 100} width={3.5} />
        <circle cx="100" cy="100" r="66" className="ring-core" />
        <text x="100" y="110" className="t-value">{value ?? NO_DATA}</text>
        <text x="100" y="134" className="t-unit">{unit}</text>
      </svg>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

/** Muestra RPM si el kernel las da; si no, el porcentaje de NBFC; si no, "—". */
export function FanGauge({ label, fan, maxRpm = 6000 }: { label: string; fan: Fan | undefined; maxRpm?: number }) {
  const rpm = fan?.rpm ?? null;
  const percent = fan?.percent ?? null;
  const level = rpm !== null ? rpm / maxRpm : (percent ?? 0) / 100;
  const value = rpm ?? (percent !== null ? Math.round(percent) : NO_DATA);
  const unit = rpm !== null ? "RPM" : percent !== null ? "%" : "Sin datos";
  return (
    <figure className="ring">
      <svg viewBox="0 0 200 200" role="img" aria-label={`Ventilador ${label}: ${value} ${unit}`}>
        <path d={arc(100, 96, 40, 140)} className="ring-side" />
        <path d={arc(100, 96, 220, 320)} className="ring-side" />
        <Ticks c={100} r={84} len={12} count={60} level={level} width={3.5} />
        <circle cx="100" cy="100" r="66" className="ring-core" />
        <text x="100" y="108" className="t-value small">{value}</text>
        <text x="100" y="132" className="t-unit">{unit}</text>
      </svg>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

export function Tile({ label, value, unit }: { label: string; value: number | null; unit: string }) {
  return (
    <div className="tile">
      <span>{label}</span>
      <b>{value ?? NO_DATA}</b>
      <small>{unit}</small>
    </div>
  );
}

/** Emblema propio: una turbina de tres aspas angulares. */
export function Emblem() {
  return (
    <svg className="emblem" viewBox="-100 -100 200 200" aria-hidden>
      <defs>
        <linearGradient id="blade" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff5a3c" />
          <stop offset="0.5" stopColor="#ff1f2d" />
          <stop offset="1" stopColor="#b80718" />
        </linearGradient>
      </defs>
      {[0, 120, 240].map(deg => (
        <g key={deg} transform={`rotate(${deg})`}>
          <polygon points="-15,-9 -34,-44 -12,-97 52,-66 18,-54 15,-9 0,-17" fill="url(#blade)" />
          <polygon points="-15,-9 -34,-44 -12,-97 -6,-50 0,-17" fill="#ff9a6c" opacity="0.5" />
          <polygon points="-12,-97 52,-66 18,-54 -6,-50" fill="#ff4a3a" opacity="0.6" />
        </g>
      ))}
      <polygon points="0,-14 12.1,-7 12.1,7 0,14 -12.1,7 -12.1,-7" fill="#160602" stroke="#ff7a1a" strokeWidth="2" />
    </svg>
  );
}

export function MonitorGraph({ history, temp, load, label, format }: {
  history: (number | null)[];
  temp: number | null;
  load: number | null;
  label: string;
  format: (temp: number | null) => string;
}) {
  const W = 400, H = 100;
  const known = history.filter((v): v is number => v !== null);

  // Un tramo por cada racha de lecturas: los huecos se ven como huecos
  const segments: { x: number; y: number }[][] = [];
  history.forEach((v, i) => {
    if (v === null) return;
    if (i === 0 || history[i - 1] === null) segments.push([]);
    segments[segments.length - 1].push({ x: (i / (HISTORY_LEN - 1)) * W, y: H - clamp01(v / 100) * H });
  });

  return (
    <div className="graph">
      <header>
        <h3>{label}</h3>
        <span>{known.length ? `Mín. ${format(Math.min(...known))} · Máx. ${format(Math.max(...known))}` : "Sin datos"}</span>
        <b>{format(temp)}</b>
        <span>Uso {load === null ? NO_DATA : `${Math.round(load)}%`}</span>
      </header>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Historial de temperatura ${label}`}>
        <defs>
          <linearGradient id={`grad-${label}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ff7a1a" stopOpacity="0.5" />
            <stop offset="1" stopColor="#ff7a1a" stopOpacity="0.03" />
          </linearGradient>
        </defs>
        {[25, 50, 75].map(y => <line key={y} x1="0" x2={W} y1={y} y2={y} className="grid-line" />)}
        {segments.map((seg, i) => {
          const pts = seg.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
          return (
            <g key={i}>
              <polygon points={`${seg[0].x},${H} ${pts} ${seg[seg.length - 1].x},${H}`} fill={`url(#grad-${label})`} />
              <polyline points={pts} className="graph-line" />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
