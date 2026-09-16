import type { NodeType } from "../../../lib/types";

export interface EtlNodeDocText {
  es: string;
  en: string;
}

export interface EtlNodeDoc {
  purpose: EtlNodeDocText;
  inputs: EtlNodeDocText[];
  outputs: EtlNodeDocText[];
  config: EtlNodeDocText[];
  example: EtlNodeDocText;
}

const text = (es: string, en: string): EtlNodeDocText => ({ es, en });

export const ETL_NODE_DOCS: Partial<Record<NodeType, EtlNodeDoc>> = {
  etl_read_csv: {
    purpose: text("Lee un archivo CSV local y lo deja listo para los siguientes nodos.", "Reads a local CSV file and prepares it for downstream nodes."),
    inputs: [text("Archivo CSV seleccionado desde el explorador.", "CSV file selected from the file picker.")],
    outputs: [text("Tabla de datos con columnas detectadas automaticamente.", "Data table with automatically detected columns.")],
    config: [
      text("Selecciona el archivo desde el explorador.", "Select the file from the picker."),
      text("Elige el separador de columnas.", "Choose the column separator."),
      text("Marca si la primera fila trae nombres de columna.", "Mark whether the first row contains column names."),
    ],
    example: text("Carga clientes.csv con encabezado y separador coma.", "Load customers.csv with header and comma separator."),
  },
  etl_read_excel: {
    purpose: text("Lee una hoja de Excel local y la deja lista para transformar.", "Reads a local Excel sheet and prepares it for transformation."),
    inputs: [text("Archivo .xlsx/.xls seleccionado desde el explorador.", ".xlsx/.xls file selected from the file picker.")],
    outputs: [text("Tabla de datos con columnas detectadas.", "Data table with detected columns.")],
    config: [
      text("Selecciona el archivo desde el explorador.", "Select the file from the picker."),
      text("Indica la hoja; si la dejas vacia usa la primera.", "Choose the sheet; leaving it empty uses the first sheet."),
    ],
    example: text("Carga cartera.xlsx desde la hoja base.", "Load portfolio.xlsx from the base sheet."),
  },
  etl_read_parquet: {
    purpose: text("Lee un archivo Parquet local de forma eficiente.", "Reads a local Parquet file efficiently."),
    inputs: [text("Archivo .parquet local.", "Local .parquet file.")],
    outputs: [text("Tabla de datos manteniendo las columnas originales.", "Data table preserving the original columns.")],
    config: [text("Selecciona el archivo Parquet desde el explorador.", "Select the Parquet file from the picker.")],
    example: text("Carga base.parquet y conserva su estructura.", "Load base.parquet and keep its structure."),
  },
  etl_select_columns: {
    purpose: text("Conserva columnas seleccionadas y su orden.", "Keeps selected columns and their order."),
    inputs: [text("Un dataset ETL conectado.", "One connected ETL dataset.")],
    outputs: [text("Tabla con solo las columnas marcadas, en el orden elegido.", "Table with only the checked columns, in the chosen order.")],
    config: [text("Marca columnas, usa Todas/Ninguna y reordena con las flechas.", "Check columns, use All/None and reorder with arrows.")],
    example: text("Conserva id, segmento y score en ese orden.", "Keep id, segment and score in that order."),
  },
  etl_rename_columns: {
    purpose: text("Renombra columnas sin cambiar los datos.", "Renames columns without changing data."),
    inputs: [text("Un dataset ETL conectado.", "One connected ETL dataset.")],
    outputs: [text("Tabla con nombres de columna actualizados.", "Table with updated column names.")],
    config: [text("Elige cada columna y escribe su nuevo nombre.", "Choose each column and type its new name.")],
    example: text("Renombra VALOR a valor y FECHA a fecha.", "Rename AMOUNT to amount and DATE to date."),
  },
  etl_filter_rows: {
    purpose: text("Filtra filas con condiciones visuales AND/OR.", "Filters rows using visual AND/OR conditions."),
    inputs: [text("Un dataset ETL conectado.", "One connected ETL dataset.")],
    outputs: [text("Dataset Parquet con solo las filas que cumplen la condición.", "Parquet dataset with rows matching the condition.")],
    config: [
      text("Agrega condiciones con columna, operador y valor.", "Add conditions with column, operator and value."),
      text("Si hay varias condiciones, elige si deben cumplirse todas o cualquiera.", "When there are multiple conditions, choose whether all or any must match."),
    ],
    example: text('amount >= 100 AND status == "OK"', 'amount >= 100 AND status == "OK"'),
  },
  etl_sort_rows: {
    purpose: text("Ordena filas por una o varias columnas.", "Sorts rows by one or more columns."),
    inputs: [text("Un dataset ETL conectado.", "One connected ETL dataset.")],
    outputs: [text("Dataset Parquet ordenado.", "Sorted Parquet dataset.")],
    config: [
      text("Elige columnas de ordenamiento.", "Choose sort columns."),
      text("Define si cada orden es ascendente o descendente.", "Choose ascending or descending order."),
    ],
    example: text("Ordena por fecha descendente y score ascendente.", "Sort by date descending and score ascending."),
  },
  etl_cast_types: {
    purpose: text("Convierte tipos de columna con tipos claros.", "Casts columns using explicit types."),
    inputs: [text("Un dataset ETL conectado.", "One connected ETL dataset.")],
    outputs: [text("Dataset Parquet con tipos convertidos.", "Parquet dataset with casted types.")],
    config: [text("Elige una columna y selecciona el tipo destino.", "Choose a column and select the target type.")],
    example: text("Convierte fecha a Date y monto a Float64.", "Cast date to Date and amount to Float64."),
  },
  etl_add_column: {
    purpose: text("Crea una columna nueva desde valor fijo, copia, concatenacion o calculo.", "Creates a new column from a literal, copy, concatenation or calculation."),
    inputs: [text("Un dataset ETL conectado.", "One connected ETL dataset.")],
    outputs: [text("Dataset Parquet con la nueva columna.", "Parquet dataset with the new column.")],
    config: [
      text("Escribe el nombre de la nueva columna.", "Type the new column name."),
      text("Elige si sale de un valor fijo, copia, concatenacion o calculo.", "Choose whether it comes from a literal, copy, concatenation or calculation."),
      text("Para calculos, selecciona columnas o valores.", "For calculations, select columns or values."),
    ],
    example: text("Crea amount_tax multiplicando amount por 1.19.", "Create amount_tax by multiplying amount by 1.19."),
  },
  etl_drop_duplicates: {
    purpose: text("Elimina duplicados sobre todas las columnas o un subset.", "Drops duplicates across all columns or a subset."),
    inputs: [text("Un dataset ETL conectado.", "One connected ETL dataset.")],
    outputs: [text("Dataset Parquet deduplicado.", "Deduplicated Parquet dataset.")],
    config: [
      text("Elige las columnas que definen un duplicado.", "Choose the columns that define a duplicate."),
      text("Decide si conservar la primera fila, la ultima o ninguna.", "Choose whether to keep the first row, last row or none."),
    ],
    example: text("Elimina duplicados por cliente_id y fecha conservando la primera fila.", "Drop duplicates by customer_id and date keeping the first row."),
  },
  etl_join: {
    purpose: text("Combina dos tablas con llaves izquierda/derecha asistidas por columnas detectadas.", "Combines two tables with detected-column-assisted left/right keys."),
    inputs: [text("Dataset izquierdo y dataset derecho.", "Left dataset and right dataset.")],
    outputs: [text("Dataset Parquet resultante del join.", "Parquet dataset resulting from the join.")],
    config: [
      text("Selecciona tabla izquierda y tabla derecha.", "Select left and right tables."),
      text("Mapea las llaves de cada lado; puedes usar sugerencias.", "Map keys on each side; suggestions are available."),
      text("Elige el tipo de join: inner, left, right, full, semi o anti.", "Choose the join type: inner, left, right, full, semi or anti."),
    ],
    example: text("Une clientes con saldos usando cliente_id = id.", "Join customers with balances using customer_id = id."),
  },
  etl_union: {
    purpose: text("Apila varios datasets usando estrategias verticales o diagonales.", "Stacks multiple datasets using vertical or diagonal strategies."),
    inputs: [text("Dos o mas datasets ETL conectados.", "Two or more connected ETL datasets.")],
    outputs: [text("Dataset Parquet consolidado.", "Consolidated Parquet dataset.")],
    config: [
      text("Agrega las tablas que quieres apilar.", "Add the tables you want to stack."),
      text("Elige como manejar columnas distintas entre tablas.", "Choose how to handle columns that differ between tables."),
    ],
    example: text("Usa columnas flexibles cuando las tablas no son identicas.", "Use flexible columns when tables are not identical."),
  },
  etl_group_by: {
    purpose: text("Agrupa filas y calcula agregaciones.", "Groups rows and calculates aggregations."),
    inputs: [text("Un dataset ETL conectado.", "One connected ETL dataset.")],
    outputs: [text("Dataset Parquet agregado.", "Aggregated Parquet dataset.")],
    config: [
      text("Elige las columnas para agrupar.", "Choose grouping columns."),
      text("Agrega metricas con columna, operacion y nombre de salida.", "Add metrics with column, operation and output name."),
    ],
    example: text("Agrupa por segmento y suma monto como monto_sum.", "Group by segment and sum amount as amount_sum."),
  },
  etl_data_quality_profile: {
    purpose: text(
      "Audita calidad del dataset con perfil, faltantes, duplicados, tendencias por fecha y PSI opcional.",
      "Audits dataset quality with profile, missing values, duplicates, date trends and optional PSI.",
    ),
    inputs: [text("Un dataset ETL conectado.", "One connected ETL dataset.")],
    outputs: [text("Reporte visual con resumen, metricas por columna, tendencia y estabilidad.", "Visual report with summary, column metrics, trends and stability.")],
    config: [
      text("Elige los reportes a ejecutar.", "Choose the reports to run."),
      text("Selecciona fecha de analisis cuando actives tendencias o PSI.", "Select an analysis date when trends or PSI are enabled."),
    ],
    example: text("Activa PSI y tendencias para ver deriva por periodo desde el mismo nodo.", "Enable PSI and trends to see period drift from the same node."),
  },
  etl_missing_values: {
    purpose: text("Calcula faltantes por columna.", "Calculates missing values per column."),
    inputs: [text("Un dataset ETL conectado.", "One connected ETL dataset.")],
    outputs: [text("Reporte visual con faltantes absolutos y porcentuales.", "Visual report with absolute and percentage missing values.")],
    config: [text("Selecciona la tabla a analizar.", "Select the table to analyze.")],
    example: text("La previsualizacion muestra faltantes por columna.", "Preview shows missing values by column."),
  },
  etl_duplicate_analysis: {
    purpose: text("Cuenta registros duplicados sobre un subset opcional.", "Counts duplicate records over an optional subset."),
    inputs: [text("Un dataset ETL conectado.", "One connected ETL dataset.")],
    outputs: [text("Reporte visual con filas totales y duplicadas.", "Visual report with total and duplicate rows.")],
    config: [text("Elige columnas para definir duplicados; vacio usa toda la fila.", "Choose columns defining duplicates; empty uses the whole row.")],
    example: text("Analiza duplicados por cliente_id y fecha.", "Analyze duplicates by customer_id and date."),
  },
  etl_psi: {
    purpose: text("Mide estabilidad de distribuciones entre periodos de un mismo dataset.", "Measures distribution stability between periods in one dataset."),
    inputs: [text("Un dataset ETL conectado.", "One connected ETL dataset.")],
    outputs: [text("Reporte visual con PSI por columna.", "Visual report with PSI per column.")],
    config: [
      text("Selecciona la columna de fecha o periodo.", "Select the date or period column."),
      text("Selecciona columnas a evaluar.", "Select columns to evaluate."),
      text("Define el numero de cortes para variables numericas.", "Define the number of cuts for numeric variables."),
    ],
    example: text("Compara score y monto del periodo mas reciente contra el anterior.", "Compare score and amount in the latest period against the previous period."),
  },
  etl_dataset_comparison: {
    purpose: text("Compara datasets por llaves, columnas y tolerancias.", "Compares datasets by keys, columns and tolerances."),
    inputs: [text("Dataset izquierdo y dataset derecho.", "Left dataset and right dataset.")],
    outputs: [text("Reporte visual con resumen, diferencias y registros faltantes.", "Visual report with summary, differences and missing records.")],
    config: [
      text("Mapea llaves de izquierda a derecha.", "Map keys from left to right."),
      text("Mapea columnas comparables de izquierda a derecha.", "Map comparable columns from left to right."),
      text("Ajusta tolerancia numerica, mayusculas/minusculas, espacios y nulos.", "Adjust numeric tolerance, case, spaces and null handling."),
    ],
    example: text("Compara saldo contra balance usando id = customer_id.", "Compare balance using id = customer_id."),
  },
  etl_model_backtesting: {
    purpose: text("Evalua modelos binarios con AUC, Gini, KS, matriz y cortes.", "Evaluates binary models with AUC, Gini, KS, matrix and slices."),
    inputs: [text("Dataset con y_true binario, y_proba numerico y y_pred opcional.", "Dataset with binary y_true, numeric y_proba and optional y_pred.")],
    outputs: [text("Reporte visual con vista general, selector por segmentos, matriz dinamica, tendencia por periodo y comparativo periodo-segmento.", "Visual report with global view, segment selector, dynamic matrix, period trend and period-segment comparison.")],
    config: [
      text("Selecciona y_true: la variable real 0/1.", "Select y_true: the actual 0/1 variable."),
      text("Selecciona y_proba: score o probabilidad del modelo.", "Select y_proba: model score or probability."),
      text("Selecciona y_pred solo si ya tienes la prediccion binaria; si no, Dagflow la calcula con el umbral.", "Select y_pred only when a binary prediction already exists; otherwise Dagflow computes it from the threshold."),
      text("Selecciona periodo y hasta 3 columnas de segmento para analizar estabilidad y cortes combinados.", "Select period and up to 3 segment columns to analyze stability and combined cuts."),
      text("Elige Polars para volumen masivo o scikit-learn para compatibilidad; ambos motores calculan sobre todas las filas validas.", "Choose Polars for massive volume or scikit-learn for compatibility; both engines calculate over all valid rows."),
      text("scikit-learn materializa el dataset completo en memoria, por lo que debes validar que el equipo tenga capacidad suficiente.", "scikit-learn materializes the full dataset in memory, so verify that the machine has enough capacity."),
    ],
    example: text("Evalua bad contra pd con corte 0.50.", "Evaluate bad against pd with threshold 0.50."),
  },
  etl_model_scoring: {
    purpose: text("Aplica un modelo entrenado sobre un dataset ETL y agrega prediccion/score.", "Applies a trained model to an ETL dataset and appends prediction/score."),
    inputs: [text("Un dataset ETL con las variables esperadas por el modelo.", "One ETL dataset with the features expected by the model.")],
    outputs: [text("Dataset Parquet con columnas originales mas prediccion y score.", "Parquet dataset with original columns plus prediction and score.")],
	    config: [
	      text("Selecciona el archivo del modelo: pickle, joblib, ONNX, Keras, PyTorch, XGBoost, LightGBM o CatBoost.", "Select the model file: pickle, joblib, ONNX, Keras, PyTorch, XGBoost, LightGBM or CatBoost."),
	      text("Usa las variables guardadas en el artefacto cuando existan; el override manual queda solo para modelos sin metadatos.", "Uses the features saved in the artifact when present; manual override is only for models without metadata."),
	      text("Procesa por lotes de hasta 1.000.000 de filas y opcionalmente por una columna bucket.", "Processes batches up to 1,000,000 rows and optionally by a bucket column."),
	      text("Valida la version de scikit-learn detectada en el artefacto contra la version instalada.", "Validates the scikit-learn version detected in the artifact against the installed version."),
	    ],
    example: text("Califica clientes con modelo.joblib usando edad, ingreso y score_hist en ese orden.", "Score customers with model.joblib using age, income and score_hist in that order."),
  },
  etl_write_csv: {
    purpose: text("Exporta un dataset ETL a CSV local.", "Exports an ETL dataset to local CSV."),
    inputs: [text("Un dataset ETL conectado.", "One connected ETL dataset.")],
    outputs: [text("Archivo CSV final.", "Final CSV file.")],
    config: [text("Elige donde guardar el CSV, su separador y si puede sobrescribir un archivo existente.", "Choose where to save the CSV, its separator, and whether it may overwrite an existing file.")],
    example: text("Guarda la tabla como base.csv separada por punto y coma.", "Save the table as base.csv separated by semicolon."),
  },
  etl_write_excel: {
    purpose: text("Exporta un dataset ETL a Excel local.", "Exports an ETL dataset to local Excel."),
    inputs: [text("Un dataset ETL conectado.", "One connected ETL dataset.")],
    outputs: [text("Archivo Excel final, con hojas adicionales si excede el limite de filas.", "Final Excel file, with additional sheets if row limits are exceeded.")],
    config: [text("Elige donde guardar el Excel, el nombre de la hoja y si puede sobrescribir un archivo existente.", "Choose where to save the Excel file, the sheet name, and whether it may overwrite an existing file.")],
    example: text("Guarda la tabla como base.xlsx en la hoja data.", "Save the table as base.xlsx in the data sheet."),
  },
  etl_write_parquet: {
    purpose: text("Exporta un dataset ETL a Parquet local.", "Exports an ETL dataset to local Parquet."),
    inputs: [text("Un dataset ETL conectado.", "One connected ETL dataset.")],
    outputs: [text("Archivo Parquet final.", "Final Parquet file.")],
    config: [text("Elige donde guardar el Parquet y si puede sobrescribir un archivo existente.", "Choose where to save the Parquet file and whether it may overwrite an existing file.")],
    example: text("Guarda la tabla como base.parquet.", "Save the table as base.parquet."),
  },
};
