# Riff Studio

DAW de escritorio enfocado en rock: amplis, pedales y batería gratis integrados, inspirado en Reaper, con IA en el futuro.

**Web:** https://jhonadanil.github.io/riff-studio/ · **Descargar:** https://github.com/jhonadanil/riff-studio/releases/latest

## Así se ve

**Riff Studio**: pistas con su forma de onda, mezclador con medidores y, a la derecha, el vídeo de la toma, que sigue los cortes del audio.

<img src="docs/riff-studio.png" alt="Riff Studio con una pista de guitarra, el mezclador y el panel del vídeo de la toma" width="900">

**Riff Rig** (plugin VST3 y CLAP, gratis): pantalla de señal, selector de presets y cadena de pedales (puerta, overdrive, distorsión, ampli, chorus, delay y reverb).

<img src="docs/riff-rig.png" alt="Riff Rig con la cadena de pedales, el ampli y el selector de presets" width="900">

## Licencia

Software propietario, con todos los derechos reservados: la app es gratuita, pero el código no es de uso libre. Ver [LICENSE](LICENSE).

## Marcas

ASIO® is a registered trademark of Steinberg Media Technologies GmbH. VST is a registered trademark of Steinberg Media Technologies GmbH.

<img src="public/asio-compatible-logo.svg" alt="ASIO Compatible" width="64">

## Software de terceros

Riff Studio incluye [FFmpeg](https://ffmpeg.org) (compilación LGPL, sin componentes GPL) como programa aparte, para unir el vídeo y el audio de una toma al exportarla. FFmpeg es un proyecto de sus autores, con licencia [LGPL 2.1 o posterior](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html); su licencia va en el instalador (`FFMPEG-LICENSE.txt`). Las compilaciones usadas son las de [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) y su código fuente está en [ffmpeg.org](https://ffmpeg.org/download.html). Se descarga con `scripts/fetch-ffmpeg.ps1` (hay que ejecutarlo una vez antes de compilar).

## Stack

| Capa | Tecnología | Para qué |
| --- | --- | --- |
| Escritorio | **Tauri 2** (Rust) | Ventana nativa, acceso a disco y, más adelante, el motor de audio en tiempo real y el hosting de VST3/CLAP |
| UI | **React 19 + TypeScript + Vite** | Interfaz |
| Estilos | **Tailwind CSS v4** | Utilidades CSS (config en `src/index.css`) |
| Componentes | **shadcn/ui** (Radix, preset Nova) | Botones, sliders/faders, menús, paneles redimensionables... en `src/components/ui` |
| Diseño | **Impeccable** | Skills de diseño para Claude Code (`/impeccable ...`) en `.claude/` |
| Estado | **Zustand** | Estado del proyecto (pistas, transporte) en `src/store` |
| Audio (prototipo) | **Tone.js** | Transporte y audio vía Web Audio mientras se construye el motor en Rust |
| Formas de onda | **wavesurfer.js** | Clips de audio en la línea de tiempo |
| Iconos / animación | **lucide-react**, **motion** | |

## Estructura

```
src/
  audio/        audio en la interfaz (Tone.js) y puente con el motor nativo
  components/ui componentes shadcn
  features/     transport, tracks, mixer...
  plugins/      UIs de amplis, pedales y batería
  store/        estado global (Zustand)
src-tauri/      backend Rust de Tauri: motor de audio y plugins
```

## Comandos

```bash
pnpm install       # instalar dependencias
pnpm tauri dev     # abrir la app de escritorio en modo desarrollo
pnpm dev           # solo la UI en el navegador (http://localhost:1420)
pnpm tauri build   # generar el instalador
pnpm dlx shadcn@latest add <componente>   # añadir componentes shadcn
```
