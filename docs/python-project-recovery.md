# Recuperación segura de Python Projects

Dagflow trata un `Python project` como un solo proceso, pero puede recuperar
sus consultas internas sin repetir escrituras confirmadas cuando el proyecto
declara checkpoints explícitos.

## Catálogo anticipado recomendado

El módulo `dagflow_recovery` se inyecta automáticamente durante la ejecución;
no hay que agregarlo a `requirements.txt`.

```python
from dagflow_recovery import enable_recovery, operation

leer_origen = operation(
    "modulos/leer_origen",
    fingerprint=sql_lectura,
    effect="read",
)
guardar_salida = operation(
    "modulos/guardar_salida",
    idempotency_key=f"{fecha_ejecucion}:tabla_destino",
    fingerprint=sql_escritura,
    effect="write",
)

# Debe ocurrir antes del primer trabajo de negocio. Así Dagflow también
# conoce las operaciones que no alcanzaron a iniciar.
enable_recovery([leer_origen, guardar_salida])

resultado = leer_origen.run(ejecutar_sql, sql_lectura)
guardar_salida.run(ejecutar_y_confirmar, sql_escritura)
```

También se puede conservar el estilo de bloque para código existente:

```python
from dagflow_recovery import enable_recovery, operation

operaciones = [
    operation(
        f"modulos/{nombre}",
        idempotency_key=f"{fecha_ejecucion}:{nombre}",
        fingerprint=sql,
        effect="write",
    )
    for nombre, sql in consultas
]
enable_recovery(operaciones)

for (nombre, sql), operacion in zip(consultas, operaciones):
    with operacion as checkpoint:
        if checkpoint.should_run:
            ejecutar_sql(sql)
            conexion.commit()  # el commit real debe ocurrir dentro del bloque
```

`enable_recovery(operaciones)` afirma que **toda** escritura o llamada externa
del proyecto está dentro de `operation(...)` y publica el catálogo completo.
El antiguo `enable_recovery()` sin argumentos sigue siendo compatible, pero
solo permite mostrar las operaciones que efectivamente empezaron. Para
lecturas use `effect="read"`;
se volverán a ejecutar porque Dagflow no conserva su valor en memoria.
El efecto debe quedar realmente confirmado dentro del bloque; no deje el
`commit()` de base de datos para después de salir del contexto.

## Garantías

La huella del código omite el ambiente virtual configurado y las carpetas que
contienen `pyvenv.cfg` o `conda-meta`, independientemente de su nombre. Cambiar
paquetes en esas carpetas no se interpreta como una modificación del programa.
Los archivos reales del proyecto siguen formando parte de la huella.

Las huellas históricas se conservan. Si una ejecución anterior incluyó por
error un entorno personalizado en su huella, la recuperación exacta puede
seguir indicando diferencias: utiliza la recuperación con correcciones
actuales después de revisar el plan, sin alterar la huella original.

- Una escritura con cierre confirmado se omite al recuperar.
- Una operación declarada que nunca inició aparece como `No iniciada` y puede
  ejecutarse en la recuperación.
- Una lectura fallida puede repetirse.
- Una escritura iniciada cuyo cierre no se observó queda `incierta` y bloquea
  la recuperación automática.
- Una escritura confirmada cuyo `fingerprint` cambió se bloquea antes de
  ejecutar. Para una operación lógicamente nueva, use otra `idempotency_key`.
- Los valores originales de `idempotency_key` y `fingerprint` no se guardan:
  Dagflow persiste únicamente huellas SHA-256.
- Un Python Project sin este contrato sigue funcionando normalmente, pero no
  puede reintentarse automáticamente tras un fallo.

La `idempotency_key` debe identificar el efecto lógico real, por ejemplo
`fecha de negocio + tabla destino + partición`. No use un UUID aleatorio: eso
convertiría cada intento en una operación distinta y eliminaría la protección.

## Python Project dentro de un loop

Cada vuelta del loop es una ejecución nueva del proyecto, aunque el canvas
reutilice la misma fila del nodo y aumente su contador `attempt`. Ese contador
describe el ciclo de vida visible, no indica por sí solo un reintento tras un
fallo. Un proyecto sin checkpoints puede ejecutar todas las vueltas normales.

Dagflow separa los checkpoints y el catálogo por nodo, loop e índice de vuelta.
Los mismos nombres de operación pueden aparecer en varias vueltas sin mezclar
sus resultados. Un reintento dentro de una vuelta conserva únicamente los
efectos confirmados de esa vuelta y exige que el proceso vuelva a declarar su
contrato. No reutiliza los checkpoints de una vuelta anterior para autorizar
otro proceso.

La recuperación parcial de un loop completo tras terminar la ejecución con
fallo sigue bloqueada. Este aislamiento protege los reintentos internos de
Python Project y no implementa la reanudación de todos los nodos del loop desde
una vuelta interrumpida.

## Mapa de recuperación

El detalle de una ejecución muestra el **Mapa de recuperación interna** para
cada nodo `Python project`. La decisión es calculada por el backend a partir
del ledger durable, no por el navegador:

- `Se conserva`: efecto confirmado, idempotente y con huella verificable.
- `Se ejecuta`: lectura segura cuyo resultado debe reconstruirse en memoria.
- `Requiere revisión`: escritura incierta o protección no verificable.
- `En curso`: minioperación que todavía no alcanzó un cierre durable.

El mapa también puede abrirse desde el plan de recuperación. Con catálogo
anticipado enumera tanto las operaciones ejecutadas como las no iniciadas; los
proyectos compatibles con el contrato anterior muestran solo lo observado. El
botón **Cargar más** pagina de 100 en 100 sin alterar las decisiones. El endpoint paginado
`GET /api/executions/{id}/python-operations?node_key=...` está limitado al
propietario de la ejecución y no expone SQL, claves de idempotencia ni huellas.
La paginación afecta únicamente la vista: el manifiesto usado al recuperar se
construye siempre con la totalidad del ledger.

## Adopción en proyectos existentes

En **Proyectos → Recuperación interna**, Dagflow analiza el código y presenta:

- si ya se llama `enable_recovery` y si existe catálogo anticipado;
- cuántos checkpoints se detectaron;
- SQL de lectura, SQL con efectos y SQL dinámicos pendientes de revisión;
- una plantilla copiable basada en `operation(...).run(...)`.

El asistente no modifica el código ni clasifica una escritura desconocida como
segura. La persona responsable debe elegir una `idempotency_key` estable y
confirmar que el commit real ocurre dentro del checkpoint. Después de adoptar
el contrato, valide el proyecto con un fallo controlado antes de activar la
recuperación automática en producción.
