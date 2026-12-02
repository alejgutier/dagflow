# Actualización de secretos

Al guardar un valor nuevo en la Bóveda se mantiene el ID del secreto y se
reemplaza su contenido cifrado. Los nodos que referencian ese ID lo utilizan
sin reconfigurarlos ni reiniciar Dagflow.

La resolución vuelve a consultar la base de datos cada vez que necesita el
secreto, aunque la sesión del motor ya hubiera cargado ese registro. Comprueba
también propietario y estado activo. El preflight vuelve a revisar el estado;
una referencia eliminada o desactivada no se acepta por haber estado en memoria.
El registro de último uso no vuelve a escribir el valor anterior.

La pantalla de la Bóveda y las consultas autenticadas a CDP se obtienen de la red,
sin reutilizar una respuesta HTTP, de sesión, de arranque o del service worker.
Un error de autenticación no se sustituye por una lista antigua de resultados.
Al guardar o eliminar se actualizan los metadatos y se invalidan las consultas
relacionadas, incluyendo descubrimiento de CDP y preflight. Se cancelan lecturas
anteriores para impedir que sobrescriban el estado recién guardado.

Las pestañas abiertas reciben una señal de actualización. Esa señal contiene
solo un identificador de invalidación; no contiene nombres, valores ni copias
del secreto. El valor tampoco se devuelve en la API de la Bóveda ni se rellena
al reabrir el formulario. Dejar vacío el valor al editar conserva el actual.
Si la red falla, la pantalla avisa que no pudo sincronizar los metadatos; estos
no se utilizan como credenciales de ejecución.

El cambio se aplica al siguiente uso del secreto. Un proceso externo ya iniciado,
una solicitud que ya salió o una sesión ya autenticada conserva las credenciales
con las que arrancó. Dagflow no interrumpe procesos ni revoca tokens emitidos por
servicios externos al editar la Bóveda.

Pruebas: rotaciones sucesivas con el mismo ID y una sesión ORM retenida;
desactivación, reactivación, eliminación y comprobación de propietario;
resolución desde CDP, nodos y Microsoft Graph; respuestas lentas, caché de arranque,
rechazo de credenciales y sincronización de dos pestañas con service worker real.
