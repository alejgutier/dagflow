# Refinamiento visual de ambos temas — 17 de septiembre de 2026

## Cambios

- Tema claro: superficies neutras/blancas, texto secundario más contrastado y
  colores semánticos legibles sobre fondos claros.
- Tema oscuro: conserva la identidad azul profundo/cobre, con superficies
  escalonadas y bordes menos ruidosos.
- Tipografía: se elimina la reducción global a 11 px en laptops de poca altura;
  el texto `xs`/`sm` tiene mínimos de 11/12 px. Los títulos compactos del canvas
  se ajustaron inicialmente de 8,75 a 9,5 px. En la revisión posterior de nombres
  largos se reducen a 8,5 px, con interlineado de 10 px y espacio para tres
  líneas completas, separado de la barra de progreso. El editor del nombre usa
  las mismas métricas. No se modifican las dimensiones ni las conexiones.
- Menos sombras, brillos y fondos decorativos. Las herramientas del canvas ya
  no se atenúan hasta dificultar su lectura.
- El progreso completado mantiene su información con un relleno discreto. El
  tratamiento se aplica al estado resuelto de presentación, no al éxito
  histórico, para no atenuar una nueva ejecución activa.
- Inspector: nombre accesible mediante su etiqueta, encabezado más sencillo e
  ID/clave/tipo interno en un desplegable nativo «Detalles técnicos», operable
  con teclado. No se eliminan datos ni opciones de configuración.
- Tarjetas de flujos: distribución flexible para aprovechar el ancho disponible.
- Navegación estrecha: el minimapa no intercepta los controles de zoom y la
  barra se distribuye en varias filas cuando hace falta espacio.

## Alcance y verificación

Revisión posterior de nombres: `node-title-layout.spec.ts` verifica nombres de
tres líneas, identificadores sin espacios y renombrado persistido en ambos
temas, a 1440/1952 px y zoom 100/150/180 %, en Chromium y WebKit. La matriz de
títulos, temas y navegación cubre 22 casos: 21 pasaron directamente y uno se
repitió satisfactoriamente tras un `ECONNRESET` local en una consulta de
verificación del guardado. También pasan lint, las 152 pruebas unitarias del
frontend y las tres pruebas del manifiesto estático.

No se modifican backend, planificador, dependencias de ejecución ni políticas de
reinicio. No se añaden dependencias de frontend.

Las pruebas nuevas de `frontend/tests/e2e/theme-polish.spec.ts` cubren ambos
temas en 1280×720, 1440×900 y 390×844, con Chromium y WebKit. Verifican contraste
de los tres tokens de texto sobre las tres superficies base (mínimo 4,5:1),
geometría del nodo, nombre accesible, apertura por teclado de los detalles,
botón Guardar visible y ausencia de desbordamiento horizontal de la página.
En 390 px se pliegan menú/biblioteca y se centra el canvas en modo Trabajo.
Esto no equivale a una certificación de accesibilidad de todos los componentes.

Se estabiliza además la simulación de salidas del Sensor para Run CDP Job:
bootstrap y sondeo entregan los mismos datos ficticios, sin depender de esperar
el intervalo de refresco. No cambia la resolución real de esas variables.

Se revisan visualmente dashboard, lista de flujos, canvas e inspector en los
dos temas. Las comprobaciones se hacen contra una instancia aislada de QA en
macOS; no certifican el EXE bajo escalado/DPI y políticas de Windows empresarial.

La compilación de producción se sincroniza en `src/dagflow/static` y
`backend/app/static`; la entrega limpia se regenera en `exports/github/dagflow`,
sin crear archivos Kadabra ni publicar en GitHub.

## Resultado final

- Lint/TypeScript y compilación de producción aprobados.
- 135 pruebas unitarias aprobadas en 30 archivos.
- 83 escenarios de navegador aprobados en una pasada final (2,7 minutos),
  incluidos los 12 nuevos de temas. Matriz de modo local; se excluyen los
  grupos anteriores de autenticación/multiusuario, igual que en el QA base.
- Contraste base, teclado, dimensiones de nodos y ambos temas verificados en
  Chromium/WebKit; prueba de humo móvil adicional aprobada.
- Identificador del compilado verificado: `022f159eba78`.
- La advertencia de tamaño del chunk de editores sigue presente; no se añaden
  librerías ni se cambia su estrategia de carga en este ajuste visual.
