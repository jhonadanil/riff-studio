import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useProject } from "@/store/project";
import * as engine from "@/audio/engine";
import { getVideo } from "@/video/videoStore";
import { takeClipAt, toggleTakeVideo, videoTimeAt } from "@/video/takePlayback";
import { rotatedStyle } from "@/video/camera";

const RATIO = 16 / 9;
const BAR_H = 32;
const MARGIN = 12;
const MIN_W = 220;
const MAX_W = 720;
const DEFAULT_W = 360;
const heightOf = (w: number) => BAR_H + Math.round(w / RATIO);

type Win = { x: number; y: number; w: number };

function fit(win: Win): Win {
  const maxW = Math.min(MAX_W, window.innerWidth - 2 * MARGIN, (window.innerHeight - 2 * MARGIN - BAR_H) * RATIO);
  const w = Math.max(Math.min(MIN_W, maxW), Math.min(win.w, maxW));
  return {
    w,
    x: Math.min(Math.max(0, win.x), Math.max(0, window.innerWidth - w)),
    y: Math.min(Math.max(0, win.y), Math.max(0, window.innerHeight - heightOf(w))),
  };
}

/** Abajo a la izquierda, lejos de la barra lateral. */
const defaultWin = (): Win => fit({ w: DEFAULT_W, x: MARGIN, y: window.innerHeight - heightOf(DEFAULT_W) - MARGIN });

/**
 * Vídeo de las tomas, sincronizado con el cursor. Enseña la imagen que corresponde al clip que está
 * debajo del cursor, de modo que al recortar, dividir o mover el audio, la imagen hace lo mismo.
 */
export function TakeVideoPanel() {
  const video = useRef<HTMLVideoElement>(null);
  const [win, setWin] = useState<Win>(defaultWin);
  const [hasImage, setHasImage] = useState(false);
  const shown = useRef<{ id: string; url: string } | null>(null);

  useEffect(() => {
    const el = video.current;
    if (!el) return;

    /** Pone en el elemento <video> el archivo de este id (un solo archivo a la vez). */
    const attach = (id: string) => {
      if (shown.current?.id === id) return true;
      const v = getVideo(id);
      if (!v) return false;
      if (shown.current) URL.revokeObjectURL(shown.current.url);
      const url = v.path!==undefined ? convertFileSrc(v.path) : URL.createObjectURL(v.blob);
      shown.current = { id, url };
      el.src = url;
      return true;
    };

    const sync = () => {
      const s = useProject.getState();
      const t = engine.position();
      const clip = takeClipAt(s.clips, t);
      const vt = clip ? videoTimeAt(clip, t) : undefined;
      if (!clip?.video || vt === undefined || vt < 0 || !attach(clip.video.id)) {
        if (!el.paused) el.pause();
        setHasImage((h) => (h ? false : h));
        return;
      }
      setHasImage((h) => (h ? h : true));
      // Cada toma se ve con el giro con el que se grabó
      Object.assign(el.style, rotatedStyle(clip.video.rotate ?? 0, RATIO));
      if (s.isPlaying) {
        // Reproduciendo: dejar correr y solo corregir si se desvía o si cambió de trozo
        if (el.paused || Math.abs(el.currentTime - vt) > 0.25) el.currentTime = vt;
        if (el.paused) void el.play().catch(() => null);
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - vt) > 0.02) el.currentTime = vt;
      }
    };

    let raf = 0;
    const loop = () => {
      sync();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      el.pause();
      if (shown.current) URL.revokeObjectURL(shown.current.url);
      shown.current = null;
    };
  }, []);

  useEffect(() => {
    const onResize = () => setWin((w) => fit(w));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const drag = (e: ReactPointerEvent, apply: (dx: number, dy: number, from: Win) => Win) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const from = win;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const move = (ev: PointerEvent) => setWin(fit(apply(ev.clientX - x0, ev.clientY - y0, from)));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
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
      aria-label="Vídeo de la toma"
    >
      <div
        className="flex shrink-0 cursor-grab items-center gap-1 border-b px-3 active:cursor-grabbing"
        style={{ height: BAR_H }}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          drag(e, (dx, dy, from) => ({ ...from, x: from.x + dx, y: from.y + dy }));
        }}
      >
        <span className="flex-1 truncate text-xs font-medium">Vídeo de la toma</span>
        <Button variant="ghost" size="icon-sm" onClick={toggleTakeVideo} aria-label="Cerrar el vídeo">
          <X />
        </Button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
        {/* Sin imagen en este punto: se oculta el último fotograma, que se queda pegado al pausar */}
        <video ref={video} muted playsInline className={`size-full object-contain ${hasImage ? "" : "invisible"}`} />
        {!hasImage && (
          <div className="absolute inset-0 flex items-center justify-center p-3 text-center text-xs text-muted-foreground">
            Aquí no hay imagen: el cursor está fuera de un clip con vídeo
          </div>
        )}
        <div
          className="absolute right-0 bottom-0 size-5 cursor-nwse-resize"
          onPointerDown={(e) => drag(e, (dx, _dy, from) => ({ ...from, w: Math.min(MAX_W, Math.max(MIN_W, from.w + dx)) }))}
          aria-label="Cambiar el tamaño"
        >
          <svg viewBox="0 0 20 20" className="size-full text-white/70" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M17 8 8 17M17 13l-4 4" />
          </svg>
        </div>
      </div>
    </div>
  );
}
