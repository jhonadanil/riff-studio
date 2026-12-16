export { cn } from "cn"

/**
 * Color de pista listo para pintarse sobre la interfaz: en el tema claro los pastel se
 * oscurecen hacia el texto para no desaparecer sobre blanco; en el oscuro quedan tal cual.
 * Con `text` se oscurecen más, lo justo para leerse como texto.
 */
export const trackInk = (color: string, text = false) =>
  `color-mix(in oklab, ${color}, var(--foreground) var(${text ? "--track-ink-text" : "--track-ink"}))`;
