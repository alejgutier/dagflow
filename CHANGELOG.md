# Novedades de Dagflow

## Versión 1.1.0

**Fecha de producción:** 16 de diciembre de 2026.

### Canvas y conexiones

- **Conexión rápida.** Pasa el cursor sobre una entrada o salida y pulsa `+` para crear un nodo o conectar uno que ya esté en el canvas. En una entrada ocupada, puedes insertar el nodo conservando la condición de la ruta. El atajo también funciona dentro de supernodos.
- **Edición de varias partes del flujo.** Selecciona nodos y conexiones juntos para aplicar cambios a la selección. Arrastra un nodo a una línea para insertarlo en esa ruta.
- **Navegación y selección.** Arrastra el fondo con clic izquierdo para recorrer el canvas. Mantén pulsado un segundo para iniciar una selección de área y arrastra un nodo seleccionado para cambiarlo de lugar.
- **Zoom y encuadre.** El desplazamiento vertical y el pellizco ajustan el zoom alrededor del cursor. Cada flujo y supernodo guarda su propio encuadre.

### Sensor y calendarización

- **Condiciones de tabla.** El Sensor puede comprobar una igualdad en Impala y combinarla con una fecha de corte opcional. **Probar condición** usa los datos del borrador y muestra TRUE o FALSE y la fecha evaluada, sin lanzar el flujo.
- **Sensor en supernodos.** Activa o desactiva los sensores internos desde el canvas. El inspector da acceso directo al intervalo y al tiempo máximo de espera y permite borrar los valores completos antes de escribir otros.
- **Horarios con segundos.** Programa flujos con horas, minutos y segundos. Las programaciones anteriores conservan su horario.

### Ejecución e integraciones

- **Shell.** Mejora el reconocimiento de comandos y ejecutables como Python en CMD, PowerShell y Bash.
- **Harbor.** Refleja antes la finalización del nodo y mantiene la consola fluida durante ejecuciones largas.
- **Python Project y CDP Job.** Registra varias tablas de salida y sus fechas de corte para que Semantic y Paradox puedan consultar esos resultados.
- **Atlas Generator 1.3.1.** Actualiza la instalación y la versión requerida para ejecutar YAML y abrir Atlas desde Dagflow.

### Operación diaria y desarrollo

- **Proyectos, Ejecuciones y Recursos.** Mejora la carga y reduce pasos en operaciones frecuentes. Las fechas se muestran en hora de Bogotá.
- **Nodos de desarrollo.** Semantic, Mimic, Paradox y Nexo se prueban en flujos privados desde Configuración. El catálogo y el canvas ofrecen la revisión más reciente para agregar nodos. Los flujos existentes siguen usando la revisión con la que se crearon.

## Versión 1.0.5

**Fecha de producción:** 9 de diciembre de 2026.

- **Sensor en supernodos.** Evalúa sus propias fechas y conserva las salidas TRUE y FALSE al reanudar una ejecución. El editor muestra los valores de los sensores internos.
- **Aislamiento en Windows.** Cada cuenta usa su propia base de datos, llaves y caché local. Si el puerto preferido está ocupado, Dagflow elige otro y protege el acceso a los flujos de cada instancia.
- **Zoom del editor.** Conserva el foco al acercar o alejar y guarda el zoom y el encuadre de cada flujo y supernodo por separado.
- **Ingestion Status y Send Email.** Permite incrustar el reporte de ingestas en el cuerpo del correo y verlo en la vista previa.

## Versión 1.0.4

**Fecha de producción:** 7 de diciembre de 2026.

- **Super nodos.** Ejecuta nodos internos por separado. Human Approval pausa y retoma la misma ejecución por la ruta elegida, conservando los pasos completados.
- **Compartir flujos.** Elige qué archivos locales incluir en el ZIP. ZIP y JSON conservan la configuración de Azure DevOps, también en Super nodos. Clona al importar con tu PAT.
- **Recorrido de ejecución.** Consulta la ruta seguida, los fallos y los logs de ejecuciones anteriores desde el canvas.
- **Python Project.** Valida el entorno virtual y pide vincular la contraseña de Bóveda al importar.
- **Consola.** Distingue información, advertencias y errores por color en todos los nodos.
- **Editor.** Modo compacto, guardado al añadir el primer nodo y hasta cinco ramas en Flow Control.
- **Variables, conexiones y secretos.** Las ejecuciones usan los valores vigentes.
- **Atlas Generator.** Actualizado a 1.2.1.
- **Shell.** Modos CMD, PowerShell y Bash. Selecciona varios archivos .bat y compártelos en el ZIP del flujo.

## Versión 1.0.3

**Fecha de producción:** 10 de noviembre de 2026.

Esta versión simplifica el arranque desde Kadabra, separa las dependencias de
Harbor y ofrece una ruta de envío compatible con el nuevo Outlook.

### Instalación y empaquetado de Windows

1. **Arranque desde los archivos restaurados.** Instala las dependencias con
   `python -m pip install -r backend/requirements.txt` y abre Dagflow con
   `python ejecutar_dagflow.py`. La instalación editable es opcional.
2. El repositorio incluye el paquete **Kadabra** y su decodificador `.py`.
   El decodificador reconstruye las carpetas y verifica la integridad de cada archivo.
3. El empaquetador admite `empaquetar_dagflow.py --doctor` y `doctor`. Verifica el
   entorno de compilación sin exigir una instalación editable de Dagflow ni Harbor.

### Harbor y Atlas Generator

4. **Harbor 1.0.4** se instala al ejecutar un nodo con la preparación automática
   activada. Dagflow reutiliza el entorno separado y mantiene su propia versión de pandas.
5. Las migraciones de Harbor permiten configurar la zona de proceso de origen
   (`process_zone`) y la de destino (`target_process_zone`). Los flujos anteriores
   sin zona de destino reutilizan la de origen. Las descargas solo usan la de origen.
6. **Atlas Generator 1.2.0** se instala con las dependencias principales de Dagflow.

### Send Email

7. **Outlook clásico** conserva el envío desde el equipo local. Para el **nuevo Outlook**,
   puedes seleccionar una conexión Microsoft Graph y guardar su secreto en Bóveda.
8. El modo **Automático** prioriza Outlook clásico y usa Graph cuando detecta que el
   clásico no está disponible antes del envío y hay una conexión elegible. Si un intento
   deja el resultado sin confirmar, Dagflow no lo repite por otro canal.

**Para usar Graph:** necesitas un buzón autorizado por tu organización. La prueba de
conexión verifica la autenticación sin enviar correo. El envío directo admite adjuntos
menores de 3 MB por archivo y hasta 4 MB en la solicitud codificada.

### Python Project en loops

9. Las vueltas normales de un ciclo se distinguen de los reintentos. El nodo puede
   continuar en la siguiente vuelta después de un éxito, mientras se conservan los
   bloqueos cuando un reintento real no tiene un punto seguro para continuar.

## Versión 1.0.2

**Primera publicación:** 18 de septiembre de 2026.

La versión 1.0.2 reúne 194 mejoras, incluidas las incorporadas después de su
primera publicación. El resumen está al final; los cambios se detallan por tema
y cada número describe una mejora concreta.

### Data Quality LZ

1. Nuevo nodo de Procesamiento para evaluar varias tablas en Impala, separado de Data Quality
   ETL y sin PSI. Controles de volumen, nulidad, promedio, dispersión, ceros, negativos,
   rangos, categorías, extremos y diversidad aproximada.
2. Modo Rápido: conexión, tablas, controles y Ejecutar, sin asistente obligatorio. Detecta
   periodos disponibles y columnas compatibles; las opciones detalladas quedan en
   Personalizado y se conservan las configuraciones existentes.
3. Configuración personalizada por tabla, periodos y controles, selección masiva y paginada de
   columnas, umbrales y acciones de advertencia o fallo.
4. Consultas agregadas directas con IF, sin CASE, CTE ni subconsultas en FROM/WHERE; filtros
   físicos obligatorios para esquemas resultados* y s_*.
5. Ejecución por bloques acotados, cancelación y timeout, máximo dos consultas de calidad por
   DSN y perfiles históricos sin guardar registros de negocio.
6. Referencia reutilizable únicamente con confirmación explícita de inmutabilidad. Los
   resultados incompletos no se convierten en OK; se conservan reportes ante fallos.
7. Data Quality LZ genera consolidado, HTML y CSV; Send Email puede incluir su tabla en el
   cuerpo del mensaje o adjuntar el informe.
8. **Evolución por período** permite revisar controles diarios, mensuales o anuales a lo largo
   de un rango.
9. El rango puede ser fijo o abarcar los últimos N períodos cerrados, calculados con la zona
   horaria de Bogotá.
10. Se puede volver a la comparación de dos cortes sin perder reglas, columnas ni filtros
    configurados.
11. Cada corte consulta las particiones verificadas que le corresponden mediante SQL agregado.
    Esta modalidad evita lecturas de tablas completas.
12. Cada resultado se compara con el período calendario inmediatamente anterior; el primer
    corte aparece como línea base.
13. Los períodos sin datos y las consultas fallidas quedan identificados en el resultado y no
    se presentan como éxitos.
14. El dashboard muestra evolución de volúmenes y controles, selección de tabla y filtros de
    incidencias por período.
15. El consolidado, el CSV y el informe HTML incluyen los períodos del rango sin duplicar los
    indicadores generales.
16. Los límites por ejecución son 60 períodos, 2.000 consultas y 250.000 resultados.
17. Los cálculos de calidad por varios períodos agrupan métricas compatibles en menos
    consultas y evitan repetir lecturas de las mismas particiones.
18. La cancelación detiene el trabajo pendiente y actualiza el estado visible del nodo; una
    corrida detenida deja de aparecer como si continuara ejecutándose.
19. La acción **Queries** del menú del nodo muestra el SQL lanzado por Data Quality LZ durante
    la corrida seleccionada, en orden y con hora de ejecución.
20. Cada consulta de esa vista se puede abrir y copiar al portapapeles. Las consultas de otras
    corridas no se mezclan con la seleccionada.
21. Los resultados de Ingestion Status y Data Quality LZ presentan una vista esencial en
    español y permiten abrir los detalles técnicos.
22. Los CSV usan encabezados y estados en español y protegen las celdas cuando el texto de
    origen podría interpretarse como fórmula.
23. El informe visual de Data Quality LZ muestra indicadores, distribución de estados y
    volúmenes por tabla.
24. Sus filtros permiten revisar incidencias junto con el cambio observado y el umbral
    configurado.
25. El cumplimiento excluye errores, controles informativos y no evaluables.
26. El informe utiliza las métricas SQL ya calculadas, sin consultas adicionales a Impala ni
    descarga de filas de negocio.
27. Se habilita correctamente la previsualización de resultados disponibles en Query LZ,
    Ingestion Status y Data Quality LZ; ya no depende de que el nodo pertenezca a la categoría
    ETL.

**Límite conocido:** el rendimiento depende del driver ODBC, Impala, la cantidad de
controles y el número de períodos elegidos.

### Ingestion Status

28. Consulta la última ingestión de una lista de tablas mediante la conexión Impala ODBC y
    `SHOW TABLE STATS`, consolidando los resultados.
29. Detecta las columnas de partición anteriores a `#Rows` y descarta los campos estadísticos
    posteriores, como archivos, tamaño, formato o ubicación.
30. Reconoce `ingestion_year`, `ingestion_month`, `ingestion_day` y `year`, `month`, `day`,
    independientemente del orden de las columnas.
31. Construye la fecha en orden año–mes–día: `yyyyMMdd`, `yyyyMM` o `yyyy`, según la precisión
    disponible. Evita interpretar mes–año como una fecha cronológicamente ordenable.
32. Ya no exige una expresión manual de fecha ni un campo de “rezago permitido”. La fecha de
    referencia sirve para calcular el rezago del consolidado.
33. Permite filtrar los resultados después de consultar las tablas y configurar timeout y
    tratamiento de errores de consulta.
34. Publica dataset, tabla HTML, texto y reporte HTML para otros nodos.
35. Se simplifica su uso desde Send Email: se puede seleccionar la tabla para incluirla en el
    cuerpo o adjuntar el reporte sin escribir expresiones técnicas.
36. Se retira del inspector el aviso técnico verde de detección automática.
37. **Ingestion Status** evalúa el rezago de cada tabla en días, meses o años, según la
    precisión de sus particiones.
38. En tablas mensuales o anuales espera el último período cerrado de forma predeterminada;
    también puede exigir el período en curso.
39. Las fechas inválidas o futuras no se presentan como una actualización válida. El período
    esperado queda visible y el antiguo cálculo en días se conserva únicamente como
    diagnóstico compatible con configuraciones anteriores.

**Alcance:** la fecha procede de las particiones. Una partición existente o estadísticas
desactualizadas no garantizan que la carga esté completa.

### Loops y supernodos

40. Loop Start incorpora un rango mensual dinámico con ambos extremos incluidos.
41. La configuración muestra cuántas iteraciones tendrá el rango antes de ejecutar.
42. Se validan las fechas y el límite de iteraciones. Las listas manuales de flujos anteriores
    siguen disponibles.
43. El loop mensual admite como extremos un período fijo, el mes actual, el anterior o una
    fecha relativa expresada como «Hoy menos».
44. La vista previa muestra el rango mensual resuelto. Los extremos relativos se recalculan en
    Bogotá en cada ejecución.
45. Se corrigió la validación de los límites del loop para que una conexión legítima del flujo
    no impida ejecutar la región repetible.
46. Al iterar por una columna de un dataset, cada vuelta recibe únicamente las filas
    correspondientes al valor actual de esa columna.
47. Los nodos del cuerpo muestran su propio estado y progreso mientras se ejecutan. Un nodo
    **Wait**, por ejemplo, indica su avance sin depender de que el progreso aparezca
    únicamente en **Loop End**.
48. **Loop End** muestra el tiempo total transcurrido del ciclo y conserva la duración de cada
    iteración.
49. **Previsualizar iteraciones** permite consultar una tabla con número, valor, duración y
    estado de cada vuelta. Si hay muchas, se cargan en grupos.
50. Las variables `***loop.item`, `***loop.index` y `***loop.total` están disponibles en la
    configuración de los nodos del cuerpo. **Python script** también las resuelve dentro del
    contenido de los archivos que ejecuta.
51. El comportamiento del loop, sus variables y la vista de progreso se aplica igualmente
    cuando el ciclo está dentro de un supernodo.
52. Consola individual disponible dentro del supernodo, desde cada tarjeta o su menú de
    acciones, tanto para logs en vivo como para el historial del nodo.
53. La consola abierta antes del arranque descubre la ejecución automáticamente; al cambiar de
    nodo se descartan eventos tardíos de la consola anterior.
54. Las conexiones de retorno de un loop no admiten inserción, para conservar la estructura
    del ciclo.

### Flow Control, aprobación y ejecuciones

55. **Flow Control:** permite dividir una línea en dos o tres ramas de ejecución o unir dos o
    tres líneas antes de continuar. No mezcla datasets: coordina ejecuciones.
56. En modo unión se puede exigir que todas las entradas terminen correctamente o esperar a
    que todas finalicen, aunque alguna falle. Esta última opción no convierte un proceso
    fallido en exitoso.
57. **Human Approval:** permite detener una ruta para recibir una aprobación o rechazo del
    usuario, con el contexto y comentario configurados.
58. La aprobación pendiente queda asociada a su ejecución; una rama independiente puede
    continuar mientras otra espera la decisión.
59. Flow Control, Human Approval e Ingestion Status conservan nombres consistentes en la
    biblioteca y ayudas en español.
60. Los nodos de control pueden encontrar datasets producidos antes de ellos siguiendo las
    conexiones del flujo.
61. Si hay varios datasets distintos disponibles, el nodo permite elegir cuál utilizar.
62. Las ramas independientes pueden avanzar en paralelo, también dentro de supernodos.
63. La capacidad predeterminada permite ejecutar hasta ocho nodos concurrentes, según los
    recursos y dependencias del flujo.
64. Se corrigen interferencias visuales entre ejecuciones simultáneas, para que iniciar otro
    nodo —incluido otro Harbor— no reinicie el progreso ni la terminal del primero.
65. Se mantienen separados los tiempos, estados y registros de cada nodo y ejecución,
    incluidos los resultados de corridas parciales.
66. Se refuerza el manejo de actualizaciones fuera de orden y de resultados históricos para
    evitar que sustituyan incorrectamente un estado más reciente.
67. Los nodos reutilizados muestran la duración de su ejecución original, en milisegundos,
    segundos o minutos, en lugar del tiempo casi nulo de reutilizar.
68. **Reutilizado** aparece únicamente durante la ejecución que está usando ese resultado.
    Cuando termina, queda el estado exitoso y su duración original.
69. Se separan etiqueta y duración en la barra para evitar recortes, incluso con tiempos
    largos, diferentes densidades del canvas y distintos niveles de zoom.
70. Al salir y volver al flujo se recupera el último estado válido de cada nodo, incluidos
    nodos internos de supernodos y resultados de varias corridas parciales.
71. Agregar o mover un nodo no oculta por sí solo los resultados de ramas ajenas. Un fallo
    posterior no se sustituye por un éxito histórico anterior.
72. Se conserva la duración a través de reutilizaciones sucesivas y, para los nuevos
    registros, aunque posteriormente se elimine la ejecución de origen.
73. Si un registro antiguo no permite determinar la duración original, se muestra `—` en lugar
    de inventar un tiempo.
74. Se prioriza la duración medida por el backend al mostrar nodos terminados, evitando
    diferencias de 1 ms al convertir las fechas en el navegador.
75. El listado de ejecuciones simultáneas del canvas cuenta solo las corridas que siguen en
    marcha; las finalizadas o pausadas dejan de figurar como activas.
76. **Human Approval** muestra las acciones **Aprobar** y **Rechazar** en la tarjeta del nodo
    cuando la corrida llega al punto de decisión.
77. Al reiniciar **Human Approval**, la solicitud y la decisión pendientes se asocian a la
    nueva corrida. No se reutiliza una aprobación anterior.

**Concurrencia:** la cantidad efectiva de nodos en paralelo depende de los recursos,
las dependencias del flujo y los servicios externos.

### Editor visual, parámetros y Wait

78. Al arrastrar un nodo de la biblioteca sobre una conexión compatible, la conexión se
    resalta y el nodo se inserta entre sus dos extremos al soltarlo.
79. Las conexiones de entrada y salida se crean automáticamente. La inserción también funciona
    dentro de supernodos.
80. Si falta espacio, el editor desplaza los nodos siguientes lo necesario para alojar el
    nuevo, con una separación acorde a la de sus vecinos.
81. La cabecera conserva **Editor visual**, la cantidad de nodos y conexiones y el estado de
    la ejecución juntos, también mientras el flujo está activo.
82. Las acciones del canvas se distribuyen entre la barra superior y la barra de herramientas
    para mantenerlas visibles en pantallas más estrechas.
83. Los parámetros del flujo ocupan menos altura y permiten revisar más valores a la vez sin
    desplegar una tarjeta grande por cada uno.
84. El nombre del flujo gana jerarquía con mayor peso tipográfico y un acento discreto,
    conservando la altura de la cabecera en ambos temas.
85. Las acciones del canvas se adaptan al ancho disponible para conservar accesibles
    **Ejecutar**, **Reiniciar** y **Detener**.
86. Cambiar la configuración de ejecución invalida el resultado previo del nodo afectado,
    evitando tener que reiniciarlo manualmente para aplicar los cambios.
87. Si se modifica un campo mientras se está guardando, el editor no da por guardado ese
    cambio reciente hasta que también se haya enviado.
88. Los cambios rápidos del mismo flujo se guardan en orden: una versión anterior no
    sobrescribe la más reciente. Esto no detiene otros flujos ni la ejecución de nodos.
89. Al salir y volver después de guardar o reiniciar resultados, el editor carga el estado
    actualizado en lugar de recuperar una copia anterior.
90. Al guardar, cancelar, cambiar de nodo o recargar no se pierde un cambio confirmado ni
    reaparece un borrador descartado.
91. El campo se puede vaciar mientras se edita, sin reintroducir un cero.
92. La unidad seleccionada —segundos, minutos u horas— no cambia al borrar o modificar el
    número.
93. Se admiten decimales y los botones rápidos eligen duración y unidad coherentes.
94. Un cero explícito es válido; vacío, negativos y valores no finitos impiden guardar o
    ejecutar hasta corregirlos.
95. Cancelar descarta el borrador y otro nodo no hereda la edición anterior.
96. Ejecutar desde el inspector utiliza la duración recién editada sin exigir un guardado
    separado. Internamente se conserva el contrato en segundos.
97. Los editores SQL, Python y JSON separan actualizaciones externas de la edición manual y
    del historial de deshacer, evitando duplicación de contenido y contaminación al cambiar de
    archivo o nodo.

### Send Email

98. Permite seleccionar uno o varios archivos del equipo, además de los reportes generados por
    nodos anteriores.
99. Se corrige el selector que dejaba inhabilitados documentos de uso habitual. Se admiten,
    entre otros, `.txt`, `.doc`, `.msg`, `.csv`, `.png`, `.jpg`, `.xls` y `.xlsx`, sujetos a
    las validaciones del archivo y del envío.
100. Se mantiene el bloqueo de ejecutables y scripts, incluidos `.exe`, `.bat`, `.py` y
     `.ps1`, así como otros tipos de riesgo definidos por la aplicación.
101. Se valida también en el backend; cambiar el nombre de un ejecutable no convierte su
     contenido en un adjunto aceptable.
102. Se conservan controles sobre tamaño total, archivos sospechosos y envío de adjuntos a
     dominios externos. La selección del archivo no omite esos controles.
103. Los reportes de nodos anteriores se adjuntan según la selección del usuario; no se
     agregan todos automáticamente por estar conectados.
104. Nueva opción **Personalizar por resultado**: permite configurar mensaje de éxito, mensaje
     de fallo o ambos dentro del mismo nodo.
105. Cada mensaje dispone de asunto, cuerpo HTML/texto, tablas incrustadas y adjuntos propios,
     con previsualización.
106. **Compartir destinatarios** permite usar las mismas listas o definir destinatarios
     diferentes para éxito y fallo, incluidos Para, CC y BCC. Por ejemplo: negocio cuando
     termina bien y soporte cuando falla.
107. Se conservan los borradores al desactivar un mensaje, volver al modo único o alternar
     entre destinatarios compartidos e independientes.
108. El resultado se evalúa sobre las entradas relacionadas con el correo. Una rama
     independiente no determina su mensaje ni impone una espera ajena.
109. Se reconoce el fallo original aunque existan nodos intermedios omitidos por ese error.
     Las decisiones FALSE válidas de Sensor o Branch no son fallos.
110. Solo se resuelven los parámetros y archivos del mensaje seleccionado; un reporte
     inexistente del otro mensaje no impide el envío.
111. Se conserva la compatibilidad con los correos existentes en modo de mensaje único. Las
     notificaciones no cambian a exitoso el proceso que falló.
112. Los correos HTML muestran resumen y estados; pueden adjuntar el informe. Priorizan hasta
     30 controles, mientras el dashboard muestra hasta 100 incidencias. El consolidado y el
     CSV conservan el detalle completo.

**Seguridad de adjuntos:** Dagflow aplica validaciones al seleccionar y enviar archivos;
estas no sustituyen las políticas de seguridad de cada organización.

### Python script, Shell y registros

113. Shell vuelve a la biblioteca como nodo de Procesamiento y permite programar hasta 25
     sentencias, una por línea, con ejecución secuencial y parada en el primer código de
     salida fallido.
114. Cada paso se lanza directamente como proceso, sin Bash, PowerShell, CMD ni `shell=True`.
     Las operaciones internas seguras `cd`, `dir`, `pwd` y `echo` permiten navegar, listar y
     diagnosticar conservando la carpeta entre líneas.
115. Lista blanca administrada por la instalación, lista negra de defensa adicional, carpeta
     restringida a raíces aprobadas y límites de tamaño y cantidad.
116. Se bloquean rutas de ejecutables, scripts e intérpretes, pipes, redirecciones,
     encadenamiento, sustitución de comandos, descargas y utilidades destructivas.
117. En Windows se habilitan consultas locales de solo lectura como `ipconfig`, `systeminfo`,
     `tasklist` y `where`, con acceso remoto y credenciales bloqueados.
118. AWS CLI puede iniciar sesión mediante `aws sso login` con cualquier perfil o sesión
     configurada. Otros subcomandos AWS y opciones que redirigen endpoints, debilitan SSL o
     exponen trazas de autenticación permanecen bloqueados.
119. El formulario muestra pasos, bloqueos y comandos autorizados antes de ejecutar; la
     consola identifica cada paso y conserva stdout/stderr del proceso.
120. Python script resuelve rutas relativas desde el directorio de trabajo configurado y
     conserva las rutas originales cuando ejecuta varios archivos.
121. La previsualización de consola muestra la salida que imprime el script. Si falla, también
     muestra el error necesario para entender el fallo.
122. Los mensajes internos de Dagflow y el código usado para lanzar Python ya no llenan esa
     previsualización.
123. La consola conserva el aislamiento por nodo y corrida mientras se actualiza en vivo.
124. Se corrigen pérdidas de contenido en líneas de log extensas: se dividen sin descartar
     texto.
125. Al terminar una ejecución, la consola muestra también los últimos registros guardados
     antes de cerrar la vista en vivo.
126. Se mejora la lectura y recuperación de registros en vivo y del historial, manteniendo el
     aislamiento por nodo y ejecución.
127. Se corrige la resolución de las salidas TRUE/FALSE del Sensor en campos parametrizados y
     en Run CDP Job. Se preservan listas cuando son un valor completo y se renderizan
     adecuadamente cuando están dentro de texto.
128. Se refuerza la resolución de salidas de dependencias reutilizadas durante ejecuciones
     parciales, frente a errores de referencias faltantes como `output_path`. No se toma
     arbitrariamente una salida antigua de otra ejecución.

### Atlas Generator

129. La interfaz PyQt6 se inicia en un proceso separado, con aislamiento de rutas Python/Qt
     para reducir conflictos con Dagflow empaquetado.
130. Dagflow reconoce los lanzadores de consola y de interfaz gráfica de Atlas.
131. Dagflow detecta YAML guardados en el área supervisada y permite confirmar si se desea
     usar esa ruta para configurar el nodo.
132. Se valida el YAML antes de sustituir la configuración vigente; uno inválido no reemplaza
     la ruta anterior.
133. Se conserva el seguimiento de la sesión al cerrar y reabrir el inspector dentro de la
     misma pestaña, separado por flujo y nodo.
134. Se corrigen parámetros que podían revertirse y se informa la terminación anormal del
     proceso. Una lectura lenta de archivos no bloquea otras sesiones.
135. Atlas puede localizar el entorno del comando `atlas` o usar el Python seleccionado para
     abrir su interfaz.
136. **Abrir Atlas** comprueba el entorno de Python de la interfaz PyQt6 y puede preparar un
     entorno aislado cuando falta. También permite elegir un Python donde Atlas ya esté
     instalado.

### Harbor

137. `partial` y `skipped` devueltos por Harbor se consideran trabajo incompleto y marcan
     fallo, aunque la biblioteca termine sin lanzar una excepción.
138. Se normalizan mayúsculas y espacios. En cargas por lote, un resultado incompleto impide
     presentar el conjunto como exitoso.
139. La interpretación se aplica tanto al ejecutor local como al runner exportado, y se
     propaga al flujo y a la selección del correo de fallo.
140. Abrir el inspector ya no selecciona automáticamente la primera conexión.
141. Cambiar temporalmente entre migración y descarga conserva destino, conexión y referencia
     al secreto, aunque esos campos estén ocultos en esa operación.
142. Se preservan particiones, opciones adicionales y booleanos explícitos, como desactivar la
     instalación/actualización de Harbor.
143. Se registra la versión de `harbor-transporter` y se añade orientación cuando el reporte
     devuelve `skipped`, conservando el motivo devuelto por la biblioteca.
144. Un reintento conserva el destino y la configuración de Harbor.

**Límite conocido:** la causa de algunos reintentos que devuelven `skipped` después
de una carga fallida sigue en investigación.

### Apariencia y accesibilidad

145. El tema oscuro diferencia mejor el fondo, los paneles, las tarjetas y las acciones del
     canvas mediante superficies y contrastes más claros.
146. El tema claro aplica la misma jerarquía entre fondo, paneles, nodos y controles, con
     bordes y estados más fáciles de distinguir.
147. Sombras y brillos más moderados, controles del canvas más legibles y barras de progreso
     completado en un verde más profundo y legible en ambos temas.
148. Inspector más claro, con información técnica secundaria menos prominente.
149. Fuente de los nombres de nodos ajustada y espacio para tres líneas completas, separado de
     la barra de progreso, sin cambiar las conexiones del canvas.
150. Mejoras de foco, acceso por teclado, nombres accesibles y adaptación a pantallas
     pequeñas. No se declara una certificación integral de accesibilidad.

### Rendimiento, instalación y manual

151. Se unifica la zona de presentación y calendarización en **Bogotá, UTC−5**, para evitar
     depender de UTC o de la zona configurada en el navegador.
152. Se ajustan también relojes del canvas, vistas del Sensor y fechas de reportes. Esto no
     requiere reinterpretar los timestamps históricos como hora local.
153. Se optimiza la carga inicial de las vistas de flujos mediante respuestas consolidadas y
     se reutilizan consultas de inspección ETL de corta duración.
154. Se limita la inspección de esquemas a las fuentes necesarias de la selección, reduciendo
     trabajo ajeno y recuperando columnas requeridas por Join y otros constructores.
155. Las comprobaciones simultáneas de resultados reutilizados ya no interfieren entre sí ni
     eliminan archivos ajenos del caché.
156. La vista del orquestador sigue disponible cuando faltan datos opcionales de recuperación
     en su respuesta.
157. El ejecutable usa el frontend que corresponde a su compilación y verifica su integridad
     antes de iniciarse.
158. La preparación de archivos conserva los recursos del frontend sin cambios de formato que
     puedan impedir su carga en Windows.
159. El autodiagnóstico detecta archivos incompletos o modificados y evita iniciar una
     compilación inválida.
160. La reparación de archivos se limita a diferencias de formato que coinciden con la versión
     verificada; no reemplaza contenido alterado.
161. Manual de autoservicio ampliado a 43 nodos y configuración de instalación documentada
     para Windows y desarrollo local.
162. Incluye adjuntos, correos por resultado, aprobación humana, ingestas, Atlas, paralelismo,
     reutilización, recuperación y actualización de la aplicación.
163. Búsqueda con varios términos y tildes, enlaces directos, progreso de lectura e impresión
     completa. El manual no depende de recursos remotos.
164. La instalación incluye el frontend compilado y comprueba su integridad; no requiere
     Node.js para utilizar la aplicación.
165. La versión 1.0.2 aparece de forma consistente en la aplicación, el backend, el instalador
     y el manual.

### Edición de conexiones

166. Al eliminar una cadena de nodos conectados, el editor ofrece unir los extremos restantes
     y cerrar el espacio visual. También permite eliminar sin reconectar o cancelar; en rutas
     ambiguas evita crear conexiones automáticas. Si se elimina Loop Start, la confirmación
     incluye el Loop End correspondiente para no dejar un ciclo incompleto. Al eliminar todos
     los nodos del cuerpo de un loop, une directamente Loop Start con Loop End. Funciona dentro
     de supernodos.

### Fiabilidad de ejecución

167. Al detener una corrida, sus nodos permanecen ocupados hasta que termina el proceso que
     cierra consultas y tareas en curso. Así, una nueva corrida no se superpone con trabajo
     anterior; si no hay un proceso activo, los recursos se liberan de inmediato.
168. La consola de Python script conserva cada línea impresa completa aunque Python la envíe
     en varios fragmentos. El ajuste también cubre scripts dentro de loops y supernodos.
169. La vista **Queries** de Data Quality LZ muestra el tiempo total de cada consulta de la
     corrida, incluida la espera por capacidad, para identificar los cortes o controles lentos.
170. Data Quality LZ muestra controles finalizados sobre el total y tiempo transcurrido en la
     barra del nodo. El contador suma controles por tabla y período; avanza solo al terminar su
     evaluación, aunque varias métricas se resuelvan juntas en una consulta agregada.
171. La barra de Data Quality LZ identifica la tabla actual y, en evolución, el período actual.
     El contador visible muestra los controles terminados de esa tabla y período, mientras el
     porcentaje de llenado conserva el avance de toda la ejecución.
172. En la biblioteca del editor, Shell aparece al final de Procesamiento y Super nodo al final
     de Control para facilitar la exploración de los nodos más usados en cada sección.
173. Los controles para mostrar nombres de conexiones y ocultar el mapa de nodos quedan juntos
     en la barra del editor. Sus iconos y los de las demás acciones son más fáciles de distinguir.
174. Arrastrar un nodo de la biblioteca sobre una conexión vuelve a insertarlo de forma fiable
     en Safari, incluso antes de un Loop Start que itera una columna. El editor mantiene la
     referencia al dataset original y respeta Escape para cancelar el arrastre.
175. Un nodo existente sin conexiones también puede arrastrarse sobre una línea para insertarlo
     entre sus extremos, incluso dentro de un supernodo. La línea se resalta y el signo **+**
     permanece visible por encima del nodo durante el arrastre; al soltarlo, se crean ambas
     conexiones y se conserva el mismo nodo.
176. **Ordenar** separa los recorridos independientes, centra las bifurcaciones y respeta el
     tamaño de cada nodo para que las tarjetas no se superpongan.
177. **Conectar y eliminar** también permite retirar una cadena que termina en Branch cuando
     solo su salida verdadera está conectada; las selecciones con varias rutas siguen protegidas.
178. Los registros de ejecución muestran inicialmente los eventos útiles y los errores, sin
     líneas internas de XCom, preparación del runtime, registro de datasets ni métricas
     rutinarias. **Ver detalles técnicos** permite consultar el registro completo.
179. La configuración de Shell admite respuestas incompletas sobre comandos autorizados sin
     interrumpir la pantalla del editor.
180. Al abrir una ejecución desde un flujo, **Volver al flujo** regresa al mismo flujo y a la
     pestaña de origen. Los accesos desde la lista general mantienen **Volver a Ejecuciones**.
181. **Volver al flujo** se presenta como un botón más visible y fácil de pulsar en el detalle
     de la ejecución.

### Pulido visual del editor

182. El resumen de ejecución muestra el porcentaje junto a una barra más legible, mantiene
     duración y nodos completados a la vista con más espacio entre indicadores y deja el
     identificador de la corrida en segundo plano.
183. Los nodos en ejecución tienen un destello cálido más visible que recorre el borde, sin cambiar
     su tamaño ni su contenido. El efecto se detiene con la preferencia de movimiento reducido.
184. Las insignias, el dashboard y las consolas distinguen de forma consistente ejecución,
     éxito, fallo y cancelación. El resumen del canvas usa «pendientes» y, durante una corrida,
     la cabecera principal muestra los conteos estructurales sin repetir el estado operativo.
     La insignia «Ejecutando» cabe completa dentro de la tarjeta del nodo.
185. El progreso general de un loop conserva el avance de las vueltas terminadas al iniciar
     la siguiente. El porcentaje del editor y del detalle de ejecución ya no retrocede cuando
     los nodos internos vuelven a pendiente; «Completados» cuenta los nodos que han finalizado
     todas sus vueltas.
186. Los nodos dentro de un loop muestran su estado real en cada vuelta. Al pasar a la siguiente
     iteración dejan de aparecer como «Reintento»; esa etiqueta se reserva para repeticiones fuera
     del loop.
187. Los registros de ejecución mantienen contraste legible en el tema claro, incluso para la
     salida de los scripts y los colores ANSI, sin alterar su apariencia en el tema oscuro.
188. Las tarjetas de Proyectos muestran «Actualizado» y, debajo, la fecha y hora completas,
     sin cortar el dato cuando aparece junto al botón del orquestador.

### Configuración de nodos

189. Python Project puede ejecutar un archivo `.py` elegido dentro de cualquier estructura de
     carpetas del proyecto, con argumentos propios del nodo. Los proyectos existentes conservan
     su punto de entrada; los proyectos nuevos pueden crearse sin uno y elegir el archivo en el
     nodo. La ruta se valida antes de ejecutar para mantenerla dentro del proyecto. Si el código
     necesita instalarse como paquete, el nodo permite activar esa opción.
190. La configuración de Send Email separa la elección del tipo de correo, los destinatarios y
     el mensaje. En el modo por resultado, cada tarjeta permite seleccionar y activar el correo
     de éxito o de fallo; las ayudas repetidas se reducen y CC/CCO se identifican con claridad.
191. Harbor permite elegir la contraseña OnPrem de Bóveda al descargar desde CDP. La misma
     selección se usa durante la ejecución local y en los proyectos exportados.

### Interfaz de flujos

192. Las acciones para crear flujos, proyectos, conexiones y otros recursos comparten un botón
     de 44 px, con icono y tipografía legibles y estados de foco, pulsación y deshabilitado
     consistentes en ambos temas.

### Inicio en Windows

193. La ventana de inicio separa mejor el título de la versión y muestra la fecha
     «25 de septiembre de 2026».
194. El pie de la ventana de Windows muestra un estado más fácil de reconocer, destaca
     «Abrir en el navegador» y agrupa el puerto con «Aplicar y reiniciar». Al estar listo,
     reemplaza la barra de progreso por una confirmación visual; durante el inicio y ante
     errores, el estado sigue visible.

### Resumen de la versión 1.0.2

**Calidad de datos LZ.** Se incorporó un nodo para evaluar varias tablas de
Impala con controles de volumen, nulidad, distribución y valores atípicos.
Ahora puede mostrar la evolución diaria, mensual o anual, identificar períodos
sin datos y comparar cada corte con el anterior. Las consultas se agrupan y
limitan, se pueden revisar y copiar por corrida junto con el tiempo total de
cada consulta. La barra identifica la tabla y el período actuales, muestra
controles terminados en ese corte y tiempo transcurrido; la cancelación
actualiza el estado visible del nodo.

**Seguimiento de ingestas e informes.** Ingestion Status calcula el rezago
según particiones diarias, mensuales o anuales, y muestra el período esperado
sin presentar fechas inválidas como cargas actuales. Sus resultados y los de
Data Quality LZ se leen en español, se pueden previsualizar y compartir como
tabla, CSV, informe HTML o correo, con las incidencias y umbrales explicados.

**Loops con datos y tiempos propios.** Loop Start admite listas y rangos
mensuales dinámicos. Cuando itera una columna, cada vuelta recibe solo las
filas de su valor; las variables como `***loop.item` también llegan a Python
script. Los nodos internos muestran su progreso y Loop End reúne el tiempo
total y una tabla con el valor, estado y duración de cada iteración. Esto
funciona igualmente dentro de supernodos. El progreso general no retrocede al
empezar otra vuelta y los nodos internos muestran «Ejecutando», no «Reintento»,
cuando avanzan a la siguiente iteración.

**Control del flujo y aprobación.** Flow Control divide o reúne ramas según
las condiciones configuradas. Human Approval detiene la ruta que necesita una
decisión y muestra Aprobar o Rechazar directamente en el nodo; reiniciar crea
una solicitud ligada a la corrida nueva. Las demás ramas pueden seguir
avanzando cuando no dependen de esa aprobación.

**Ejecuciones más confiables.** Las ramas independientes trabajan en paralelo
y mantienen separados estados, tiempos y registros. El contador de ejecuciones
simultáneas muestra solo las que siguen activas. Al regresar a un flujo se
restauran los resultados válidos, incluidos los de supernodos; un resultado
reutilizado conserva la duración de su ejecución original. Al detener una
corrida, Dagflow espera a que termine el proceso en curso antes de liberar los
nodos. Al consultar una ejecución desde un flujo, el regreso conserva ese flujo
y su pestaña.

**Edición del canvas.** Se puede soltar un nodo de la biblioteca o mover un
nodo existente sin conexiones sobre una línea para insertarlo entre sus dos
extremos. El editor crea las nuevas conexiones y abre el espacio necesario con
una separación acorde al resto del flujo. Al ordenar, separa los recorridos y
evita que los nodos se superpongan. Al borrar una cadena conectada, se pueden unir los extremos y
cerrar el hueco con una sola acción. Se puede dejar Loop Start conectado
directamente con Loop End al retirar todo el cuerpo del ciclo. La inserción y
la eliminación con reconexión también funcionan dentro de supernodos. La
cabecera conserva juntos el título, el conteo de nodos y el estado de
ejecución; las acciones y parámetros ocupan menos espacio.

**Proyectos Python sin estructura fija.** Python Project puede ejecutar un
archivo `.py` elegido dentro de cualquier carpeta del proyecto y pasarle
argumentos. Ya no exige `paquete.ejecucion`: se puede crear el proyecto sin
punto de entrada y elegir el archivo en cada nodo. Los proyectos existentes
conservan su forma de ejecución; cuando hace falta, se puede instalar el
proyecto como paquete desde el nodo.

**Scripts, Shell y registros.** Python script resuelve rutas relativas y
variables del loop. Su consola muestra la salida del script y el error útil
si falla, sin partir las líneas impresas. Los registros extensos y en vivo se
conservan completos y aislados por corrida. La vista oculta inicialmente el
ruido técnico y permite recuperarlo para diagnóstico. El nodo Shell ejecuta
pasos secuenciales con comandos y carpetas permitidos explícitamente.

**Correo y Harbor.** Send Email admite adjuntos locales validados y permite
definir por separado contenido, destinatarios y archivos para éxito y fallo,
con una configuración más clara y sin perder las configuraciones anteriores.
Harbor presenta los resultados `partial` y `skipped` como trabajo incompleto,
conserva su configuración entre operaciones y comunica el motivo disponible de
un reintento omitido. La descarga desde CDP admite la misma contraseña OnPrem de Bóveda.

**Atlas Generator.** La interfaz PyQt6 se abre desde el nodo en un proceso
separado. Dagflow detecta el entorno de Atlas, permite seleccionar otro Python
y puede preparar un entorno aislado cuando falta la interfaz. Los YAML
guardados se detectan, se validan antes de usarse y no reemplazan una
configuración válida si contienen errores.

**Experiencia e instalación.** Los temas claro y oscuro distinguen mejor
paneles, nodos, estados y controles. El resumen del editor muestra el porcentaje
de avance y los nodos activos se reconocen por un destello cálido en el borde.
Las fechas visibles usan la zona horaria de Bogotá y se redujo trabajo
innecesario al cargar flujos y esquemas. El manual cubre los 43 nodos; el
paquete incluye el frontend compilado y verifica su integridad para evitar
iniciar una instalación incompleta.
