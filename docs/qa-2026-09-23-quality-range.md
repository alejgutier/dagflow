# QA — Data Quality LZ por rango de períodos

23 de septiembre de 2026. Validación local en macOS; no certifica el clúster
Impala corporativo ni el ejecutable de Windows.

## Comportamiento verificado

- La comparación anterior de dos cortes se conserva como modo predeterminado.
  Alternativamente se eligen días, meses o años, mediante un rango fijo inclusivo
  o los últimos N períodos cerrados, recalculados en Bogotá en cada ejecución real.
  Todas las tablas comparten el mismo calendario, incluso al cruzar medianoche.
- El rango contiene entre 1 y 60 períodos. Se rechazan fechas futuras, intervalos
  invertidos y valores inválidos. Se cubren cambios de año y años bisiestos.
- Cada lectura lleva filtros por las particiones físicas verificadas mediante
  SHOW TABLE STATS, independientemente de la zona. No se confía en metadatos
  enviados por el navegador ni se amplía una lectura a toda la tabla.
- Se prueban particiones desordenadas año/mes/día, valores de texto y numéricos,
  agrupación mensual de particiones diarias y una sola columna de fecha. No se
  inventa granularidad diaria cuando solo existe una partición mensual.
- El SQL sigue usando IF y agregados sobre una sola tabla: sin CASE, CTE ni
  subconsultas en FROM o WHERE. Se mantiene la validación de Query LZ.
- Un período se lee una vez por bloque de columnas; el siguiente reutiliza ese
  perfil agregado en memoria como comparación inmediata. No se descargan filas
  de negocio ni se reutilizan perfiles persistidos de otras ejecuciones en rango.
- El primer período evalúa umbrales absolutos; los cambios quedan como línea base
  informativa. Un período sin partición o con error permanece visible y rompe la
  comparación: el siguiente no lo salta para buscar otro corte más antiguo.
- Se comprueba el presupuesto antes del primer SELECT de cada tabla: máximo
  acumulado de 2.000 consultas agregadas y 250.000 resultados por ejecución.
  Se prueban cancelación, liberación de capacidad ODBC y errores por período.
- Personalizado conserva las variables y controles elegidos. El rango reemplaza
  los filtros de dos cortes solo durante su ejecución, sin mutar la configuración
  guardada; al volver al modo anterior se recuperan esos filtros.
- El informe contiene evolución de registros y resultados por período, selección
  de tabla y filtro de hallazgos por período. La vista esencial incluye Período
  actual. El HTML ejecutivo limita la evolución a 200 cortes y los hallazgos a 30;
  la interfaz prioriza 100 hallazgos. CSV y resultados conservan todo el detalle.
- Los volúmenes no se suman por cada regla/columna ni entre períodos. La interfaz
  advierte que las fotografías diarias completas deben revisarse por día para
  evitar sumar varias veces la misma población al agrupar por mes.

## Resultados

- Backend: **168 pruebas aprobadas** de calendario/particiones, calidad LZ,
  presentación, ingestas, correos, manual, contratos y manifiesto estático.
- Frontend: **247 pruebas unitarias aprobadas**, 40 archivos.
- TypeScript/ESLint y compilación de producción: aprobados.
- Chromium y WebKit: **16 pruebas aprobadas** de informes y configuración,
  en temas claro y oscuro. Dos casos antiguos opcionales de configuración se
  omiten porque requieren DAGFLOW_DQ_DEMO_DSN; las pruebas nuevas crean sus
  propias tablas sintéticas y sí ejecutan el backend y su adaptador SQLite local.
- Se verifican tres meses consecutivos, dos tablas, resultados agregados reales,
  filtros del informe, guardado, recarga y cambio entre rango fijo/reciente y dos
  cortes. Capturas inspeccionadas a 1440 y 768 px, sin recortes de los controles.
- Frontend canónico sincronizado en src/dagflow/static y backend/app/static:
  bundle **bcf2ffdb3dcb**. Permanece el aviso de tamaño del chunk CodeEditor.

Las pruebas utilizan un home de Dagflow y una base de datos aislados. No se
consultaron tablas corporativas ni se enviaron correos. No se regeneró la
exportación de GitHub, no se modificó el clon y no se compiló un EXE.

## Repetición

Desde la raíz:

```sh
backend/.venv/bin/python -m pytest backend/tests/test_data_quality_periods.py backend/tests/test_data_quality_lz.py backend/tests/test_report_presentation.py backend/tests/test_table_ingestion_stats.py backend/tests/test_send_email_attachments.py backend/tests/test_send_email_results.py backend/tests/test_user_manual.py backend/tests/test_node_contracts.py backend/tests/test_frontend_static_manifest.py -q
```

Desde frontend, con una instancia **exclusiva de QA** en el puerto 8067:

```sh
npm run lint
npm run test:unit
DAGFLOW_E2E_BASE_URL=http://127.0.0.1:8067 npx playwright test tests/e2e/quality-reports.spec.ts tests/e2e/data-quality-lz.spec.ts --workers=1
```

Opcionalmente DAGFLOW_E2E_CACHE_DIR sitúa la caché en un directorio temporal de
QA. La inicialización de ajustes se ejecuta secuencialmente para no competir por
la creación de la fila de preferencias en una base vacía.

## Pendiente en el entorno empresarial

1. Ejecutar un rango pequeño sobre tablas conocidas de resultados* y s_* con el
   driver Impala real; revisar predicados y particiones leídas en el perfil SQL.
2. Confirmar conteos y métricas contra una consulta autorizada de cada corte.
3. Medir tiempos y carga con un bloque representativo de variables antes de
   ampliar períodos/columnas. No se promete un tiempo para miles de variables.
4. Verificar el HTML en Outlook y el empaquetado/arranque de Windows mediante
   el proceso corporativo habitual.
