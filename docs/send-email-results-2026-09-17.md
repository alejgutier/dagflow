# Send Email: mensajes según el resultado

## Uso

En la configuración de **Send Email**, activar **Personalizar por resultado**.
Marcar **Si termina bien**, **Si falla** o ambas opciones. Los botones **Mensaje
de éxito** y **Mensaje de fallo** permiten editar cada asunto, cuerpo, formato
HTML/texto, tablas incrustadas y adjuntos por separado. **Compartir destinatarios**
está activado por defecto y utiliza los mismos Para, CC y BCC en ambos casos.
Desactivarlo permite definir una lista diferente en **Mensaje de éxito** y en
**Mensaje de fallo**, por ejemplo negocio para éxito y soporte para fallo.
La previsualización muestra el contenido y los destinatarios del mensaje activo.

La primera vez que se separan los destinatarios, las listas comunes se copian a
ambos mensajes para editarlas. Volver a compartir no borra las listas independientes:
se recuperan al desmarcar la opción. Una lista independiente vacía no hereda
direcciones compartidas; cada mensaje habilitado requiere al menos un destinatario.

Al activar la opción por primera vez, el correo existente se copia al mensaje de
éxito. El mensaje de fallo comienza vacío y deshabilitado: no hereda reportes que
podrían no existir tras un error. Desactivar una opción conserva su borrador.
Volver a mensaje único recupera la configuración original, sin borrar los dos
borradores. Los nodos antiguos continúan en mensaje único sin migraciones.

## Cuándo se envía

- Solo se envía **uno** de los mensajes por ejecución del nodo, si está habilitado.
- Se espera a las entradas conectadas, no a ramas independientes. Un fallo entre
  esas entradas tiene prioridad sobre el éxito. Un fallo no queda oculto si los
  nodos intermedios fueron omitidos a causa de él.
- En este modo, una conexión normal de trabajo permite notificar tanto éxito
  como fallo: no hace falta duplicar Send Email ni agregar otra conexión de error.
- Las decisiones de Branch y las salidas TRUE/FALSE de Sensor siguen seleccionando
  su ruta. Una decisión FALSE válida no se considera un error técnico; una ruta
  descartada o un Sensor sin salida no provoca un correo por sí solo.
- Sin entradas, el resultado es éxito. Para probar un mensaje de fallo, conectar
  el correo a un nodo de prueba que falle; ejecutar el correo aislado no simula un
  fallo. La previsualización de ambos mensajes está disponible sin ejecutar.
- Funciona en flujos normales, dentro de supernodos y dentro de bucles. En un
  bucle puede enviarse un correo por iteración. Con `fail_fast`, se permite la
  notificación del error antes de terminar, sin continuar las tareas del bucle.
- El envío exitoso de la notificación no cambia a exitoso un proceso que falló.
  Una cancelación global no se convierte en un envío de fallo. No es un monitor
  externo capaz de avisar si Dagflow o el equipo dejan de funcionar.

## Seguridad y compatibilidad

La selección del mensaje ocurre antes de resolver parámetros, variables y XCom.
El mensaje no seleccionado no puede romper el envío por un reporte inexistente.
Los borradores deshabilitados no agregan dependencias ni bloquean las validaciones.
Las validaciones de configuración revisan todos los mensajes habilitados.

Se conservan las restricciones de extensiones, destinatarios externos con
adjuntos y tamaño máximo total, evaluando la combinación de destinatarios y
adjuntos de cada mensaje habilitado (incluidos CC y BCC). Un mensaje sin adjuntos
para un destinatario externo no bloquea otro mensaje con adjuntos para un equipo
interno. El mensaje de fallo debe usar archivos o tablas
que realmente existan: no se omiten silenciosamente los errores en el mensaje
seleccionado. No hay cambio de proveedor de correo, credenciales ni base de datos.

La configuración nueva es optativa: `message_mode: "by_result"` y
`result_messages.success` / `result_messages.failure`, cada uno con `enabled` y
sus campos de mensaje. `share_recipients` ausente o `true` conserva el modo
compartido; `false` utiliza `to`, `cc` y `hidden_recipients` de cada mensaje.
Se admiten sus alias antiguos al importar, pero no se mezclan las listas comunes
con las independientes. Los campos originales se conservan para el modo único.

## Verificación

- Pruebas de selección, éxito/fallo, ramas independientes, rutas descartadas,
  Sensor/Branch, fallos tras nodos omitidos y validación de adjuntos.
- Integración con el ejecutor real de flujos, supernodos y bucles; resolución
  aislada de XCom y variables; transportes Tulki y Microsoft Graph simulados.
- Pruebas del editor, normalización, conservación de borradores y validaciones.
- Chromium y WebKit en ambos temas: configuración, cambio de mensaje, adjuntos
  independientes, selector pendiente al cambiar de mensaje, previsualización,
  guardado y recarga.

No se envían correos reales en estas pruebas. No se ha probado Outlook nativo de
Windows en este Mac; su transporte existente no se modifica.

La ampliación de destinatarios incluye pruebas de persistencia, cambio reversible
entre listas compartidas e independientes, selección real para Tulki/Graph
(transportes simulados), ausencia de herencia accidental y seguridad por mensaje.

QA de destinatarios: 723 pruebas del backend y 152 unitarias del frontend
aprobadas; lint y compilación aprobados. En navegador se verificaron los cuatro
casos de Send Email (Chromium/WebKit × claro/oscuro), el inspector existente y
13 verificaciones de temas/paleta. Los bloqueos de seguridad impiden ejecutar
el envío, sin impedir guardar un borrador para corregirlo después.
