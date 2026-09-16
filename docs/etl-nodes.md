# Dagflow ETL nodes

Los nodos ETL respetan el contrato actual de Dagflow: `type`, `config` JSON,
edges para dependencias, logs y XCom. Los nodos que producen datasets escriben
Parquet intermedio y publican:

- `output_path`: ruta del Parquet o archivo producido.
- `row_count`: filas del dataset, cuando aplica.
- `schema`: columnas y tipos, cuando aplica.

Para encadenar nodos usa rutas explícitas o XCom:

```json
{ "input_path": "{{ xcom.read_sales.output_path }}" }
```

## PYTHON SCRIPT

`python_script` también participa en el contrato de datasets: recibe un único
`input_path` desde Query LZ, ETL u otro productor y puede publicar otro dataset.
El usuario selecciona Polars o Pandas en el inspector.

```python
import polars as pl
from dagflow_runtime import df, publish_dataframe

resultado = df.filter(pl.col("amount") >= 100)
publish_dataframe(resultado)
```

La salida se escribe de forma atómica en Parquet y publica `output_path`,
`row_count` y `schema`. Si no se llama `publish_dataframe`, el script no
declara una salida tabular. Consulta
[python-script-dataframes.md](python-script-dataframes.md) para el contrato
completo, ejemplos Pandas y diagnóstico.

## INPUT

### Read CSV (`etl_read_csv`)

Config:

```json
{ "path": "/data/sales.csv", "separator": ",", "has_header": true, "output_path": "" }
```

Inputs: archivo CSV. Outputs: Parquet cache, `output_path`, `row_count`,
`schema`.

### Read Excel (`etl_read_excel`)

Config:

```json
{ "path": "/data/sales.xlsx", "sheet_name": "data", "output_path": "" }
```

Inputs: archivo `.xlsx`. Outputs: Parquet cache, `output_path`, `row_count`,
`schema`.

### Read Parquet (`etl_read_parquet`)

Config:

```json
{ "path": "/data/sales.parquet", "output_path": "" }
```

Inputs: archivo Parquet. Outputs: Parquet cache, `output_path`, `row_count`,
`schema`.

## TRANSFORM

Todos reciben `input_path` y escriben Parquet intermedio.

### Select Columns (`etl_select_columns`)

```json
{ "input_path": "{{ xcom.read.output_path }}", "columns": ["id", "amount"] }
```

### Rename Columns (`etl_rename_columns`)

```json
{ "input_path": "{{ xcom.read.output_path }}", "columns": { "old": "new" } }
```

### Filter Rows (`etl_filter_rows`)

```json
{
  "input_path": "{{ xcom.read.output_path }}",
  "combine": "and",
  "filters": [{ "column": "amount", "op": ">=", "value": 100 }]
}
```

Operadores: `==`, `!=`, `>`, `>=`, `<`, `<=`, `contains`, `in`, `is_null`,
`is_not_null`.

### Sort Rows (`etl_sort_rows`)

```json
{ "input_path": "{{ xcom.read.output_path }}", "columns": ["date"], "descending": true }
```

### Cast Types (`etl_cast_types`)

```json
{ "input_path": "{{ xcom.read.output_path }}", "types": { "amount": "float64", "id": "int64" } }
```

### Add Column (`etl_add_column`)

```json
{ "input_path": "{{ xcom.read.output_path }}", "name": "source", "mode": "literal", "value": "crm" }
```

Modos: `literal`, `copy`, `concat`, `add`, `subtract`, `multiply`, `divide`.

### Drop Duplicates (`etl_drop_duplicates`)

```json
{ "input_path": "{{ xcom.read.output_path }}", "subset": ["id"], "keep": "first" }
```

## COMBINE

### Join (`etl_join`)

```json
{
  "left_path": "{{ xcom.left.output_path }}",
  "right_path": "{{ xcom.right.output_path }}",
  "on": ["customer_id"],
  "how": "left"
}
```

También acepta `left_on` y `right_on`.

### Union (`etl_union`)

```json
{ "input_paths": ["{{ xcom.jan.output_path }}", "{{ xcom.feb.output_path }}"], "how": "vertical_relaxed" }
```

## AGGREGATE

### Group By (`etl_group_by`)

```json
{
  "input_path": "{{ xcom.read.output_path }}",
  "keys": ["segment"],
  "aggregations": [{ "column": "amount", "op": "sum", "alias": "amount_sum" }]
}
```

Aggregations: `count`, `sum`, `avg`/`mean`, `min`, `max`, `n_unique`.

## DATA QUALITY

Los nodos de reporte escriben JSON y publican `report_path` y `summary`.

### Data Quality (`etl_data_quality_profile`)

```json
{ "input_path": "{{ xcom.read.output_path }}" }
```

Outputs: resumen de filas/columnas y perfil por columna.

### Missing Values (`etl_missing_values`)

```json
{ "input_path": "{{ xcom.read.output_path }}" }
```

Outputs: nulos y porcentaje de nulos por columna.

### Duplicate Analysis (`etl_duplicate_analysis`)

```json
{ "input_path": "{{ xcom.read.output_path }}", "subset": ["id"] }
```

Outputs: filas duplicadas sobre todo el dataset o sobre `subset`.

### PSI (`etl_psi`)

```json
{
  "expected_path": "{{ xcom.baseline.output_path }}",
  "actual_path": "{{ xcom.current.output_path }}",
  "columns": ["score"],
  "bins": 10
}
```

Outputs: PSI por columna.

### Dataset Comparison (`etl_dataset_comparison`)

```json
{
  "left_path": "{{ xcom.left.output_path }}",
  "right_path": "{{ xcom.right.output_path }}",
  "key_map": { "id_left": "id_right" },
  "column_map": { "amount": "amount_new" },
  "numeric_tolerance": 0.01,
  "ignore_case": true,
  "trim_strings": true,
  "null_equals_null": true
}
```

Outputs: `summary`, `differences`, `missing_records`,
`differences_by_column`. Detecta solo-left, solo-right, diferencias por campo,
porcentaje de match, tolerancias numéricas, case-insensitive, trim y
comparación configurable de nulls.

### Model Backtesting (`etl_model_backtesting`)

```json
{
  "input_path": "{{ xcom.scored.output_path }}",
  "target_column": "target",
  "score_column": "score",
  "threshold": 0.5,
  "period_column": "period",
  "segment_column": "segment"
}
```

Outputs: AUC, Gini, KS, Precision, Recall, F1 Score, Accuracy, Confusion
Matrix, métricas por período y métricas por segmento.

## OUTPUT

### Write CSV (`etl_write_csv`)

```json
{ "input_path": "{{ xcom.transform.output_path }}", "output_path": "/data/out.csv", "overwrite": true }
```

### Write Excel (`etl_write_excel`)

```json
{ "input_path": "{{ xcom.transform.output_path }}", "output_path": "/data/out.xlsx", "sheet_name": "data", "overwrite": true }
```

### Write Parquet (`etl_write_parquet`)

```json
{ "input_path": "{{ xcom.transform.output_path }}", "output_path": "/data/out.parquet", "overwrite": true }
```

Con `overwrite: false`, Dagflow falla antes de escribir si el archivo destino ya existe.

## VISUAL

### Table Preview (`etl_table_preview`)

```json
{ "input_path": "{{ xcom.transform.output_path }}", "limit": 50 }
```

Outputs: JSON con `columns` y `rows`.
