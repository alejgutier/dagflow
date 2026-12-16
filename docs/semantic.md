# Semantic en flujos privados de Dagflow

## Revisión 6

En **Configuración → Nodos de desarrollo**, habilita **Semantic · Modelación asistida**. Crea un flujo privado y agrega **Desarrollo → Semantic**. Si tienes varias revisiones habilitadas, elige **Modelación asistida** en **Modo de Semantic**. La revisión 6 usa sus propios planes, catálogo, anotaciones y decisiones por cuenta. Los flujos guardados siguen usando su revisión original. El seguimiento programado de Impala y los resúmenes importados siguen disponibles en la revisión 5.

### Primera prueba sin archivos

1. Abre **Evaluar recomendaciones → Evaluar 5 casos sintéticos**. Verás dos consultas sobre inventario, una exclusión explícita, un objetivo desconocido y una pregunta ambigua. Los ejemplos llevan sus propios esquemas.
2. Abre cada resultado para revisar las variables omitidas, adicionales o prohibidas. **Descargar métricas sin preguntas ni columnas** guarda únicamente el resumen numérico y los indicadores del ensayo.
3. Para ver una evaluación temporal con datos, usa **Probar con datos sintéticos**. Esta segunda demostración calcula etiquetas y variables con 240 observaciones temporales. Ambas pruebas son independientes del catálogo de tu cuenta y no crean flujos ni votos.

### Llevar el conocimiento al equipo que tiene los datos

Abre **Catálogo externo** en el nodo. Importa un CSV, TSV o una lista JSON de metadatos de uso autorizado. Puedes adaptar una exportación de Atlas sin conectarlo a Dagflow. La [plantilla de definiciones](semantic-catalogo-externo.csv) es ficticia. El formato oficial de Atlas sigue pendiente de comprobación. No incluyas filas de clientes, credenciales ni consultas SQL. El archivo se procesa en el servidor de tu instalación de Dagflow. En una instalación de escritorio local, ese servidor está en el mismo equipo.

Pulsa **Leer encabezados**, revisa la asignación y elige **Omitir** para las columnas que no correspondan. La importación admite 5.000 definiciones y la selección de archivo admite hasta 2 MB. Para editar o volver a vincular definiciones después de publicar las fuentes usa **Editar catálogo actual**.

| Campo | Uso |
| --- | --- |
| Concepto, columna y definición | Nombre de negocio y nombre físico o descripción. Los términos sin columna ayudan a interpretar la pregunta, pero necesitan una publicación para aportar valores. |
| Tabla de origen | Referencia documental como `demo.inventario`. Si está presente, especifica también el nodo local para poder vincular la columna. |
| Nodo de Dagflow e ID del flujo | Identifican la publicación Parquet de tu cuenta. Usa la clave técnica del nodo. Ante varias coincidencias, indica ambos campos. |
| Rol y entidad | Usa `entity` con el nombre de entidad solo en la clave, `cutoff`, `observed_through`, `target`, `available_at`, `feature`, `event_at`, `event_type` o `exclude`. |
| Sinónimos, objetivos y relaciones | Separa nombres con `\|` en CSV o usa listas en JSON. Las relaciones amplían la búsqueda a conceptos vecinos. Las uniones requieren claves compatibles y disponibilidad temporal verificable. |

Pulsa **Revisar catálogo** para inspeccionar los vínculos, las relaciones pendientes y la muestra. **Activar catálogo** reemplaza el conjunto de esta revisión. Si cambian las fuentes o definiciones que usa un plan fijado, vuelve a validarlo antes de ejecutar. Las definiciones por sí solas no dan acceso a tablas, archivos ni otras cuentas.

### De una pregunta al flujo

Con tus fuentes publicadas, describe la entidad, el objetivo y el horizonte. Por ejemplo, *¿Qué puntos se quedarán sin mercancía en bodega durante los próximos 30 días?* Semantic busca coincidencias entre conceptos, alias, descripciones y relaciones de un salto. Combina el modelo local con coincidencias de palabras y fragmentos, y usa análisis semántico latente cuando hay suficiente variedad documental. Las coincidencias aproximadas exigen elegir un objetivo. Si eliges uno se regenera el borrador.

Revisa la población, las fechas, los predictores y los cálculos. Cuando pides una exclusión, el borrador evita cargar automáticamente variables o recetas. Puedes agregar candidatos compatibles en **Variables por contexto**. Tras **Validar dataset → Fijar versión** tienes dos opciones.

- Marca **Útil** o **Descartar** en las variables de historial. Vuelve a pulsar para retirar tu decisión. En la siguiente propuesta, **Lo aprendido** combina tus decisiones con la importancia por permutación en cortes ya observables, para el mismo objetivo, entidad y horizonte. Las preferencias son privadas, no modifican planes fijados y no reentrenan el modelo de lenguaje. Repetir una versión de la misma cohorte no multiplica votos. Las fórmulas derivadas se evalúan por separado.
- Usa **Proponer flujo**. Revisa cada paso y las columnas que conservará la tabla. La opción compacta exige al menos dos cortes evaluables y una ganancia media positiva frente a la referencia. Aplica la selección del último corte de esa estrategia. Puede rendir menos que el conjunto completo. La comparación aparece junto a la propuesta. **Crear flujo privado** genera una versión editable con Semantic, la tabla de entrenamiento y un perfil de calidad. La entidad y el corte permanecen en la salida completa de Semantic. El flujo queda sin ejecutar. Si repites la creación de la misma variante, se conserva el flujo y sus ediciones.

### Evaluación con proyectos propios

Usa [la plantilla de casos](semantic-casos.json) para preparar preguntas independientes con la respuesta esperada definida por el equipo. Ajusta los nombres a las publicaciones existentes y ejecuta **Evaluar mis casos**. Puedes hacerlo donde residen los datos. Se evalúa la búsqueda inicial sobre los esquemas y las definiciones activas, sin consultar Impala, incorporar los votos de planes previos ni entregar al buscador las respuestas esperadas. El resumen descargable omite los nombres, las preguntas y los detalles por caso.

- Usa entre 1 y 50 preguntas distintas por lote y un valor de `k` entre 1 y 24. Especifica `objective`, `expected` y, opcionalmente, `entity`, `horizon_days` y `forbidden`. Identifica columnas ambiguas con `id_flujo/nodo/columna`. Usa `abstain: true` cuando esperes que Semantic pida aclaración.
- La precisión divide los aciertos entre las variables devueltas dentro de las primeras *k*. La cobertura divide los aciertos entre todas las esperadas. Se suman los recuentos de los casos antes de dividir. Se cuentan por separado las variables prohibidas en toda la lista de candidatos directos. Un caso exacto exige que coincidan el contexto y el conjunto esperado y que no se detecten variables prohibidas. Una métrica sin denominador se muestra como un guion.
- Los tiempos p50 y p95 miden la búsqueda por pregunta sobre un catálogo ya cargado. La primera consulta puede incluir la inicialización de bibliotecas. Para medir utilidad, registra el tiempo de trabajo real del mismo caso con y sin asistencia mediante `assisted_minutes` y `manual_minutes`. Se informa la mediana de las diferencias. Un resultado negativo indica más tiempo con asistencia.
- Separa proyectos de ajuste y evaluación. Incluye metas ambiguas y datos fuera de alcance. En cada proyecto contrasta también la calidad y el desempeño del modelo en un periodo independiente. Los resultados sintéticos verifican el mecanismo y no demuestran precisión o ahorro en un entorno empresarial.


Para repetir la prueba de carga desde el repositorio, ejecuta `python scripts/benchmark_semantic.py` con el entorno del backend. El script comprueba las dos plantillas y luego añade mil variables de otros objetivos. Repite las cinco preguntas con diez horizontes distintos. El resultado muestra el tiempo de búsqueda en ese equipo con las bibliotecas ya cargadas. Son cinco patrones de pregunta, aunque se midan 50 consultas.

## Revisión 5

Desde **Configuración → Nodos de desarrollo** habilita **Semantic · Laboratorio de modelación**. Crea un flujo privado de prueba, agrega **Desarrollo → Semantic** y abre el nodo. Los planes de esta revisión tienen su propio identificador. Los flujos existentes conservan la revisión y las versiones que ya tenían.

### Prueba el laboratorio

Selecciona **Probar con datos sintéticos**. La demostración usa 240 observaciones distribuidas entre cuatro cohortes. Cada cliente tiene dos mediciones previas al corte. Cambia entre 15, 30 y 60 días para ver cómo varían las etiquetas y la comparación sobre los últimos tres cortes. No se registran planes, aportes de memoria ni conexiones en la demostración.

![Comparación a 30 días, importancia, señales redundantes y fórmula calculada](semantic-experiment.png)

En la demostración a 30 días, el último uso y la media de 30 días coinciden porque solo hay una lectura dentro de esa ventana. La correlación de 1 permite ver esa duplicación. La puntuación del conjunto completo es menor que la de una sola variable en este ejemplo. Antes de elegir, comprueba la dispersión entre cortes y reserva una prueba independiente para el modelo final.

### Enseñar un concepto nuevo

La [plantilla CSV de ejemplo](semantic-catalogo-ejemplo.csv) es sintética. No requiere acceso a Atlas. Puedes sustituir sus campos con definiciones autorizadas de cualquier catálogo. No pegues registros de clientes ni credenciales.

1. Publica en Dagflow los Parquet completos. Para la plantilla, la clave de nodo `base` contiene `k`, `corte`, `observado` e `y9`. La clave `datos` contiene `k`, `disponible` y `z3`. Puedes dejar `v5` sin publicar para observar cómo se informa un faltante.
2. Abre **Catálogo y memoria del equipo**. Carga el CSV o una lista JSON de definiciones. Admite hasta 5.000 entradas y 2 MB de texto. En CSV separa alias y objetivos con `|`. En JSON usa listas.
3. Pulsa **Revisar catálogo**. Comprueba cuántas columnas se pudieron vincular. Si hay nombres repetidos, indica `source` y `workflow_id`. Los conceptos pendientes quedan documentados sin poder usarse como entradas. Al publicar sus fuentes, vuelve a revisar y activar el catálogo.
4. **Activar catálogo** reemplaza el catálogo de tu cuenta para esta revisión. Usa **Editar catálogo actual** antes de añadir conceptos para conservar el resto. Una huella protege la revisión frente a cambios entre la previsualización y la activación.
5. Pregunta «¿Dónde habrá quiebre de inventario en los próximos 30 días?». El alias conduce a **Agotamiento**, la etiqueta es `y9` y el nivel de stock procede de `z3`. Si falta `v5`, verás **Surtido** como pendiente. Una aproximación textual se muestra para revisión. Solo las coincidencias inequívocas pueden orientar la selección automática del objetivo.

| Campo | Significado |
| --- | --- |
| `concept` | Nombre de negocio. Es el único campo obligatorio para registrar una definición pendiente. |
| `column`, `source`, `workflow_id` | Columna física, clave del nodo productor e identificador de flujo. La vinculación requiere una publicación única de tu cuenta. |
| `role` | Admite `entity`, `cutoff`, `observed_through`, `target`, `event_at`, `event_type`, `available_at`, `feature` y `exclude`. Vacío permite inferir. |
| `entity` | Entidad de negocio para las claves con función `entity`. |
| `aliases`, `objectives`, `description` | Expresiones equivalentes, objetivos relacionados y definición de la columna. |

### Construir variables y comparar modelos

En **Ingeniería de variables**, revisa la fuente, las ventanas y la fórmula antes de pulsar **Aplicar propuesta**. Por ejemplo, Semantic puede proponer el cambio relativo entre medias de 30 y 90 días. La ventana larga incluye la corta. Las ventanas excluyen el instante inicial e incluyen el corte. Para crear tu propia fórmula elige dos salidas de historial y usa cociente, media, diferencia o cambio relativo. Las entradas ausentes y las divisiones por cero producen nulos. El diagnóstico señala los casos que requieren atención.

El plan admite hasta ocho historiales y 64 variables en total, incluidos hasta 32 cálculos derivados. Los cálculos se aplican sobre valores que ya estaban disponibles al corte. Las plantillas SQL de Impala son borradores que requieren revisar la fecha de corte, los filtros y la partición en Query LZ. Semantic no ejecuta esas plantillas en el clúster.

**Validar dataset** compara el conjunto completo, una selección compacta de hasta cinco variables y la principal variable individual. Omite grupos idénticos. En cada corte, ajusta los árboles y elige las variables usando solo entrenamiento con etiquetas maduras. Aparta los horizontes que alcanzan la fecha de prueba. Evalúa hasta tres días de Bogotá con un máximo reproducible de 6.000 filas de entrenamiento y 2.000 de prueba por día.

- La mejora compara la exactitud balanceada o el error absoluto medio con la referencia. Una mejora positiva siempre favorece al modelo. La dispersión mide la desviación estándar de las mejoras y la caída compara el primer corte válido con el último.
- La importancia mide la pérdida al permutar cada variable en el conjunto completo. Las variables correlacionadas pueden sustituirse entre sí. Se muestran pares numéricos con correlación absoluta de al menos 0,95 en el entrenamiento del último corte válido.
- El costo informa ajustes, permutaciones y memoria de matrices. Es una estimación parcial de recursos. Si hay menos de dos cortes válidos, la estabilidad queda sin medir.

**Fijar versión** verifica de nuevo las fuentes y la evidencia. Pulsa **Guardar** y ejecuta. El Parquet contiene las variables originales elegidas, las entradas de las fórmulas y los cálculos derivados. La ejecución registra `semantic_enterprise_plan` con la evidencia fijada. Los modelos de evaluación son temporales. Si cambia una columna utilizada o su definición, prepara otra versión. Las revisiones 1 a 4 conservan sus diccionarios y planes.

### Memoria de modelos y aportes del equipo

La búsqueda compara los últimos 100 planes fijados de la revisión 5 de tu cuenta y hasta 100 aportes importados. Coinciden objetivo, entidad y horizonte. Se separan las métricas y la procedencia. Los resúmenes equivalentes se cuentan una sola vez. Un resultado favorable previo es una hipótesis para comprobar en los datos actuales.

Cuando el informe tiene variables vinculadas al catálogo y medidas utilizables, abre **Revisar resumen para el equipo**. Comprueba los conceptos, objetivo, entidad y métricas antes de copiar el JSON. El resumen portable excluye filas, rutas, nombres físicos sin vincular, identificadores de flujo y credenciales. Los propios nombres de negocio pueden ser confidenciales. El intercambio es manual y requiere autorización de tu organización.

Otra instalación de prueba autorizada puede usar **Incorporar resumen**. Para retirar un aporte usa **Retirar** y vuelve a proponer. Los aportes externos se identifican por separado y solo se vinculan a un concepto de negocio disponible y único. Ninguna cuenta obtiene acceso al flujo o historial de otra.

### Seguimiento opcional de Impala

En una instalación local abre **Explorar Impala → Seguimiento de esquemas**. Elige tu conexión, base y opcionalmente hasta 12 tablas. Activa la revisión de metadatos con un intervalo de 5 a 1.440 minutos. Funciona mientras Dagflow esté abierto en el equipo y perfil autorizados.

La primera lectura completa establece la referencia. Los siguientes ciclos indican altas, retiros y cambios de tipo con sugerencias de revisión. Los errores y lecturas parciales conservan la referencia anterior. El seguimiento vuelve a comprobar permisos y conexión, recupera reservas vencidas y permite revisar, pausar o eliminar el seguimiento. Bloquear la revisión 5 lo deja en pausa hasta que decidas reanudarlo. Los cambios detectados nunca editan un flujo fijado.

## Revisión 4

En **Configuración → Nodos de desarrollo**, habilita **Semantic · Inteligencia semántica** para tu cuenta administradora y crea un flujo privado de prueba. En el canvas abre **Desarrollo → Semantic** y haz doble clic en el nodo. Si hay varias revisiones activas, comprueba el modo antes de configurar. Cada revisión requiere su propia autorización. Los nodos guardados conservan su revisión.

### Una prueba sin conexiones

Pulsa **Probar con datos sintéticos**. La demostración usa el mismo motor de propuesta, etiquetado y evaluación que el nodo. Cambia el horizonte entre 15, 30 y 60 días. Las tres fuentes permanecen idénticas. Se calculan las etiquetas de 180 clientes con tres fechas de corte. Los archivos temporales se eliminan al terminar cada cálculo.

| Horizonte | Positivos | Negativos | Mejora de la exactitud balanceada con uso mensual |
| --- | ---: | ---: | ---: |
| 15 días | 45 | 135 | +22,22 puntos porcentuales |
| 30 días | 75 | 105 | +28,57 puntos porcentuales |
| 60 días | 90 | 90 | +16,67 puntos porcentuales |

![Informe de utilidad predictiva del ejemplo a 30 días](semantic-utility.png)

La antigüedad obtiene la misma métrica que la referencia en los tres escenarios. Es un resultado de estos datos sintéticos. Escoge el horizonte según cuándo necesitas actuar y cuándo está disponible la etiqueta.

### De una pregunta a las fuentes

1. Escribe «¿Qué clientes volverán a comprar en los próximos 30 días?» o especifica variables con «usando frecuencia de compra y cupones». Pulsa **Proponer dataset**. La búsqueda local examina esquemas y metadatos de las publicaciones de tu cuenta.
2. Abre **Lectura neuronal** para revisar el objetivo y las coincidencias. Un modelo neuronal local de 48 dimensiones usa ejemplos preparados en español e inglés, nombres, alias y descripciones. Cubre cancelación, incumplimiento, fraude, ventas, demanda, conversión, recompra, avería, retraso y rotación laboral. La similitud coseno mide afinidad semántica. El rendimiento predictivo se estima por separado. Una pregunta ambigua, negada o fuera del vocabulario puede requerir configuración manual.
3. Abre **Grafo de conocimiento** para ver la ruta desde la entidad hasta las variables, la clave física, el tipo y si la relación fue declarada o inferida. Si una ruta requiere pasar de cliente a producto a través de contratos, revisa la cardinalidad y la vigencia en un paso anterior. Semantic muestra ese puente y reserva los cruces automáticos para claves directas compatibles con disponibilidad conocida. Ante una pregunta abierta puede proponer el último valor de señales únicas. Comprueba la granularidad antes de aceptarlas.
4. Usa el **Diccionario de columnas** para aclarar claves, fechas, alias y exclusiones. La revisión 4 hereda las descripciones de la revisión 3 y respeta sus exclusiones. Tus ediciones en la revisión 4 se guardan aparte.

**Explorar Impala** es opcional. Selecciona una conexión Impala ODBC activa de tu cuenta, la base y, si quieres, hasta 12 tablas. Al proponer el dataset, Dagflow usa los permisos efectivos del DSN para consultar `SHOW TABLES` cuando hace falta y `DESCRIBE` para los esquemas. El límite es de 512 columnas por tabla y 2.048 en total. Las preguntas y el modelo permanecen en Dagflow. Cada tabla candidata incluye una proyección para revisar en Query LZ. La plantilla contiene `WHERE 1 = 0` para empezar sin devolver filas. Ajusta el filtro autorizado, publica el resultado completo y vuelve a proponer. Solo las publicaciones Parquet administradas se pueden fijar como entradas.

### De los eventos a la etiqueta

Puedes usar una etiqueta existente o elegir **Generar desde eventos**. Para cancelación a 30 días, prepara tres publicaciones.

| Fuente | Columnas de ejemplo | Condición |
| --- | --- | --- |
| Población | `cliente`, `corte`, `observado` | Una fila por cliente y corte. El fin de observación debe cubrir el horizonte. |
| Eventos | `cliente`, `fecha_cancelacion`, `tipo` | Una publicación independiente. Si declaras `tipo` como tipo de evento, indica el literal exacto, por ejemplo `baja`. |
| Actividad | `cliente`, `disponible`, `uso_mensual` | La fecha de disponibilidad debe reflejar cuándo se conoció cada valor. |

La etiqueta vale 1 si hay al menos un evento válido **después del corte y hasta el final del horizonte inclusive**. Un evento justo en el corte queda fuera. Los duplicados de eventos no multiplican observaciones. El 0 supone que el registro de eventos es completo hasta la fecha observada. Verifica retrasos de ingestión y particiones faltantes antes de confiar en ese supuesto.

### Interpretar la validación y ejecutar

**Validar dataset** reserva el último día de Bogotá para prueba y aparta del entrenamiento los cortes cuyo horizonte alcanza ese día. Requiere al menos 20 observaciones maduras de entrenamiento, 10 de prueba y variación de la etiqueta. Usa muestras reproducibles de hasta 20.000 y 10.000 filas respectivamente. Las filas apartadas de la evaluación siguen en el archivo final.

Cada variable se evalúa por separado con un árbol de profundidad máxima 3. En clasificación se compara la exactitud balanceada con predecir la clase mayoritaria. En regresión se compara el error absoluto medio con predecir la mediana de entrenamiento. Una mejora positiva supera la referencia. Revisa las alertas de constantes, copias de etiqueta y puntuaciones perfectas. Un solo día de prueba y una variable a la vez permiten explorar señales. Para seleccionar un modelo, evalúa también otros periodos y combinaciones de variables.

**Fijar versión** revalida la propuesta y compara sus huellas. Pulsa **Guardar** para vincular esa versión al nodo. Al ejecutar, Dagflow vuelve a verificar las publicaciones y el diccionario, genera el Parquet y expone en `semantic_knowledge_plan` el plan y la evaluación fijada. Mantén disponibles las publicaciones de origen. Si se reemplazan, usa **Preparar otra versión**. Para consumir el resultado en Python Script, separa la clave, el corte y la etiqueta de las variables del modelo.

## Revisión 3 · Asistente de modelación

La revisión 3 prepara un dataset supervisado a partir de una pregunta y de salidas Parquet de tu cuenta. Funciona localmente. Usa la autorización de **Nodos de desarrollo** y queda reservada a flujos privados. Habilitarla conserva los planes y las autorizaciones de las revisiones 1 y 2.

### Una demostración en menos de dos minutos

1. En **Configuración → Nodos de desarrollo**, habilita **Semantic · Asistente de modelación** y crea un flujo privado.
2. Abre **Desarrollo → Semantic**. Haz doble clic en el nodo y elige **Probar con datos sintéticos**.
3. Deja la ventana de saldo en 90 días. La pregunta pide predecir cancelación a 30 días con uso mensual, antigüedad, saldo promedio y reclamos. Semantic marca los reclamos como faltantes y descarta `cancelacion_futura`.
4. Selecciona los cortes del cliente 1. Al 1 de octubre de 2026, los saldos de 10 y 30 dan un promedio de 20. El 3 de julio está justo en el límite inicial y queda fuera. Al 1 de noviembre, entran 30 y 90 y el promedio es 60.
5. Reduce la ventana a 30 días en el segundo corte. El último saldo disponible cae justo en el extremo excluido y el promedio queda vacío. El cliente 2 solo tiene datos posteriores a su corte. Un valor desconocido se mantiene vacío.

La demostración usa el asesor y el motor de la revisión 3 sobre archivos temporales. No crea flujos, versiones, entradas en tu catálogo ni registros de ejecución.

![El cálculo de saldo muestra las dos mediciones que entran en el promedio y las que se excluyen por fecha](semantic-demo.png)

### Usar tus propias fuentes

Ejecuta los productores de datos y publica los resultados completos en la caché administrada por Dagflow. Para el caso de cancelación sirven tres salidas.

| Fuente | Ejemplo de columnas | Qué debes comprobar |
| --- | --- | --- |
| Observaciones | `cliente`, `corte`, `cancela`, `observado` | Una fila por cliente y corte. La etiqueta ya debe reflejar el resultado en los 30 días siguientes. La fecha final observada debe cubrir esos 30 días. |
| Actividad | `cliente`, `disponible`, `uso_mensual`, `antiguedad` | Una fila por cliente e instante de disponibilidad si eliges el último valor. |
| Saldos | `cliente`, `disponible`, `saldo` | Cada fila representa una medición. El promedio se calcula sobre mediciones disponibles, sin ponderar por tiempo. |

Las claves de entidad deben coincidir en tipo y significado. La fecha de disponibilidad indica cuándo podías usar el dato, que puede ser posterior a la fecha del evento. Las fechas sin zona se interpretan en Bogotá. El archivo resultante guarda los cortes en UTC.

Escribe, por ejemplo, «Quiero predecir la cancelación de clientes en los próximos 30 días usando uso mensual, antigüedad y promedio de saldo de los últimos 90 días». También puedes empezar solo con «¿Qué clientes dejarán de usar la aplicación en los próximos 30 días?».

**Proponer dataset** consulta esquemas y metadatos. Revisa las fuentes, la entidad, la etiqueta, la fecha de corte y las razones de inclusión o exclusión. Una coincidencia expresa una hipótesis. La utilidad predictiva se debe evaluar con observaciones independientes y métricas apropiadas.

- Con **Diccionario de columnas** puedes asignar un alias como «uso mensual» a `x7`, indicar la entidad de negocio, declarar las funciones de control o excluir un campo. El diccionario se conserva por cuenta, flujo productor y clave de nodo. Se reutiliza por nombre de columna en nuevas publicaciones. Si cambia el significado de un campo, actualízalo. Guardar regenera la propuesta.
- Si usas Impala a través de Query LZ, elige resultado completo. Semantic descarta las vistas previas identificadas por ese nodo. Una consulta que tú mismo limites puede seguir siendo parcial. Las cadenas vacías de variables se consideran faltantes. Los cálculos numéricos sobre texto comprueban la conversión a Float64. Para precisión decimal, publica las columnas con su tipo decimal antes de Semantic.
- Selecciona hasta ocho historiales y 64 variables. Puedes combinar último valor conocido, promedio, suma, mínimo, máximo y conteo de valores presentes. Las ventanas incluyen el corte y excluyen el extremo inicial. El último valor respeta los nulos. Un conteo sin eventos queda vacío, mientras que un conteo de eventos cuyos valores son todos nulos da cero.
- Para reutilizar decisiones, abre **Tus planes similares** cuando haya coincidencias. Copia los historiales y las variables, conservando la base de observaciones y el horizonte que estás revisando.

### Validar, fijar y ejecutar

**Validar dataset** procesa los datos y muestra cobertura, faltantes, valores distintos y alertas por constantes o posibles copias de la etiqueta. La prueba temporal reserva el último día de Bogotá y separa los cortes cuyo horizonte llega a ese día. Es una simulación basada en el horizonte teórico. No entrena un modelo ni modifica las filas. Comprueba también la demora real de publicación de la etiqueta.

**Fijar versión** vuelve a validar el plan y sus fuentes. **Guardar** conserva en el nodo el identificador de esa versión. Al ejecutar, Semantic verifica las fuentes antes de publicar el Parquet y guarda el plan y su informe en `semantic_dataset_plan`. Conecta un nodo de Python Script o ETL para usar el dataset. Mantén la clave, el corte y la etiqueta fuera de los predictores.

Cada versión registra identificadores de ejecución, claves de nodo, cálculos, metadatos y huellas SHA-256. El plan depende de la conservación de las salidas originales. Si cambian o se purgan, usa **Preparar otra versión** y revisa las fuentes. Conservar el plan por sí solo no archiva los Parquet.

### Alcance del piloto

La búsqueda considera las últimas salidas exitosas por productor de tu cuenta, hasta 200 productores y 16.000 columnas. Avisa si alcanza el límite. Puede aprovechar alias de conceptos de la revisión 1 cuando describen una sola columna sin filtros ni cruces y la fuente sigue coincidiendo. La búsqueda de planes compara preguntas locales por TF-IDF y, cuando hay suficientes ejemplos, también por análisis semántico latente. Usa hasta 100 registros recientes y ofrece hasta tres coincidencias.

El asesor interpreta vocabulario en español e inglés para cancelación, incumplimiento, ventas, demanda y fraude. Para otros objetivos puedes definir las columnas y operaciones manualmente. Las reglas sobre nombres y descripciones ayudan a detectar fugas y datos personales, pero no certifican que una columna sea segura ni que la etiqueta sea correcta. El piloto funciona sin enviar preguntas o registros a servicios de IA y sin conectarse directamente a Atlas, Hue o un almacén de variables.
