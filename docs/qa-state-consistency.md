# QA de coherencia de estado — 1 de diciembre de 2026

Se revisaron especialmente las actualizaciones que podían parecer guardadas en la
interfaz y seguir usando valores anteriores al ejecutar un flujo. La revisión
incluyó sesiones de base de datos que permanecen abiertas, respuestas HTTP fuera
de orden, cachés del navegador, salidas entre nodos y ejecución de flujos completos.

Las pruebas usaron bases SQLite, archivos y credenciales ficticias en carpetas
temporales. No se modificaron los proyectos ni los datos de trabajo del usuario.

## Errores reproducidos y corregidos

| Área | Comportamiento anterior | Corrección |
| --- | --- | --- |
| Variables | Una sesión que ya había leído una variable podía conservar su valor anterior o no reconocer un cambio de nombre. | El resolvedor consulta los valores actuales y conserva los filtros de propietario y activación. |
| Proyectos y conexiones | Los objetos retenidos por el ORM podían conservar el punto de entrada, el entorno, el DSN o la activación anteriores. | Se recarga la configuración al consultarla, validarla y usarla. |
| Permisos al ejecutar | La validación inicial no era suficiente si cambiaba el propietario de un proyecto o conexión antes de usarlos. | Los ejecutores vuelven a comprobar la propiedad con la configuración actual. Los recursos heredados sin propietario mantienen su compatibilidad. |
| Publicaciones entre nodos | Dos publicaciones de la misma clave antes del primer guardado podían intentar insertar dos filas y fallar por unicidad. | Se actualiza la publicación pendiente existente. |
| Lectura de salidas | Un trabajador podía leer la salida anterior retenida en memoria después de que otro la actualizara. | Las lecturas consultan los valores actuales y respetan las publicaciones locales aún pendientes de guardar. |
| Datasets y loops | Si el productor participaba en la ejecución actual y no publicaba un dataset, algunos consumidores podían recuperar silenciosamente el de otra ejecución. | Una salida ausente en la ejecución actual no se sustituye por datos antiguos. Se conserva la reutilización para ejecuciones parciales que no ejecutaron al productor. |
| Respuestas HTTP tardías | Una consulta iniciada antes de editar podía finalizar después y restaurar la caché anterior. También podía guardarse una lectura mientras la modificación seguía confirmándose. | Se invalida al iniciar y confirmar la modificación; las respuestas de una generación anterior se vuelven a consultar. |
| Reintentos de lectura | Al cambiar repetidamente la configuración, un error del último reintento podía volver a ser tratado por las solicitudes anteriores: se reproducían 15 lecturas en lugar de 4. | El manejador solo captura el error de su propia solicitud. El límite es una lectura inicial y tres reintentos. |
| Caché del navegador | El service worker podía devolver proyectos, conexiones, variables o ejecuciones anteriores, aunque el servidor ya tuviera el estado nuevo. | Esas rutas se excluyen de su caché. Las demás API priorizan la red y respetan `no-store`; el servidor marca las respuestas API como no almacenables. Los archivos estáticos conservan su caché. |
| Estado de los nodos | La etiqueta de una segunda iteración se recortaba un píxel. El texto y el estado de ejecución eran correctos. | Se reserva el ancho necesario y se evita que la etiqueta se comprima. |
| Barra del editor | Las reglas de ancho del indicador de ejecución anulaban las reglas adaptativas por estar en distintas capas CSS. La barra desbordaba con una ejecución activa o pausada en ventanas estrechas. | Las reglas adaptativas tienen la prioridad correcta. En espacios reducidos se conserva el estado, el acceso a logs y el porcentaje; las métricas completas están en el detalle de ejecución. Los comandos siguen accesibles mediante desplazamiento horizontal. |

También se corrigieron textos que incumplían el contrato de traducción y se
actualizó la copia de distribución preparada, cuyo changelog estaba desfasado.
No se modificó la funcionalidad del informe de calidad de datos.

## Pruebas de regresión

- `backend/tests/test_runtime_resource_freshness.py`: sesiones independientes,
  cambios de propietario, desactivación, configuración de proyectos, valores
  entre trabajadores, publicaciones pendientes y reutilización de datasets.
- `frontend/src/lib/apiConsistency.test.ts`: respuestas fuera de orden,
  modificaciones pendientes de confirmar, límite de reintentos y exclusiones
  del service worker.
- `frontend/tests/e2e/runtime-cache-qa.spec.ts`: caché antigua sembrada
  deliberadamente y comparación con recursos y ejecuciones actuales.
- Las pruebas existentes cubren rotación de secretos entre pestañas, Python
  Project, aprobaciones, rutas parciales, exportación ZIP/JSON y loops.
- La prueba de la barra del editor comprueba los temas claro y oscuro a
  1440, 1280, 1024 y 768 píxeles, incluyendo una ejecución pausada.

Los dobles de base de datos de las pruebas de Python Project se adaptaron a la
lectura actualizada y a la comprobación de propiedad. No se retiraron sus
comprobaciones de entorno o ejecución. La prueba de la barra se actualizó para
comprobar los comandos en la barra actual, en lugar de exigir un menú retirado.

## Validación

- Backend completo: **1.241 pruebas aprobadas**.
- Frontend: **320 pruebas aprobadas**, en 52 archivos.
- Navegador: **20 escenarios aprobados en Chromium y 4 en WebKit**. Dos
  comprobaciones exclusivas del diseño de Windows se omiten en WebKit y se
  ejecutan en Chromium con ese diseño activado, a 1280 × 720.
- TypeScript y ESLint sobre los archivos TypeScript revisados: sin errores.
- Build de producción y verificación de los dos árboles estáticos: correctos.

## Alcance práctico

Las integraciones corporativas se probaron con simulaciones de sus adaptadores.
Esta QA local no sustituye una prueba de envío real con Outlook/Graph ni una
conexión al CDP, Impala o Harbor de la empresa. Las pruebas de navegador usan
Chromium y WebKit en macOS; no equivalen a ejecutar Edge en un Windows real.

Los secretos conservan su sincronización entre pestañas. Para los demás recursos,
esta corrección evita la restauración de respuestas antiguas dentro de la pestaña;
no añade notificaciones instantáneas de cambios entre todas las pestañas.

Una operación externa que ya está en marcha no se reinicia por editar una
configuración. La lectura actualizada se realiza al volver a validar o usar el
recurso.
