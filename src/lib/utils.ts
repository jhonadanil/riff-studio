export { cn } from "cn"

/**
 * Color de pista listo para pintarse sobre la interfaz: en el tema claro los pastel se
 * oscurecen hacia el texto para no desaparecer sobre blanco; en el oscuro quedan tal cual.
 * Con `text` se oscurecen más, lo justo para leerse como texto.
 */
export const trackInk = (color: string, text = false) =>
  `color-mix(in oklab, ${color}, var(--foreground) var(${text ? "--track-ink-text" : "--track-ink"}))`;

/**
 * Lo mismo que `trackInk`, pero con un color concreto para lienzos (canvas, WaveSurfer),
 * que no entienden variables CSS. `light` dice si el tema resuelto es el claro.
 */
export function trackInkHex(color: string, light: boolean, text = false) {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!light || !m) return color;
  const k = text ? 0.58 : 0.38;
  const ink = [0x16, 0x16, 0x1b];
  const n = parseInt(m[1], 16);
  const rgb = [n >> 16, (n >> 8) & 255, n & 255].map((c, i) => Math.round(c + (ink[i] - c) * k));
  return `#${rgb.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}
