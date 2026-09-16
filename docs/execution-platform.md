# Plano de ejecucion Dagflow

Esta capa permite evolucionar Dagflow desde ejecucion local hacia un control
plane compartido sin romper flujos existentes. `Execution`, `NodeExecution`,
`NodeXCom` y `output_path` siguen siendo contratos validos.

## Agentes y leases

Un agente representa un proceso capaz de ejecutar trabajo:

- `embedded`: motor que corre junto al backend local;
- `worker`: proceso externo iniciado con `python -m app.worker`;
- `workstation`: conector saliente asociado a un usuario.

Cuando un agente toma una ejecucion crea un lease exclusivo. Otro agente no
puede reclamar la misma ejecucion mientras el lease este activo. El worker
renueva heartbeat y lease; al terminar, cancelar o recuperar una ejecucion, el
lease queda liberado con su motivo.

Consulta visual: **Configuracion > Plano de ejecucion**.

Consulta API:

```text
GET /api/platform/agents
```

## DatasetHandle 1.0

Dagflow genera el handle cuando un nodo exitoso publica un `output_path`
compatible. El proceso solo lee metadatos y muestras acotadas para fingerprint;
no cuenta ni carga filas adicionales.

Campos principales:

- URI y formato;
- filas y schema ya reportados por el nodo;
- bytes y cantidad de archivos;
- fingerprint completo para archivos pequenos o muestreado para archivos
  grandes;
- capacidades de projection, predicate pushdown y streaming.

El handle se publica como XCom `dataset_handle`; `output_path` se conserva para
compatibilidad.

```text
GET /api/platform/executions/{execution_id}/datasets
```

## ExecutionCapsule 1.0

La capsula se abre al crear la ejecucion y se finaliza al terminar, cancelar o
recuperar el run. Incluye:

- identidad, trigger y fecha logica;
- checksum del grafo o version congelada;
- fingerprint de Python, Dagflow y dependencias de datos;
- parametros de ejecucion con secretos redactados;
- resultados por nodo, metricas y DatasetHandles;
- agente y lease responsables.

Las configuraciones de nodo se representan mediante fingerprints. Passwords,
tokens, API keys, credenciales y secretos nunca se escriben en la capsula.

```text
GET /api/platform/executions/{execution_id}/capsule
GET /api/platform/executions/{execution_id}/capsule/download
```

## ExecutionTelemetry 1.0

La telemetria se deriva de estado persistido y XComs de recursos. No requiere
un daemon adicional ni bloquea el runner.

Incluye un `trace_id`, spans por nodo, padres del grafo, tiempo en cola,
duracion, intentos, memoria, CPU, datasets y camino critico. Este formato queda
listo para un exporter OpenTelemetry posterior sin imponer esa dependencia al
backend principal.

```text
GET /api/platform/executions/{execution_id}/telemetry
```

## Eliminación segura del historial

La lista de **Ejecuciones** permite seleccionar y eliminar varias ejecuciones
terminadas. El backend procesa la selección como una sola transacción:

- elimina duplicados del listado de IDs;
- valida visibilidad y permiso de edición para todos los elementos;
- bloquea ejecuciones activas y recuperaciones en curso;
- ordena descendientes de recuperación antes que sus ejecuciones raíz;
- elimina logs, XComs y ejecuciones de nodo asociadas;
- revierte la operación completa si cualquiera de las ejecuciones no puede
  eliminarse.

El endpoint admite hasta 500 IDs por solicitud:

```text
POST /api/executions/bulk-delete
Content-Type: application/json

{"ids": [120, 121, 122]}
```

La respuesta contiene los IDs eliminados y los conteos de ejecuciones, logs,
XComs y ejecuciones de nodo retiradas. Una ejecución no debe eliminarse para
ocultar un incidente: exporta primero la cápsula o la evidencia requerida por
la política de auditoría.

## Alcance operativo actual

Dagflow ejecuta mediante su motor integrado. Los prototipos de workers externos
y agentes de estacion no forman parte de la experiencia soportada: no aparecen
en Configuracion ni en el preflight, y no se requieren instalaciones o
emparejamientos adicionales.

La continuidad entre usuarios se resuelve con **Transferencia operativa**. El
estado seguro viaja como archivo o mediante Azure DevOps, mientras que el nuevo
responsable resuelve secretos y recursos con su propia identidad. Consulta
`docs/instance-backup-restore.md` para el procedimiento completo.

## QA

Prueba focalizada:

```bash
backend/.venv/bin/python -m pytest -q backend/tests/test_execution_platform.py
backend/.venv/bin/python -m pytest -q backend/tests/test_dagflow_instance_backup.py
```

Gate general:

```bash
python3 scripts/qa_regression.py --quick
```
