import { create } from "zustand";
import { Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import * as engine from "@/audio/engine";
import { togglePlay } from "@/features/shortcuts";
import { useProject } from "@/store/project";
import { cn } from "@/lib/utils";

/** La pista que se está escuchando sola, y cómo tenía el solo antes. */
const useListening = create<{ trackId: string | null; wasSolo: boolean }>(() => ({ trackId: null, wasSolo: false }));

// Se sigue `isPlaying` y no los eventos del transporte: el aviso de una pausa anterior puede llegar
// tarde y apagaba el botón con la pista sonando
useProject.subscribe((s, prev) => {
  const { trackId, wasSolo } = useListening.getState();
  if (!trackId || s.isPlaying || !prev.isPlaying) return;
  useListening.setState({ trackId: null });
  s.updateTrack(trackId, { soloed: wasSolo });
});

async function listen(trackId: string) {
  if (useListening.getState().trackId === trackId) return void togglePlay();
  const { clips } = useProject.getState();
  const starts = clips.filter((c) => c.trackId === trackId).map((c) => c.start);
  if (!starts.length) return;
  if (useProject.getState().isPlaying) await togglePlay();

  const wasSolo = useProject.getState().tracks.find((t) => t.id === trackId)?.soloed ?? false;
  useProject.getState().updateTrack(trackId, { soloed: true });
  engine.seek(Math.min(...starts));
  await togglePlay();
  useListening.setState({ trackId, wasSolo });
}

/**
 * Altavoz de las pistas de instrumento: toca solo esta pista desde su primer clip.
 * Al parar (con el botón, Espacio…) el solo vuelve a quedar como estaba.
 */
export function ListenButton({ trackId }: { trackId: string }) {
  const listening = useListening((s) => s.trackId === trackId);

  return (
    <Button
      size="icon-xs"
      variant={listening ? "secondary" : "ghost"}
      className={cn(listening && "bg-ok text-background hover:bg-ok/85 hover:text-background dark:hover:bg-ok/85")}
      onClick={() => void listen(trackId)}
      aria-label="Escuchar la pista"
      title={listening ? "Parar" : "Escuchar solo esta pista"}
      aria-pressed={listening}
    >
      <Volume2 />
    </Button>
  );
}
