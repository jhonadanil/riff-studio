import { SONY,useSony,retrySony,toggleSonyPreview } from "@/video/sony";
import { useEffect, useRef } from "react";
import { Eye, EyeOff, Circle, Clapperboard, FlipHorizontal2, RotateCw, Square, VideoOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import { toggleRecord, useRecorder } from "@/audio/recorder";
import { closeCamera, openCamera, rotateCamera, rotatedStyle, selectCamera, setMirror, useCamera, watchDevices } from "@/video/camera";
import { hasAnyTakeVideo, toggleTakeVideo, useTakeVideo } from "@/video/takePlayback";
import { useProject } from "@/store/project";
import { cn } from "@/lib/utils";

/** Vista previa, elección de cámara y botón de grabar la toma. */
export function CameraSection() {
  const { open, stream, starting, error, devices, deviceId, mirror, rotate } = useCamera();
  const sony=useSony();
  const wifi=deviceId===SONY;
  const hidden = wifi && open && sony.hidden;
  const locked=wifi && ["recording","copy"].includes(sony.phase);
  const recording = useRecorder((r) => r.phase !== "idle");
  const takeVideoOpen = useTakeVideo((v) => v.open);
  const anyTakeVideo = useProject((s) => hasAnyTakeVideo(s.clips));
  const video = useRef<HTMLVideoElement>(null);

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

  return (
    <div className="flex flex-col gap-3">
      <div className={cn(hidden && "hidden","relative overflow-hidden rounded-lg border bg-black", rotate % 180 ? "mx-auto aspect-[9/16] w-3/4" : "aspect-video")}>
        <video
          ref={video}
          muted
          playsInline
          className="object-contain"
          style={rotatedStyle(rotate, rotate % 180 ? 9 / 16 : 16 / 9, mirror)}
        />
        {wifi && !hidden && sony.frame && <img alt="Vista previa de la Sony" src={sony.frame} className="object-contain" style={rotatedStyle(rotate,rotate%180?9/16:16/9,mirror)} />}
        {wifi && open && !sony.frame && <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-xs text-white"><span className={cn("font-semibold",sony.phase==="recording" && "text-red-400")}>Sony ZV-E10</span>{sony.message}</div>}
        {!stream && !(wifi && open) && (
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
              <p>{starting ? "Encendiendo la cámara…" : "La cámara está apagada"}</p>
            )}
          </div>
        )}
      </div>

      {!open ? (
        <>
          <Button disabled={recording} onClick={async()=>{await selectCamera(SONY);await openCamera()}}>Sony ZV-E10 · SyncCam</Button>
          <Button variant="outline" disabled={recording} onClick={async()=>{if(wifi)await selectCamera("");await openCamera()}}>Encender webcam</Button>
        </>
      ) : (
        <>
          <div className="flex items-center gap-1">
            <select
              className="h-8 min-w-0 flex-1 cursor-pointer truncate rounded-md border bg-card px-2 text-xs"
              value={deviceId ?? ""}
              onChange={(e) => void selectCamera(e.target.value)}
              aria-label="Cámara"
              disabled={!devices.length || recording || locked || sony.phase==="usb" || sony.phase==="retry"}
            >
              {!deviceId && <option value="">Webcam predeterminada</option>}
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
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={rotateCamera}
              disabled={recording}
              aria-label={`Girar la cámara (ahora ${rotate}°)`}
              title={`Girar la imagen 90° (ahora ${rotate}°). Se guarda con las tomas nuevas`}
            >
              <RotateCw />
            </Button>
          </div>
          {wifi ? <>
          {(hidden || sony.frame) && <p role="status" className="text-center text-xs">{sony.message}</p>}
          {["ready","connecting"].includes(sony.phase) && (
            <Button variant="outline" onClick={toggleSonyPreview}>
              {hidden ? <Eye /> : <EyeOff />}
              {hidden ? "Mostrar imagen" : "Ocultar imagen"}
            </Button>
          )}
          {sony.phase==="retry" && <Button onClick={retrySony}>Reintentar USB</Button>}
          {["done","error"].includes(sony.phase) && <Button disabled={recording} onClick={()=>void selectCamera(SONY)}>{sony.phase==="done"?"Nueva toma":"Reconectar"}</Button>}
          </> : <Button variant="outline" className={cn(recording && "bg-rec/15")} onClick={() => void toggleRecord()}>
            {recording ? <Square className="size-3 fill-current text-rec" /> : <Circle className="size-3 fill-current text-rec" />}
            {recording ? "Parar la grabación" : "Grabar toma"}
          </Button>}
          <Button variant="ghost" onClick={closeCamera} disabled={recording||locked}>
            {wifi ? "Desconectar Sony" : "Apagar cámara"}
          </Button>
        </>
      )}

      {anyTakeVideo && (
        <Button variant="outline" aria-pressed={takeVideoOpen} onClick={toggleTakeVideo}>
          <Clapperboard />
          {takeVideoOpen ? "Cerrar el vídeo de las tomas" : "Ver el vídeo de las tomas"}
        </Button>
      )}

      <p className="text-xs text-muted-foreground">
        {wifi || !open ? "Conecta el PC al Wi-Fi DIRECT de la Sony y arma las pistas. Usa REC en la cámara y conecta el USB al terminar." : "El vídeo se graba a la vez que el audio, en las pistas armadas. Atajo para grabar: R."}
      </p>
    </div>
  );
}
