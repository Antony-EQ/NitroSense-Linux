import type { CSSProperties, ReactNode } from "react";
import type { Lighting } from "./backend";

// Teclado de la Nitro 5 de 15": medidas en unidades del viewBox (1138 x 380).
interface Key {
  x: number;
  w: number;
  /** Leyenda principal, o la inferior si hay `top`. */
  main?: string;
  top?: string;
  /** Texto pequeño bajo la leyenda. */
  sub?: string;
  icon?: ReactNode;
  h?: number;
  /** Teclas con marco iluminado: WASD, flechas y N. */
  accent?: boolean;
}

const ROW_Y = [13, 58, 121, 184, 247, 310];
const KEY_H = 56;
const FN_H = 38;

/** Teclas iguales y seguidas a partir de `x`. */
const run = (x: number, step: number, w: number, keys: Omit<Key, "x" | "w">[]): Key[] =>
  keys.map((k, i) => ({ x: x + i * step, w, ...k }));

const letters = (text: string, accent = "") =>
  [...text].map(main => ({ main, accent: accent.includes(main) }));

const line = (d: string) => <path d={d} className="kb-line" />;
const solid = (d: string) => <path d={d} className="kb-solid" />;

// Iconos centrados en (0, 0)
const speaker = "M-6 -2H-3L1 -5V5L-3 2H-6Z";
const ICONS = {
  touchpadOff: line("M-7 -5H7V5H-7ZM-9 7L9 -7"),
  wireless: line("M0 0V6M-3 -3A4 4 0 0 1 3 -3M-6 -6A8 8 0 0 1 6 -6"),
  sleep: line("M-5 -4H1L-5 4H1M4 -6H8L4 -1H8"),
  displays: line("M-8 -1V-6H3V-3M-4 -2H8V6H-4Z"),
  screenOff: line("M-10 -4H-3V4H-10ZM3 -4H10V4H3ZM-2 0H2"),
  mute: line(`${speaker}M4 -3L9 3M9 -3L4 3`),
  micOff: line("M-2 -6H2V1H-2ZM-5 0A5 5 0 0 0 5 0M0 5V7M-7 7L7 -7"),
  lightDown: line("M-7 4H7M0 1V-1"),
  lightUp: line("M-7 4H7M0 1V-4M-5 1L-7 -2M5 1L7 -2"),
  previous: solid("M-8 -5H-6V5H-8ZM1 -5V5L-6 0ZM8 -5V5L1 0Z"),
  play: solid("M-9 -5L-1 0L-9 5ZM2 -5H4V5H2ZM7 -5H9V5H7Z"),
  next: solid("M8 -5H6V5H8ZM-1 -5V5L6 0ZM-8 -5V5L-1 0Z"),
  power: line("M0 -8V0M-5 -5A7 7 0 1 0 5 -5"),
  windows: solid("M-9 -9H-1V-1H-9ZM1 -9H9V-1H1ZM-9 1H-1V9H-9ZM1 1H9V9H1Z"),
  menu: line("M-8 -9H8V9H-8ZM-4 -4H4M-4 0H4M-4 4H4"),
  up: <>{solid("M-13 5L-7 -6L-1 5Z")}<g transform="translate(12 0)">{line(`${speaker}M4 -3Q6 0 4 3M7 -5Q10 0 7 5`)}</g></>,
  down: <>{solid("M-13 -5L-7 6L-1 -5Z")}<g transform="translate(12 0)">{line(`${speaker}M4 -3Q6 0 4 3`)}</g></>,
  left: <>{solid("M13 -6L2 0L13 6Z")}<g transform="translate(-11 0)">{line("M-2 0A2 2 0 1 0 2 0A2 2 0 1 0 -2 0M0 -6V-5M0 5V6M-6 0H-5M5 0H6")}</g></>,
  right: <>{solid("M-13 -6L-2 0L-13 6Z")}<g transform="translate(11 0)">{line("M-3 0A3 3 0 1 0 3 0A3 3 0 1 0 -3 0M0 -8V-6M0 6V8M-8 0H-6M6 0H8M-6 -6L-4 -4M6 6L4 4M6 -6L4 -4M-6 6L-4 4")}</g></>,
};

const ROWS: Key[][] = [
  [
    { x: 2, w: 56, main: "Esc" },
    ...run(77, 54, 47, [{ main: "F1" }, { main: "F2", icon: ICONS.touchpadOff }, { main: "F3", icon: ICONS.wireless }, { main: "F4", icon: ICONS.sleep }]),
    ...run(305, 54, 47, [{ main: "F5", icon: ICONS.displays }, { main: "F6", icon: ICONS.screenOff }, { main: "F7", icon: ICONS.mute }, { main: "F8", icon: ICONS.micOff }]),
    ...run(533, 54, 47, [{ main: "F9", icon: ICONS.lightDown }, { main: "F10", icon: ICONS.lightUp }, { main: "F11", sub: "Pause" }, { main: "F12", sub: "Scr Lk" }]),
    { x: 760, w: 47, main: "PrtSc", sub: "SysRq" },
    { x: 813, w: 46, main: "Ins" },
    { x: 865, w: 44, main: "Del" },
    ...run(926, 54.5, 46, [{ icon: ICONS.previous }, { icon: ICONS.play }, { icon: ICONS.next }, { icon: ICONS.power }]),
  ],
  [
    { x: 2, w: 40, top: "~", main: "`" },
    ...run(49, 63, 56, ["!1", "@2", "#3", "$4", "%5", "^6", "&7", "*8", "(9", ")0", "_-", "+="].map(k => ({ top: k[0], main: k[1] }))),
    { x: 805, w: 104, main: "← Backspace" },
    { x: 926, w: 46, main: "N", accent: true },
    ...run(980.5, 54.5, 46, [{ main: "NumLk" }, { main: "/" }, { main: "*" }]),
  ],
  [
    { x: 2, w: 72, main: "Tab ⇥" },
    ...run(81, 63, 56, [...letters("QWERTYUIOP", "W"), { top: "{", main: "[" }, { top: "}", main: "]" }]),
    { x: 837, w: 72, top: "|", main: "\\" },
    ...run(926, 54.5, 46, [{ main: "7", sub: "Home" }, { main: "8", sub: "▲" }, { main: "9", sub: "PgUp" }, { main: "-" }]),
  ],
  [
    { x: 2, w: 88, main: "Caps Lock" },
    ...run(97, 63, 56, [...letters("ASDFGHJKL", "ASD"), { top: ":", main: ";" }, { top: "\"", main: "'" }]),
    { x: 790, w: 119, main: "↵ Enter" },
    ...run(926, 54.5, 46, [{ main: "4", sub: "◀" }, { main: "5" }, { main: "6", sub: "▶" }, { main: "+" }]),
  ],
  [
    { x: 2, w: 118, main: "⇧ Shift" },
    ...run(127, 63, 56, [...letters("ZXCVBNM"), { top: "<", main: "," }, { top: ">", main: "." }, { top: "?", main: "/" }]),
    { x: 757, w: 90, main: "⇧ Shift" },
    { x: 857, w: 52, icon: ICONS.up, accent: true },
    ...run(926, 54.5, 46, [{ main: "1", sub: "End" }, { main: "2", sub: "▼" }, { main: "3", sub: "PgDn" }]),
    { x: 1089.5, w: 46, h: 119, main: "Enter" },
  ],
  [
    ...run(2, 63, 56, [{ main: "Ctrl" }, { main: "Fn" }, { icon: ICONS.windows }, { main: "Alt" }]),
    { x: 254, w: 307, icon: line("M-59 23H59") },
    { x: 568, w: 56, main: "Alt Gr" },
    { x: 631, w: 56, icon: ICONS.menu },
    { x: 694, w: 92, main: "Ctrl" },
    { x: 794, w: 52, icon: ICONS.left, accent: true },
    { x: 857, w: 52, icon: ICONS.down, accent: true },
    { x: 920, w: 52, icon: ICONS.right, accent: true },
    ...run(980.5, 54.5, 46, [{ main: "0", sub: "Ins" }, { main: ".", sub: "Del" }]),
  ],
];

export type KeyboardEffect = "static" | "breathing" | "neon" | "wave" | "shifting" | "zoom";

// Límites aproximados: el driver no informa dónde termina cada zona
const ZONE_ENDS = [300, 610, 918, 1138];
const zoneOf = (x: number) => ZONE_ENDS.findIndex(end => x < end);

function KeyCap({ k, row, phase, color, faded, onClick }: {
  k: Key; row: number; phase: number; color?: string; faded: boolean; onClick?: () => void;
}) {
  const small = row === 0;
  const h = k.h ?? (small ? FN_H : KEY_H);
  const cx = k.x + k.w / 2;
  const cy = ROW_Y[row] + h / 2;
  // Con algo debajo, la leyenda principal sube
  const second = k.sub !== undefined || (k.main !== undefined && k.icon !== undefined);
  const size = small ? 11 : k.main && k.main.length > 1 ? (k.main === "NumLk" ? 11 : 14) : k.top ? 18 : 22;
  const mainY = k.top ? cy + 13 : second ? cy - (small ? 8 : 6) : cy;

  return (
    <g
      className={k.accent ? "kb-key accent" : "kb-key"} onClick={onClick}
      style={{ color, opacity: faded ? 0.35 : undefined, animationDelay: `calc(var(--t) * ${-phase})` }}
    >
      <rect x={k.x} y={ROW_Y[row]} width={k.w} height={h} rx="7" />
      {k.top && <text x={cx} y={cy - 13} fontSize="16">{k.top}</text>}
      {k.main && <text x={cx} y={mainY} fontSize={size}>{k.main}</text>}
      {k.sub && <text x={cx} y={cy + (small ? 9 : 17)} fontSize="9.5">{k.sub}</text>}
      {k.icon && <g transform={`translate(${cx} ${second ? cy + 8 : cy})${second ? " scale(0.8)" : ""}`}>{k.icon}</g>}
    </g>
  );
}

export function KeyboardPreview({ lighting, effect, zone, onZone }: {
  lighting: Lighting;
  effect: KeyboardEffect;
  /** Zona seleccionada, que se destaca; null = todas */
  zone: number | null;
  onZone?: (zone: number) => void;
}) {
  // En qué punto de la animación va cada tecla, según su posición (0 a 1)
  const phase = (cx: number) => {
    const x = cx / 1138;
    if (effect === "zoom") return 1 - Math.abs(x - 0.5) * 2;
    return lighting.direction === 1 ? x : 1 - x;
  };
  const style = {
    color: lighting.color,
    "--t": `${(8 / (lighting.speed + 1)) * 3}s`,
  } as CSSProperties;

  return (
    <svg className={`keyboard ${effect} ${onZone ? "pickable" : ""}`} viewBox="0 0 1138 380" style={style}
      role="img" aria-label="Vista previa del teclado">
      <g opacity={0.1 + 0.9 * (lighting.brightness / 100)}>
        {ROWS.map((keys, row) => keys.map(k => {
          const cx = k.x + k.w / 2;
          const z = zoneOf(cx);
          return (
            <KeyCap key={`${row}-${k.x}`} k={k} row={row} phase={phase(cx)}
              color={effect === "static" ? lighting.zones[z] : undefined}
              faded={zone !== null && zone !== z} onClick={onZone && (() => onZone(z))} />
          );
        }))}
      </g>
    </svg>
  );
}
