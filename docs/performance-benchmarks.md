# Benchmarks de rendimiento

Esta guia documenta como probar rendimiento de Dagflow sin depender de Impala,
Hue ni tablas corporativas reales. La idea es separar dos cosas:

- lo que controla Dagflow: schema ancho, lectura por lotes, conversion Arrow /
  Polars, cache parquet, preview y payload para UI;
- lo que controla el entorno corporativo: Impala, red, driver ODBC, permisos,
  colas y carga del cluster.

Para Query LZ, esta separacion es clave. En bases de 100 millones de registros,
300 columnas promedio y casos extremos de 5000 columnas, no conviene probar
materializando todo en memoria. El benchmark sintetico simula el patron real por
lotes y extrapola los escenarios grandes de forma segura.

## Query LZ sintetico

Ejecuta desde la raiz del repo:

```bash
backend/.venv/bin/python scripts/benchmark_query_lz_synthetic.py --preset smoke
```

En un equipo con Dagflow instalado como paquete editable, tambien puedes usar:

```bash
python scripts/benchmark_query_lz_synthetic.py --preset smoke
```

El reporte se guarda en:

```text
outputs/benchmarks/query_lz/<run_id>/report.json
```

Tambien se imprime en consola para lectura rapida.

## Presets recomendados

Prueba rapida local:

```bash
backend/.venv/bin/python scripts/benchmark_query_lz_synthetic.py --preset smoke
```

Preview tipico empresarial, 100M filas y 300 columnas:

```bash
backend/.venv/bin/python scripts/benchmark_query_lz_synthetic.py --preset preview-100m-300c
```

Preview extremo, 100M filas y 5000 columnas:

```bash
backend/.venv/bin/python scripts/benchmark_query_lz_synthetic.py --preset preview-100m-5000c
```

Schema extremo sin materializar datos:

```bash
backend/.venv/bin/python scripts/benchmark_query_lz_synthetic.py --preset schema-100m-5000c
```

Full load capado para extrapolar escritura parquet:

```bash
backend/.venv/bin/python scripts/benchmark_query_lz_synthetic.py --preset full-capped-100m-300c
```

## Cuando hay 5000 columnas

Con 5000 columnas, un preview de 10000 filas no es pequeno: son 50 millones de
celdas. Aunque Arrow y Parquet lo soporten razonablemente, convertir eso a JSON
para el navegador puede volverse el cuello de botella real.

Por eso el benchmark limita por celdas, no solo por filas:

```bash
backend/.venv/bin/python scripts/benchmark_query_lz_synthetic.py \
  --rows 100000000 \
  --columns 5000 \
  --mode preview \
  --preview-rows 10000 \
  --max-preview-cells 500000 \
  --max-batch-cells 500000
```

Ese comando materializa una muestra segura y estima el costo del preview
completo. Si el reporte proyecta cientos de MB de JSON, la conclusion correcta
no es "subir memoria"; es evitar enviar ese payload al frontend.

## Que mide

- `schema_build`: costo de construir un schema ancho.
- `preview_fetch_arrow`: generacion/fetch sintetico por lotes hacia Arrow.
- `preview_arrow_to_polars`: conversion a Polars.
- `preview_write_parquet`: escritura de cache parquet para previews.
- `preview_json_pressure`: estimacion del payload JSON que recibiria la UI.
- `full_fetch_write_parquet`: escritura streaming a parquet para carga completa.
- `cache_read_preview`: lectura rapida de una muestra desde cache parquet.

## Interpretacion

Para Query LZ, el contrato de alto rendimiento deberia ser:

- preview por filas y por celdas, no solo por filas;
- full load en streaming a parquet, sin pasar por pandas para resultados grandes;
- UI consumiendo muestras, perfil y schema, no datasets completos en JSON;
- cache renovable por ejecucion del nodo;
- lectura posterior desde parquet con Polars lazy/scan.

## Validacion corporativa

Este benchmark no reemplaza una prueba real contra Impala. Cuando tengas acceso
al PC corporativo, usa estos resultados como linea base local y comparalos con:

- tiempo hasta primera tanda de filas del driver ODBC;
- velocidad filas/segundo del fetch real;
- escritura parquet desde el stream real;
- tiempo de lectura de preview desde cache;
- tamano final de parquet;
- memoria maxima del proceso.

Si el benchmark sintetico vuela pero el real es lento, el cuello esta en Impala,
red, ODBC o SQL. Si ambos son lentos, el cuello esta en Dagflow o en el formato
de intercambio.
