# Data Quality LZ — implementación y validación

## Evolución por rango (23/09/2026)

Además del modo original de dos cortes, `period_mode: range` utiliza
`period_range` con `grain` (`day`, `month`, `year`), `selection` (`fixed`,
`recent`) y `start`/`end` o `count`. Las fechas fijas usan `yyyy-MM-dd`,
`yyyy-MM` o `yyyy`; ambos extremos se incluyen. `recent` termina en el último
período calendario cerrado según Bogotá, no en el último dato encontrado.

El compilador enumera hasta 60 cortes y verifica las particiones reales.
Particiones año/mes/día producen predicados directos por componentes; una
partición de fecha usa literales tipados y conjuntos/rangos acotados. Un mes
puede agrupar particiones diarias; no puede inferirse un día desde un mes.
Se bloquea la lectura si no se puede comprobar el alcance. El SQL sigue
pasando por las buenas prácticas de Query LZ: IF, sin CASE ni subconsultas.

Cada perfil se calcula una vez por período y bloque. Solo permanecen el
perfil actual y el previo en memoria; el consolidado está limitado a 250.000
resultados y el presupuesto a 2.000 consultas de agregación por ejecución.
Dentro de cada bloque, las métricas que comparten denominador reutilizan el
mismo agregado SQL. Esto permite agrupar más controles en una consulta sin
superar los límites de expresiones ni de tamaño del SQL.
No se reutilizan perfiles de otras ejecuciones en modo rango. Los cambios
usan el período inmediatamente anterior dentro del rango; el primero es
informativo para cambios y evaluable para umbrales absolutos. Un hueco rompe
la comparación, nunca se salta hacia un período más antiguo.

El dashboard agrega resultados por tabla/período y limita sus hallazgos a
100; el CSV conserva el detalle. El HTML ejecutivo muestra hasta 200 cortes
de evolución y 30 incidencias, indicando los límites. La serie no representa
un historial de corridas ni certifica que la carga esté completa. Para tablas
con fotografías diarias completas, elegir frecuencia diaria.

Nodo incorporado el 19 de septiembre de 2026, independiente de Data Quality ETL y disponible en
Procesamiento. Guía de usuario: `frontend/public/manual-usuario.html#data-quality-lz`.

## Contrato

- Una conexión Impala ODBC y varias tablas. Comparación actual/referencia por
  tabla o un rango calendario común para observar su evolución.
- Controles: volumen, nulos, promedio, desviación poblacional, mínimo/máximo,
  ceros, negativos, valores fuera de rango, participación de categorías y NDV.
- No incluye PSI. Las comparaciones operan sobre perfiles agregados, no sobre
  millones de registros descargados a Dagflow.
- Cada consulta lee directamente una tabla: SELECT de agregados y filtros AND.
  No genera CASE, CTE, JOIN, UNION, subconsultas ni escrituras en Impala.
- Antes de leer datos de resultados* o s_*, ambos cortes deben filtrar al menos
  una partición física verificada en SHOW TABLE STATS. El prefijo se evalúa sobre
  el esquema; sproductos no equivale a s_productos.
- Metadatos, nombres, tipos y literales se validan también en el backend;
  no se confía en la lista de columnas mostrada por el navegador.

Ejemplo de SQL generado (un corte; la referencia usa otra consulta equivalente):

```sql
SELECT
  COUNT(*) AS dq_rows,
  COUNT(IF(`ingreso` IS NULL, 1, NULL)) AS dq_v0,
  COUNT(*) AS dq_n0,
  AVG(`ingreso`) AS dq_v1,
  COUNT(`ingreso`) AS dq_n1
FROM `resultados_riesgos`.`clientes`
WHERE `ingestion_year` = 2026 AND `ingestion_month` = 8
```

Dagflow calcula porcentajes y diferencias sobre esa única fila de agregados.
La acción **Queries** del menú contextual muestra el SQL registrado para la
ejecución de ese nodo, con opción de copiar cada consulta. Incluye también las
consultas de metadatos y conserva la traza si la corrida falla o se cancela.
La nulidad usa todos los registros; ceros/negativos/rangos/categorías usan los
valores no nulos. NDV es aproximado, no una certificación de unicidad.

## Límites y consistencia

- Hasta 100 tablas y 10.000 columnas por tabla. Bloques iniciales de 25 columnas,
  configurables entre 1 y 50; límites adicionales de agregados y 64 KiB por SQL.
- Como máximo dos consultas de este tipo por DSN dentro de la misma instalación
  y base de Dagflow. No es un límite global del clúster ni coordina PCs separados.
- Timeout por consulta, cancelación ODBC y liberación de capacidad en errores.
- Los perfiles históricos se asocian a ejecución y flujo. La referencia solo se
  reutiliza con confirmación explícita de inmutabilidad y coincidencia de conexión,
  DSN, tabla, filtros, esquema y métricas. No se reutiliza el corte actual dentro
  de una ejecución real del nodo. La reutilización general de nodos exitosos del
  flujo sigue vigente: reinicia el nodo cuando necesites una nueva lectura.
- Si los datos cambian conservando el conteo entre bloques, no se detecta una
  fotografía inconsistente. Usar cortes cerrados; no se promete aislamiento
  transaccional ni se detectan cambios externos en la definición de un DSN.
- En Rápido, al comparar dos cortes, cada ejecución real detecta los dos últimos periodos distintos en
  SHOW TABLE STATS. Usa únicamente columnas anteriores a #Rows y reconoce
  year/month/day, ingestion_year/month/day o un campo de fecha reconocible.
  No confunde el orden de columnas con el orden de la fecha ni degrada un día
  inválido a un mes. Datos disponibles no certifican una carga completa.
- En Personalizado, al comparar dos cortes, la sugerencia calendario escribe fechas concretas en Bogotá;
  no certifica cargas ni mueve esas fechas automáticamente al ejecutar.
- Resultados vacíos, referencias cero sin tolerancia y métricas ausentes no
  equivalen a OK. Los errores de tabla se consolidan y siempre fallan el nodo.

## Integración y entrega

Consolidado Parquet, HTML completo y CSV; tabla insertable en Send Email y reporte
adjuntable mediante los controles existentes. El cuerpo del correo muestra por
defecto incidencias, hasta 30 controles, e indica cómo acceder al detalle completo.
Un control crítico fallido conserva su reporte.
La selección de destinatarios y restricciones de adjuntos no se modifican.

La configuración nueva abre en Rápido: conexión, tablas, controles y Ejecutar.
No requiere filtros ni listas de columnas manuales. Nulos usa columnas escalares
no particionadas; las medidas numéricas excluyen particiones y nombres de IDs
comunes. Umbrales iniciales ajustables: cambios 10 %, nulos/ceros 2 %, negativos
0 %, acción advertir. Porcentajes se comparan con un máximo, las otras métricas
con la referencia. Sin periodos verificables no se amplía una lectura protegida.
En comparación de dos cortes, un porcentaje sobre una tabla no particionada y no
protegida puede leerla completa. El modo rango siempre exige particiones de fecha
verificables, también fuera de las zonas protegidas.

Personalizado conserva cuatro pasos opcionales para el usuario avanzado: Tablas,
Periodos, Controles y Revisar, con selección masiva y paginación de 60 columnas.
Los nodos existentes con tablas guardadas mantienen ese modo y sus valores;
no se migran ni reescriben controles silenciosamente. La resolución automática
solo materializa una configuración de ejecución, no cambia la guardada.

El arranque crea la tabla aditiva `data_quality_profiles`. No modifica las tablas
de negocio ni migra la configuración de nodos existentes. Se recompilaron y
verificaron los estáticos en `src/dagflow/static` y `backend/app/static`.
No se regeneró `exports/github`, no se publicó y no se cambió la versión 1.0.2.

## QA local original (19/09/2026)

La validación de la ampliación por rangos está en
[QA de evolución por períodos](qa-2026-09-23-quality-range.md).

- Pruebas del compilador con 10.000 columnas / 30.000 métricas: límites de SQL,
  agregados y lotes, no una prueba de rendimiento del clúster.
- Ejecución del SQL agregado en un fixture SQLite con IF y STDDEV_POP de prueba;
  no se presenta como validación del dialecto en un servidor Impala.
- Casos de nulidad, cortes vacíos, referencia cero, porcentajes, errores ODBC,
  cancelación, caché, reportes, conexión, particiones y seguridad de literales.
- Regresión de Query LZ, sensores, contratos, recursos, correo y empaquetado.
- 216 pruebas backend del nodo y de esos componentes: aprobadas.
- 201 pruebas unitarias frontend y lint/TypeScript: aprobados.
- 10 casos de navegador: Chromium y WebKit, modos rápido/personalizado en ambos
  temas, selección de 4.000 columnas, guardado y recarga. Incluyen Ejecutar desde
  la interfaz sobre las dos tablas sintéticas, con detección de periodos real.
  Backend/base temporal; solo las pruebas de personalización simulan metadatos
  ODBC. No se enviaron correos ni ejecutaron flujos de negocio.
- Capturas inspeccionadas visualmente y compilación final verificada. Permanece
  el aviso de tamaño del chunk preexistente CodeEditors; no impide compilar.

Antes de liberar en el PC empresarial: probar driver/versión Impala, tabla
protegida y no protegida, datos vacíos, un corte conocido y un bloque representativo.
Medir tiempo, memoria y carga del clúster antes de ampliar a 4.000 variables.

## Referencias del dialecto

- [Literales y escapes de Impala](https://impala.apache.org/docs/build/html/topics/impala_literals.html).
- [STDDEV_POP](https://impala.apache.org/docs/build/asf-site-html/topics/impala_stddev.html).
- [NDV](https://impala.apache.org/docs/build/html/topics/impala_ndv.html).
- [Identificadores](https://impala.apache.org/docs/build/html/topics/impala_identifiers.html).
