# Dagflow Enterprise Readiness Runbook

Este runbook define el camino recomendado para operar Dagflow como plataforma de datos visual, con foco en flujos ETL locales, colaboracion multiusuario y adopcion empresarial.

## 1. Ejecucion en canvas

- Usa **Ejecutar flujo** para correr todo el grafo.
- Usa **Hasta aqui** sobre un nodo para ejecutar solo sus dependencias y el nodo seleccionado.
- Usa **Desde aqui** para ejecutar el nodo seleccionado y sus descendientes.
- Usa **Reiniciar** para borrar estado de ejecucion y cache administrado desde ese nodo, sin tocar configuracion.
- Considera `stale` como senal de reejecucion: la configuracion cambio despues del ultimo cache.

Estados esperados por nodo:

- `not_configured`: falta configuracion minima.
- `configured`: listo para ejecutar, sin cache.
- `running`: en ejecucion.
- `executed`: ejecucion exitosa sin cache previewable.
- `cache_available`: cache Parquet disponible.
- `preview_available`: cache o reporte disponible para preview.
- `stale_config`: cache generado con configuracion anterior.
- `error`: ultima ejecucion fallo.

## 2. Schema y configuracion asistida

- Antes de ejecutar, revisa los badges de columnas y warnings del nodo.
- En joins y dataset comparison, usa sugerencias de llaves y revisa compatibilidad de tipos.
- En group by, evita agregaciones numericas sobre columnas no numericas.
- En cast types, usa sugerencias y confirma columnas con tipos `Unknown`.
- Si un nodo reporta columna inexistente, corrige el builder visual antes de ejecutar.

## 3. Observabilidad por nodo

Revisar por flujo:

- duracion de la ultima ejecucion;
- promedio reciente;
- success rate de las ultimas ejecuciones;
- filas procesadas;
- tamano de cache;
- historial de previews;
- warnings de performance.

Exporta el reporte ETL cuando necesites evidenciar calidad, cache y fallos recientes.

## 4. Cache y archivos

Dagflow limpia cache dentro de la carpeta configurada en `Configuracion > ETL`.
Por defecto es `Documents/dagflow_data/etl_cache` del usuario; si no puede
escribir alli, utiliza una carpeta de respaldo en el workspace. La limpieza
de un nodo nunca debe eliminar la raiz completa del cache.

Reglas:

- Archivos seleccionados por el usuario nunca se eliminan desde limpieza automatica.
- Usa **Limpiar cache** para borrar caches antiguos y conservar el ultimo por nodo.
- Si el cache supera el presupuesto operativo, configura una carpeta dedicada en disco administrado o programa limpieza; no uses una carpeta que contenga documentos personales.
- Para datasets grandes, usa Parquet intermedio y evita escribir Excel como salida masiva.

## 5. Gobernanza

Antes de promover un flujo critico:

- guarda una version del flujo;
- ejecuta preflight;
- valida permisos de editor/viewer;
- valida secrets y conexiones;
- exporta reporte ETL si aplica;
- registra aprobacion o solicitud administrativa si corre en malla.

Buenas practicas:

- Dev: iteracion libre y previews.
- Test: datos representativos, ejecucion hasta nodos criticos.
- Prod: versiones congeladas, secrets rotados, backups activos, agente firmado.

## 6. Colaboracion

- Editor puede modificar y ejecutar segun permisos.
- Viewer no debe ejecutar ni guardar.
- Si dos usuarios editan al tiempo, la presencia en vivo debe mostrar sesiones activas.
- Para cambios criticos, coordina versionado antes de guardar.
- Para proyectos que saldran de la UI, sigue la guia de instalacion,
  secretos y versionamiento en [corporate-onboarding.md](corporate-onboarding.md).

## 7. Datos extremos

Casos obligatorios antes de adopcion amplia:

- CSV grande con schema mixto;
- Excel multi-hoja;
- joins desbalanceados;
- archivos faltantes o corruptos;
- dataset comparison con tolerancias;
- backtesting por periodo y segmento;
- cancelacion/reintento;
- limpieza de cache posterior.

## 8. Continuidad operativa sin agentes

Dagflow no requiere instalar ni emparejar procesos adicionales en los equipos
del grupo. El cambio de responsable se realiza mediante una transferencia
portable o Azure DevOps:

- el responsable saliente entrega su estado desde `Configuracion`;
- el archivo no contiene boveda, PAT, tokens ni valores secretos;
- el responsable entrante inspecciona el contenido antes de restaurar;
- secretos, conexiones, proyectos y rutas se resuelven con su propia identidad;
- todas las calendarizaciones se restauran pausadas;
- la activacion ocurre solo despues de un smoke test y validacion explicita.

Esta estrategia no ofrece failover automatico del proceso de Windows. Su
objetivo es un handoff controlado, auditable y compatible con perfiles de
usuario aislados, sin servicios tecnicos ni carpetas compartidas.

## 9. Readiness operacional

Consulta `/api/system/enterprise-readiness` como administrador.

Acciones tipicas:

- activar backups SQLite o base administrada;
- configurar Secrets Vault;
- revisar fallos de las ultimas 24 horas;
- versionar flujos sin version;
- controlar crecimiento de `etl_cache`;
- agregar onboarding/templates cuando hay muchos nodos aislados.

## 10. Criterio 10/10

Dagflow esta listo para adopcion enterprise cuando:

- el score de readiness esta en 90+;
- no hay conexiones fallando;
- backups y secrets estan activos;
- flujos criticos tienen versiones;
- E2E multiusuario y ETL pasan;
- stress ETL pasa sin dejar temporales;
- el ejecutable de Dagflow esta firmado por la organizacion y supera el smoke test empaquetado de Windows.

## 11. Gate de release candidate

Antes de entregar una build candidata, ejecuta:

```bash
python3 scripts/release_gate.py
```

Si Dagflow ya esta levantado en `localhost`, agrega validacion visual:

```bash
python3 scripts/release_gate.py --with-e2e --base-url http://127.0.0.1:8000
```

Contratos que no se deben romper:

| Area | Contrato |
| --- | --- |
| Ejecucion paralela | Dos ramas independientes pueden correr al mismo tiempo sin cancelarse entre si. |
| Progreso visual | Si A termina, A queda en 100 mientras B empieza o sigue ejecutando. |
| Reinicio/detener | La accion aplica solo al scope elegido y no afecta ejecuciones hermanas. |
| Query LZ | `SELECT`, `WITH`, `EXPLAIN`, `DESCRIBE`, `SHOW`, `ALTER` y consultas Impala validas pasan por el executor correcto. |
| Sensores | Sensor Control solo gobierna sensores de la rama conectada y no exige timezone manual. |
| Export/import | Proyecto Dagflow usa un unico manifiesto canonico, `secrets.resolve.yaml` solo lista secretos reales y Azure soporta branch/PAT. |
| Runtimes | Sparky y Model Scoring crean ambientes aislados sin contaminar el backend. |

## 12. Troubleshooting operacional

Cuando algo falle, captura siempre:

- ID de ejecucion y nodo afectado;
- consola del nodo;
- `runs/<run-id>/status.json` si es proyecto exportado;
- salida de `dagflow project doctor --project .` si corre fuera de la UI;
- resultado de `python3 scripts/qa_regression.py --quick`.

Lectura rapida de sintomas:

| Sintoma | Primer chequeo |
| --- | --- |
| Bundle viejo en navegador | Ejecutar `python3 scripts/release_gate.py` y revisar alineacion de manifests estaticos. |
| Nodo corporativo falla solo en PC empresa | Validar Artifactory, DSN, API key, permisos y runner CLI segun `corporate-onboarding.md`. |
| Cache parece stale | Confirmar si cambio configuracion, conexiones de entrada o recursos locales. |
| Logs se pisan en una linea | Revisar sanitizacion y streaming de consola por nodo antes de tocar UI. |
| Export/import no reproduce flujo | Correr `dagflow project validate`, `dagflow project diff` y revisar `secrets.resolve.yaml`. |
