# Transferencia operativa de Dagflow

Este backup existe para mover una instalacion local de Dagflow entre usuarios o
equipos sin compartir carpetas personales y sin exponer secretos.

## Que incluye

- Flujos, nodos, conexiones y notas del canvas.
- Versiones guardadas de los flujos.
- Calendarizaciones en malla.
- Variables globales no sensibles.
- Proyectos Python registrados.
- Conexiones ODBC/Outlook como metadata.
- Pools, queues y preferencias de usuario seguras.

## Que no incluye

- Boveda de secretos ni valores desencriptados.
- Personal Access Tokens de Azure.
- Logs, historico de ejecuciones, XComs y cache ETL.
- Bases SQLite fisicas, snapshots `.db` ni archivos parquet/cache.

## Entrega a otro usuario del PC auxiliar

1. En el usuario actual, abre `Configuracion > Transferencia operativa`.
2. Usa `Entregar operacion` y elige archivo o Azure DevOps.
3. Entra al PC auxiliar con el nuevo usuario real.
4. Instala o abre Dagflow con ese usuario.
5. En `Configuracion > Transferencia operativa`, usa `Recibir operacion`.
6. Dagflow inspecciona el contenido y muestra el trabajo pendiente antes de restaurar.
7. Vuelve a crear secretos en `Boveda`.
8. Valida conexiones ODBC, Outlook, Azure y rutas locales.
9. Activa la malla solo cuando todo este validado.

Dagflow restaura las calendarizaciones pausadas por defecto para evitar
re-ejecuciones accidentales durante una migracion.

## Azure DevOps

La transferencia usa una ruta canonica dentro del repositorio:

```text
.dagflow/operational-handoff.json
```

El usuario solo define repositorio y rama; `master` es el valor inicial. El PAT
se usa durante la operacion y no se escribe en el archivo ni en la base de datos.
Al recibir desde Azure, Dagflow primero clona, valida el formato y presenta el
plan de restauracion. La importacion requiere una confirmacion separada.

## Variables y secretos

Las variables con nombres sensibles como `password`, `token`, `secret`,
`api_key` o `pat` no exportan su valor. El backup conserva el nombre y deja la
resolucion pendiente en el plan de restauracion.

Los nodos que referencian secretos de boveda limpian el campo `*_secret_id`.
Despues de restaurar, el usuario debe seleccionar nuevamente el secreto correcto
en la configuracion del nodo.

## Rutas locales

Las rutas locales se conservan como referencia, pero el backup marca las que
parecen pertenecer a otra cuenta (`/Users/...`, `C:\\Users\\...`, `~`, etc.).
En el nuevo usuario deben revisarse proyectos, venvs y cache ETL.

El campo `etl.cache_dir` no se restaura cuando apunta a una ruta personal del
usuario anterior; Dagflow usa el valor por defecto del nuevo usuario.

## Validacion recomendada

Despues de restaurar:

```bash
dagflow
```

Luego revisa:

- `Configuracion > Transferencia operativa`
- `Conexiones`
- `Boveda`
- `Variables`
- `Calendarizacion`
- Un flujo pequeno de smoke test antes de activar mallas criticas

## Regla de seguridad

Un backup portable es compartible dentro del equipo, pero no debe tratarse como
un dump secreto. Aun asi, puede contener nombres de tablas, rutas, DSNs y
estructura operacional. Guardalo en un repositorio o carpeta permitida por la
empresa.
