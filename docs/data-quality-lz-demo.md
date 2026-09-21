# Prueba local de Data Quality LZ

Datos completamente ficticios, persistentes en `exports/data_quality_lz_demo.sqlite`.
No requieren Impala, driver corporativo, contraseña ni acceso a la red empresarial.

Con Dagflow abierto, la demo se crea y registra mediante:

```sh
backend/.venv/bin/python scripts/setup_data_quality_lz_demo.py
```

El script no modifica flujos ni sobrescribe datos existentes. Ejecutarlo otra vez
reutiliza las tablas y la conexión. Si Dagflow usa otro puerto, indicar
`--base-url http://127.0.0.1:PUERTO`.

## Configurar el nodo

1. Guarda cambios pendientes y recarga Dagflow. En conexión selecciona la que
   termina en `exports/data_quality_lz_demo.sqlite`; el selector muestra el DSN,
   no el nombre amigable enviado al registrar la conexión.
2. Elige **Rápido** si el nodo abre en Personalizado. En **Tablas a revisar** pega:

```text
resultados_riesgos.clientes_demo
s_productos.productos_demo
```

3. Deja marcados **Cantidad de registros** y **Datos faltantes**. Si quieres,
   marca también **Cambios de promedio** y **Cambios de dispersión**.
4. Pulsa **Ejecutar**. No necesitas fechas, filtros, selección de columnas ni
   pasar por Revisar. Si quieres repetir la lectura, reinicia el nodo.

Dagflow detecta agosto de 2026 como actual y julio como referencia porque son
los periodos de estas tablas, independientemente de la fecha del equipo. Aplica
los controles a columnas compatibles: las medidas numéricas excluyen IDs y
particiones. Para limitar controles a columnas concretas usa Personalizado.

## Resultados esperados

| Tabla | Filas julio | Filas agosto | Cambio | Nulos en agosto |
| --- | ---: | ---: | ---: | ---: |
| clientes_demo | 100 | 120 | +20 % | ingreso: 15 % |
| productos_demo | 200 | 190 | −5 % | saldo: 0 % |

Con esos umbrales, clientes genera advertencias de volumen y nulidad; productos
cumple ambos. Advertir y continuar permite que el nodo termine exitoso, pero el
reporte conserva las advertencias. En **Opciones avanzadas**, cambia la acción a
**Fallar el nodo** para probar un fallo de calidad con reporte conservado.

Columnas adicionales: clientes tiene `edad` y `segmento` (masivo/preferente);
productos tiene `tasa` y `estado` (activo/inactivo). Clientes también incluye ceros,
negativos y cambio de promedio. Son anomalías de demostración, no datos reales.

## Alcance de la simulación

El adaptador SQLite local soporta los nombres esquema.tabla, metadatos de demo,
IF y STDDEV_POP. Su NDV es exacto para este dataset pequeño; el NDV real de Impala
es aproximado. Las “particiones” se simulan a partir de columnas de ingestión.
Esto valida el uso del nodo, no rendimiento, pruning ni compatibilidad del
driver empresarial. No se hicieron cambios en el camino de conexión ODBC real.

QA: pruebas del adaptador local, Data Quality LZ y Query LZ, incluyendo
ejecuciones en modo rápido y personalizado sobre ambas tablas sin sustituir el
adaptador por mocks. También se verificaron columnas y particiones por la API.
