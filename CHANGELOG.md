# Dagflow — Changelog

## En desarrollo — 20 de septiembre de 2026

### Calidad LZ por rango de períodos — 23 de septiembre de 2026

- Nueva opción «Evolución por período», sin sustituir la comparación de dos
  cortes. Permite frecuencia diaria, mensual o anual; rango fijo o últimos N
  períodos cerrados recalculados en Bogotá. La configuración conserva reglas,
  columnas y filtros anteriores para volver al modo de dos cortes.
- Cada corte utiliza filtros sobre particiones verificadas; SQL agregado
  directo con IF, sin CASE, CTE ni subconsultas. No hay lecturas completas sin
  filtro en esta modalidad, tampoco en zonas no protegidas.
- Los cambios se comparan con el corte calendario inmediatamente anterior.
  El primero es línea base; períodos ausentes y consultas fallidas quedan
  visibles, sin saltarlos ni convertirlos en resultados exitosos.
- Dashboard con evolución de volúmenes y controles, selección de tabla y
  filtro de incidencias por período. Consolidado, CSV e informe HTML incluyen
  los cortes; los indicadores generales abarcan el rango, no duplican registros.
- Una lectura por período y bloque, sin traer filas de negocio a memoria;
  límites de 60 períodos, 2.000 consultas y 250.000 resultados por ejecución.

**Resumen corporativo:** seguimiento de la calidad a lo largo del tiempo,
con rangos automatizables, períodos ausentes visibles y protección de las
particiones y del costo de consulta.

### Informes de ingestas y calidad — 23 de septiembre de 2026

- Ingestion Status evalúa el rezago según la precisión de las particiones:
  días, meses o años. Para meses/años espera el último período cerrado por
  defecto y permite exigir el período en curso. Con referencia al 22/09/2026,
  agosto está actualizado; marzo presenta cinco meses de rezago.
- Las fechas inválidas o futuras no se presentan como una actualización válida.
  El período esperado queda visible y el antiguo cálculo en días se conserva
  únicamente como diagnóstico compatible con configuraciones anteriores.
- Resultados de Ingestion Status y Data Quality LZ en español, con vista esencial
  y detalle técnico opcional. Las claves internas permanecen estables para no
  romper los consumidores ya configurados. Los CSV también usan encabezados y
  estados en español, con protección frente a fórmulas procedentes de texto.
- Nuevo informe visual de Data Quality LZ: indicadores, distribución de estados,
  volúmenes por tabla, filtros e incidencias explicadas con su cambio y umbral.
  El cumplimiento excluye errores, controles informativos y no evaluables;
  nunca los cuenta como datos correctos ni suma volúmenes por cada variable.
- Correos y adjuntos HTML con presentación ejecutiva, resumen y estados claros,
  estilos en línea orientados a clientes de correo y sin títulos redundantes.
  El correo prioriza hasta 30 controles y el dashboard hasta 100 incidencias;
  los límites son explícitos y el consolidado/CSV conserva el detalle completo.
- El informe aprovecha las métricas SQL ya obtenidas: no descarga datos de
  negocio ni agrega consultas a Impala. Manual actualizado con ejemplos y
  explicación de cada indicador.
- Se habilita correctamente la previsualización de resultados disponibles en
  Query LZ, Ingestion Status y Data Quality LZ; ya no depende de que el nodo
  pertenezca a la categoría ETL.

**Resumen corporativo:** alertas acordes con la frecuencia de cada tabla,
resultados comprensibles en español e informes ejecutivos que priorizan dónde
actuar, sin aumentar las consultas de calidad ni romper flujos existentes.

### Ajustes de experiencia y controles — 22 de septiembre de 2026

- El nombre del flujo gana jerarquía con mayor peso tipográfico y un acento
  discreto, conservando la altura de la cabecera en ambos temas.
- La barra del canvas adapta sus acciones al ancho disponible: ejecutar,
  reiniciar y detener permanecen accesibles; las herramientas secundarias se
  reúnen en «Más acciones», sin cortar textos ni ocultarlos con desplazamiento.
- Los nodos que no producen datasets permiten descubrir los productores
  anteriores a través de sus conexiones. Human Approval, Flow Control y los
  demás controles conservan sus condiciones de ejecución. Si llegan varios
  datasets distintos, se elige explícitamente el que se necesita.
- Loop mensual permite configurar ambos extremos con período fijo, mes actual,
  mes anterior u «Hoy menos» una cantidad de días o meses. La vista previa y
  la ejecución usan Bogotá; los desplazamientos se recalculan en cada corrida.
- Atlas busca primero el Python del comando `atlas` y permite elegir el entorno
  de su interfaz. Las instalaciones Python declaran PyQt6 explícitamente. El
  motor de Atlas sigue incluido en el EXE; su interfaz se lanza con un Python
  externo y necesita Atlas/PyQt6 en ese mismo entorno.

**Resumen corporativo:** mejor identificación del flujo, barra sin acciones
recortadas, continuidad de datos a través de controles, períodos automatizados
y apertura de Atlas con un entorno claramente identificable.

### Empaquetado Windows reproducible

- El frontend embebido se toma de una unica ruta canonica verificada; una
  instalacion editable anterior ya no puede aportar assets distintos al EXE.
- Los assets con hash se preservan byte por byte al mover el proyecto mediante
  Git, evitando conversiones LF/CRLF en Windows.
- Si un archivo textual fue copiado desde el navegador, el diagnostico repara
  automaticamente solo BOM, CRLF o salto final y unicamente cuando el resultado
  coincide byte por byte con el SHA-256 del manifiesto; cambios reales se bloquean.
- Vite genera los chunks JavaScript con caracteres invisibles escapados en ASCII
  y la preparacion del bundle impide publicar archivos que el portapapeles de
  Windows no pueda conservar al recrearlos manualmente desde GitHub.
- La correccion de compatibilidad se aplica sin rotar los nombres del bundle ya
  publicado: solo cambian los chunks que contenian controles invisibles y el
  manifiesto, evitando recopiarlos todos en el equipo empresarial.
- El autodiagnostico renueva solamente la extraccion onefile correspondiente
  al candidato y conserva intacta la cache costosa de compilacion.

**Resumen corporativo:** builds de Windows mas reproducibles, recuperables y
resistentes a copias antiguas o extracciones locales incompletas.

- El diagnostico importa y valida los modelos criticos del backend antes de
  iniciar Nuitka. Una copia manual incompleta de `AdminRequest` ahora falla en
  segundos, no despues de terminar la compilacion del EXE.

### Shell seguro de varios pasos

- Shell vuelve a la biblioteca como nodo de Procesamiento y permite programar
  hasta 25 sentencias, una por línea, con ejecución secuencial y parada en el
  primer código de salida fallido.
- Cada paso se lanza directamente como proceso, sin Bash, PowerShell, CMD ni
  `shell=True`. Las operaciones internas seguras `cd`, `dir`, `pwd` y `echo`
  permiten navegar, listar y diagnosticar conservando la carpeta entre líneas.
- Lista blanca administrada por la instalación, lista negra de defensa adicional,
  carpeta restringida a raíces aprobadas y límites de tamaño y cantidad.
- Se bloquean rutas de ejecutables, scripts e intérpretes, pipes, redirecciones,
  encadenamiento, sustitución de comandos, descargas y utilidades destructivas.
- En Windows se habilitan consultas locales de solo lectura como `ipconfig`,
  `systeminfo`, `tasklist` y `where`, con acceso remoto y credenciales bloqueados.
- AWS CLI puede iniciar sesión mediante `aws sso login` con cualquier perfil o
  sesión configurada. Otros subcomandos AWS y opciones que redirigen endpoints,
  debilitan SSL o exponen trazas de autenticación permanecen bloqueados.
- El formulario muestra pasos, bloqueos y comandos autorizados antes de ejecutar;
  la consola identifica cada paso y conserva stdout/stderr del proceso.
- Manual de autoservicio ampliado a 43 nodos y configuración de instalación
  documentada para Windows y desarrollo local.

**Resumen corporativo:** automatización por terminal con permisos explícitos,
trazabilidad por paso y sin exponer una consola arbitraria dentro de los flujos.

### Supernodos, scripts y periodos dinámicos

- Consola individual disponible dentro del supernodo, desde cada tarjeta o su
  menú de acciones, tanto para logs en vivo como para el historial del nodo.
- La consola abierta antes del arranque descubre la ejecución automáticamente;
  al cambiar de nodo se descartan eventos tardíos de la consola anterior.
- Python script resuelve las rutas relativas desde el directorio de trabajo
  configurado. Se verifica la reejecución del archivo original, también con
  varios scripts, sin reemplazar las rutas guardadas por archivos temporales.
  El reporte concreto de una copia inexistente aún necesita el mensaje y ruta
  del error para confirmar su causa; no se da por reproducido con esta corrección.
- Loop Start incorpora un rango mensual dinámico con extremos incluidos. La
  interfaz exige año y mes, ofrece cierres claros —mes actual, mes anterior o
  período fijo— y muestra el rango resuelto y su cantidad de ejecuciones. Los
  flujos antiguos se normalizan al guardar y las listas manuales se conservan.
- Validación de fechas y límite de iteraciones, vista previa y manual ampliado.
  Las expresiones admitidas no ejecutan código arbitrario.

**Resumen corporativo:** mayor visibilidad de los procesos internos, rutas de
scripts más consistentes y ciclos mensuales que se actualizan sin mantenimiento manual.

## En desarrollo — 19 de septiembre de 2026

### Data Quality LZ

- Nuevo nodo de Procesamiento para evaluar varias tablas en Impala, separado de
  Data Quality ETL y sin PSI. Controles de volumen, nulidad, promedio, dispersión,
  ceros, negativos, rangos, categorías, extremos y diversidad aproximada.
- Modo Rápido: conexión, tablas, controles y Ejecutar, sin asistente obligatorio.
  Detecta periodos disponibles y columnas compatibles; las opciones detalladas
  quedan en Personalizado y se conservan las configuraciones existentes.
- Configuración personalizada por tabla, periodos y controles, selección masiva
  y paginada de columnas, umbrales y acciones de advertencia o fallo.
- Consultas agregadas directas con IF, sin CASE, CTE ni subconsultas en FROM/WHERE;
  filtros físicos obligatorios para esquemas resultados* y s_*.
- Ejecución por bloques acotados, cancelación y timeout, máximo dos consultas
  de calidad por DSN y perfiles históricos sin guardar registros de negocio.
- Referencia reutilizable únicamente con confirmación explícita de inmutabilidad.
  Los resultados incompletos no se convierten en OK; se conservan reportes ante fallos.
- Consolidado, HTML y CSV; integración de tabla en el cuerpo y reporte adjunto
  en Send Email. Manual ampliado a 42 nodos.
- Requiere validar compatibilidad del driver y rendimiento en Impala empresarial;
  las pruebas locales no certifican tiempos sobre millones de registros.

**Resumen corporativo:** permite detectar cambios relevantes en las tablas antes
de procesarlas y compartir incidencias, con controles SQL acotados y configurables.

## 1.0.2 — 18 de septiembre de 2026

**Fecha de producción:** 18 de septiembre de 2026.  
**Tipo de entrega:** mejoras funcionales, experiencia de usuario y estabilidad.

### Resumen para el equipo

Dagflow 1.0.2 incorpora nuevas formas de controlar los flujos, revisar la
actualización de tablas y notificar resultados. Mejora la claridad de los
estados y tiempos, la estabilidad del guardado, los registros de ejecución y
la experiencia visual en ambos temas. Incluye un manual ampliado para facilitar
el uso autónomo de la aplicación.

Este documento consolida los cambios trabajados para esta entrega. Distingue
las funcionalidades implementadas de las verificaciones y de los pendientes
que requieren validación en el entorno empresarial; la fecha de producción
declarada no equivale a confirmar un despliegue ya realizado.

### 1. Nuevos nodos y control de ejecución

- **Flow Control:** permite dividir una línea en dos o tres ramas de ejecución
  o unir dos o tres líneas antes de continuar. No mezcla datasets: coordina
  ejecuciones.
- En modo unión se puede exigir que todas las entradas terminen correctamente
  o esperar a que todas finalicen, aunque alguna falle. Esta última opción no
  convierte un proceso fallido en exitoso.
- **Human Approval:** permite detener una ruta para recibir una aprobación o
  rechazo del usuario, con el contexto y comentario configurados.
- La solicitud pendiente puede resolverse desde el inspector. En el canvas
  aparecen accesos compactos para aprobar —verde, con una marca de verificación—
  y rechazar. No es necesario buscar la decisión en la configuración estática.
- La aprobación pendiente queda asociada a su ejecución; una rama independiente
  puede continuar mientras otra espera la decisión.
- Los nuevos nodos mantienen nombres en inglés, coherentes con la biblioteca:
  **Flow Control**, **Human Approval** e **Ingestion Status**. Las instrucciones
  y ayudas para el usuario permanecen en español.

### 2. Ingestion Status: actualidad de las tablas

- Consulta la última ingestión de una lista de tablas mediante la conexión
  Impala ODBC y `SHOW TABLE STATS`, consolidando los resultados.
- Detecta las columnas de partición anteriores a `#Rows` y descarta los campos
  estadísticos posteriores, como archivos, tamaño, formato o ubicación.
- Reconoce `ingestion_year`, `ingestion_month`, `ingestion_day` y
  `year`, `month`, `day`, independientemente del orden de las columnas.
- Construye la fecha en orden año–mes–día: `yyyyMMdd`, `yyyyMM` o `yyyy`,
  según la precisión disponible. Evita interpretar mes–año como una fecha
  cronológicamente ordenable.
- Ya no exige una expresión manual de fecha ni un campo de “rezago permitido”.
  La fecha de referencia sirve para calcular el rezago del consolidado.
- Permite filtrar los resultados después de consultar las tablas y configurar
  timeout y tratamiento de errores de consulta.
- Publica dataset, tabla HTML, texto y reporte HTML para otros nodos.
- Se simplifica su uso desde Send Email: se puede seleccionar la tabla para
  incluirla en el cuerpo o adjuntar el reporte sin escribir expresiones técnicas.
- Se retira del inspector el aviso técnico verde de detección automática.

**Alcance de la información:** la fecha procede de las particiones, no de una
auditoría de completitud. Una partición existente o unas estadísticas de filas
desactualizadas no prueban que la carga esté completa. La precisión mensual o
anual se respeta al calcular el rezago.

### 3. Send Email: archivos locales y seguridad

- Permite seleccionar uno o varios archivos del equipo, además de los reportes
  generados por nodos anteriores.
- Se corrige el selector que dejaba inhabilitados documentos de uso habitual.
  Se admiten, entre otros, `.txt`, `.doc`, `.msg`, `.csv`, `.png`, `.jpg`,
  `.xls` y `.xlsx`, sujetos a las validaciones del archivo y del envío.
- Se mantiene el bloqueo de ejecutables y scripts, incluidos `.exe`, `.bat`,
  `.py` y `.ps1`, así como otros tipos de riesgo definidos por la aplicación.
- Se valida también en el backend; cambiar el nombre de un ejecutable no
  convierte su contenido en un adjunto aceptable.
- Se conservan controles sobre tamaño total, archivos sospechosos y envío de
  adjuntos a dominios externos. La selección del archivo no omite esos controles.
- Los reportes de nodos anteriores se adjuntan según la selección del usuario;
  no se agregan todos automáticamente por estar conectados.

Estas medidas son controles de Dagflow, no una certificación de inocuidad de
cada archivo ni un sustituto del antivirus o de la política corporativa vigente.

### 4. Send Email: mensajes de éxito y de fallo

- Nueva opción **Personalizar por resultado**: permite configurar mensaje de
  éxito, mensaje de fallo o ambos dentro del mismo nodo.
- Cada mensaje dispone de asunto, cuerpo HTML/texto, tablas incrustadas y
  adjuntos propios, con previsualización.
- **Compartir destinatarios** permite usar las mismas listas o definir
  destinatarios diferentes para éxito y fallo, incluidos Para, CC y BCC.
  Por ejemplo: negocio cuando termina bien y soporte cuando falla.
- Se conservan los borradores al desactivar un mensaje, volver al modo único
  o alternar entre destinatarios compartidos e independientes.
- El resultado se evalúa sobre las entradas relacionadas con el correo. Una
  rama independiente no determina su mensaje ni impone una espera ajena.
- Se reconoce el fallo original aunque existan nodos intermedios omitidos por
  ese error. Las decisiones FALSE válidas de Sensor o Branch no son fallos.
- Solo se resuelven los parámetros y archivos del mensaje seleccionado; un
  reporte inexistente del otro mensaje no impide el envío.
- Se conserva la compatibilidad con los correos existentes en modo de mensaje
  único. Las notificaciones no cambian a exitoso el proceso que falló.

### 5. Ejecuciones paralelas y estados independientes

- Se refuerzan las pruebas de ramas independientes, liberación de nodos hijos
  y barreras de unión, tanto en flujos normales como en supernodos.
- Se verifica trabajo concurrente con capacidad predeterminada de hasta ocho
  nodos: una rama corta puede avanzar sin esperar a una rama lenta no relacionada.
- Se corrigen interferencias visuales entre ejecuciones simultáneas, para que
  iniciar otro nodo —incluido otro Harbor— no reinicie el progreso ni la
  terminal del primero.
- Se mantienen separados los tiempos, estados y registros de cada nodo y
  ejecución, incluidos los resultados de corridas parciales.
- Se refuerza el manejo de actualizaciones fuera de orden y de resultados
  históricos para evitar que sustituyan incorrectamente un estado más reciente.

La capacidad depende del límite configurado, recursos disponibles, dependencias
reales y restricciones de los servicios externos. No significa ocho procesos
adicionales por cada supernodo ni garantiza el mismo tiempo en cualquier PC.
La revisión de QA no implicó reescribir el planificador.

### 6. Resultados reutilizados y restauración al volver al flujo

- Los nodos reutilizados muestran la duración de su ejecución original, en
  milisegundos, segundos o minutos, en lugar del tiempo casi nulo de reutilizar.
- **Reutilizado** aparece únicamente durante la ejecución que está usando ese
  resultado. Cuando termina, queda el estado exitoso y su duración original.
- Se separan etiqueta y duración en la barra para evitar recortes, incluso con
  tiempos largos, diferentes densidades del canvas y distintos niveles de zoom.
- Al salir y volver al flujo se recupera el último estado válido de cada nodo,
  incluidos nodos internos de supernodos y resultados de varias corridas parciales.
- Agregar o mover un nodo no oculta por sí solo los resultados de ramas ajenas.
  Un fallo posterior no se sustituye por un éxito histórico anterior.
- Se conserva la duración a través de reutilizaciones sucesivas y, para los
  nuevos registros, aunque posteriormente se elimine la ejecución de origen.
- Si un registro antiguo no permite determinar la duración original, se muestra
  `—` en lugar de inventar un tiempo.
- Se prioriza la duración medida por el backend al mostrar nodos terminados,
  evitando diferencias de 1 ms al convertir las fechas en el navegador.

Se aclara la presentación; no se suman los tiempos históricos al tiempo real
de la nueva corrida ni se cambia la política de reutilización por este ajuste.

### 7. Guardado de configuración y reinicio de resultados

- Cambiar la configuración de ejecución invalida el resultado previo del nodo
  afectado, evitando tener que reiniciarlo manualmente para aplicar los cambios.
- Se corrige una condición de guardado que podía dar por persistido un cambio
  local más reciente aunque la petición hubiera enviado una versión anterior.
- Los guardados del mismo flujo desde el editor se ordenan para evitar que una
  escritura anterior sobrescriba una posterior. Los otros flujos y la ejecución
  de nodos permanecen independientes.
- Se invalida la copia de arranque del editor después de guardar o reiniciar
  resultados, evitando recuperar datos obsoletos al salir y volver rápidamente.
- Se verifica el comportamiento de Guardar, Cancelar, cambiar de nodo y recargar.

### 8. Harbor: estados y configuración

- `partial` y `skipped` devueltos por Harbor se consideran trabajo incompleto
  y marcan fallo, aunque la biblioteca termine sin lanzar una excepción.
- Se normalizan mayúsculas y espacios. En cargas por lote, un resultado
  incompleto impide presentar el conjunto como exitoso.
- La interpretación se aplica tanto al ejecutor local como al runner exportado,
  y se propaga al flujo y a la selección del correo de fallo.
- Abrir el inspector ya no selecciona automáticamente la primera conexión.
- Cambiar temporalmente entre migración y descarga conserva destino, conexión
  y referencia al secreto, aunque esos campos estén ocultos en esa operación.
- Se preservan particiones, opciones adicionales y booleanos explícitos, como
  desactivar la instalación/actualización de Harbor.
- Se registra la versión de `harbor-transporter` y se añade orientación cuando
  el reporte devuelve `skipped`, conservando el motivo devuelto por la biblioteca.
- Las pruebas comprueban que reintentar después de un fallo vuelve a invocar
  Harbor con el mismo destino y configuración, sin modificarlos durante la ejecución.

**Pendiente conocido:** no está confirmada ni corregida la causa empresarial
del caso “falla una carga y el reintento sobre la misma tabla devuelve skipped”.
Se necesitan el log del fallo inicial, el del reintento y la versión de Harbor;
si hace falta, su distribución corporativa. No se añadieron renombrados,
borrados ni sobrescrituras automáticas para forzar una carga.

### 9. Wait: edición de duración

- El campo se puede vaciar mientras se edita, sin reintroducir un cero.
- La unidad seleccionada —segundos, minutos u horas— no cambia al borrar o
  modificar el número.
- Se admiten decimales y los botones rápidos eligen duración y unidad coherentes.
- Un cero explícito es válido; vacío, negativos y valores no finitos impiden
  guardar o ejecutar hasta corregirlos.
- Cancelar descarta el borrador y otro nodo no hereda la edición anterior.
- Ejecutar desde el inspector utiliza la duración recién editada sin exigir
  un guardado separado. Internamente se conserva el contrato en segundos.

### 10. Logs, variables y Python

- Se corrigen pérdidas de contenido en líneas de log extensas: se dividen sin
  descartar texto.
- El cierre de la transmisión espera a entregar los lotes persistidos pendientes,
  evitando terminar la vista en vivo antes de mostrar los últimos registros.
- Se mejora la lectura y recuperación de registros en vivo y del historial,
  manteniendo el aislamiento por nodo y ejecución.
- Se corrige la resolución de las salidas TRUE/FALSE del Sensor en campos
  parametrizados y en Run CDP Job. Se preservan listas cuando son un valor
  completo y se renderizan adecuadamente cuando están dentro de texto.
- Se refuerza la resolución de salidas de dependencias reutilizadas durante
  ejecuciones parciales, frente a errores de referencias faltantes como
  `output_path`. No se toma arbitrariamente una salida antigua de otra ejecución.
- Los editores SQL, Python y JSON separan actualizaciones externas de la edición
  manual y del historial de deshacer, evitando duplicación de contenido y
  contaminación al cambiar de archivo o nodo.

### 11. Atlas Generator: acceso a la interfaz de Atlas

- Se puede abrir Atlas desde el nodo usando el entry point de la biblioteca.
- La interfaz PyQt6 se inicia en un proceso separado, con aislamiento de rutas
  Python/Qt para reducir conflictos con Dagflow empaquetado.
- Se contemplan entry points de consola y de interfaz gráfica.
- Dagflow detecta YAML guardados en el área supervisada y permite confirmar
  si se desea usar esa ruta para configurar el nodo.
- Se valida el YAML antes de sustituir la configuración vigente; uno inválido
  no reemplaza la ruta anterior.
- Se conserva el seguimiento de la sesión al cerrar y reabrir el inspector
  dentro de la misma pestaña, separado por flujo y nodo.
- Se corrigen parámetros que podían revertirse y se informa la terminación
  anormal del proceso. Una lectura lenta de archivos no bloquea otras sesiones.

### 12. Zona horaria, rendimiento y estabilidad

- Se unifica la zona de presentación y calendarización en **Bogotá, UTC−5**,
  para evitar depender de UTC o de la zona configurada en el navegador.
- Se ajustan también relojes del canvas, vistas del Sensor y fechas de reportes.
  Esto no requiere reinterpretar los timestamps históricos como hora local.
- Se optimiza la carga inicial de las vistas de flujos mediante respuestas
  consolidadas y se reutilizan consultas de inspección ETL de corta duración.
- Se limita la inspección de esquemas a las fuentes necesarias de la selección,
  reduciendo trabajo ajeno y recuperando columnas requeridas por Join y otros
  constructores.
- Se corrigen colisiones de archivos temporales en comprobaciones concurrentes
  del caché y se protege su raíz frente a limpiezas demasiado amplias.
- Una respuesta parcial del orquestador ya no debe romper toda su vista por
  ausencia de información opcional de recuperación.

No se publica un porcentaje de aceleración: no existe una medición comparable
antes/después en el PC Windows empresarial. Las mejoras de carga no eliminan
la latencia de la red, el almacenamiento o los motores externos.

### 13. Interfaz: temas claro y oscuro

- Refinamiento de superficies, contraste, bordes y jerarquía visual en ambos temas.
- Tema claro con fondos neutros y textos secundarios más legibles; tema oscuro
  conserva la identidad azul profundo/cobre con menos ruido visual.
- Reducción de sombras y brillos, controles del canvas más legibles y progreso
  completado más discreto sin ocultar su información.
- Inspector más claro, con información técnica secundaria menos prominente.
- Fuente de los nombres de nodos ajustada y espacio para tres líneas completas,
  separado de la barra de progreso, sin cambiar las conexiones del canvas.
- Mejoras de foco, acceso por teclado, nombres accesibles y adaptación a pantallas
  pequeñas. No se declara una certificación integral de accesibilidad.

### 14. Manual, distribución y trazabilidad de la entrega

- Manual integrado ampliado con cobertura de los **41 nodos de la biblioteca**,
  requisitos, configuración, ejemplos, recetas operativas y diagnóstico de problemas.
- Incluye adjuntos, correos por resultado, aprobación humana, ingestas, Atlas,
  paralelismo, reutilización, recuperación y actualización de la aplicación.
- Búsqueda con varios términos y tildes, enlaces directos, progreso de lectura e
  impresión completa. El manual no depende de recursos remotos.
- Se prepara una carpeta de proyecto para compartir por GitHub con las mismas
  exclusiones de distribución utilizadas por Kadabra, sin generar ese archivo.
- El frontend compilado se incluye y se comprueba su integridad; el receptor no
  necesita Node.js para utilizarlo. Compartir esta aplicación no publica los
  flujos personales, la bóveda o las credenciales del usuario.
- Versión **1.0.2** alineada en Python, backend, metadatos del frontend y
  empaquetador; fecha de producción actualizada en la ventana Windows y el manual.
- La carpeta preparada no equivale a haber publicado en GitHub ni a haber
  construido o certificado un EXE de Windows desde macOS.

### Calidad y alcance de la validación

La última regresión funcional previa al cambio de número de versión aprobó
**830 pruebas de backend, 193 unitarias de frontend y 26 escenarios de navegador**
centrados en Harbor, Wait y reutilización. También se cuenta con las revisiones
documentadas de temas, manual, correo, Atlas, logs, estados y concurrencia.
Los conteos de distintas rondas no deben sumarse como si fueran casos únicos.

Las pruebas se realizaron en macOS con perfiles de QA y datos ficticios;
las integraciones corporativas se simularon. Quedan por validar en el entorno
empresarial el EXE y las políticas Windows, ODBC/Impala/CDP, los transportes de
correo y la ventana nativa de la versión corporativa de Atlas/PyQt6. Estas pruebas
no equivalen a una auditoría de seguridad ni certifican todas las instalaciones.

### Recomendaciones de actualización

1. Dejar terminar o detener de forma controlada las ejecuciones y pausar las
   calendarizaciones antes de reemplazar la aplicación.
2. Respaldar la operación y los archivos de negocio según la política interna.
   No sobrescribir la carpeta de datos personales al instalar la nueva aplicación.
3. Reiniciar Dagflow para cargar el backend nuevo y recargar el navegador.
4. Verificar un flujo pequeño, conexiones, fechas y notificaciones antes de
   reactivar la operación habitual.
5. Las ejecuciones históricas no se reescriben. Si un Harbor quedó exitoso por
   la interpretación anterior de `partial`/`skipped`, revisar primero el destino
   y reiniciar su resultado antes de intentar procesarlo otra vez.

### Texto breve para comunicar la entrega

> Dagflow 1.0.2, con fecha de producción 18 de septiembre de 2026, mejora el
> control de los flujos, las notificaciones y la experiencia diaria. Incorpora
> Flow Control, Ingestion Status y Human Approval; permite adjuntos locales y
> correos diferentes para éxito y fallo; mejora ambos temas, los logs, la
> estabilidad del guardado y la visualización de resultados reutilizados.
> Incluye un manual completo y verificaciones de ejecución paralela. El caso
> de reintentos Harbor que devuelve skipped sobre una tabla existente continúa
> en diagnóstico y no se incluye como resuelto.

### Resumen corporativo — presentación de cinco minutos

**Dagflow 1.0.2 · Fecha de producción: 18 de septiembre de 2026**

**Apertura:** esta entrega se enfoca en tres objetivos: mayor control de los
procesos, mejor visibilidad de los resultados y una operación más sencilla
para los usuarios.

1. **Control de los flujos.** Nuevos nodos para dividir y unir tareas, además
   de aprobar o rechazar procesos desde la aplicación.
2. **Actualidad de las tablas.** Ingestion Status consolida las últimas
   ingestas y su rezago, facilitando revisar los datos antes de procesarlos.
3. **Adjuntos y seguridad.** Los correos admiten archivos locales de uso
   habitual, manteniendo controles contra ejecutables, scripts y otros archivos de riesgo.
4. **Notificaciones por resultado.** Un mismo nodo permite mensajes y
   destinatarios diferentes para éxito y fallo, dirigidos al equipo correspondiente.
5. **Trabajo en paralelo.** Se verifica la independencia de las ramas y la
   capacidad configurada de hasta ocho nodos, sin interferencias visuales entre ejecuciones.
6. **Resultados más transparentes.** Los nodos conservan su estado y duración
   al volver al flujo; la reutilización se identifica durante la ejecución.
7. **Configuración más confiable.** Se corrigen conflictos de guardado y se
   invalida el resultado previo al cambiar la configuración de ejecución.
8. **Harbor sin falsos éxitos.** Las cargas parciales u omitidas se reportan
   como fallo y se protege la conservación de su configuración.
9. **Wait más flexible.** Se puede editar libremente la duración sin ceros
   impuestos ni cambios inesperados de unidad.
10. **Mejor diagnóstico.** Se corrigen pérdidas de logs y problemas de
    resolución de variables para facilitar el seguimiento y la revisión de fallos.
11. **Atlas integrado al trabajo diario.** Se puede abrir su interfaz desde
    Dagflow y adoptar el YAML guardado mediante confirmación.
12. **Horarios y carga de pantallas.** Se unifican horarios en Bogotá y se
    optimizan consultas y cargas de vistas, sin atribuir porcentajes no medidos.
13. **Interfaz más clara.** Ambos temas mejoran su legibilidad; los nombres,
    estados y tiempos de los nodos se presentan con mayor claridad.
14. **Autonomía y entrega.** Manual completo para los 41 nodos y proyecto
    preparado para compartir por GitHub, con versión y documentación alineadas.

**Cierre:** la versión busca reducir fricción operativa y hacer más visible
qué ocurrió en cada proceso. Cuenta con pruebas automatizadas locales; aún
requiere validación de las integraciones en el entorno empresarial. El
reintento de Harbor que devuelve `skipped` sobre la misma tabla sigue en
diagnóstico y no se presenta como resuelto.

**Distribución sugerida del tiempo:** apertura, 30 segundos; los 14 puntos,
3 minutos y medio; cierre y alcance, 1 minuto.
