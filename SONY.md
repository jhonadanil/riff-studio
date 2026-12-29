# Sony ZV-E10 en Riff Studio para Windows

La opción Cámara → Sony ZV-E10 · SyncCam abre el componente incluido en Riff. Cierra la aplicación SyncCam independiente para que deje libre la cámara. No se necesita Imaging Edge ni una capturadora.

1. Activa Conex. smartphone en la ZV-E10 original y conecta Windows a la red DIRECT de la cámara. Elige la entrada de audio de Riff y arma las pistas de la toma.
2. Pulsa Sony ZV-E10 · SyncCam. Espera al aviso de REC. Si la cámara entrega vista previa, puedes encuadrar antes de empezar. Durante la toma se pausa la vista previa para dar prioridad a la detección del botón.
3. Pulsa REC en la Sony. Riff inicia su grabador habitual, incluida la cuenta previa si está configurada. Al terminar, vuelve a pulsar REC en la cámara. Evita detener la toma desde el transporte del PC.
4. Espera al aviso USB, desactiva Conex. smartphone y PC remoto si hace falta y conecta la cámara en Almac. masivo o inserta la tarjeta en un lector. Mantén abierto el proyecto. Se busca un único MP4 nuevo en PRIVATE/M4ROOT/CLIP de una unidad extraíble.
5. Riff conserva el original en Vídeos/Riff Studio/Sony. Al guardar el proyecto se copia también a Video. El vídeo se vincula a los clips nuevos y se reproduce con el audio del proyecto. Expulsa la tarjeta desde Windows antes de desconectar.

Para obtener un ajuste preciso, deja activado el micrófono de referencia de la Sony y graba el mismo sonido en la primera pista de audio. Un ataque claro ayuda. El análisis compara hasta un minuto y busca hasta cinco segundos de diferencia. Si la toma es solo MIDI, muy corta o las pistas son distintas, Riff estima el desfase a partir del inicio de la toma y avisa para que lo revises. No corrige deriva de reloj. Las tomas divididas en varios archivos requieren revisión manual.

## Desarrollo

El proyecto de Windows x64 necesita el SDK .NET 10 para compilar el componente. El instalador incluye el entorno de ejecución. El componente se comunica por canales locales con Riff, sin servidor HTTP ni comandos para accionar REC. El vídeo original se lee desde disco. El panel de webcam conserva su flujo MediaRecorder.

Desde la raíz, ejecuta `node scripts/test-sony.cjs` para simular los mensajes del componente sin cámara ni micrófono. La prueba no verifica el hardware.
Si la cámara devuelve identificadores sin nombre, se exige un solo vídeo adicional, fecha más reciente sin empate y duración a menos de dos segundos de REC.
Ocultar imagen deja activo el seguimiento de REC y pausa las solicitudes de imagen por Wi-Fi. Mostrar imagen reanuda la vista previa. Riff recuerda tu elección.
