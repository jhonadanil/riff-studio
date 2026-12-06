import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { FlipHorizontal2, VideoOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import {
  CAMERA_MAX_W,
  CAMERA_MIN_W,
  closeCamera,
  selectCamera,
  setCameraWindow,
  setMirror,
  useCamera,
  watchDevices,
  type CameraWindow,
} from "@/video/camera";

const RATIO = 16 / 9;
const BAR_H = 36;
const MARGIN = 12;
const DEFAULT_W = 320;

/** Alto total de la ventana: la barra más la imagen en 16:9. */
const heightOf = (w: number) => BAR_H + Math.round(w / RATIO);

/** Mantiene la ventana dentro de la pantalla (y el tamaño dentro de sus límites). */
function fit(win: CameraWindow): CameraWindow {
  const maxW = Math.min(CAMERA_MAX_W, window.innerWidth - 2 * MARGIN, (window.innerHeight - 2 * MARGIN - BAR_H) * RATIO);
  const w = Math.max(Math.min(CAMERA_MIN_W, maxW), Math.min(win.w, maxW));
  const x = Math.min(Math.max(0, win.x), Math.max(0, window.innerWidth - w));
  const y = Math.min(Math.max(0, win.y), Math.max(0, window.innerHeight - heightOf(w)));
  return { x, y, w };
}

/** Sitio por defecto: abajo a la derecha, sin tapar la barra de arriba. */
const defaultWindow = (): CameraWindow =>
  fit({ w: DEFAULT_W, x: window.innerWidth - DEFAULT_W - MARGIN, y: window.innerHeight - heightOf(DEFAULT_W) - MARGIN });

/** Cámara flotante: se arrastra por la barra, se cambia de tamaño desde la esquina y solo se monta mientras está encendida. */
export function CameraPanel() {
  const { stream, starting, error, devices, deviceId, mirror, win: saved } = useCamera();
  const video = useRef<HTMLVideoElement>(null);
  // Mientras se arrastra se mueve solo en local; al soltar se guarda
  const [live, setLive] = useState<CameraWindow | null>(null);
  const win = live ?? fit(saved ?? defaultWindow());

  useEffect(() => watchDevices(), []);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    el.srcObject = stream;
    if (stream) void el.play().catch(() => null);
    return () => {
      el.srcObject = null;
    };
  }, [stream]);

  // Si se achica la ventana de la app, la cámara no se queda fuera
  useEffect(() => {
    const onResize = () => setLive(null);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  /** Arrastre genérico: `apply` calcula la nueva ventana a partir de cuánto se ha movido el puntero. */
  const drag = (e: ReactPointerEvent, apply: (dx: number, dy: number, from: CameraWindow) => CameraWindow) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const from = win;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let last = from;
    const move = (ev: PointerEvent) => {
      last = fit(apply(ev.clientX - x0, ev.clientY - y0, from));
      setLive(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setCameraWindow(last);
      setLive(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  return (
    <div
      className="fixed z-50 flex flex-col overflow-hidden rounded-xl border bg-background shadow-2xl"
      style={{ left: win.x, top: win.y, width: win.w, height: heightOf(win.w) }}
      role="dialog"
      aria-label="Cámara"
    >
      <div
        className="flex shrink-0 cursor-grab items-center gap-1 border-b px-2 active:cursor-grabbing"
        style={{ height: BAR_H }}
        onPointerDown={(e) => {
          // Los controles de la barra no arrastran
          if ((e.target as HTMLElement).closest("select, button")) return;
          drag(e, (dx, dy, from) => ({ ...from, x: from.x + dx, y: from.y + dy }));
        }}
      >
        <select
          className="h-7 min-w-0 flex-1 cursor-pointer truncate rounded-md border bg-transparent px-2 text-xs"
          value={deviceId ?? ""}
          onChange={(e) => void selectCamera(e.target.value)}
          aria-label="Cámara"
          disabled={!devices.length}
        >
          {!devices.length && <option value="">Buscando cámaras…</option>}
          {devices.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label}
            </option>
          ))}
        </select>
        <Toggle
          size="sm"
          pressed={mirror}
          onPressedChange={setMirror}
          aria-label="Espejo"
          title="Ver la imagen como en un espejo (no cambia lo que se graba)"
        >
          <FlipHorizontal2 />
        </Toggle>
        <Button variant="ghost" size="icon-sm" onClick={closeCamera} aria-label="Cerrar la cámara" title="Cerrar y apagar la cámara">
          <X />
        </Button>
      </div>

      <div className="relative min-h-0 flex-1 bg-black">
        <video
          ref={video}
          muted
          playsInline
          className="size-full object-contain"
          style={{ transform: mirror ? "scaleX(-1)" : undefined }}
        />
        {!stream && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center text-xs text-muted-foreground">
            {error ? (
              <>
                <VideoOff className="size-5" />
                <p>{error}</p>
                <Button size="sm" variant="outline" onClick={() => void selectCamera(deviceId ?? "")}>
                  Reintentar
                </Button>
              </>
            ) : (
              starting && <p>Encendiendo la cámara…</p>
            )}
          </div>
        )}

        {/* Esquina inferior derecha: cambia el tamaño sin mover la esquina de arriba a la izquierda */}
        <div
          className="absolute right-0 bottom-0 size-5 cursor-nwse-resize"
          onPointerDown={(e) => drag(e, (dx, _dy, from) => ({ ...from, w: Math.min(CAMERA_MAX_W, Math.max(CAMERA_MIN_W, from.w + dx)) }))}
          aria-label="Cambiar el tamaño"
          title="Arrastra para cambiar el tamaño"
        >
          <svg viewBox="0 0 20 20" className="size-full text-white/70" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M17 8 8 17M17 13l-4 4" />
          </svg>
        </div>
      </div>
    </div>
  );
}
