# Ejecuciones, interfaz compacta y contratos de entrada

La consola de una ejecución carga las últimas 500 entradas y permite recuperar
páginas anteriores sin perder acceso al historial. La búsqueda consulta todo el
historial de esa ejecución; «Descargar todo» incluye también las entradas no
cargadas en pantalla. Las líneas largas conservan su contenido mediante scroll
horizontal. Solo las filas próximas al área visible se montan en el visor.

Mientras el canal en vivo está conectado, la consulta de conciliación del estado
pasa de 2 a 30 segundos (con ajustes para acceso remoto o en segundo plano).
Si el canal falla, se activa la consulta frecuente de estado y logs. Los paneles
«Huella de ejecución» y «Salidas publicadas» obtienen sus datos al desplegarlos.

Dagflow usa una interfaz compacta en la navegación, la biblioteca de nodos,
los formularios y las tablas. Los controles del canvas ajustan su zoom.

El inspector presenta entrada, operación y salida; los requisitos pendientes
permanecen visibles y las políticas de reintento se agrupan en opciones avanzadas.

## Contratos opcionales

Los consumidores ETL y Python Script pueden exigir nombres exactos de columnas
y familias de tipos en su entrada. Los contratos se guardan en la configuración
del nodo, por lo que viajan con sus versiones y exportaciones. No se activan
sobre los flujos existentes automáticamente.

```json
{"input_contract": {"input": [
  {"name": "cliente", "type": "integer"},
  {"name": "monto", "type": "number"}
]}}
```

- Para Join y comparación de datasets se usan `left` y `right`.
- Para Union se usan `input_1`, `input_2` e `input_3`, según sus entradas.
- Los tipos son `any`, `string`, `integer`, `number`, `boolean`, `date`,
  `datetime` y `binary`. `number` admite enteros; `any` solo exige la columna.
- Se admiten columnas adicionales. Los nombres distinguen mayúsculas y tildes.
- Se valida el esquema del archivo resuelto en esa ejecución, después de resolver
  sus referencias y antes de transformar filas o escribir el destino.
- Parquet y Arrow/IPC permiten comprobar el esquema sin cargar las filas.
  Si Python Script lee directamente otro formato, conviértelo primero a uno de
  estos formatos o desactiva el contrato. Un contrato activo no se ignora.
- La revisión previa comprueba la declaración; no confunde un esquema histórico
  con la entrada actual. Una discrepancia de datos se muestra al llegar al nodo.

El diagnóstico de fallos conserva todas las excepciones registradas, orienta la
siguiente revisión y permite enfocar nodo y logs. El impacto usa el grafo guardado
con la ejecución; los nodos omitidos por una rama normal no se presentan como
fallos. La relación de dependencia no demuestra por sí sola que una excepción
haya causado otra.

Flow Control admite entre dos y cinco ramas, tanto al dividir como al unir.
La unión espera todas las entradas según su política. Los identificadores de
los puertos anteriores se conservan; Union ETL mantiene sus dos o tres datasets.

## QA de coherencia de datos y configuración

Las lecturas de variables globales, proyectos y conexiones se actualizan antes
de utilizarlas en nuevas operaciones. Una sesión del motor retenida no puede
reutilizar una configuración anterior por conservar el objeto ORM en memoria.
Las conexiones y proyectos comprueban su propietario también al ejecutarse.
Esto no modifica un proceso externo que ya arrancó con otros parámetros.

Las salidas entre nodos se consultan nuevamente cuando otro trabajador las
actualiza. Los cambios locales aún no guardados conservan precedencia en su
propia transacción. Dos publicaciones de una misma clave en un lote actualizan
el mismo registro, sin intentar insertar dos filas con la misma clave única.
Un productor que participó en la ejecución actual y no publicó un dataset no
hereda silenciosamente el archivo de una ejecución anterior. La reutilización
histórica sigue disponible para productores no ejecutados en una corrida parcial.

La caché HTTP de la aplicación usa una generación que avanza al comenzar y al
confirmar una modificación. Una respuesta anterior que llega tarde se vuelve a
consultar en lugar de sobrescribir el estado actualizado. El service worker no
intercepta los recursos operativos y respeta `no-store` para otras respuestas de
la API. Los archivos estáticos conservan su caché independiente.

## Guardado entre pestañas

El editor envía la revisión del grafo que cargó y la avanza únicamente al recibir
confirmación de sus escrituras, o al cargar un grafo sin cambios locales. Abrir
el inspector también protege el borrador frente a una actualización en segundo
plano. Nodos, conexiones, comentarios y controles de sensores comparten la revisión.

El servidor reserva la siguiente revisión con una actualización condicional antes
de modificar el grafo o limpiar sus cachés. Si la revisión ya cambió, responde
`409` con el código `workflow_graph_conflict`; esa escritura no crea una versión
ni modifica datos. El grafo, la revisión y su entrada de historial se guardan en
una transacción. La migración añade la revisión inicial sin borrar los flujos.

Ante un conflicto, la pestaña conserva el borrador y detiene sus guardados
pendientes. «Guardar mi copia» lo conserva como otro flujo, con sus parámetros
y referencias existentes. «Cargar versión actual» reemplaza el borrador de esa
pestaña después de que el usuario elija esa acción. Cerrar el aviso permite seguir
revisando; el botón «Resolver conflicto» vuelve a abrirlo.

Los clientes API pueden enviar `base_revision` en el grafo, los comentarios y los
controles de sensores. El editor actual siempre lo envía. Las llamadas antiguas
sin esa precondición mantienen su compatibilidad e incrementan la revisión para
invalidar editores anteriores; esas llamadas no tienen protección condicional
propia. Deben actualizarse juntos el backend y el frontend compilado.
