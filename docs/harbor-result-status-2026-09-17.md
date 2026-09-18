# Harbor: resultados parciales u omitidos

## Causa y ajuste

El ejecutor de la aplicación y el runner del proyecto exportado solo reconocían
`failed`, `failure`, `error`, `fail` y `ko` como estados fallidos. Si Harbor
retornaba `partial` o `skipped` sin lanzar una excepción, ambos terminaban con
código 0 y Dagflow mostraba un falso éxito.

Ambos ejecutores ahora incluyen `partial` y `skipped` como fallos, normalizando
mayúsculas y espacios. En un lote basta que un resultado tenga uno de esos
estados para devolver código 1. Se conservan los controles por `success: false`,
`ok: false`, código de salida no cero y excepciones. El ejecutor local también
deja un mensaje explícito en el log cuando el resultado no está completo.

Este cambio interpreta el resultado devuelto por Harbor. No cambia el estado
`skipped` propio de Dagflow para ramas de control no seleccionadas, ni modifica
las políticas de concurrencia, reintentos o `fail_fast` de Harbor.

## Verificación

`backend/tests/test_harbor_results.py` ejecuta los dos entry points en procesos
Python reales con una biblioteca Harbor simulada y temporal:

- Éxito, fallo, parcial, omitido, variantes de mayúsculas y espacios.
- Lotes completamente exitosos y lotes con resultados mezclados.
- Las cuatro operaciones de transferencia y la consulta de particiones.
- Excepciones y reportes ausentes o con errores de presentación.
- Propagación al estado del nodo y del flujo, bloqueo de dependientes de éxito,
  continuidad de una rama independiente y selección del mensaje y destinatarios
  de fallo de Send Email, en flujos normales y supernodos.

Las 78 pruebas nuevas y las pruebas existentes de runners corporativos y
Send Email por resultado pasan: 130 pruebas focalizadas en total. Las conexiones
ODBC y el transporte de correo se simulan; no se ejecutaron operaciones
corporativas ni se enviaron correos reales.

La regresión completa del backend también pasa: **801 pruebas**. No se cambió
el frontend; se conserva su compilado verificado en el proyecto preparado.

## Aplicación de la actualización

Reiniciar Dagflow para cargar el backend actualizado. Las ejecuciones históricas
no se reescriben. Si un nodo quedó marcado exitoso por este error, reiniciarlo
antes de volver a ejecutarlo para que no se reutilice su éxito anterior.
