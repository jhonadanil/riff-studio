import { Sparkles, Split, Video, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCamera } from "@/video/camera";
import { useStems } from "@/features/tracks/separateStems";
import { cn } from "@/lib/utils";
import { AiSection } from "@/features/ai/AiSection";
import { CameraSection } from "./CameraSection";
import { StemsSection } from "./StemsSection";
import { toggleSection, useSidebar, type Section } from "./sidebarStore";

const SECTIONS: { id: Section; label: string; title: string; icon: LucideIcon }[] = [
  { id: "camera", label: "Cámara", title: "Grabar con cámara", icon: Video },
  { id: "stems", label: "Separar", title: "Separar pistas", icon: Split },
  { id: "ai", label: "IA", title: "Asistente IA", icon: Sparkles },
];

/** Barra lateral derecha: una columna de iconos con nombre y, al pulsar uno, su panel. */
export function Sidebar() {
  const section = useSidebar((s) => s.section);
  const cameraOn = useCamera((c) => c.open);
  const separating = useStems((s) => s.task !== null);
  const current = SECTIONS.find((s) => s.id === section);

  return (
    <aside className="flex shrink-0 border-l" aria-label="Herramientas">
      {current && (
        <div className="flex w-80 flex-col border-r bg-card">
          <div className="flex h-10 shrink-0 items-center justify-between border-b pr-1.5 pl-4">
            <h2 className="text-[10px] font-semibold tracking-[0.14em] uppercase">{current.title}</h2>
            <Button variant="ghost" size="icon-sm" onClick={() => toggleSection(current.id)} aria-label="Cerrar el panel">
              <X />
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {section === "camera" && <CameraSection />}
            {section === "stems" && <StemsSection />}
            {section === "ai" && <AiSection />}
          </div>
        </div>
      )}

      <nav className="flex w-18 flex-col items-center gap-1 py-2">
        {SECTIONS.map(({ id, label, title, icon: Icon }) => (
          <button
            key={id}
            type="button"
            title={title}
            aria-pressed={section === id}
            onClick={() => toggleSection(id)}
            className={cn(
              "relative flex w-16 flex-col items-center gap-1 rounded-lg py-2.5 text-[11px] font-medium transition-colors",
              section === id ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            <Icon className="size-5" />
            {label}
            {/* Aviso de que algo sigue en marcha aunque el panel esté cerrado */}
            {((id === "camera" && cameraOn) || (id === "stems" && separating)) && (
              <span
                className={cn("absolute top-1.5 right-2.5 size-1.5 rounded-full", id === "camera" ? "bg-rec" : "animate-pulse bg-primary")}
                aria-label={id === "camera" ? "cámara encendida" : "separando"}
              />
            )}
          </button>
        ))}
      </nav>
    </aside>
  );
}
