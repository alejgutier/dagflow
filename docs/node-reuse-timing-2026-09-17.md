# Duración original de resultados reutilizados

## Comportamiento

Durante una ejecución activa, los nodos reutilizados muestran `Reutilizado` y su duración original en dos segmentos de la barra, con la ejecución de origen en la ayuda al pasar el cursor. Al terminar, solo quedan el estado de éxito y el tiempo original: la etiqueta no permanece en el canvas ni en el detalle de una ejecución finalizada. El formato conserva milisegundos, segundos o minutos según la duración.

La visibilidad de la etiqueta depende de la ejecución que reutiliza ese nodo, no de que exista alguna otra rama activa. La duración histórica se conserva independientemente de esa etiqueta. Los dos segmentos tienen fuentes propias para evitar que la densidad compacta agrande el texto completo y lo recorte.

## Restauración al volver al flujo

Antes, la memoria del componente y una ejecución reciente compatible con la firma global del grafo eran la base del estado visible. Al desmontar el editor se perdían resultados de otras corridas parciales; un cambio no relacionado en el grafo también podía ocultarlos.

El bootstrap y `/ui/workflows/{id}/node-runtime` ahora proyectan el último registro de cada nodo del flujo, incluidos los internos de supernodos. La selección se hace antes de validar su configuración: una ejecución anterior exitosa no sustituye un fallo posterior. Se comprueban configuración, tipo y políticas del snapshot, sin invalidar otras ramas por renombrar/mover/agregar un nodo. Los registros legacy sin snapshot siguen disponibles. Los reinicios siguen siendo autoritativos porque eliminan los registros afectados; también se invalida su caché visual.

No hay un límite de 20 ejecuciones para esta restauración. Se consulta el historial en el servidor, no un estado OK inventado o almacenado únicamente en el navegador. El endpoint verifica el permiso de lectura del flujo.

No se cambiaron las reglas para reutilizar resultados ni se sumó la duración histórica al tiempo real de la nueva corrida. `elapsed_ms` sigue representando el tiempo del registro actual; los nuevos campos `reused_duration_ms` y `reused_from_execution_id` contienen la información histórica de presentación.

Se registra una copia de esa información en las tres rutas de reutilización: resultados anteriores, caché ETL y dependencias congeladas. La copia mantiene la duración original tras varias reutilizaciones y cuando posteriormente se elimina el registro de origen. La referencia existente `reused_from_node_execution_id` también se completa en las rutas que no la guardaban.

Para registros anteriores, la proyección de lectura sigue la referencia guardada o el mensaje de sistema de reutilización, siempre dentro del mismo flujo y nodo. No toma arbitrariamente la ejecución exitosa más reciente ni modifica el historial existente. Si no se puede determinar la duración original, muestra `—`; un cero original comprobado sigue siendo válido.

## Verificación

- 187 pruebas unitarias del frontend correctas y lint sin errores.
- 102 pruebas backend correctas: proyección REST/SSE, conservación de duración, reutilizaciones sucesivas, fuente antigua exacta, caché ETL, dependencias congeladas, borrado de historia, recuperación, concurrencia, reinicio de nodos, bootstrap, restauración por nodo, acceso al endpoint, manual y estáticos.
- 28 pruebas de navegador correctas en Chromium y WebKit: reutilización solo durante la ejecución, conservación tras salir y volver, ramas independientes y cambios de grafo, reinicios, configuración, historial, ajuste del texto y regresiones del editor Wait y títulos de tres líneas.
- Diseño validado en ambos temas y densidades, con zoom de 100 %, 150 % y 180 %, y duraciones simuladas de `1m 30s`, `120m 45s` y `9999m 59s`. Las simulaciones solo interceptan respuestas en el navegador de QA; no ejecutan esperas de horas ni alteran el historial del servidor.
- Capturas de ambos temas revisadas visualmente.
- Consulta estrictamente de solo lectura del flujo reportado «Sin titulo 4», a partir de la ejecución #2713: se recuperan sus 10 nodos exitosos y tiempos originales (Wait de aproximadamente 30, 60 y 90 segundos y supernodo de 387 ms). No se reescribió su historial.
- Compilado de producción actualizado en ambas ubicaciones estáticas y en el proyecto preparado para GitHub; manual actualizado.

Las ejecuciones de navegador utilizaron únicamente un perfil temporal de QA. No se ejecutaron ni reiniciaron flujos del usuario. No se probó un ejecutable de Windows en esta revisión.
