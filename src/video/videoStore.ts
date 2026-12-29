/**
 * Vídeos grabados con las tomas, en memoria mientras el proyecto está abierto
 * (como los audios del motor). Al guardar se escriben en la carpeta Video/ del proyecto.
 */

type Entry = { ext: string } & ({blob:Blob; path?:undefined} | {path:string; blob?:undefined});

export function addDiskVideo(path:string,id:string=crypto.randomUUID()){
  videos.set(id,{path,ext:"mp4"});
  return id;
}

const videos = new Map<string, Entry>();

export function addVideo(blob: Blob, ext: string) {
  const id = crypto.randomUUID();
  videos.set(id, { blob, ext });
  return id;
}

export const hasVideo = (id: string) => videos.has(id);

export const getVideo = (id: string) => videos.get(id);

/** Registra un vídeo leído del disco con el mismo id que tenía al guardarlo. */
export function loadVideo(id: string, bytes: Uint8Array, ext: string) {
  const type = ext === "mp4" ? "video/mp4" : "video/webm";
  videos.set(id, { blob: new Blob([bytes as BlobPart], { type }), ext });
}
