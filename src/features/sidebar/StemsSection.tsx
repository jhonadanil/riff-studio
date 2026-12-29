import { invoke } from "@tauri-apps/api/core";
import { AudioLines, FolderOpen, Split } from "lucide-react";
import { Button } from "@/components/ui/button";
import { separateStems, useStems } from "@/features/tracks/separateStems";
import { useProject } from "@/store/project";
import { cn } from "@/lib/utils";

/** Elegir una canción del proyecto (o importarla) y separarla en cuatro pistas. */
export function StemsSection() {
  const clips = useProject((s) => s.clips);
  const tracks = useProject((s) => s.tracks);
  const selectedId = useProject((s) => s.selectedClipId);
  const selectClip = useProject((s) => s.selectClip);
  const task = useStems((s) => s.task);

  const songs = clips.filter((c) => !c.midi);
  // Con una sola canción no hace falta elegirla
  const chosen = songs.find((c) => c.id === selectedId) ?? (songs.length === 1 ? songs[0] : undefined);

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        Divide una canción en batería, bajo, voz y resto (la guitarra queda en «resto»).
      </p>

      <Button variant="outline" onClick={() => document.getElementById("import-audio-input")?.click()}>
        <FolderOpen />
        Importar canción
      </Button>

      {songs.length > 0 && (
        <ul className="flex flex-col gap-1" aria-label="Canciones del proyecto">
          {songs.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                aria-pressed={c.id === chosen?.id}
                onClick={() => selectClip(c.id)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md border px-2.5 py-2 text-left text-xs",
                  c.id === chosen?.id ? "border-primary bg-accent" : "hover:bg-accent/60",
                )}
              >
                <AudioLines className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{c.name}</span>
                  <span className="block truncate text-muted-foreground">{tracks.find((t) => t.id === c.trackId)?.name}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {task ? (
        <div className="flex flex-col gap-2" role="status">
          <div className="flex justify-between text-xs">
            <span>{task.label}…</span>
            <span className="tabular-nums">{task.percent}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${task.percent}%` }} />
          </div>
          <Button variant="ghost" onClick={() => void invoke("stems_cancel")}>
            Cancelar
          </Button>
        </div>
      ) : (
        <Button disabled={!chosen} onClick={() => chosen && void separateStems(chosen)}>
          <Split />
          Separar en pistas
        </Button>
      )}

      {!songs.length && <p className="text-xs text-muted-foreground">Importa una canción para empezar.</p>}
    </div>
  );
}
