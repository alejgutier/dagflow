# Manual de usuario: revisión de autoservicio

Fuente única: `frontend/public/manual-usuario.html`; accesible en `/help` y
`/manual-usuario.html`. La compilación copia el HTML a los dos destinos estáticos
y la preparación para GitHub lo incluye en la entrega.

## Alcance

- Actualizado el 22 de septiembre: barra adaptable con Más acciones, datasets
  a través de controles, ambos límites del Loop relativos a hoy y selección
  del Python externo de Atlas.

- Actualizado el 20 de septiembre: 43 nodos de la paleta actual, incluido Shell seguro por lista blanca.
- Actualizado el 20 de septiembre: consola individual dentro del supernodo,
  Loop mensual dinámico y resolución de rutas relativas de Python script.
- Inicio verificable con CSV ficticio, configuración por nodo, requisitos,
  recetas completas, diagnóstico de 25 síntomas y lista de preparación.
- Shell ejecuta varias sentencias secuenciales sin intérprete, bloquea sintaxis
  peligrosa y exige una lista blanca administrada por la instalación.
- Ingestion Status, Flow Control, Human Approval, Sensor TRUE/FALSE, Atlas de
  escritorio, Send Email por resultado y destinatarios independientes.
- Adjuntos locales y sus restricciones, Harbor partial/skipped, zona Bogotá,
  paralelismo, caché, reintentos, recuperación y transferencia operativa.
- Diferencias entre compartir un flujo, transferir operación y compilar la app.
- Contenido contrastado con configuradores del frontend, ejecutores y servicios
  actuales. No se presentan nodos heredados ocultos como opciones de la paleta.

## Usabilidad

El índice enlaza cada nodo a su guía. La búsqueda admite tildes y varios términos,
incluye respuestas cerradas y vuelve a encontrar secciones previamente ocultas.
Los enlaces revelan su destino aunque haya filtros. El buscador permanece visible
en el índice de escritorio. La impresión incluye todas las secciones y despliega
respuestas sin alterar el estado previo en pantalla. El manual no depende de
scripts, fuentes o estilos remotos; copiar y marcar progreso no lo rompen si el
navegador restringe portapapeles o almacenamiento.

## Regresión

`backend/tests/test_user_manual.py` compara la documentación con la paleta real,
comprueba anclas, identificadores, enlaces y cobertura de novedades. Se debe
actualizar esta guía cuando se agregue o retire un nodo visible.

`frontend/tests/e2e/user-manual.spec.ts` cubre Chromium y WebKit: claro/oscuro,
1440/390 px, búsqueda, enlaces profundos, persistencia, portapapeles bloqueado,
impresión y la integración en Ayuda. Las pruebas solo consultan el manual; no
ejecutan flujos de negocio ni envían correo.

No se modifican ejecutores, contratos de datos ni configuración de los flujos.

## Resultado verificado el 17 de septiembre (histórico)

- 4 pruebas del contrato del manual y 3 de manifiestos estáticos: aprobadas.
- 18 casos del manual en navegador: aprobados en Chromium y WebKit.
- 152 pruebas unitarias existentes del frontend y lint: aprobados.
- Compilación y verificación de la entrega: aprobadas. Se conserva el aviso
  previo de tamaño del chunk CodeEditors; no es un error de compilación.
- Inspección visual de capturas en claro/oscuro, escritorio/pantalla pequeña
  y estilo de impresión; no se generó ni se auditó un documento PDF paginado.
- Las cinco copias del manual tienen SHA-256
  `3c7b34265bec27ee45b8e628e2f5d7f88a51534cd73a6bc1a11b4950fcee1e28`.

Frontend compilado: `637e8884fe17` (prefijo del identificador del manifiesto).
Entrega: `exports/github/dagflow`. Sin generar Kadabra ni publicar en GitHub.
