import { stopRecording, startRecording, useRecorder } from "@/audio/recorder";
import { takes } from "@/audio/nativeTakes";
import * as Tone from "tone";
import * as engine from "@/audio/engine";
import { Channel, invoke } from "@tauri-apps/api/core";
import { writeFile } from "@tauri-apps/plugin-fs";
import { create } from "zustand";
import { toast } from "sonner";
import { useProject, type Clip } from "@/store/project";
import { useCamera } from "./camera";
import { addDiskVideo } from "./videoStore";
import { useTakeVideo } from "./takePlayback";

export const SONY = "sony-zve10-wifi";
type Phase = "off" | "connecting" | "ready" | "recording" | "usb" | "copy" | "retry" | "done" | "error";
const PREVIEW_PREF = "riff.sony.hidePreview";
function readHidden() {
  try { return localStorage.getItem(PREVIEW_PREF)==="1"; } catch { return false; }
}
export const useSony = create<{hidden:boolean; phase: Phase; message: string; frame?: string}>(() => ({
  hidden:readHidden(), phase: "off", message: "",
}));
type Session = {
  id: string;
  started: number;
  offset: number;
  rotate: number;
  clips: Clip[];
  owned: boolean;
  ended: boolean;
  queue: Promise<void>;
};
let active: Session | undefined;
const signal = (s:Session, signal:string) => invoke("sony_signal", { session:s.id, signal });
const show = (phase: Phase, message:string) => useSony.setState({phase, message});
export function toggleSonyPreview() {
  const hidden=!useSony.getState().hidden;
  useSony.setState({hidden,frame:undefined});
  try { localStorage.setItem(PREVIEW_PREF,hidden?"1":"0"); } catch { /* preferencia de sesión */ }
  if(active && !active.ended) void signal(active,hidden?"hide":"show").catch(()=>toast.warning("No se pudo actualizar la vista de la Sony"));
}
export function closeSony() {
  const s=active;
  active=undefined;
  useSony.setState({phase:"off",message:"",frame:undefined});
  if(s) void signal(s,"close").catch(()=>{});
}
export function retrySony() {
  if(!active)return;
  const s=active;
  show("usb","Buscando la tarjeta…");
  void signal(s,"retry").catch(e=>fail(s,e));
}

// Sólo el grabador puede identificar con certeza los clips de una misma toma.
export function sonyClips(clips:Clip[]) {
  if(active?.owned && !active.clips.length) {
    active.clips=clips;
    active.owned=false;
  }
}
async function stopOwned(s:Session) {
  if(!s.owned)return;
  await stopRecording();
  s.owned=false;
}
async function fail(s:Session, error:unknown) {
  if(active!==s || s.ended)return;
  s.ended=true;
  await stopOwned(s);
  if(active!==s)return;
  void signal(s,"close").catch(()=>{});
  useCamera.setState({starting:false});
  useSony.setState({frame:undefined});
  show("error",String(error));
  toast.error("Sony ZV-E10",{description:String(error)});
}
type Event = {kind:"result"; value:{path:string; offset:number|null}} |
 {kind:"start"|"stop"|"ready"|"frame"|"status"|"progress"|"usb"|"retry"|"exit"|"error";value:string};

async function receive(s:Session,e:Event) {
  if(active!==s||s.ended)return;
  switch(e.kind){
    case "frame": if(!useSony.getState().hidden) useSony.setState({frame:"data:image/jpeg;base64,"+e.value});break;
    case "status": useSony.setState({message:e.value});break;
    case "ready":
      useCamera.setState({starting:false});
      show("ready","Pulsa REC en la Sony para empezar");
      break;
    case "start":{
      if(active!==s)return;
      if(useRecorder.getState().phase!=="idle") throw Error("Riff ya estaba grabando. Detén la Sony y vuelve a conectar.");
      s.started=performance.now();
      s.rotate=useCamera.getState().rotate;
      show("recording","REC · Detén la toma en la Sony");
      useSony.setState({frame:undefined});
      s.owned=true;
      await startRecording();
      if(useRecorder.getState().phase==="idle")throw Error("Riff no pudo iniciar el audio. Comprueba la entrada y las pistas.");
      s.offset=Math.max(0,(performance.now()-s.started)/1000+takes.startTime-Tone.getContext().currentTime+0.12);
      break;
    }
    case "stop":
      await stopOwned(s);
      if(!s.clips.length)throw Error("No hay una toma de audio terminada. El vídeo sigue en la SD.");
      show("usb","Conecta el USB en Almac. masivo");
      toast.info("Sony · Conecta el USB en almacenamiento masivo");
      break;
    case "usb":{
      const clip=s.clips.find(c=>c.bufferId && !c.midi);
      let mode="clock";
      try {
        const source=clip && engine.getSource(clip.bufferId);
        if(source?.ext==="wav"){await writeFile(e.value,source.bytes); mode="reference";}
      } catch { /* se utilizará el reloj de la toma */ }
      if(active===s)await signal(s,mode);
      break;
    }
    case "progress": show("copy",Number(e.value)===100?"Sincronizando audio…":"Copiando por USB · "+e.value+" %");break;
    case "retry": show("retry",e.value);break;
    case "result":{
      const {path,offset}=e.value;
      const clips=useProject.getState().clips.filter(c=>s.clips.some(t=>t.id===c.id && t.bufferId===c.bufferId));
      if(!clips.length)throw Error("La toma ya no está en este proyecto. Original guardado en "+path);
      const id=addDiskVideo(path);
      for(const c of clips)useProject.getState().updateClip(c.id,{video:{id,offset:offset??s.offset,rotate:s.rotate}});
      s.ended=true;
      void signal(s,"close").catch(()=>{});
      show("done",offset===null?"Vídeo vinculado · Revisa el ajuste estimado":"Vídeo sincronizado · Guarda el proyecto");
      useTakeVideo.setState({open:true});
      toast.success(useSony.getState().message);
      break;
    }
    case "exit":throw Error("Se perdió la conexión con la Sony. Comprueba el botón REC.");
    case "error":throw Error(e.value);
  }
}
export async function connectSony(){
  closeSony();
  const s:Session={id:crypto.randomUUID(),owned:false,ended:false,started:0,offset:0,rotate:0,clips:[],queue:Promise.resolve()};
  active=s;
  show("connecting","Conectando a la red DIRECT de la Sony…");
  const events=new Channel<string>();
  events.onmessage=line=>{
    s.queue=s.queue.then(()=>receive(s,JSON.parse(line))).catch(err=>fail(s,err));
  };
  try{await invoke("sony_open",{session:s.id,events});
    if(active===s && useSony.getState().hidden)await signal(s,"hide");}
  catch(err){await fail(s,err);}
}
