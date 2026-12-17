import{j as e}from"./vendor-query-u0IFKnLZ.js";import{T as l,u as g,ad as b}from"./index-lMhkmtYz.js";import{h as f,r as j,L as h}from"./vendor-react-BhRs3kRR.js";import{P as x}from"./PageHeader-Dvw1-aS2.js";import{a as L,M as m,b as S}from"./manualTopics-ni53wKc6.js";import{a4 as E,aJ as z,aK as q,ab as y,p as A}from"./vendor-icons-C1-Xo8lj.js";const C=`# Novedades de Dagflow

## Versi\xF3n 1.1.0

**Fecha de producci\xF3n:** 16 de diciembre de 2026.

### Canvas y conexiones

- **Conexi\xF3n r\xE1pida.** Pasa el cursor sobre una entrada o salida y pulsa \`+\` para crear un nodo o conectar uno que ya est\xE9 en el canvas. En una entrada ocupada, puedes insertar el nodo conservando la condici\xF3n de la ruta. El atajo tambi\xE9n funciona dentro de supernodos.
- **Edici\xF3n de varias partes del flujo.** Selecciona nodos y conexiones juntos para aplicar cambios a la selecci\xF3n. Arrastra un nodo a una l\xEDnea para insertarlo en esa ruta.
- **Navegaci\xF3n y selecci\xF3n.** Arrastra el fondo con clic izquierdo para recorrer el canvas. Mant\xE9n pulsado un segundo para iniciar una selecci\xF3n de \xE1rea y arrastra un nodo seleccionado para cambiarlo de lugar.
- **Zoom y encuadre.** El desplazamiento vertical y el pellizco ajustan el zoom alrededor del cursor. Cada flujo y supernodo guarda su propio encuadre.

### Sensor y calendarizaci\xF3n

- **Condiciones de tabla.** El Sensor puede comprobar una igualdad en Impala y combinarla con una fecha de corte opcional. **Probar condici\xF3n** usa los datos del borrador y muestra TRUE o FALSE y la fecha evaluada, sin lanzar el flujo.
- **Sensor en supernodos.** Activa o desactiva los sensores internos desde el canvas. El inspector da acceso directo al intervalo y al tiempo m\xE1ximo de espera y permite borrar los valores completos antes de escribir otros.
- **Horarios con segundos.** Programa flujos con horas, minutos y segundos. Las programaciones anteriores conservan su horario.

### Ejecuci\xF3n e integraciones

- **Shell.** Mejora el reconocimiento de comandos y ejecutables como Python en CMD, PowerShell y Bash.
- **Harbor.** Refleja antes la finalizaci\xF3n del nodo y mantiene la consola fluida durante ejecuciones largas.
- **Python Project y CDP Job.** Registra varias tablas de salida y sus fechas de corte para que Semantic y Paradox puedan consultar esos resultados.
- **Atlas Generator 1.3.1.** Actualiza la instalaci\xF3n y la versi\xF3n requerida para ejecutar YAML y abrir Atlas desde Dagflow.

### Operaci\xF3n diaria y desarrollo

- **Proyectos, Ejecuciones y Recursos.** Mejora la carga y reduce pasos en operaciones frecuentes. Las fechas se muestran en hora de Bogot\xE1.
- **Nodos de desarrollo.** Semantic, Mimic, Paradox y Nexo se prueban en flujos privados desde Configuraci\xF3n. El cat\xE1logo y el canvas ofrecen la revisi\xF3n m\xE1s reciente para agregar nodos. Los flujos existentes siguen usando la revisi\xF3n con la que se crearon.

## Versi\xF3n 1.0.5

**Fecha de producci\xF3n:** 9 de diciembre de 2026.

- **Sensor en supernodos.** Eval\xFAa sus propias fechas y conserva las salidas TRUE y FALSE al reanudar una ejecuci\xF3n. El editor muestra los valores de los sensores internos.
- **Aislamiento en Windows.** Cada cuenta usa su propia base de datos, llaves y cach\xE9 local. Si el puerto preferido est\xE1 ocupado, Dagflow elige otro y protege el acceso a los flujos de cada instancia.
- **Zoom del editor.** Conserva el foco al acercar o alejar y guarda el zoom y el encuadre de cada flujo y supernodo por separado.
- **Ingestion Status y Send Email.** Permite incrustar el reporte de ingestas en el cuerpo del correo y verlo en la vista previa.

## Versi\xF3n 1.0.4

**Fecha de producci\xF3n:** 7 de diciembre de 2026.

- **Super nodos.** Ejecuta nodos internos por separado. Human Approval pausa y retoma la misma ejecuci\xF3n por la ruta elegida, conservando los pasos completados.
- **Compartir flujos.** Elige qu\xE9 archivos locales incluir en el ZIP. ZIP y JSON conservan la configuraci\xF3n de Azure DevOps, tambi\xE9n en Super nodos. Clona al importar con tu PAT.
- **Recorrido de ejecuci\xF3n.** Consulta la ruta seguida, los fallos y los logs de ejecuciones anteriores desde el canvas.
- **Python Project.** Valida el entorno virtual y pide vincular la contrase\xF1a de B\xF3veda al importar.
- **Consola.** Distingue informaci\xF3n, advertencias y errores por color en todos los nodos.
- **Editor.** Modo compacto, guardado al a\xF1adir el primer nodo y hasta cinco ramas en Flow Control.
- **Variables, conexiones y secretos.** Las ejecuciones usan los valores vigentes.
- **Atlas Generator.** Actualizado a 1.2.1.
- **Shell.** Modos CMD, PowerShell y Bash. Selecciona varios archivos .bat y comp\xE1rtelos en el ZIP del flujo.

## Versi\xF3n 1.0.3

**Fecha de producci\xF3n:** 10 de noviembre de 2026.

Esta versi\xF3n simplifica el arranque desde Kadabra, separa las dependencias de
Harbor y ofrece una ruta de env\xEDo compatible con el nuevo Outlook.

### Instalaci\xF3n y empaquetado de Windows

1. **Arranque desde los archivos restaurados.** Instala las dependencias con
   \`python -m pip install -r backend/requirements.txt\` y abre Dagflow con
   \`python ejecutar_dagflow.py\`. La instalaci\xF3n editable es opcional.
2. El repositorio incluye el paquete **Kadabra** y su decodificador \`.py\`.
   El decodificador reconstruye las carpetas y verifica la integridad de cada archivo.
3. El empaquetador admite \`empaquetar_dagflow.py --doctor\` y \`doctor\`. Verifica el
   entorno de compilaci\xF3n sin exigir una instalaci\xF3n editable de Dagflow ni Harbor.

### Harbor y Atlas Generator

4. **Harbor 1.0.4** se instala al ejecutar un nodo con la preparaci\xF3n autom\xE1tica
   activada. Dagflow reutiliza el entorno separado y mantiene su propia versi\xF3n de pandas.
5. Las migraciones de Harbor permiten configurar la zona de proceso de origen
   (\`process_zone\`) y la de destino (\`target_process_zone\`). Los flujos anteriores
   sin zona de destino reutilizan la de origen. Las descargas solo usan la de origen.
6. **Atlas Generator 1.2.0** se instala con las dependencias principales de Dagflow.

### Send Email

7. **Outlook cl\xE1sico** conserva el env\xEDo desde el equipo local. Para el **nuevo Outlook**,
   puedes seleccionar una conexi\xF3n Microsoft Graph y guardar su secreto en B\xF3veda.
8. El modo **Autom\xE1tico** prioriza Outlook cl\xE1sico y usa Graph cuando detecta que el
   cl\xE1sico no est\xE1 disponible antes del env\xEDo y hay una conexi\xF3n elegible. Si un intento
   deja el resultado sin confirmar, Dagflow no lo repite por otro canal.

**Para usar Graph:** necesitas un buz\xF3n autorizado por tu organizaci\xF3n. La prueba de
conexi\xF3n verifica la autenticaci\xF3n sin enviar correo. El env\xEDo directo admite adjuntos
menores de 3 MB por archivo y hasta 4 MB en la solicitud codificada.

### Python Project en loops

9. Las vueltas normales de un ciclo se distinguen de los reintentos. El nodo puede
   continuar en la siguiente vuelta despu\xE9s de un \xE9xito, mientras se conservan los
   bloqueos cuando un reintento real no tiene un punto seguro para continuar.

## Versi\xF3n 1.0.2

**Primera publicaci\xF3n:** 18 de septiembre de 2026.

La versi\xF3n 1.0.2 re\xFAne 194 mejoras, incluidas las incorporadas despu\xE9s de su
primera publicaci\xF3n. El resumen est\xE1 al final; los cambios se detallan por tema
y cada n\xFAmero describe una mejora concreta.

### Data Quality LZ

1. Nuevo nodo de Procesamiento para evaluar varias tablas en Impala, separado de Data Quality
   ETL y sin PSI. Controles de volumen, nulidad, promedio, dispersi\xF3n, ceros, negativos,
   rangos, categor\xEDas, extremos y diversidad aproximada.
2. Modo R\xE1pido: conexi\xF3n, tablas, controles y Ejecutar, sin asistente obligatorio. Detecta
   periodos disponibles y columnas compatibles; las opciones detalladas quedan en
   Personalizado y se conservan las configuraciones existentes.
3. Configuraci\xF3n personalizada por tabla, periodos y controles, selecci\xF3n masiva y paginada de
   columnas, umbrales y acciones de advertencia o fallo.
4. Consultas agregadas directas con IF, sin CASE, CTE ni subconsultas en FROM/WHERE; filtros
   f\xEDsicos obligatorios para esquemas resultados* y s_*.
5. Ejecuci\xF3n por bloques acotados, cancelaci\xF3n y timeout, m\xE1ximo dos consultas de calidad por
   DSN y perfiles hist\xF3ricos sin guardar registros de negocio.
6. Referencia reutilizable \xFAnicamente con confirmaci\xF3n expl\xEDcita de inmutabilidad. Los
   resultados incompletos no se convierten en OK; se conservan reportes ante fallos.
7. Data Quality LZ genera consolidado, HTML y CSV; Send Email puede incluir su tabla en el
   cuerpo del mensaje o adjuntar el informe.
8. **Evoluci\xF3n por per\xEDodo** permite revisar controles diarios, mensuales o anuales a lo largo
   de un rango.
9. El rango puede ser fijo o abarcar los \xFAltimos N per\xEDodos cerrados, calculados con la zona
   horaria de Bogot\xE1.
10. Se puede volver a la comparaci\xF3n de dos cortes sin perder reglas, columnas ni filtros
    configurados.
11. Cada corte consulta las particiones verificadas que le corresponden mediante SQL agregado.
    Esta modalidad evita lecturas de tablas completas.
12. Cada resultado se compara con el per\xEDodo calendario inmediatamente anterior; el primer
    corte aparece como l\xEDnea base.
13. Los per\xEDodos sin datos y las consultas fallidas quedan identificados en el resultado y no
    se presentan como \xE9xitos.
14. El dashboard muestra evoluci\xF3n de vol\xFAmenes y controles, selecci\xF3n de tabla y filtros de
    incidencias por per\xEDodo.
15. El consolidado, el CSV y el informe HTML incluyen los per\xEDodos del rango sin duplicar los
    indicadores generales.
16. Los l\xEDmites por ejecuci\xF3n son 60 per\xEDodos, 2.000 consultas y 250.000 resultados.
17. Los c\xE1lculos de calidad por varios per\xEDodos agrupan m\xE9tricas compatibles en menos
    consultas y evitan repetir lecturas de las mismas particiones.
18. La cancelaci\xF3n detiene el trabajo pendiente y actualiza el estado visible del nodo; una
    corrida detenida deja de aparecer como si continuara ejecut\xE1ndose.
19. La acci\xF3n **Queries** del men\xFA del nodo muestra el SQL lanzado por Data Quality LZ durante
    la corrida seleccionada, en orden y con hora de ejecuci\xF3n.
20. Cada consulta de esa vista se puede abrir y copiar al portapapeles. Las consultas de otras
    corridas no se mezclan con la seleccionada.
21. Los resultados de Ingestion Status y Data Quality LZ presentan una vista esencial en
    espa\xF1ol y permiten abrir los detalles t\xE9cnicos.
22. Los CSV usan encabezados y estados en espa\xF1ol y protegen las celdas cuando el texto de
    origen podr\xEDa interpretarse como f\xF3rmula.
23. El informe visual de Data Quality LZ muestra indicadores, distribuci\xF3n de estados y
    vol\xFAmenes por tabla.
24. Sus filtros permiten revisar incidencias junto con el cambio observado y el umbral
    configurado.
25. El cumplimiento excluye errores, controles informativos y no evaluables.
26. El informe utiliza las m\xE9tricas SQL ya calculadas, sin consultas adicionales a Impala ni
    descarga de filas de negocio.
27. Se habilita correctamente la previsualizaci\xF3n de resultados disponibles en Query LZ,
    Ingestion Status y Data Quality LZ; ya no depende de que el nodo pertenezca a la categor\xEDa
    ETL.

**L\xEDmite conocido:** el rendimiento depende del driver ODBC, Impala, la cantidad de
controles y el n\xFAmero de per\xEDodos elegidos.

### Ingestion Status

28. Consulta la \xFAltima ingesti\xF3n de una lista de tablas mediante la conexi\xF3n Impala ODBC y
    \`SHOW TABLE STATS\`, consolidando los resultados.
29. Detecta las columnas de partici\xF3n anteriores a \`#Rows\` y descarta los campos estad\xEDsticos
    posteriores, como archivos, tama\xF1o, formato o ubicaci\xF3n.
30. Reconoce \`ingestion_year\`, \`ingestion_month\`, \`ingestion_day\` y \`year\`, \`month\`, \`day\`,
    independientemente del orden de las columnas.
31. Construye la fecha en orden a\xF1o\u2013mes\u2013d\xEDa: \`yyyyMMdd\`, \`yyyyMM\` o \`yyyy\`, seg\xFAn la precisi\xF3n
    disponible. Evita interpretar mes\u2013a\xF1o como una fecha cronol\xF3gicamente ordenable.
32. Ya no exige una expresi\xF3n manual de fecha ni un campo de \u201Crezago permitido\u201D. La fecha de
    referencia sirve para calcular el rezago del consolidado.
33. Permite filtrar los resultados despu\xE9s de consultar las tablas y configurar timeout y
    tratamiento de errores de consulta.
34. Publica dataset, tabla HTML, texto y reporte HTML para otros nodos.
35. Se simplifica su uso desde Send Email: se puede seleccionar la tabla para incluirla en el
    cuerpo o adjuntar el reporte sin escribir expresiones t\xE9cnicas.
36. Se retira del inspector el aviso t\xE9cnico verde de detecci\xF3n autom\xE1tica.
37. **Ingestion Status** eval\xFAa el rezago de cada tabla en d\xEDas, meses o a\xF1os, seg\xFAn la
    precisi\xF3n de sus particiones.
38. En tablas mensuales o anuales espera el \xFAltimo per\xEDodo cerrado de forma predeterminada;
    tambi\xE9n puede exigir el per\xEDodo en curso.
39. Las fechas inv\xE1lidas o futuras no se presentan como una actualizaci\xF3n v\xE1lida. El per\xEDodo
    esperado queda visible y el antiguo c\xE1lculo en d\xEDas se conserva \xFAnicamente como
    diagn\xF3stico compatible con configuraciones anteriores.

**Alcance:** la fecha procede de las particiones. Una partici\xF3n existente o estad\xEDsticas
desactualizadas no garantizan que la carga est\xE9 completa.

### Loops y supernodos

40. Loop Start incorpora un rango mensual din\xE1mico con ambos extremos incluidos.
41. La configuraci\xF3n muestra cu\xE1ntas iteraciones tendr\xE1 el rango antes de ejecutar.
42. Se validan las fechas y el l\xEDmite de iteraciones. Las listas manuales de flujos anteriores
    siguen disponibles.
43. El loop mensual admite como extremos un per\xEDodo fijo, el mes actual, el anterior o una
    fecha relativa expresada como \xABHoy menos\xBB.
44. La vista previa muestra el rango mensual resuelto. Los extremos relativos se recalculan en
    Bogot\xE1 en cada ejecuci\xF3n.
45. Se corrigi\xF3 la validaci\xF3n de los l\xEDmites del loop para que una conexi\xF3n leg\xEDtima del flujo
    no impida ejecutar la regi\xF3n repetible.
46. Al iterar por una columna de un dataset, cada vuelta recibe \xFAnicamente las filas
    correspondientes al valor actual de esa columna.
47. Los nodos del cuerpo muestran su propio estado y progreso mientras se ejecutan. Un nodo
    **Wait**, por ejemplo, indica su avance sin depender de que el progreso aparezca
    \xFAnicamente en **Loop End**.
48. **Loop End** muestra el tiempo total transcurrido del ciclo y conserva la duraci\xF3n de cada
    iteraci\xF3n.
49. **Previsualizar iteraciones** permite consultar una tabla con n\xFAmero, valor, duraci\xF3n y
    estado de cada vuelta. Si hay muchas, se cargan en grupos.
50. Las variables \`***loop.item\`, \`***loop.index\` y \`***loop.total\` est\xE1n disponibles en la
    configuraci\xF3n de los nodos del cuerpo. **Python script** tambi\xE9n las resuelve dentro del
    contenido de los archivos que ejecuta.
51. El comportamiento del loop, sus variables y la vista de progreso se aplica igualmente
    cuando el ciclo est\xE1 dentro de un supernodo.
52. Consola individual disponible dentro del supernodo, desde cada tarjeta o su men\xFA de
    acciones, tanto para logs en vivo como para el historial del nodo.
53. La consola abierta antes del arranque descubre la ejecuci\xF3n autom\xE1ticamente; al cambiar de
    nodo se descartan eventos tard\xEDos de la consola anterior.
54. Las conexiones de retorno de un loop no admiten inserci\xF3n, para conservar la estructura
    del ciclo.

### Flow Control, aprobaci\xF3n y ejecuciones

55. **Flow Control:** permite dividir una l\xEDnea en dos o tres ramas de ejecuci\xF3n o unir dos o
    tres l\xEDneas antes de continuar. No mezcla datasets: coordina ejecuciones.
56. En modo uni\xF3n se puede exigir que todas las entradas terminen correctamente o esperar a
    que todas finalicen, aunque alguna falle. Esta \xFAltima opci\xF3n no convierte un proceso
    fallido en exitoso.
57. **Human Approval:** permite detener una ruta para recibir una aprobaci\xF3n o rechazo del
    usuario, con el contexto y comentario configurados.
58. La aprobaci\xF3n pendiente queda asociada a su ejecuci\xF3n; una rama independiente puede
    continuar mientras otra espera la decisi\xF3n.
59. Flow Control, Human Approval e Ingestion Status conservan nombres consistentes en la
    biblioteca y ayudas en espa\xF1ol.
60. Los nodos de control pueden encontrar datasets producidos antes de ellos siguiendo las
    conexiones del flujo.
61. Si hay varios datasets distintos disponibles, el nodo permite elegir cu\xE1l utilizar.
62. Las ramas independientes pueden avanzar en paralelo, tambi\xE9n dentro de supernodos.
63. La capacidad predeterminada permite ejecutar hasta ocho nodos concurrentes, seg\xFAn los
    recursos y dependencias del flujo.
64. Se corrigen interferencias visuales entre ejecuciones simult\xE1neas, para que iniciar otro
    nodo \u2014incluido otro Harbor\u2014 no reinicie el progreso ni la terminal del primero.
65. Se mantienen separados los tiempos, estados y registros de cada nodo y ejecuci\xF3n,
    incluidos los resultados de corridas parciales.
66. Se refuerza el manejo de actualizaciones fuera de orden y de resultados hist\xF3ricos para
    evitar que sustituyan incorrectamente un estado m\xE1s reciente.
67. Los nodos reutilizados muestran la duraci\xF3n de su ejecuci\xF3n original, en milisegundos,
    segundos o minutos, en lugar del tiempo casi nulo de reutilizar.
68. **Reutilizado** aparece \xFAnicamente durante la ejecuci\xF3n que est\xE1 usando ese resultado.
    Cuando termina, queda el estado exitoso y su duraci\xF3n original.
69. Se separan etiqueta y duraci\xF3n en la barra para evitar recortes, incluso con tiempos
    largos, diferentes densidades del canvas y distintos niveles de zoom.
70. Al salir y volver al flujo se recupera el \xFAltimo estado v\xE1lido de cada nodo, incluidos
    nodos internos de supernodos y resultados de varias corridas parciales.
71. Agregar o mover un nodo no oculta por s\xED solo los resultados de ramas ajenas. Un fallo
    posterior no se sustituye por un \xE9xito hist\xF3rico anterior.
72. Se conserva la duraci\xF3n a trav\xE9s de reutilizaciones sucesivas y, para los nuevos
    registros, aunque posteriormente se elimine la ejecuci\xF3n de origen.
73. Si un registro antiguo no permite determinar la duraci\xF3n original, se muestra \`\u2014\` en lugar
    de inventar un tiempo.
74. Se prioriza la duraci\xF3n medida por el backend al mostrar nodos terminados, evitando
    diferencias de 1 ms al convertir las fechas en el navegador.
75. El listado de ejecuciones simult\xE1neas del canvas cuenta solo las corridas que siguen en
    marcha; las finalizadas o pausadas dejan de figurar como activas.
76. **Human Approval** muestra las acciones **Aprobar** y **Rechazar** en la tarjeta del nodo
    cuando la corrida llega al punto de decisi\xF3n.
77. Al reiniciar **Human Approval**, la solicitud y la decisi\xF3n pendientes se asocian a la
    nueva corrida. No se reutiliza una aprobaci\xF3n anterior.

**Concurrencia:** la cantidad efectiva de nodos en paralelo depende de los recursos,
las dependencias del flujo y los servicios externos.

### Editor visual, par\xE1metros y Wait

78. Al arrastrar un nodo de la biblioteca sobre una conexi\xF3n compatible, la conexi\xF3n se
    resalta y el nodo se inserta entre sus dos extremos al soltarlo.
79. Las conexiones de entrada y salida se crean autom\xE1ticamente. La inserci\xF3n tambi\xE9n funciona
    dentro de supernodos.
80. Si falta espacio, el editor desplaza los nodos siguientes lo necesario para alojar el
    nuevo, con una separaci\xF3n acorde a la de sus vecinos.
81. La cabecera conserva **Editor visual**, la cantidad de nodos y conexiones y el estado de
    la ejecuci\xF3n juntos, tambi\xE9n mientras el flujo est\xE1 activo.
82. Las acciones del canvas se distribuyen entre la barra superior y la barra de herramientas
    para mantenerlas visibles en pantallas m\xE1s estrechas.
83. Los par\xE1metros del flujo ocupan menos altura y permiten revisar m\xE1s valores a la vez sin
    desplegar una tarjeta grande por cada uno.
84. El nombre del flujo gana jerarqu\xEDa con mayor peso tipogr\xE1fico y un acento discreto,
    conservando la altura de la cabecera en ambos temas.
85. Las acciones del canvas se adaptan al ancho disponible para conservar accesibles
    **Ejecutar**, **Reiniciar** y **Detener**.
86. Cambiar la configuraci\xF3n de ejecuci\xF3n invalida el resultado previo del nodo afectado,
    evitando tener que reiniciarlo manualmente para aplicar los cambios.
87. Si se modifica un campo mientras se est\xE1 guardando, el editor no da por guardado ese
    cambio reciente hasta que tambi\xE9n se haya enviado.
88. Los cambios r\xE1pidos del mismo flujo se guardan en orden: una versi\xF3n anterior no
    sobrescribe la m\xE1s reciente. Esto no detiene otros flujos ni la ejecuci\xF3n de nodos.
89. Al salir y volver despu\xE9s de guardar o reiniciar resultados, el editor carga el estado
    actualizado en lugar de recuperar una copia anterior.
90. Al guardar, cancelar, cambiar de nodo o recargar no se pierde un cambio confirmado ni
    reaparece un borrador descartado.
91. El campo se puede vaciar mientras se edita, sin reintroducir un cero.
92. La unidad seleccionada \u2014segundos, minutos u horas\u2014 no cambia al borrar o modificar el
    n\xFAmero.
93. Se admiten decimales y los botones r\xE1pidos eligen duraci\xF3n y unidad coherentes.
94. Un cero expl\xEDcito es v\xE1lido; vac\xEDo, negativos y valores no finitos impiden guardar o
    ejecutar hasta corregirlos.
95. Cancelar descarta el borrador y otro nodo no hereda la edici\xF3n anterior.
96. Ejecutar desde el inspector utiliza la duraci\xF3n reci\xE9n editada sin exigir un guardado
    separado. Internamente se conserva el contrato en segundos.
97. Los editores SQL, Python y JSON separan actualizaciones externas de la edici\xF3n manual y
    del historial de deshacer, evitando duplicaci\xF3n de contenido y contaminaci\xF3n al cambiar de
    archivo o nodo.

### Send Email

98. Permite seleccionar uno o varios archivos del equipo, adem\xE1s de los reportes generados por
    nodos anteriores.
99. Se corrige el selector que dejaba inhabilitados documentos de uso habitual. Se admiten,
    entre otros, \`.txt\`, \`.doc\`, \`.msg\`, \`.csv\`, \`.png\`, \`.jpg\`, \`.xls\` y \`.xlsx\`, sujetos a
    las validaciones del archivo y del env\xEDo.
100. Se mantiene el bloqueo de ejecutables y scripts, incluidos \`.exe\`, \`.bat\`, \`.py\` y
     \`.ps1\`, as\xED como otros tipos de riesgo definidos por la aplicaci\xF3n.
101. Se valida tambi\xE9n en el backend; cambiar el nombre de un ejecutable no convierte su
     contenido en un adjunto aceptable.
102. Se conservan controles sobre tama\xF1o total, archivos sospechosos y env\xEDo de adjuntos a
     dominios externos. La selecci\xF3n del archivo no omite esos controles.
103. Los reportes de nodos anteriores se adjuntan seg\xFAn la selecci\xF3n del usuario; no se
     agregan todos autom\xE1ticamente por estar conectados.
104. Nueva opci\xF3n **Personalizar por resultado**: permite configurar mensaje de \xE9xito, mensaje
     de fallo o ambos dentro del mismo nodo.
105. Cada mensaje dispone de asunto, cuerpo HTML/texto, tablas incrustadas y adjuntos propios,
     con previsualizaci\xF3n.
106. **Compartir destinatarios** permite usar las mismas listas o definir destinatarios
     diferentes para \xE9xito y fallo, incluidos Para, CC y BCC. Por ejemplo: negocio cuando
     termina bien y soporte cuando falla.
107. Se conservan los borradores al desactivar un mensaje, volver al modo \xFAnico o alternar
     entre destinatarios compartidos e independientes.
108. El resultado se eval\xFAa sobre las entradas relacionadas con el correo. Una rama
     independiente no determina su mensaje ni impone una espera ajena.
109. Se reconoce el fallo original aunque existan nodos intermedios omitidos por ese error.
     Las decisiones FALSE v\xE1lidas de Sensor o Branch no son fallos.
110. Solo se resuelven los par\xE1metros y archivos del mensaje seleccionado; un reporte
     inexistente del otro mensaje no impide el env\xEDo.
111. Se conserva la compatibilidad con los correos existentes en modo de mensaje \xFAnico. Las
     notificaciones no cambian a exitoso el proceso que fall\xF3.
112. Los correos HTML muestran resumen y estados; pueden adjuntar el informe. Priorizan hasta
     30 controles, mientras el dashboard muestra hasta 100 incidencias. El consolidado y el
     CSV conservan el detalle completo.

**Seguridad de adjuntos:** Dagflow aplica validaciones al seleccionar y enviar archivos;
estas no sustituyen las pol\xEDticas de seguridad de cada organizaci\xF3n.

### Python script, Shell y registros

113. Shell vuelve a la biblioteca como nodo de Procesamiento y permite programar hasta 25
     sentencias, una por l\xEDnea, con ejecuci\xF3n secuencial y parada en el primer c\xF3digo de
     salida fallido.
114. Cada paso se lanza directamente como proceso, sin Bash, PowerShell, CMD ni \`shell=True\`.
     Las operaciones internas seguras \`cd\`, \`dir\`, \`pwd\` y \`echo\` permiten navegar, listar y
     diagnosticar conservando la carpeta entre l\xEDneas.
115. Lista blanca administrada por la instalaci\xF3n, lista negra de defensa adicional, carpeta
     restringida a ra\xEDces aprobadas y l\xEDmites de tama\xF1o y cantidad.
116. Se bloquean rutas de ejecutables, scripts e int\xE9rpretes, pipes, redirecciones,
     encadenamiento, sustituci\xF3n de comandos, descargas y utilidades destructivas.
117. En Windows se habilitan consultas locales de solo lectura como \`ipconfig\`, \`systeminfo\`,
     \`tasklist\` y \`where\`, con acceso remoto y credenciales bloqueados.
118. AWS CLI puede iniciar sesi\xF3n mediante \`aws sso login\` con cualquier perfil o sesi\xF3n
     configurada. Otros subcomandos AWS y opciones que redirigen endpoints, debilitan SSL o
     exponen trazas de autenticaci\xF3n permanecen bloqueados.
119. El formulario muestra pasos, bloqueos y comandos autorizados antes de ejecutar; la
     consola identifica cada paso y conserva stdout/stderr del proceso.
120. Python script resuelve rutas relativas desde el directorio de trabajo configurado y
     conserva las rutas originales cuando ejecuta varios archivos.
121. La previsualizaci\xF3n de consola muestra la salida que imprime el script. Si falla, tambi\xE9n
     muestra el error necesario para entender el fallo.
122. Los mensajes internos de Dagflow y el c\xF3digo usado para lanzar Python ya no llenan esa
     previsualizaci\xF3n.
123. La consola conserva el aislamiento por nodo y corrida mientras se actualiza en vivo.
124. Se corrigen p\xE9rdidas de contenido en l\xEDneas de log extensas: se dividen sin descartar
     texto.
125. Al terminar una ejecuci\xF3n, la consola muestra tambi\xE9n los \xFAltimos registros guardados
     antes de cerrar la vista en vivo.
126. Se mejora la lectura y recuperaci\xF3n de registros en vivo y del historial, manteniendo el
     aislamiento por nodo y ejecuci\xF3n.
127. Se corrige la resoluci\xF3n de las salidas TRUE/FALSE del Sensor en campos parametrizados y
     en Run CDP Job. Se preservan listas cuando son un valor completo y se renderizan
     adecuadamente cuando est\xE1n dentro de texto.
128. Se refuerza la resoluci\xF3n de salidas de dependencias reutilizadas durante ejecuciones
     parciales, frente a errores de referencias faltantes como \`output_path\`. No se toma
     arbitrariamente una salida antigua de otra ejecuci\xF3n.

### Atlas Generator

129. La interfaz PyQt6 se inicia en un proceso separado, con aislamiento de rutas Python/Qt
     para reducir conflictos con Dagflow empaquetado.
130. Dagflow reconoce los lanzadores de consola y de interfaz gr\xE1fica de Atlas.
131. Dagflow detecta YAML guardados en el \xE1rea supervisada y permite confirmar si se desea
     usar esa ruta para configurar el nodo.
132. Se valida el YAML antes de sustituir la configuraci\xF3n vigente; uno inv\xE1lido no reemplaza
     la ruta anterior.
133. Se conserva el seguimiento de la sesi\xF3n al cerrar y reabrir el inspector dentro de la
     misma pesta\xF1a, separado por flujo y nodo.
134. Se corrigen par\xE1metros que pod\xEDan revertirse y se informa la terminaci\xF3n anormal del
     proceso. Una lectura lenta de archivos no bloquea otras sesiones.
135. Atlas puede localizar el entorno del comando \`atlas\` o usar el Python seleccionado para
     abrir su interfaz.
136. **Abrir Atlas** comprueba el entorno de Python de la interfaz PyQt6 y puede preparar un
     entorno aislado cuando falta. Tambi\xE9n permite elegir un Python donde Atlas ya est\xE9
     instalado.

### Harbor

137. \`partial\` y \`skipped\` devueltos por Harbor se consideran trabajo incompleto y marcan
     fallo, aunque la biblioteca termine sin lanzar una excepci\xF3n.
138. Se normalizan may\xFAsculas y espacios. En cargas por lote, un resultado incompleto impide
     presentar el conjunto como exitoso.
139. La interpretaci\xF3n se aplica tanto al ejecutor local como al runner exportado, y se
     propaga al flujo y a la selecci\xF3n del correo de fallo.
140. Abrir el inspector ya no selecciona autom\xE1ticamente la primera conexi\xF3n.
141. Cambiar temporalmente entre migraci\xF3n y descarga conserva destino, conexi\xF3n y referencia
     al secreto, aunque esos campos est\xE9n ocultos en esa operaci\xF3n.
142. Se preservan particiones, opciones adicionales y booleanos expl\xEDcitos, como desactivar la
     instalaci\xF3n/actualizaci\xF3n de Harbor.
143. Se registra la versi\xF3n de \`harbor-transporter\` y se a\xF1ade orientaci\xF3n cuando el reporte
     devuelve \`skipped\`, conservando el motivo devuelto por la biblioteca.
144. Un reintento conserva el destino y la configuraci\xF3n de Harbor.

**L\xEDmite conocido:** la causa de algunos reintentos que devuelven \`skipped\` despu\xE9s
de una carga fallida sigue en investigaci\xF3n.

### Apariencia y accesibilidad

145. El tema oscuro diferencia mejor el fondo, los paneles, las tarjetas y las acciones del
     canvas mediante superficies y contrastes m\xE1s claros.
146. El tema claro aplica la misma jerarqu\xEDa entre fondo, paneles, nodos y controles, con
     bordes y estados m\xE1s f\xE1ciles de distinguir.
147. Sombras y brillos m\xE1s moderados, controles del canvas m\xE1s legibles y barras de progreso
     completado en un verde m\xE1s profundo y legible en ambos temas.
148. Inspector m\xE1s claro, con informaci\xF3n t\xE9cnica secundaria menos prominente.
149. Fuente de los nombres de nodos ajustada y espacio para tres l\xEDneas completas, separado de
     la barra de progreso, sin cambiar las conexiones del canvas.
150. Mejoras de foco, acceso por teclado, nombres accesibles y adaptaci\xF3n a pantallas
     peque\xF1as. No se declara una certificaci\xF3n integral de accesibilidad.

### Rendimiento, instalaci\xF3n y manual

151. Se unifica la zona de presentaci\xF3n y calendarizaci\xF3n en **Bogot\xE1, UTC\u22125**, para evitar
     depender de UTC o de la zona configurada en el navegador.
152. Se ajustan tambi\xE9n relojes del canvas, vistas del Sensor y fechas de reportes. Esto no
     requiere reinterpretar los timestamps hist\xF3ricos como hora local.
153. Se optimiza la carga inicial de las vistas de flujos mediante respuestas consolidadas y
     se reutilizan consultas de inspecci\xF3n ETL de corta duraci\xF3n.
154. Se limita la inspecci\xF3n de esquemas a las fuentes necesarias de la selecci\xF3n, reduciendo
     trabajo ajeno y recuperando columnas requeridas por Join y otros constructores.
155. Las comprobaciones simult\xE1neas de resultados reutilizados ya no interfieren entre s\xED ni
     eliminan archivos ajenos del cach\xE9.
156. La vista del orquestador sigue disponible cuando faltan datos opcionales de recuperaci\xF3n
     en su respuesta.
157. El ejecutable usa el frontend que corresponde a su compilaci\xF3n y verifica su integridad
     antes de iniciarse.
158. La preparaci\xF3n de archivos conserva los recursos del frontend sin cambios de formato que
     puedan impedir su carga en Windows.
159. El autodiagn\xF3stico detecta archivos incompletos o modificados y evita iniciar una
     compilaci\xF3n inv\xE1lida.
160. La reparaci\xF3n de archivos se limita a diferencias de formato que coinciden con la versi\xF3n
     verificada; no reemplaza contenido alterado.
161. Manual de autoservicio ampliado a 43 nodos y configuraci\xF3n de instalaci\xF3n documentada
     para Windows y desarrollo local.
162. Incluye adjuntos, correos por resultado, aprobaci\xF3n humana, ingestas, Atlas, paralelismo,
     reutilizaci\xF3n, recuperaci\xF3n y actualizaci\xF3n de la aplicaci\xF3n.
163. B\xFAsqueda con varios t\xE9rminos y tildes, enlaces directos, progreso de lectura e impresi\xF3n
     completa. El manual no depende de recursos remotos.
164. La instalaci\xF3n incluye el frontend compilado y comprueba su integridad; no requiere
     Node.js para utilizar la aplicaci\xF3n.
165. La versi\xF3n 1.0.2 aparece de forma consistente en la aplicaci\xF3n, el backend, el instalador
     y el manual.

### Edici\xF3n de conexiones

166. Al eliminar una cadena de nodos conectados, el editor ofrece unir los extremos restantes
     y cerrar el espacio visual. Tambi\xE9n permite eliminar sin reconectar o cancelar; en rutas
     ambiguas evita crear conexiones autom\xE1ticas. Si se elimina Loop Start, la confirmaci\xF3n
     incluye el Loop End correspondiente para no dejar un ciclo incompleto. Al eliminar todos
     los nodos del cuerpo de un loop, une directamente Loop Start con Loop End. Funciona dentro
     de supernodos.

### Fiabilidad de ejecuci\xF3n

167. Al detener una corrida, sus nodos permanecen ocupados hasta que termina el proceso que
     cierra consultas y tareas en curso. As\xED, una nueva corrida no se superpone con trabajo
     anterior; si no hay un proceso activo, los recursos se liberan de inmediato.
168. La consola de Python script conserva cada l\xEDnea impresa completa aunque Python la env\xEDe
     en varios fragmentos. El ajuste tambi\xE9n cubre scripts dentro de loops y supernodos.
169. La vista **Queries** de Data Quality LZ muestra el tiempo total de cada consulta de la
     corrida, incluida la espera por capacidad, para identificar los cortes o controles lentos.
170. Data Quality LZ muestra controles finalizados sobre el total y tiempo transcurrido en la
     barra del nodo. El contador suma controles por tabla y per\xEDodo; avanza solo al terminar su
     evaluaci\xF3n, aunque varias m\xE9tricas se resuelvan juntas en una consulta agregada.
171. La barra de Data Quality LZ identifica la tabla actual y, en evoluci\xF3n, el per\xEDodo actual.
     El contador visible muestra los controles terminados de esa tabla y per\xEDodo, mientras el
     porcentaje de llenado conserva el avance de toda la ejecuci\xF3n.
172. En la biblioteca del editor, Shell aparece al final de Procesamiento y Super nodo al final
     de Control para facilitar la exploraci\xF3n de los nodos m\xE1s usados en cada secci\xF3n.
173. Los controles para mostrar nombres de conexiones y ocultar el mapa de nodos quedan juntos
     en la barra del editor. Sus iconos y los de las dem\xE1s acciones son m\xE1s f\xE1ciles de distinguir.
174. Arrastrar un nodo de la biblioteca sobre una conexi\xF3n vuelve a insertarlo de forma fiable
     en Safari, incluso antes de un Loop Start que itera una columna. El editor mantiene la
     referencia al dataset original y respeta Escape para cancelar el arrastre.
175. Un nodo existente sin conexiones tambi\xE9n puede arrastrarse sobre una l\xEDnea para insertarlo
     entre sus extremos, incluso dentro de un supernodo. La l\xEDnea se resalta y el signo **+**
     permanece visible por encima del nodo durante el arrastre; al soltarlo, se crean ambas
     conexiones y se conserva el mismo nodo.
176. **Ordenar** separa los recorridos independientes, centra las bifurcaciones y respeta el
     tama\xF1o de cada nodo para que las tarjetas no se superpongan.
177. **Conectar y eliminar** tambi\xE9n permite retirar una cadena que termina en Branch cuando
     solo su salida verdadera est\xE1 conectada; las selecciones con varias rutas siguen protegidas.
178. Los registros de ejecuci\xF3n muestran inicialmente los eventos \xFAtiles y los errores, sin
     l\xEDneas internas de XCom, preparaci\xF3n del runtime, registro de datasets ni m\xE9tricas
     rutinarias. **Ver detalles t\xE9cnicos** permite consultar el registro completo.
179. La configuraci\xF3n de Shell admite respuestas incompletas sobre comandos autorizados sin
     interrumpir la pantalla del editor.
180. Al abrir una ejecuci\xF3n desde un flujo, **Volver al flujo** regresa al mismo flujo y a la
     pesta\xF1a de origen. Los accesos desde la lista general mantienen **Volver a Ejecuciones**.
181. **Volver al flujo** se presenta como un bot\xF3n m\xE1s visible y f\xE1cil de pulsar en el detalle
     de la ejecuci\xF3n.

### Pulido visual del editor

182. El resumen de ejecuci\xF3n muestra el porcentaje junto a una barra m\xE1s legible, mantiene
     duraci\xF3n y nodos completados a la vista con m\xE1s espacio entre indicadores y deja el
     identificador de la corrida en segundo plano.
183. Los nodos en ejecuci\xF3n tienen un destello c\xE1lido m\xE1s visible que recorre el borde, sin cambiar
     su tama\xF1o ni su contenido. El efecto se detiene con la preferencia de movimiento reducido.
184. Las insignias, el dashboard y las consolas distinguen de forma consistente ejecuci\xF3n,
     \xE9xito, fallo y cancelaci\xF3n. El resumen del canvas usa \xABpendientes\xBB y, durante una corrida,
     la cabecera principal muestra los conteos estructurales sin repetir el estado operativo.
     La insignia \xABEjecutando\xBB cabe completa dentro de la tarjeta del nodo.
185. El progreso general de un loop conserva el avance de las vueltas terminadas al iniciar
     la siguiente. El porcentaje del editor y del detalle de ejecuci\xF3n ya no retrocede cuando
     los nodos internos vuelven a pendiente; \xABCompletados\xBB cuenta los nodos que han finalizado
     todas sus vueltas.
186. Los nodos dentro de un loop muestran su estado real en cada vuelta. Al pasar a la siguiente
     iteraci\xF3n dejan de aparecer como \xABReintento\xBB; esa etiqueta se reserva para repeticiones fuera
     del loop.
187. Los registros de ejecuci\xF3n mantienen contraste legible en el tema claro, incluso para la
     salida de los scripts y los colores ANSI, sin alterar su apariencia en el tema oscuro.
188. Las tarjetas de Proyectos muestran \xABActualizado\xBB y, debajo, la fecha y hora completas,
     sin cortar el dato cuando aparece junto al bot\xF3n del orquestador.

### Configuraci\xF3n de nodos

189. Python Project puede ejecutar un archivo \`.py\` elegido dentro de cualquier estructura de
     carpetas del proyecto, con argumentos propios del nodo. Los proyectos existentes conservan
     su punto de entrada; los proyectos nuevos pueden crearse sin uno y elegir el archivo en el
     nodo. La ruta se valida antes de ejecutar para mantenerla dentro del proyecto. Si el c\xF3digo
     necesita instalarse como paquete, el nodo permite activar esa opci\xF3n.
190. La configuraci\xF3n de Send Email separa la elecci\xF3n del tipo de correo, los destinatarios y
     el mensaje. En el modo por resultado, cada tarjeta permite seleccionar y activar el correo
     de \xE9xito o de fallo; las ayudas repetidas se reducen y CC/CCO se identifican con claridad.
191. Harbor permite elegir la contrase\xF1a OnPrem de B\xF3veda al descargar desde CDP. La misma
     selecci\xF3n se usa durante la ejecuci\xF3n local y en los proyectos exportados.

### Interfaz de flujos

192. Las acciones para crear flujos, proyectos, conexiones y otros recursos comparten un bot\xF3n
     de 44 px, con icono y tipograf\xEDa legibles y estados de foco, pulsaci\xF3n y deshabilitado
     consistentes en ambos temas.

### Inicio en Windows

193. La ventana de inicio separa mejor el t\xEDtulo de la versi\xF3n y muestra la fecha
     \xAB25 de septiembre de 2026\xBB.
194. El pie de la ventana de Windows muestra un estado m\xE1s f\xE1cil de reconocer, destaca
     \xABAbrir en el navegador\xBB y agrupa el puerto con \xABAplicar y reiniciar\xBB. Al estar listo,
     reemplaza la barra de progreso por una confirmaci\xF3n visual; durante el inicio y ante
     errores, el estado sigue visible.

### Resumen de la versi\xF3n 1.0.2

**Calidad de datos LZ.** Se incorpor\xF3 un nodo para evaluar varias tablas de
Impala con controles de volumen, nulidad, distribuci\xF3n y valores at\xEDpicos.
Ahora puede mostrar la evoluci\xF3n diaria, mensual o anual, identificar per\xEDodos
sin datos y comparar cada corte con el anterior. Las consultas se agrupan y
limitan, se pueden revisar y copiar por corrida junto con el tiempo total de
cada consulta. La barra identifica la tabla y el per\xEDodo actuales, muestra
controles terminados en ese corte y tiempo transcurrido; la cancelaci\xF3n
actualiza el estado visible del nodo.

**Seguimiento de ingestas e informes.** Ingestion Status calcula el rezago
seg\xFAn particiones diarias, mensuales o anuales, y muestra el per\xEDodo esperado
sin presentar fechas inv\xE1lidas como cargas actuales. Sus resultados y los de
Data Quality LZ se leen en espa\xF1ol, se pueden previsualizar y compartir como
tabla, CSV, informe HTML o correo, con las incidencias y umbrales explicados.

**Loops con datos y tiempos propios.** Loop Start admite listas y rangos
mensuales din\xE1micos. Cuando itera una columna, cada vuelta recibe solo las
filas de su valor; las variables como \`***loop.item\` tambi\xE9n llegan a Python
script. Los nodos internos muestran su progreso y Loop End re\xFAne el tiempo
total y una tabla con el valor, estado y duraci\xF3n de cada iteraci\xF3n. Esto
funciona igualmente dentro de supernodos. El progreso general no retrocede al
empezar otra vuelta y los nodos internos muestran \xABEjecutando\xBB, no \xABReintento\xBB,
cuando avanzan a la siguiente iteraci\xF3n.

**Control del flujo y aprobaci\xF3n.** Flow Control divide o re\xFAne ramas seg\xFAn
las condiciones configuradas. Human Approval detiene la ruta que necesita una
decisi\xF3n y muestra Aprobar o Rechazar directamente en el nodo; reiniciar crea
una solicitud ligada a la corrida nueva. Las dem\xE1s ramas pueden seguir
avanzando cuando no dependen de esa aprobaci\xF3n.

**Ejecuciones m\xE1s confiables.** Las ramas independientes trabajan en paralelo
y mantienen separados estados, tiempos y registros. El contador de ejecuciones
simult\xE1neas muestra solo las que siguen activas. Al regresar a un flujo se
restauran los resultados v\xE1lidos, incluidos los de supernodos; un resultado
reutilizado conserva la duraci\xF3n de su ejecuci\xF3n original. Al detener una
corrida, Dagflow espera a que termine el proceso en curso antes de liberar los
nodos. Al consultar una ejecuci\xF3n desde un flujo, el regreso conserva ese flujo
y su pesta\xF1a.

**Edici\xF3n del canvas.** Se puede soltar un nodo de la biblioteca o mover un
nodo existente sin conexiones sobre una l\xEDnea para insertarlo entre sus dos
extremos. El editor crea las nuevas conexiones y abre el espacio necesario con
una separaci\xF3n acorde al resto del flujo. Al ordenar, separa los recorridos y
evita que los nodos se superpongan. Al borrar una cadena conectada, se pueden unir los extremos y
cerrar el hueco con una sola acci\xF3n. Se puede dejar Loop Start conectado
directamente con Loop End al retirar todo el cuerpo del ciclo. La inserci\xF3n y
la eliminaci\xF3n con reconexi\xF3n tambi\xE9n funcionan dentro de supernodos. La
cabecera conserva juntos el t\xEDtulo, el conteo de nodos y el estado de
ejecuci\xF3n; las acciones y par\xE1metros ocupan menos espacio.

**Proyectos Python sin estructura fija.** Python Project puede ejecutar un
archivo \`.py\` elegido dentro de cualquier carpeta del proyecto y pasarle
argumentos. Ya no exige \`paquete.ejecucion\`: se puede crear el proyecto sin
punto de entrada y elegir el archivo en cada nodo. Los proyectos existentes
conservan su forma de ejecuci\xF3n; cuando hace falta, se puede instalar el
proyecto como paquete desde el nodo.

**Scripts, Shell y registros.** Python script resuelve rutas relativas y
variables del loop. Su consola muestra la salida del script y el error \xFAtil
si falla, sin partir las l\xEDneas impresas. Los registros extensos y en vivo se
conservan completos y aislados por corrida. La vista oculta inicialmente el
ruido t\xE9cnico y permite recuperarlo para diagn\xF3stico. El nodo Shell ejecuta
pasos secuenciales con comandos y carpetas permitidos expl\xEDcitamente.

**Correo y Harbor.** Send Email admite adjuntos locales validados y permite
definir por separado contenido, destinatarios y archivos para \xE9xito y fallo,
con una configuraci\xF3n m\xE1s clara y sin perder las configuraciones anteriores.
Harbor presenta los resultados \`partial\` y \`skipped\` como trabajo incompleto,
conserva su configuraci\xF3n entre operaciones y comunica el motivo disponible de
un reintento omitido. La descarga desde CDP admite la misma contrase\xF1a OnPrem de B\xF3veda.

**Atlas Generator.** La interfaz PyQt6 se abre desde el nodo en un proceso
separado. Dagflow detecta el entorno de Atlas, permite seleccionar otro Python
y puede preparar un entorno aislado cuando falta la interfaz. Los YAML
guardados se detectan, se validan antes de usarse y no reemplazan una
configuraci\xF3n v\xE1lida si contienen errores.

**Experiencia e instalaci\xF3n.** Los temas claro y oscuro distinguen mejor
paneles, nodos, estados y controles. El resumen del editor muestra el porcentaje
de avance y los nodos activos se reconocen por un destello c\xE1lido en el borde.
Las fechas visibles usan la zona horaria de Bogot\xE1 y se redujo trabajo
innecesario al cargar flujos y esquemas. El manual cubre los 43 nodos; el
paquete incluye el frontend compilado y verifica su integridad para evitar
iniciar una instalaci\xF3n incompleta.
`;function P(a){const n=[];let o=[],s=[],r=null;const i=()=>{o.length&&n.push({kind:"paragraph",text:o.join(" ")}),o=[]},c=()=>{s.length&&n.push({kind:"list",start:r,items:s}),s=[]};for(const t of a.split(/\r?\n/)){if(t.startsWith("# "))continue;const u=/^(#{2,3})\s+(.+)$/.exec(t),d=/^(?:(\d+)\.|-) (.+)$/.exec(t);if(u)i(),c(),n.push({kind:"heading",level:u[1].length,text:u[2]});else if(d){i();const p=d[1]===void 0?null:Number(d[1]);s.length&&r===null!=(p===null)&&c(),s.length||(r=p),s.push(d[2])}else t.trim()?s.length&&/^\s{2,}/.test(t)?s[s.length-1]+=` ${t.trim()}`:(c(),o.push(t.trim())):(i(),c())}return i(),c(),n}function v(a){return a.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((n,o)=>n.startsWith("**")&&n.endsWith("**")?e.jsx("strong",{children:n.slice(2,-2)},o):n.startsWith("`")&&n.endsWith("`")?e.jsx("code",{className:"rounded bg-bg-input px-1 py-0.5 font-mono text-[0.9em]",children:n.slice(1,-1)},o):n)}const w=P(C);function N(){return e.jsx("section",{className:"rounded-lg border border-line bg-bg-panel px-5 py-6 shadow-card sm:px-8",children:e.jsxs("div",{className:"mx-auto max-w-4xl",children:[e.jsx("h2",{className:"text-2xl font-bold text-ink-primary",children:e.jsx(l,{es:"Novedades de Dagflow",en:"What's new in Dagflow"})}),e.jsx("p",{className:"mt-1 text-sm text-ink-secondary",children:e.jsx(l,{es:"Cambios y l\xEDmites conocidos de cada versi\xF3n.",en:"Changes and known limitations for each release."})}),e.jsx("article",{className:"mt-6 space-y-3",children:w.map((a,n)=>{if(a.kind==="heading")return a.level===2?e.jsx("h3",{className:"mt-10 border-b border-line pb-2 text-xl font-bold text-ink-primary first:mt-0",children:a.text},n):e.jsx("h4",{id:a.text.startsWith("Resumen de la versi\xF3n 1.0.2")?"resumen-version-102":void 0,className:"mt-7 scroll-mt-6 text-base font-bold text-ink-primary",children:a.text},n);if(a.kind==="list"){const o=a.items.map((r,i)=>e.jsx("li",{children:v(r)},i)),s="space-y-2 pl-7 text-sm leading-6 text-ink-secondary marker:font-semibold marker:text-brand-500";return a.start===null?e.jsx("ul",{className:`list-disc ${s}`,children:o},n):e.jsx("ol",{start:a.start,className:`list-decimal ${s}`,children:o},n)}return e.jsx("p",{className:"text-sm leading-6 text-ink-secondary",children:v(a.text)},n)})})]})})}function R(){const a=g(),[n]=f(),o=L(n.get("section")),s=o?`${m}#${o}`:m,[r,i]=j.useState("manual");return e.jsxs("div",{className:"min-h-[calc(100vh-2rem)]",children:[e.jsx(x,{title:a("Ayuda y manual de usuario","Help and user manual"),subtitle:a("Manual de uso y novedades de Dagflow.","User manual and Dagflow release notes."),actions:r==="manual"?e.jsxs(e.Fragment,{children:[e.jsxs("button",{type:"button",className:"btn-primary",onClick:()=>window.dispatchEvent(new Event(b)),children:[e.jsx(E,{className:"h-4 w-4"}),e.jsx(l,{es:"Gu\xEDa inicial",en:"Getting started guide"})]}),e.jsxs("a",{className:"btn-secondary",href:s,target:"_blank",rel:"noreferrer",children:[e.jsx(z,{className:"h-4 w-4"}),e.jsx(l,{es:"Abrir HTML",en:"Open HTML"})]}),e.jsxs("button",{type:"button",className:"btn-secondary",onClick:()=>{document.getElementById("dagflow-user-guide")?.contentWindow?.print()},children:[e.jsx(q,{className:"h-4 w-4"}),e.jsx(l,{es:"Imprimir",en:"Print"})]})]}):null}),e.jsxs("nav",{className:"mb-4 flex gap-2","aria-label":a("Secciones de ayuda","Help sections"),children:[e.jsxs("button",{type:"button",className:r==="manual"?"btn-primary":"btn-secondary",onClick:()=>i("manual"),children:[e.jsx(y,{className:"h-4 w-4"}),e.jsx(l,{es:"Manual",en:"Manual"})]}),e.jsxs("button",{type:"button",className:r==="changelog"?"btn-primary":"btn-secondary",onClick:()=>i("changelog"),children:[e.jsx(A,{className:"h-4 w-4"}),e.jsx(l,{es:"Novedades",en:"What's new"})]})]}),r==="changelog"?e.jsx(N,{}):e.jsxs("section",{className:"overflow-hidden rounded-lg border border-line bg-bg-panel shadow-card",children:[e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3",children:[e.jsxs("div",{className:"flex min-w-0 items-center gap-2",children:[e.jsx(y,{className:"h-4 w-4 shrink-0 text-brand-500"}),e.jsxs("div",{className:"min-w-0",children:[e.jsx("h2",{className:"truncate text-sm font-semibold text-ink-primary",children:e.jsx(l,{es:"Manual integrado",en:"Integrated manual"})}),e.jsx("p",{className:"text-xs text-ink-secondary",children:e.jsx(l,{es:"Usa el buscador interno, marca secciones como le\xEDdas y abre el HTML completo si necesitas compartirlo.",en:"Use the internal search engine, mark sections as read, and open the full HTML if you need to share it."})})]})]}),o&&e.jsx(h,{className:"btn-secondary shrink-0",to:S[o],children:a("Abrir comprobaci\xF3n","Open check")})]}),e.jsx("iframe",{id:"dagflow-user-guide",title:a("Manual de usuario Dagflow","Dagflow User Manual"),src:s,className:"h-[calc(100vh-13rem)] min-h-[620px] w-full bg-bg-base"})]})]})}export{R as UserGuidePage};
