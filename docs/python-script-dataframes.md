# DataFrames en Python Script

Python Script puede consumir el dataset de un nodo anterior como un DataFrame
real de Polars o Pandas, transformarlo con codigo propio y publicar un nuevo
dataset para el resto del flujo.

## Uso desde el canvas

1. Conecta Query LZ, un nodo ETL u otro nodo que publique un dataset hacia
   **Python Script**.
2. Abre Python Script.
3. En **DataFrame de entrada**, selecciona el origen conectado.
4. Elige **Polars** o **Pandas**.
5. Usa `df` en el script.
6. Si el resultado debe continuar por el flujo, llama
   `publish_dataframe(resultado)`.

La interfaz visual admite un origen tabular por nodo Python Script. Para
trabajar con varios datasets, usa nodos Join/Union antes del script o varios
nodos Python Script explícitos.

## Polars

```python
import polars as pl
from dagflow_runtime import df, publish_dataframe

resultado = (
    df
    .filter(pl.col("monto") > 0)
    .with_columns(
        (pl.col("monto") * 1.19).alias("monto_con_impuesto")
    )
)

publish_dataframe(resultado)
```

También se puede publicar un `polars.LazyFrame`; Dagflow lo materializa antes
de escribir la salida.

## Pandas

```python
from dagflow_runtime import df, publish_dataframe

resultado = df.loc[df["monto"] > 0].copy()
resultado["monto_con_impuesto"] = resultado["monto"] * 1.19

publish_dataframe(resultado)
```

## Contrato de ejecución

El módulo `dagflow_runtime` se inyecta en cada ejecución y expone:

- `df`: DataFrame del origen seleccionado, cargado de forma diferida.
- `dataframe(name=None, engine=None)`: carga explícita por alias o motor.
- `dataset_path(name=None)`: ruta física resuelta del dataset.
- `dataset_inputs`: manifiesto de entradas disponible para diagnóstico.
- `publish_dataframe(frame)`: publica el resultado tabular del script.
- `param(...)` y `params`: parámetros normales del nodo.

`df` no es una previsualización ni una lista de diccionarios. Es un
`polars.DataFrame` o `pandas.DataFrame` con todas las filas del archivo
publicado por el nodo anterior.

Dagflow puede cargar Parquet, CSV/TSV, JSON/JSONL/NDJSON, Arrow/Feather/IPC y
Excel. Parquet es el formato intermedio recomendado por rendimiento y
preservación de tipos.

## Publicación y reutilización

`publish_dataframe(...)`:

1. valida que el objeto sea un DataFrame compatible;
2. escribe primero un archivo temporal;
3. reemplaza atómicamente la salida administrada;
4. publica XComs `output_path`, `row_count`, `schema` y, cuando aplica,
   `memory_bytes`;
5. registra el DatasetHandle para trazabilidad y nodos posteriores.

Si el script no llama `publish_dataframe`, puede ejecutar validaciones,
generar logs o realizar otros trabajos, pero no produce un dataset tabular
reutilizable por el siguiente nodo.

La salida pertenece a la ejecución y no sobrescribe el archivo de entrada. No
edites manualmente las rutas administradas por Dagflow.

## Dependencias y ejecutables personalizados

El motor elegido debe existir en el intérprete que ejecuta el nodo. El entorno
estándar de Dagflow incluye el soporte utilizado por sus nodos de datos. Si el
nodo apunta a otro ejecutable de Python, instala allí `polars` o `pandas` y
`pyarrow` según corresponda.

Un error de dependencia incluye el paquete faltante y el intérprete que debe
corregirse. Dagflow no instala librerías silenciosamente durante una
ejecución.

## Diagnóstico rápido

- **No hay DataFrame conectado:** conecta un productor de datos y selecciónalo
  en el inspector.
- **El archivo no existe:** vuelve a ejecutar el nodo origen o revisa la
  recuperación/caché de esa ejecución.
- **Formato no compatible:** publica Parquet desde el nodo anterior.
- **El siguiente nodo no recibe datos:** confirma que el script llamó
  `publish_dataframe(resultado)`.
- **Tipos inesperados:** compara el `schema` publicado por el nodo origen y el
  de la salida del script.

## Seguridad y reproducibilidad

- El manifiesto de datasets contiene rutas y metadatos, no secretos.
- La escritura temporal evita que una ejecución interrumpida deje una salida
  parcialmente válida.
- Cada ejecución conserva el DatasetHandle y los metadatos de la salida.
- El DataFrame se carga dentro del proceso aislado del nodo; no se comparte
  memoria mutable entre ejecuciones simultáneas.
