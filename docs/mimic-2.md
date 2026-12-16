# Mimic 2 · Aprendizaje con varias fuentes

Si cada mes recibes cuatro archivos y preparas un resumen en Excel, puedes enseñarle el proceso a Dagflow. Mimic busca una regla que reproduzca el resumen, la prueba con otro mes y la deja lista para aplicarla en un flujo privado.

## Activación privada

1. Abre **Configuración → Nodos de desarrollo**, desbloquea la consola, habilita **Mimic revisión 2** y crea un flujo de prueba. [Nodos de desarrollo](../README.md#nodos-de-desarrollo)
2. En **Desarrollo**, agrega **Mimic**. Abre el nodo. Para ensayar sin archivos elige **Probar con datos sintéticos** y selecciona la regla. La demostración identifica qué registro conservar cuando hay varias fechas por cliente.
3. Si activas ambas revisiones, los nodos nuevos usan la segunda y los anteriores conservan la suya. En un nodo nuevo sin versión fijada, **Modo de Mimic** permite cambiar de revisión. La [revisión 1](mimic.md) conserva la cuadrícula **Aprende de mí**.

Los permisos de las dos revisiones y los de Semantic son independientes. Bloquear la revisión impide nuevas ejecuciones y el acceso a sus servicios. Las recetas y sus archivos permanecen en la cuenta.

## Búsqueda profunda

En Mimic revisión 2, pulsa **Probar cadena**, selecciona **Regla 1** y abre **Recorrido del primer ejemplo**. La demostración usa ventas ficticias. Muestra cuántas filas y columnas quedan después de cada paso. No guarda una receta.

Para reproducir el ejercicio en un flujo privado, descomprime [las ventas de tres meses](mimic-cadena.zip).

1. En **Archivos CSV o XLSX**, carga juntos los cinco CSV de la raíz. Reserva la carpeta `evaluacion` para comprobar el resultado al final.
2. En **Ejemplo 1**, selecciona `enero.csv` como entrada y `total-enero.csv` como resultado. Activa **Búsqueda profunda** y pulsa **Aprender reglas**. Puedes dejar la instrucción vacía.
3. Revisa la regla. De las siete filas de enero, Mimic elimina una repetida, calcula `cantidad × precio`, conserva las cuatro ventas con `estado = OK` y suma el importe por tienda.
4. En **Validación**, elige `febrero.csv` y `total-febrero.csv`. En **Aplicación**, selecciona `marzo.csv`. Pulsa **Validar regla**. Febrero queda fuera del aprendizaje. Si la regla falla en ese mes, Mimic impide fijarla.
5. Nombra la receta y pulsa **Fijar versión**. Usa **Proponer flujo → Crear flujo privado** para revisar la cadena en el canvas. Guarda el nodo y ejecuta los dos flujos. Puedes comparar sus resultados con `evaluacion/total-marzo.csv`.

| Tienda | Enero, enseñanza | Febrero, validación | Marzo, aplicación |
| --- | ---: | ---: | ---: |
| N | 28 | 64 | 30 |
| S | 27 | 41 | 76 |

![Recorrido de las ventas de enero, desde las siete filas de entrada hasta los dos totales por tienda.](mimic-cadena.png)

Mimic puede preparar fuentes antes de cruzarlas. Si cinco etapas no bastan, explora alternativas de dos niveles en dos niveles. Según el tamaño de las muestras, el techo es de 7, 9 o 12 etapas intermedias antes de la transformación final. La búsqueda se detiene cuando encuentra una solución, agota su presupuesto, deja de progresar o se queda sin alternativas. Por ejemplo, puede agrupar importes por cliente y día y luego calcular un acumulado por cliente. Si las fechas admiten varias interpretaciones, conviene convertirlas primero al formato `AAAA-MM-DD`.

Mimic comprueba cada propuesta con todos los ejemplos de enseñanza y se detiene en el primer nivel con soluciones exactas. El aviso **Búsqueda parcial** indica que quedaron posibilidades por explorar. Si varias reglas coinciden, agrega un ejemplo que las distinga. Cuando la traducción a nodos ETL no se puede verificar, el cálculo se conserva en el nodo privado.

La opción está desactivada de forma predeterminada. Una versión fijada ejecuta los pasos aprobados sin volver a buscar. Activar la opción en otro borrador conserva las recetas anteriores.

### Dos ejercicios avanzados

Descomprime los [ejemplos de Mimic](mimic-avanzado.zip). Para cada ejercicio, selecciona a la vez los cinco CSV de la carpeta correspondiente, activa **Búsqueda profunda** y deja la instrucción vacía. Guarda el CSV de la subcarpeta `evaluacion` para el final.

| Carpeta | Entrada y resultado | Validación | Aplicación |
| --- | --- | --- | --- |
| `ocho-pasos` | `entrada.csv` y `resultado.csv` | `reserva.csv` y `control.csv` | `aplicacion.csv` |
| `ambiguedad` | `muestra.csv` y `resumen.csv` | `validar.csv` y `control.csv` | `aplicacion.csv` |

En **ocho pasos**, busca una regla que obtenga el mes, quite duplicados, aplique cuatro filtros, multiplique unidades por precio y agrupe por cuenta y mes. La transformación final calcula el acumulado por cuenta. En la aplicación, la cuenta C debe pasar de 9 en diciembre a 34 en enero, y la D de 8 a 29.

En **ambigüedad**, suma, máximo y último valor coinciden en la muestra. El panel **Caso para decidir** muestra una prueba generada por Mimic y la respuesta calculada con cada regla. Elige la que toma el máximo. Marca la suma en **Regla que estás corrigiendo** si deseas registrar esa corrección. Valida y fija la versión. Los tres máximos del archivo de aplicación son 3, 9 y 5.

![Comparación verificada de tres reglas sobre datos ficticios.](mimic-ambiguedad.png)

Cuando es posible, Mimic inventa datos del mismo tipo. También prueba cambios en una copia del ejemplo y comunica diferencias mediante conteos. Ejecuta las recetas completas y conserva una pregunta que distinga el mayor número de pares entre los casos probados. Si no consigue separarlas, pide otra muestra. El resultado reservado queda fuera de esta exploración.

## Ejercicio mensual con cuatro entradas

Descarga y descomprime [el ejemplo de tres meses](mimic-2-ejemplo.zip). Es una simulación del consumo de tres servicios. Cada mes tiene cuatro CSV. Los dos primeros meses incluyen el resumen en Excel.

1. En **Archivos CSV o XLSX**, carga los cinco archivos de enero en una selección. Repite con febrero y después con los cuatro archivos de marzo. Guarda el archivo de la carpeta `evaluacion` para el final.
2. Pulsa **Agregar fuente** tres veces. En **Ejemplo 1**, elige los cuatro CSV de enero en orden y `enero.xlsx` como resultado.
3. En **Instrucción opcional**, escribe «Apila y suma por servicio». Pulsa **Aprender reglas**. Revisa que Mimic conserve las repeticiones al apilar y sume `consumo` por `servicio`.
4. En **Validación**, elige los cuatro CSV de febrero y `febrero.xlsx`. En **Aplicación**, selecciona los cuatro CSV de marzo. Pulsa **Validar regla**. El resumen de febrero queda fuera del aprendizaje.
5. Revisa las coincidencias y la estrategia. Nombra la receta y pulsa **Fijar versión**. Con **Proponer flujo → Crear flujo privado** puedes inspeccionar los cuatro orígenes, las tres uniones, la agrupación y la selección de columnas. La creación conserva tus ediciones si se repite. El flujo queda pendiente de ejecución.
6. Guarda el nodo y ejecuta el flujo. Comprueba tanto la receta como su versión desglosada.

| Servicio | Enero, enseñanza | Febrero, validación | Marzo, aplicación |
| --- | ---: | ---: | ---: |
| Calculo | 14 | 19 | 32 |
| Red | 28 | 38 | 64 |
| Almacenamiento | 42 | 57 | 96 |

Para verificar marzo con el resultado independiente, abre la receta fijada y pulsa **Evaluar con mis datos**. Carga `evaluacion/control-marzo.csv`. Elige las cuatro entradas de marzo y ese archivo como resultado. Pulsa **Evaluar casos**. Deben coincidir tres filas. Puedes descargar las métricas en JSON.

![Comparación de estrategias para el ejemplo de consumo mensual.](mimic-2-strategy.png)

## De un ejemplo a un proceso reutilizable

- **Fuentes.** Usa de una a cuatro tablas por ejemplo. Puedes apilar tablas del mismo esquema o descubrir cruces entre varias referencias. Para cruzar, coloca primero la tabla principal. Las claves derechas deben ser únicas. En cruces temporales, exige una fecha de corte y una de disponibilidad compatibles. La regla usa la información disponible al corte.
- **Transformaciones.** Además de las operaciones de la primera revisión, se buscan registros recientes o antiguos, acumulados y medias por partición, valores anteriores o siguientes, posiciones, componentes de fecha, pivotes, tramos condicionales, descuentos y fórmulas encadenadas. Las operaciones disponibles tienen límites y no se combinan arbitrariamente.
- **Instrucciones.** Prueba «conserva el registro más reciente por cliente», «suma acumulada por equipo», «valor anterior por equipo», «pivote por canal» o «cruce temporal». El intérprete local reconoce expresiones concretas y muestra qué entendió. Revisa las claves, los filtros, el orden y los límites propuestos. Una frase puede estar interpretada parcialmente.
- **Aprendizaje personal.** Con **Usar mis preferencias** activo, la versión que apruebes aporta un voto para ese esquema. Las decisiones recientes pesan más. En búsqueda profunda, una corrección explícita o dos aprobaciones permiten dar prioridad a una regla en procesos de estructura compatible aunque cambien los nombres. La preferencia local tiene prioridad. Si la exploración queda sin soluciones, Mimic puede reconstruir hasta tres secuencias de cálculos a partir de las operaciones y posiciones de columnas ya aprobadas para una entrada. Solo muestra propuestas que coincidan con todos los ejemplos nuevos. **Olvidar preferencias** borra tanto los votos como los patrones y conserva las recetas.
- **Estrategia.** Cuando hay alternativas, Mimic comprueba sus resultados y muestra tiempo de cálculo y tamaño estimado de tablas intermedias y salida. En búsqueda profunda compara ejecución directa, proyección y descarte de columnas tras su último uso cuando corresponda. Comprueba orden, tipos y valores. Prioriza el menor tamaño estimado de las tablas por etapa, luego las celdas procesadas y los bytes de la tabla intermedia final y su salida. En empates, favorece una mejora clara de tiempo. Usa la mediana de tres mediciones en casos pequeños y una medición en casos más grandes. El tamaño estimado puede contar dos veces búferes compartidos y omitir memoria interna del motor. Para entradas muy grandes se limita a ejecución directa. La versión aprobada conserva su estrategia.
- **Actualización.** Los archivos importados son copias fijas. Para automatizar meses nuevos, usa nodos productores de Dagflow y activa **Usar la publicación más reciente** en las entradas de aplicación. Los nodos de un mismo flujo deben proceder de una ejecución exitosa común. Si cambia el esquema o se pierde una fuente, valida otra versión.
- **Flujo generado.** Con entradas fijas, Mimic convierte operaciones compatibles en nodos ETL y verifica la equivalencia. Cuando una operación requiere el motor de Mimic o las fuentes son dinámicas, mantiene la receta en un paso privado y deja la selección de columnas editable. Vuelve a probar el flujo después de editarlo.

## Cómo medir una receta

**Evaluar Mimic** ejecuta un conjunto local de problemas sintéticos. Distingue ejemplos con y sin instrucción y controles ambiguos o sin solución. Una búsqueda parcial o sin una única regla concluyente cuenta como abstención. El resultado de reserva solo se usa para medir la regla elegida.

![Prueba sintética de Mimic con 14 familias y 209 casos.](mimic-2-benchmark.png)

**Evaluar con mis datos** ejecuta una versión fijada sobre uno a cuatro casos nuevos sin ajustar la receta. Puedes reutilizar referencias auxiliares de un cruce. Usa registros principales nuevos. Al apilar, cambiar el orden o repartir las mismas filas en archivos distintos no crea un caso independiente. La comparación tiene en cuenta repeticiones y tipos compatibles, independientemente del orden de salida. El JSON descargado contiene métricas numéricas, sin nombres, filas ni rutas.

Prueba meses con claves sin pareja, días sin actividad, nulos, variaciones de volumen, datos recibidos tarde y valores a ambos lados de los cortes. La coincidencia en unos ejemplos concretos no garantiza que la regla represente siempre la intención de negocio.

## Evaluar por lotes

Esta función compara una publicación Parquet completa con el resumen producido por un proceso independiente. La receta debe estar fijada con búsqueda profunda y tener una sola entrada. La opción aparece cuando la transformación termina en una agrupación que conserva todas sus claves y devuelve sumas, mínimos, máximos o conteos enteros.

1. Separa los ejemplos de enseñanza y validación de los datos que vas a evaluar. Guarda el resumen de referencia de tu proceso de Python, SQL o Excel como una publicación de Dagflow o un CSV o XLSX con valores.
2. En la receta fijada, abre **Evaluar por lotes → Buscar publicaciones**. Elige una publicación Parquet completa de tu cuenta y el resumen independiente. Puedes importar este último en **Evaluar con mis datos**.
3. Pulsa **Comparar resumen**. Comprueba el número de filas leídas, los lotes procesados y los grupos que coinciden, faltan o sobran. Descarga las métricas numéricas en JSON. El tiempo corresponde al procesamiento local y la comparación. La lectura para verificar la integridad del archivo se realiza por separado.

Los grupos que aparecen en distintos lotes se consolidan antes de comparar. Una aprobación requiere todas las columnas y tipos compatibles y todas las filas de salida, incluidas las repeticiones. Para verificar una operación de calendario se exige una columna de fecha o fecha y hora tipada. El procesamiento por lotes excluye la preparación de fuentes, cruces, deduplicaciones globales, ventanas y promedios. Separar esas operaciones arbitrariamente podría cambiar el resultado.

Esta opción es de auditoría. Cada lote tiene hasta 200.000 filas, dos millones de celdas y 128 MiB. Los límites de enseñanza y de ejecución ordinaria se mantienen. Un cambio de archivo, esquema incompatible o desbordamiento impide confirmar la equivalencia.

### Prueba local reproducible

El [programa de evaluación](../scripts/benchmark_mimic.py) comprueba un ejercicio con cuatro fuentes CSV y resúmenes de Excel, 20 casos con referencia independiente de SQLite y un Parquet sintético con totales de referencia calculados en NumPy. Los ejemplos de enseñanza y validación se preparan por separado. El archivo grande se lee en lotes con límites distintos para cada motor.

Desde la raíz del proyecto, con las dependencias del backend instaladas, ejecuta `python scripts/benchmark_mimic.py`. El programa busca `sample_data/model_backtesting_60m.parquet`. Si falta, en macOS o Linux puedes generar una copia de prueba en un directorio independiente.

```bash
python scripts/benchmark_model_backtesting_60m.py --skip-run --output-dir tmp/mimic-qa
python scripts/benchmark_mimic.py --parquet tmp/mimic-qa/model_backtesting_60000000_rows.parquet
```

Consulta las [métricas de la prueba sintética](mimic-validacion.json). Los 60 millones de filas se reducen a 12 totales mensuales. La coincidencia de esos 12 grupos comprueba esta agregación concreta. Para medir precisión en un proceso empresarial hacen falta datos autorizados y su salida independiente. Conviene reservar varios cortes históricos y registrar también los casos sin regla, las discrepancias y los errores.

## Datos privados y límites

Cada carga admite hasta cinco archivos de 16 MiB cada uno. Se procesa la primera hoja del XLSX. Pega las fórmulas como valores. Usa CSV UTF-8 con coma, punto y coma o tabulador. Pon entre comillas los encabezados que incluyan un separador adicional. Normaliza números decimales con punto y conserva los identificadores como texto.

La cuenta conserva una copia tabular de cada archivo en la base de datos de Dagflow hasta que lo elimines en **Gestionar archivos**, incluso si cancelas el borrador. Se admiten hasta 80 archivos o 128 MiB de copias comprimidas por cuenta. Eliminar una fuente de aplicación impide ejecutar las recetas que la necesiten. La receta mantiene las operaciones, las columnas, las constantes aprobadas y las referencias. El proceso no requiere servicios externos.

| Uso | Límite |
| --- | --- |
| Enseñanza | Hasta cuatro ejemplos, con hasta cuatro fuentes y un resultado por ejemplo |
| Cada tabla de enseñanza o validación | 5.000 filas, 32 columnas, 16 MiB |
| Combinación de enseñanza | 20.000 filas y 64 columnas |
| Aplicación combinada | 500.000 filas, 96 columnas, 256 MiB |
| Auditoría por lotes | Una publicación de 5.001 a 100 millones de filas, hasta 32 columnas y 4 GiB, con hasta 50.000 grupos y un millón de celdas de referencia |
| Evaluación independiente | Hasta cuatro casos, con 50.000 filas y un millón de celdas por tabla |

Los límites de importación también se aplican al elegir archivos. Para volúmenes mayores utiliza publicaciones Parquet completas administradas por Dagflow. El límite conjunto de las entradas cargadas de forma ordinaria por solicitud es de 384 MiB.
