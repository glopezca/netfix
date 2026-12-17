/** Español (España): área de trabajo (lienzo, cables, puertos). */
export const CANVAS_ES = {
  'canvas.label': 'Área de trabajo lógica',
  'canvas.hint.select': 'Arrastra para mover; arrastra el fondo para seleccionar con un recuadro (Mayús añade; en pantallas táctiles, mantén pulsado el fondo y arrastra) y desplázate con la rueda, el botón central o derecho, Espacio+arrastrar o un dedo. Doble clic o doble toque para abrir; clic derecho, Mayús+F10 o pulsación larga para su menú. Con el teclado: Tab y las flechas van de un equipo a otro; Intro lo abre, F2 le cambia el nombre, Espacio pausa o reanuda y Esc detiene lo que corre en él. Supr borra la selección; Ctrl+C, Ctrl+V y Ctrl+D copian, pegan y duplican.',
  'canvas.hint.cable': 'Cable: toca el primer dispositivo y elige un puerto.',
  'canvas.hint.delete': 'Eliminar: toca un dispositivo, un cable o un dibujo (también el interior de un área).',
  'canvas.hint.place': 'Toca el área de trabajo para colocar el dispositivo.',
  'canvas.connectTo': 'Conectar a {name}',
  'canvas.menu.open': 'Abrir',
  'canvas.menu.pause': 'Pausar',
  'canvas.menu.resume': 'Reanudar',
  'canvas.menu.stop': 'Detener',
  'canvas.menu.delete': 'Eliminar',
  'canvas.menu.rename': 'Cambiar nombre',
  'canvas.renameLabel': 'Nuevo nombre de {name}',
  'canvas.key.Enter': 'Intro',
  'canvas.key.Shift': 'Mayús',
  'canvas.key.Space': 'Espacio',
  'canvas.key.Delete': 'Supr',
  'canvas.key.Escape': 'Esc',
  'canvas.menu.label': 'Menú de {name}',
  'canvas.from': 'Desde {name}',
  'canvas.cableFrom': 'Cable desde {name} {port}: elige el otro extremo.',
  'canvas.connectFailed': 'No se pudo conectar: {error}.',
  'canvas.unknownError': 'error desconocido',
} as const;

export type CanvasKey = keyof typeof CANVAS_ES;
