# Harbor: configuración estable y diagnóstico de reintentos

## Hallazgos y ajustes

- El inspector seleccionaba la primera conexión de origen al abrirse o vaciar la selección. Se retiró ese efecto: una conexión vacía permanece vacía hasta que el usuario la seleccione.
- Cambiar a descarga borraba tabla/conexión destino y, en CDP, el secreto OnPrem. Ahora cambia únicamente la operación y conserva los campos temporalmente ocultos. El ejecutor sigue enviando solo los argumentos correspondientes a la operación elegida.
- Una confirmación de guardado podía marcar el grafo local más reciente como persistido aunque la petición hubiera enviado otro anterior, si aún no se había marcado la cola del debounce. Ahora se compara siempre el contenido enviado con el actual y se guarda lo que quede pendiente.
- Las peticiones de guardado del mismo flujo se serializan para impedir que una respuesta/escritura antigua llegue detrás de una nueva. Los distintos flujos y la ejecución de nodos siguen siendo independientes. Un error se devuelve a su solicitante y no bloquea futuros guardados explícitos.
- Se invalida la copia de arranque del editor al confirmar un guardado y al reiniciar resultados, para que volver mediante navegación interna no restaure una configuración obsoleta dentro de su ventana de caché.
- La zona de proceso por defecto mostrada en un nodo legacy se incluye al guardar; un campo vaciado explícitamente se respeta. Las configuraciones existentes, campos adicionales, particiones y booleanos se conservan.
- La regresión de restauración detectó una diferencia de 1 ms al recalcular duraciones desde fechas ISO. Los nodos terminados ahora priorizan la duración medida por el backend, evitando perder la precisión original al convertir las fechas en el navegador.

## Qué se pudo demostrar sobre `skipped`

Los ejecutores local y exportado se prueban con una biblioteca temporal simulada: tras un fallo, el segundo intento vuelve a llamar a Harbor con el mismo destino, particiones y opciones, sin mutar el config de entrada. Si la biblioteca devuelve `skipped`, el nodo falla y conserva el motivo del reporte. No hay reintento destructivo ni renombrado automático para ocultar el problema.

Ambos ejecutores registran la versión de `harbor-transporter` y un mensaje específico para `skipped`, sin agregar credenciales al diagnóstico.

**Limitación pendiente:** la biblioteca corporativa no está instalada en el entorno de revisión; no se encontró su distribución en el índice público consultado. Los registros locales no contienen el intento Harbor reportado. Sin el log exacto, la versión y, si hace falta, el código/wheel de esa versión, no se puede confirmar si la omisión responde a una tabla existente, checkpoints u otra política interna. No se ha implementado un `overwrite`, `force` o `resume` supuesto, ni se certifica una carga real en Impala/CDP.

## Verificación

- Resultado final: 830 pruebas de backend, 193 unitarias del frontend y 26 pruebas de navegador aprobadas; lint y compilación correctos. Después de agregar la comprobación de configuración persistida, se repitieron y aprobaron las 84 pruebas de Harbor.
- Pruebas de contratos local/exportado, reintentos con los mismos parámetros y no modificación de la configuración de entrada.
- Pruebas unitarias de persistencia de configuración Harbor, cola de guardado, propagación de errores e independencia entre flujos.
- Navegación con Chromium y WebKit, ambos temas: abrir, cambiar de operación y volver, cancelar, guardar, consultar otro Harbor, salir/volver, conexión vacía, instalación deshabilitada y guardados solapados.
- Las pruebas usan únicamente conexiones ficticias y secretos ficticios en un perfil de QA, eliminados al terminar. No se llama a ODBC ni se transportan tablas reales.
