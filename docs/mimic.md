# Mimic · Aprender con ejemplos

Para trabajar con varias fuentes, instrucciones y archivos Excel, consulta la
[guía de Mimic 2](mimic-2.md). Las revisiones se habilitan por separado.

**Revisión 1 de desarrollo.** Muéstrale a Dagflow una tabla antes y después de una transformación. Mimic busca reglas que expliquen el cambio, te ayuda a distinguirlas y comprueba la que elijas con un caso reservado. La receta aprobada se puede ejecutar sobre otros datos.

## Activar en una cuenta de pruebas

Mimic empieza bloqueado. Abre el Dagflow habitual y desbloquea **Nodos de desarrollo** en Configuración. En instalaciones con inicio de sesión, la cuenta autorizada debe estar activa, ser administradora y coincidir con `DAGFLOW_DEVELOPMENT_ADMIN_EMAIL`. [Nodos de desarrollo](../README.md#nodos-de-desarrollo)

1. Abre **Configuración → Nodos de desarrollo**. En **Mimic revisión 1** selecciona **Habilitar pruebas**.
2. Escribe un nombre y pulsa **Crear flujo de prueba**.
3. Abre **Desarrollo**, agrega **Mimic** y haz doble clic sobre el nodo.

El permiso de Semantic es independiente. Los flujos de prueba son privados. Al elegir **Bloquear pruebas**, se impiden nuevas ejecuciones de Mimic y de los flujos generados que dependen de sus fuentes.

## Probar sin archivos

Pulsa **Probar con datos sintéticos**. En el primer ejemplo el grupo A contiene 0 y 7, con total 7. Sumar, tomar el máximo o quedarse con el último valor explica el resultado. Los otros dos grupos tampoco resuelven la duda.

Elige cada regla y observa qué pasa con el ejemplo reservado. En el grupo A aparecen ahora 4 y 8. Solo la suma da 12. El panel muestra cuántas filas coinciden, faltan y sobran. La demostración permite explorar las alternativas sin guardar una receta.

![Mimic compara tres reglas mediante una pregunta sobre un grupo nuevo.](mimic-demo.png)

## Ejecutar una receta de principio a fin

1. En otro flujo de tu cuenta ejecuta un nodo **Read CSV** con [mimic-entrada.csv](mimic-entrada.csv). La ejecución debe terminar bien para que esté disponible su publicación Parquet.
2. Vuelve al nodo Mimic y cierra la demostración. Selecciona **Aprende de mí → Usar caso sintético**. Puedes editar las celdas, **Copiar entrada** para construir el resultado y **Deshacer** cambios.
3. Pulsa **Aprender reglas**. Busca la regla que suma `importe` por `grupo`. En el caso para decidir, 5, 11, nulo, 2 y 9 dan **27** con esa regla.
4. Revisa el segundo par de tablas. La búsqueda inicial no utiliza este par. En **Entrada para aplicar** elige la publicación del paso 1. Si falta, pulsa **Actualizar fuentes**.
5. Pulsa **Validar regla**. Cuando veas **Validación exacta**, nombra la receta, pulsa **Fijar versión** y guarda el nodo. Ejecuta el flujo de prueba.

![Ejemplo de edición de entrada y resultado en la cuadrícula de Mimic.](mimic-teaching.png)

Comprueba el resultado con los cinco registros del CSV.

| grupo | cálculo | total |
| --- | --- | ---: |
| D | 3 + 6 | 9 |
| E | 8 | 8 |
| F | 6 + 11 | 17 |

El nodo publica un Parquet para los pasos siguientes. Cada ejecución identifica la versión de la receta y las ejecuciones de origen que utilizó.

### Elegir cómo se actualizan los datos

- **Entradas fijas** es la opción inicial. Si el archivo se elimina o cambia, la ejecución se detiene. Puedes probar **Proponer flujo → Crear flujo privado**. Dagflow comprueba que los pasos ETL reproducen las columnas, tipos, filas y repeticiones sobre esas entradas. El nuevo flujo queda editable y pendiente de ejecución. Volver a crearlo desde la misma versión abre el existente y conserva tus ediciones.
- **Usar la publicación más reciente** busca la última ejecución exitosa de los mismos nodos de origen al ejecutar Mimic. Si falta la publicación completa o cambió el esquema, revisa el origen y valida una nueva versión. Este modo se ejecuta directamente desde Mimic.

La conversión necesita operaciones equivalentes en los nodos ETL. Si una regla no se puede convertir fielmente, puedes seguir ejecutándola desde Mimic. Las fuentes del flujo generado quedan vinculadas al flujo privado. La comprobación de equivalencia corresponde a los pasos originales, antes de tus ediciones.

## Enseñar una regla propia

Elige un modo por receta y reserva un segundo caso que pueda **refutar** tu primera hipótesis. Por ejemplo, si crees que un cruce debe conservar las filas sin coincidencia, incluye una clave ausente de la referencia en el caso reservado.

- **Aprende de mí** permite escribir o pegar celdas tabuladas con encabezados desde una hoja de cálculo. Usa datos ficticios. Cada tabla admite 12 filas y 6 columnas, con encabezados únicos de hasta 80 caracteres y textos de hasta 160 caracteres por celda. Una celda vacía es un nulo. Usa `true` o `false` para booleanos y un apóstrofo inicial para conservar como texto un código como `'001`. Las tablas se procesan en memoria y se descartan al fijar la versión. La receta conserva los nombres de columna y los valores literales de los filtros que apruebes.
- **Publicaciones** acepta de uno a cuatro pares de entrada y resultado, más un par de validación independiente. Para añadir otra tabla marca **Cruzar con otra tabla**. La referencia debe tener una clave única y sin nulos, y puede repetirse entre ejemplos. Las publicaciones originales permanecen sujetas a la retención de Dagflow.

Mimic busca combinaciones de selección y renombrado, limpieza de espacios, mayúsculas y minúsculas, sustitución de nulos por cero, aritmética entre columnas, filtros por igualdad, eliminación de filas idénticas, cruces izquierdos o internos y agrupaciones de una o dos claves. Puede agregar por suma, promedio, mínimo, máximo, conteo, primer o último valor. Para las dos últimas operaciones importa el orden de las filas de entrada.

La búsqueda es local y determinista. Devuelve hasta ocho alternativas y señala las búsquedas parciales. Si ninguna reproduce los ejemplos, revisa los tipos, el nivel de agrupación y las reglas que admite esta revisión. Una validación exacta exige las mismas columnas, tipos compatibles y valores con las mismas repeticiones, aunque las filas de salida estén en otro orden. Comprueba los casos límite del proceso antes de confiar en una receta nueva.

## Ejemplo avanzado con dos fuentes

En [mimic-ventas](mimic-ventas/) hay seis CSV sintéticos para practicar. El objetivo es calcular las unidades vendidas por línea de producto. Hay movimientos cancelados y un producto, el 40, que falta en el catálogo. Son casos decisivos para poder deducir el filtro y el tipo de cruce.

1. Ejecuta seis nodos **Read CSV**, uno por archivo. Puedes nombrar cada nodo como el archivo para reconocer su publicación.
2. Abre una receta nueva en **Publicaciones**. Marca **Cruzar con otra tabla** y elige las publicaciones del ejemplo. Después de aprender la regla podrás seleccionar las demás.

| Etapa | Entrada | Referencia | Resultado esperado |
| --- | --- | --- | --- |
| Aprender | [ejemplo](mimic-ventas/ejemplo.csv) | [catalogo](mimic-ventas/catalogo.csv) | [resultado](mimic-ventas/resultado.csv) |
| Validar | [reserva](mimic-ventas/reserva.csv) | [catalogo](mimic-ventas/catalogo.csv) | [control](mimic-ventas/control.csv) |
| Aplicar | [actual](mimic-ventas/actual.csv) | [catalogo](mimic-ventas/catalogo.csv) | Lo calcula Mimic |

3. Pulsa **Aprender reglas**. Revisa que el cruce conserve los productos con coincidencia, que el filtro elija el estado `OK` y que la regla sume `unidades` por `linea` para producir `volumen`.
4. Valida, fija la versión con entradas fijas y prueba **Proponer flujo**. Obtendrás dos fuentes privadas y cuatro pasos editables de cruce, filtro, agrupación y selección de columnas.
5. Ejecuta la receta y el flujo generado. Ambos deberían entregar **Hardware 10** y **Software 15**. En el archivo de control las filas tienen un orden distinto para que puedas comprobar cómo funciona la comparación.

## Límites de las publicaciones

| Uso de cada tabla | Filas | Columnas | Tamaño máximo |
| --- | ---: | ---: | ---: |
| Aprendizaje o validación | 1 a 5.000 | 32 | 16 MiB |
| Aplicación | 1 a 500.000 | 96 | 256 MiB |

Usa archivos Parquet completos administrados por Dagflow, producidos por ejecuciones exitosas de flujos propios. El selector muestra hasta 200 fuentes aptas entre las 500 publicaciones recientes. Las vistas previas de Query LZ quedan excluidas. Si el origen ya no aparece, ejecútalo de nuevo y actualiza las fuentes.

La aplicación necesita una publicación incluso si enseñaste la regla a mano. Evita elegir como entrada el resultado esperado. Cuando cambie la lógica, fija otra versión. Los nodos que usen la anterior seguirán apuntando a ella.
