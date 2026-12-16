import { shellBatchFiles, shellMode } from "./shellCommands";
import type { NodeType } from "../../../../lib/types";
import { pythonScriptHubItems } from "./pythonConfig";
import { enabledEmailConfigs } from "./emailMessages";
import { isValidWaitSeconds } from "./waitDuration";
import { sensorUsesExpectedDate, TABLE_CONDITION } from "./sensorLoopConfig";

export function guideHasText(value: unknown) {
  return value != null && String(value).trim().length > 0;
}

export function guideHasList(value: unknown) {
  return Array.isArray(value) ? value.some(guideHasText) : guideHasText(value);
}

export function guideHasMapping(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value as Record<string, unknown>).some(([key, item]) => guideHasText(key) && guideHasText(item));
}

export function guideHasScriptPath(config: Record<string, unknown>) {
  if (guideHasText(config.script_path)) return true;
  return pythonScriptHubItems(config).some((item) => item.enabled !== false && guideHasText(item.path));
}

function guideHasFilterRules(value: unknown) {
  if (!Array.isArray(value)) return false;
  return value.some((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const filter = item as Record<string, unknown>;
    const op = String(filter.op ?? "").trim().toLowerCase();
    const needsValue = !["is_null", "is_not_null", "null", "not_null"].includes(op);
    return guideHasText(filter.column) && Boolean(op) && (!needsValue || guideHasText(filter.value));
  });
}

function guideHasGroupAggregations(value: unknown) {
  if (!Array.isArray(value)) return false;
  return value.some((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const aggregation = item as Record<string, unknown>;
    const op = String(aggregation.op ?? aggregation.function ?? "").trim().toLowerCase();
    return Boolean(op) && (op === "count" || guideHasText(aggregation.column));
  });
}

function guideHasAddColumnOperation(config: Record<string, unknown>) {
  const mode = String(config.mode ?? "literal");
  if (mode === "literal") return guideHasText(config.value);
  if (mode === "copy") return guideHasText(config.source);
  if (mode === "concat") return guideHasList(config.columns);
  if (["add", "subtract", "multiply", "divide"].includes(mode)) {
    return guideHasText(config.left) && guideHasText(config.right);
  }
  return false;
}

export function guideRequiredItems(
  type: NodeType,
  config: Record<string, unknown>,
  sensorType: string,
  sensorIngestionMode: string,
  tr: (es: string, en: string) => string,
  projectEntryPoint?: string | null,
) {
  const item = (labelEs: string, labelEn: string, complete: boolean) => ({
    label: tr(labelEs, labelEn),
    complete,
  });
  switch (type) {
    case "nexo":
      return [item("Versión de la integración fijada", "Pinned integration version",
        typeof config.nexo_plan_id === "number" && Number.isSafeInteger(config.nexo_plan_id) && config.nexo_plan_id > 0)];
    case "paradox":
      return [item("Versión del experimento fijada", "Pinned experiment version",
        typeof config.paradox_plan_id === "number" && Number.isSafeInteger(config.paradox_plan_id) && config.paradox_plan_id > 0)];
    case "mimic":
      return [item("Versión de la receta fijada", "Pinned recipe version",
        typeof config.mimic_plan_id === "number" && Number.isSafeInteger(config.mimic_plan_id) && config.mimic_plan_id > 0)];
    case "python_project":
      return [
        item("Proyecto", "Project", Boolean(config.project_id)),
        ...(config.execution_mode === "file"
          ? [item("Archivo principal .py", "Main .py file", guideHasText(config.main_file))]
          : [item("Punto de entrada del proyecto", "Project entry point", guideHasText(projectEntryPoint))]),
      ];
    case "python_script":
      return [item("Script .py activo", "Active .py script", guideHasScriptPath(config))];
    case "query_lz":
      return [
        item("Conexión Impala", "Impala connection", Boolean(config.connection_id)),
        item("SQL", "SQL", guideHasText(config.sql)),
      ];
	    case "sensor": {
      if (sensorType === "recurrence") {
        const recurrenceMode = String(config.recurrence_mode ?? "interval") === "once" ? "once" : "interval";
        if (recurrenceMode === "once") {
          return [item("Modo de ejecución", "Execution mode", true)];
        }
        return [item("Intervalo de recurrencia", "Recurrence interval", Number(config.poke_interval_seconds ?? 0) >= 1)];
      }
      const base = [item("Conexión Impala", "Impala connection", Boolean(config.connection_id))];
      if (sensorType === TABLE_CONDITION) {
        return [
          ...base,
          item("Tabla", "Table", guideHasText(config.condition_table)),
          item("Columna del campo", "Field column", guideHasText(config.condition_column)),
          item("Valor esperado", "Expected value", guideHasText(config.condition_value)),
          ...(sensorUsesExpectedDate(config) ? [
            item("Columna de fecha", "Date column", guideHasText(config.condition_date_column)),
            item("Fecha esperada", "Expected date", guideHasText(config.condition_date)),
          ] : []),
        ];
      }
      if (sensorIngestionMode === "table_has_date") {
        return [
          ...base,
          item("Tabla", "Table", guideHasText(config.table ?? config.stats_table)),
          item("Fecha esperada", "Expected date", guideHasText(config.target_date ?? config.expected_date)),
        ];
      }
      if (sensorIngestionMode === "compare_tables") {
        return [
          ...base,
          item("Tabla fuente", "Source table", guideHasText(config.source_table)),
          item("Tabla resultado", "Target table", guideHasText(config.target_table)),
        ];
      }
      return [
        ...base,
        item("SQL fuente", "Source SQL", guideHasText(config.source_sql)),
        ...(sensorIngestionMode === "parameters"
          ? [item("Fechas esperadas", "Expected dates", guideHasText(config.expected_dates))]
          : [item("SQL destino", "Target SQL", guideHasText(config.target_sql))]),
	      ];
	    }
	    case "sensor_control": {
	      const targetScope = String(config.target_scope ?? "all") === "selected" ? "selected" : "all";
	      return [
	        item("Acción", "Action", String(config.action ?? "pause") === "pause" || String(config.action ?? "") === "resume"),
	        item(
	          "Sensores objetivo",
	          "Target sensors",
	          targetScope === "all" || guideHasList(config.target_sensor_node_keys),
	        ),
	      ];
	    }
	    case "human_approval":
	      return [
	        item("Título", "Title", guideHasText(config.title)),
	        item("Política de vencimiento", "Timeout policy", Number(config.timeout_minutes ?? 0) >= 0),
	      ];
	    case "branch":
      return [item("Expresión booleana", "Boolean expression", guideHasText(config.expression))];
    case "sub_workflow":
      return [item("Workflow destino", "Target workflow", Boolean(config.workflow_id))];
    case "wait":
      return [item("Duración", "Duration", isValidWaitSeconds(config.seconds ?? 0))];
    case "send_email": {
      const messages = enabledEmailConfigs(config);
      return [
        item("Destinatarios de cada mensaje habilitado", "Recipients of each enabled message", messages.length > 0 && messages.every((message) => guideHasText(message.to))),
        item("Asunto de cada mensaje habilitado", "Subject of each enabled message", messages.length > 0 && messages.every((message) => guideHasText(message.subject))),
        item("Contenido de cada mensaje habilitado", "Content of each enabled message", messages.length > 0 && messages.every((message) => guideHasText(message.body) || guideHasList(message.body_table_node_keys))),
      ];
    }
    case "http_request":
      return [item("URL", "URL", guideHasText(config.url))];
    case "shell_command":
      return shellMode(config) === "batch"
        ? [item("Archivos .bat", ".bat files", shellBatchFiles(config).length > 0)]
        : [item("Sentencias de terminal", "Terminal statements", guideHasText(config.command))];
    case "run_cdp_job":
      return [
        item("Dominio CML", "CML domain", guideHasText(config.cml_host)),
        item("API key", "API key", Boolean(config.api_key_secret_id)),
        item("Proyecto y job", "Project and job", guideHasText(config.project_id) && guideHasText(config.job_id)),
      ];
    case "harbor": {
      const needsTarget = config.operation === "migrate_to_cdp"
        || config.operation === "migrate_to_onprem"
        || !config.operation;
      return [
        item("Conexión origen", "Source connection", Boolean(config.source_connection_id)),
        item("Tabla origen", "Source table", guideHasText(config.source_table)),
        ...(config.operation === "list_partitions" ? [] : [
          item("Zona de proceso origen", "Source process zone", guideHasText(config.process_zone)),
        ]),
        ...(needsTarget ? [
          item("Conexión destino", "Target connection", Boolean(config.target_connection_id)),
          item("Tabla destino", "Target table", guideHasText(config.target_table)),
          item("Zona de proceso destino", "Target process zone", guideHasText(config.target_process_zone ?? config.process_zone)),
        ] : []),
        ...(config.operation === "list_partitions" ? [] : [
          item("Contraseña OnPrem de Bóveda", "OnPrem password from Vault", Boolean(config.onprem_password_secret_id)),
        ]),
      ];
    }
    case "sparky":
      return [
        item("Conexión Impala", "Impala connection", Boolean(config.connection_id)),
        item("Tabla destino", "Target table", guideHasText(config.target_table)),
      ];
    case "atlas_generator_yaml":
      return [item("YAML", "YAML", guideHasText(config.yaml_path) || guideHasText(config.yaml_text_override))];
    case "loop_start":
      return [item("Modo de iteración", "Iteration mode", guideHasText(config.iteration_mode))];
    case "etl_read_csv":
    case "etl_read_excel":
    case "etl_read_parquet":
      return [item("Archivo de entrada", "Input file", guideHasText(config.path))];
    case "etl_join":
      return [
        item("Dataset izquierdo", "Left dataset", guideHasText(config.left_path)),
        item("Dataset derecho", "Right dataset", guideHasText(config.right_path)),
        item("Llave de join", "Join key", guideHasList(config.on) || guideHasList(config.left_on)),
      ];
    case "etl_union":
      return [item("Dos datasets", "Two datasets", Array.isArray(config.input_paths) && config.input_paths.filter(guideHasText).length >= 2)];
    case "etl_group_by":
      return [
        item("Dataset de entrada", "Input dataset", guideHasText(config.input_path)),
        item("Llaves", "Keys", guideHasList(config.keys ?? config.by)),
        item("Agregaciones", "Aggregations", guideHasGroupAggregations(config.aggregations)),
      ];
    case "etl_select_columns":
      return [
        item("Dataset de entrada", "Input dataset", guideHasText(config.input_path)),
        item("Columnas", "Columns", guideHasList(config.columns)),
      ];
    case "etl_rename_columns":
      return [
        item("Dataset de entrada", "Input dataset", guideHasText(config.input_path)),
        item("Mapa de renombrado", "Rename map", guideHasMapping(config.columns ?? config.mapping)),
      ];
    case "etl_filter_rows":
      return [
        item("Dataset de entrada", "Input dataset", guideHasText(config.input_path)),
        item("Filtros", "Filters", guideHasFilterRules(config.filters)),
      ];
    case "etl_sort_rows":
      return [
        item("Dataset de entrada", "Input dataset", guideHasText(config.input_path)),
        item("Columnas", "Columns", guideHasList(config.columns ?? config.by)),
      ];
    case "etl_cast_types":
      return [
        item("Dataset de entrada", "Input dataset", guideHasText(config.input_path)),
        item("Tipos", "Types", guideHasMapping(config.types)),
      ];
    case "etl_add_column":
      return [
        item("Dataset de entrada", "Input dataset", guideHasText(config.input_path)),
        item("Nombre de columna", "Column name", guideHasText(config.name)),
        item("Operación completa", "Complete operation", guideHasAddColumnOperation(config)),
      ];
    case "etl_dataset_comparison":
      return [
        item("Dataset izquierdo", "Left dataset", guideHasText(config.left_path)),
        item("Dataset derecho", "Right dataset", guideHasText(config.right_path)),
        item("Mapa de llaves", "Key map", guideHasMapping(config.key_map) || guideHasList(config.keys)),
      ];
    case "etl_model_backtesting":
      return [
        item("Dataset de entrada", "Input dataset", guideHasText(config.input_path)),
        item("Variable objetivo", "Target column", guideHasText(config.y_true_column ?? config.target_column ?? config.target)),
        item("Score", "Score", guideHasText(config.y_proba_column ?? config.score_column ?? config.proba_column ?? config.score)),
      ];
    case "etl_model_scoring":
      return [
        item("Dataset de entrada", "Input dataset", guideHasText(config.input_path)),
        item("Modelo", "Model", guideHasText(config.model_path)),
      ];
    case "etl_write_csv":
    case "etl_write_excel":
    case "etl_write_parquet":
      return [
        item("Dataset de entrada", "Input dataset", guideHasText(config.input_path)),
        item("Archivo de salida", "Output file", guideHasText(config.output_path)),
        item("Política overwrite", "Overwrite policy", true),
      ];
    case "etl_psi":
      return [
        item("Dataset de entrada", "Input dataset", guideHasText(config.input_path)),
        item("Fecha o periodo", "Date or period", guideHasText(config.date_column ?? config.period_column)),
      ];
    case "etl_data_quality_profile":
    case "etl_missing_values":
    case "etl_duplicate_analysis":
    case "etl_table_preview":
    case "etl_drop_duplicates":
      return [item("Dataset de entrada", "Input dataset", guideHasText(config.input_path))];
    default:
      return [];
  }
}

export function guideCopy(
  type: NodeType,
  nodeTypeLabel: string,
  sensorType: string,
  tr: (es: string, en: string) => string,
) {
  switch (type) {
    case "nexo":
      return {
        purpose: tr("Descubre relaciones y une tablas sin multiplicar las filas de la base.", "Discover relationships and join tables without multiplying base rows."),
        firstStep: tr("Elige una base y las fuentes que quieres relacionar.", "Choose a base and the sources to link."),
        nextStep: tr("Revisa las llaves, la cobertura y las fechas antes de fijar una ruta.", "Review keys, coverage and dates before pinning a path."),
      };
    case "paradox":
      return {
        purpose: tr("Compara escenarios históricos en una publicación privada.", "Compare historical scenarios on a private publication."),
        firstStep: tr("Elige la publicación y define qué fechas y valores quieres simular.", "Choose a publication and the dates and values to simulate."),
        nextStep: tr("Revisa los límites y fija una versión antes de ejecutar.", "Check the limits and pin a version before running."),
      };
    case "mimic":
      return {
        purpose: tr("Publica un dataset a partir de una receta aprendida con ejemplos.", "Publishes a dataset from a recipe learned from examples."),
        firstStep: tr("Elige una versión o enseña la transformación y valídala con otro ejemplo.", "Choose a version or teach a transformation and validate it on a separate example."),
        nextStep: tr("Revisa las fuentes de la versión fijada y ejecuta el flujo privado.", "Check the pinned version’s sources and run the private workflow."),
      };
	    case "sensor":
        if (sensorType === TABLE_CONDITION) {
          return {
            purpose: tr("Comprueba si una fila de Impala cumple la condición.", "Checks whether a row in Impala meets the condition."),
            firstStep: tr("Indica la tabla, el campo y su valor esperado.", "Enter the table, field and expected value."),
            nextStep: tr("Si necesitas un corte, agrega la fecha. Conecta las salidas que vas a usar.", "Add a date if you need a cutoff. Connect the outputs you plan to use."),
          };
        }
	      return sensorType === "recurrence"
        ? {
            purpose: tr("Dispara el flujo por una recurrencia simple.", "Starts the flow on a simple recurrence."),
            firstStep: tr("Define cada cuánto debe dispararse.", "Define how often it should fire."),
            nextStep: tr("Conecta este Sensor al primer nodo que debe ejecutarse.", "Connect this Sensor to the first node that should run."),
          }
        : {
            purpose: tr("Espera la última ingestión disponible antes de liberar el flujo.", "Waits for the latest ingestion before releasing the flow."),
            firstStep: tr("Selecciona conexión y modo de validación.", "Select the connection and validation mode."),
            nextStep: tr("Conecta el Sensor al Read o proceso que depende de esa ingestión.", "Connect the Sensor to the Read or process that depends on that ingestion."),
	          };
	    case "sensor_control":
	      return {
	        purpose: tr("Pausa o reactiva sensores del flujo al terminar una rama.", "Pauses or resumes workflow sensors when a branch completes."),
	        firstStep: tr("Elige si pausa o reactiva sensores y define el alcance.", "Choose whether it pauses or resumes sensors and set the scope."),
	        nextStep: tr("Conéctalo al final de la rama exitosa que debe cerrar el ciclo.", "Connect it at the end of the successful branch that should close the cycle."),
	      };
	    case "human_approval":
	      return {
	        purpose: tr("Espera una decisión humana sin ocupar un worker.", "Waits for a human decision without occupying a worker."),
	        firstStep: tr("Describe qué debe revisarse y quién puede decidir.", "Describe what must be reviewed and who can decide."),
	        nextStep: tr("Conecta las salidas Aprobado y Rechazado.", "Connect the Approved and Rejected outputs."),
	      };
	    case "query_lz":
      return {
        purpose: tr("Ejecuta SQL en Impala y publica el resultado como dataset.", "Runs SQL in Impala and publishes the result as a dataset."),
        firstStep: tr("Selecciona conexión y escribe SQL.", "Select a connection and write SQL."),
        nextStep: tr("Usa Explain o prueba el nodo antes de conectarlo con los siguientes nodos.", "Use Explain or test the node before connecting downstream."),
      };
    case "python_project":
    case "python_script":
      return {
        purpose: tr("Ejecuta lógica Python como parte del flujo.", "Runs Python logic as part of the flow."),
        firstStep: tr("Selecciona el proyecto o script principal.", "Select the project or main script."),
        nextStep: tr("Prueba el nodo y revisa la terminal integrada.", "Test the node and review the integrated terminal."),
      };
    case "branch":
      return {
        purpose: tr("Decide la ruta del flujo con una expresión booleana.", "Chooses the flow route with a boolean expression."),
        firstStep: tr("Escribe la condición TRUE/FALSE.", "Write the TRUE/FALSE condition."),
        nextStep: tr("Conecta salidas TRUE y FALSE.", "Connect TRUE and FALSE outputs."),
      };
    case "loop_start":
      return {
        purpose: tr("Ejecuta un bloque varias veces.", "Runs a block multiple times."),
        firstStep: tr("Elige cómo se generan las iteraciones.", "Choose how iterations are generated."),
        nextStep: tr("Conecta Loop Start, bloque y Loop End.", "Connect Loop Start, the block, and Loop End."),
      };
    case "loop_end":
      return {
        purpose: tr("Cierra una zona repetible y resume sus iteraciones.", "Closes a repeatable section and summarizes its iterations."),
        firstStep: tr("Conecta aquí el último nodo del bloque repetible.", "Connect the last node of the repeatable block here."),
        nextStep: tr("Ejecuta desde Loop Start para validar el ciclo completo.", "Run from Loop Start to validate the full loop."),
      };
    case "sub_workflow":
      return {
        purpose: tr("Invoca otro flujo como parte de este canvas.", "Invokes another workflow as part of this canvas."),
        firstStep: tr("Selecciona el workflow destino.", "Select the target workflow."),
        nextStep: tr("Define si Dagflow debe esperar su finalización.", "Define whether Dagflow should wait for completion."),
      };
    case "super_node":
      return {
        purpose: tr("Agrupa varios nodos en un bloque editable.", "Groups multiple nodes into an editable block."),
        firstStep: tr("Entra al super nodo para editar su canvas interno.", "Enter the super node to edit its internal canvas."),
        nextStep: tr("Conecta entradas y salidas del bloque con el flujo principal.", "Connect the block inputs and outputs with the main flow."),
      };
    case "email_trigger":
      return {
        purpose: tr("Representa un disparador por correo para iniciar el flujo.", "Represents an email trigger to start the flow."),
        firstStep: tr("Revisa la configuración del disparador en el flujo.", "Review trigger configuration at workflow level."),
        nextStep: tr("Conecta el disparador al primer nodo operativo.", "Connect the trigger to the first operational node."),
      };
    case "wait":
      return {
        purpose: tr("Pausa la ejecución durante un intervalo controlado.", "Pauses execution for a controlled interval."),
        firstStep: tr("Define la duración de espera.", "Define the wait duration."),
        nextStep: tr("Conéctalo entre los pasos que necesitan separación temporal.", "Connect it between steps that need temporal separation."),
      };
    case "send_email":
      return {
        purpose: tr("Envía una notificación con mensaje y adjuntos del flujo.", "Sends a notification with a message and flow attachments."),
        firstStep: tr("Completa destinatarios, asunto y mensaje.", "Complete recipients, subject, and message."),
        nextStep: tr("Agrega adjuntos HTML si el flujo produce reportes.", "Add HTML attachments if the flow produces reports."),
      };
    case "http_request":
      return {
        purpose: tr("Llama un endpoint HTTP desde el flujo.", "Calls an HTTP endpoint from the flow."),
        firstStep: tr("Define URL, método y headers necesarios.", "Define URL, method, and required headers."),
        nextStep: tr("Ejecuta una prueba y revisa código de respuesta.", "Run a test and review the response code."),
      };
    case "shell_command":
      return {
        purpose: tr("Ejecuta comandos o archivos .bat en el equipo ejecutor.", "Runs commands or .bat files on the execution host."),
        firstStep: tr("Elige el modo y escribe las sentencias o selecciona los archivos.", "Choose the mode and enter statements or select files."),
        nextStep: tr("Ejecuta y revisa la salida en la consola del nodo.", "Run and review the output in the node console."),
      };
    case "run_cdp_job":
      return {
        purpose: tr("Dispara un job de CML/CDP desde Dagflow.", "Launches a CML/CDP job from Dagflow."),
        firstStep: tr("Configura dominio, API key, proyecto y job.", "Configure domain, API key, project, and job."),
        nextStep: tr("Sincroniza script si aplica y prueba el lanzamiento.", "Sync the script if needed and test the launch."),
      };
    case "harbor":
      return {
        purpose: tr("Mueve o descarga tablas entre OnPremise y CDP.", "Moves or downloads tables between OnPremise and CDP."),
        firstStep: tr("Elige operación, conexión origen y tabla.", "Choose operation, source connection, and table."),
        nextStep: tr("Completa destino, particiones y credenciales necesarias.", "Complete destination, partitions, and required credentials."),
      };
    case "sparky":
      return {
        purpose: tr("Carga datasets o archivos en Impala/Hadoop usando sparky-bc.", "Loads datasets or files into Impala/Hadoop using sparky-bc."),
        firstStep: tr("Conecta el dataset o selecciona archivo de carga.", "Connect the dataset or select the upload file."),
        nextStep: tr("Define tabla destino y ejecuta con consola de seguimiento.", "Define the target table and run with console tracking."),
      };
    case "atlas_generator_yaml":
      return {
        purpose: tr("Genera o valida definiciones Atlas desde YAML.", "Generates or validates Atlas definitions from YAML."),
        firstStep: tr("Abre Atlas o selecciona un archivo YAML existente.", "Open Atlas or select an existing YAML file."),
        nextStep: tr("Acepta la ruta propuesta, configura y ejecuta.", "Accept the suggested path, configure, and run."),
      };
    case "etl_read_csv":
      return {
        purpose: tr("Lee un CSV local y lo publica como dataset del flujo.", "Reads a local CSV and publishes it as a flow dataset."),
        firstStep: tr("Indica la ruta del archivo CSV.", "Set the CSV file path."),
        nextStep: tr("Ajusta separador, encabezado y encoding si hace falta.", "Adjust delimiter, header, and encoding if needed."),
      };
    case "etl_read_excel":
      return {
        purpose: tr("Lee una hoja Excel y la publica como dataset del flujo.", "Reads an Excel sheet and publishes it as a flow dataset."),
        firstStep: tr("Indica archivo y hoja de entrada.", "Set the input file and sheet."),
        nextStep: tr("Valida las columnas antes de conectarlo con los siguientes nodos.", "Validate columns before connecting downstream."),
      };
    case "etl_read_parquet":
      return {
        purpose: tr("Lee un Parquet local y lo publica como dataset del flujo.", "Reads a local Parquet and publishes it as a flow dataset."),
        firstStep: tr("Indica la ruta del archivo Parquet.", "Set the Parquet file path."),
        nextStep: tr("Ejecuta una prueba para confirmar esquema y filas.", "Run a test to confirm schema and rows."),
      };
    case "etl_write_csv":
    case "etl_write_excel":
    case "etl_write_parquet":
      return {
        purpose: tr("Escribe un dataset del flujo en un archivo local.", "Writes a flow dataset to a local file."),
        firstStep: tr("Conecta el dataset de entrada y define la salida.", "Connect the input dataset and define the output."),
        nextStep: tr("Guarda y ejecuta desde este nodo para validar la exportación.", "Save and run from this node to validate the export."),
      };
    case "etl_join":
      return {
        purpose: tr("Cruza dos datasets y conserva filas según el tipo de join.", "Joins two datasets and keeps rows according to the join type."),
        firstStep: tr("Conecta dataset izquierdo y derecho en sus puertos.", "Connect the left and right datasets to their ports."),
        nextStep: tr("Selecciona las llaves de cruce y ejecuta una prueba.", "Select the join keys and run a test."),
      };
    case "etl_union":
      return {
        purpose: tr("Apila dos o tres datasets con estructura compatible.", "Stacks two or three datasets with compatible structure."),
        firstStep: tr("Conecta al menos dos datasets de entrada.", "Connect at least two input datasets."),
        nextStep: tr("Revisa columnas compatibles antes de usar la salida.", "Review compatible columns before using the output."),
      };
    case "etl_group_by":
      return {
        purpose: tr("Agrupa un dataset y calcula métricas agregadas.", "Groups a dataset and computes aggregate metrics."),
        firstStep: tr("Conecta el dataset y elige llaves de agrupación.", "Connect the dataset and choose grouping keys."),
        nextStep: tr("Agrega métricas y valida el resultado.", "Add metrics and validate the result."),
      };
    case "etl_select_columns":
      return {
        purpose: tr("Reduce el dataset a las columnas necesarias.", "Reduces the dataset to the required columns."),
        firstStep: tr("Conecta el dataset de entrada.", "Connect the input dataset."),
        nextStep: tr("Selecciona columnas en el orden de salida.", "Select columns in output order."),
      };
    case "etl_rename_columns":
      return {
        purpose: tr("Estandariza nombres de columnas sin cambiar los datos.", "Standardizes column names without changing data."),
        firstStep: tr("Conecta el dataset que quieres renombrar.", "Connect the dataset to rename."),
        nextStep: tr("Define cada columna origen y su nuevo nombre.", "Define each source column and new name."),
      };
    case "etl_filter_rows":
      return {
        purpose: tr("Filtra filas usando condiciones sobre columnas.", "Filters rows using column conditions."),
        firstStep: tr("Conecta el dataset de entrada.", "Connect the input dataset."),
        nextStep: tr("Configura filtros y revisa las filas resultantes.", "Configure filters and review resulting rows."),
      };
    case "etl_sort_rows":
      return {
        purpose: tr("Ordena el dataset por una o varias columnas.", "Sorts the dataset by one or more columns."),
        firstStep: tr("Conecta el dataset de entrada.", "Connect the input dataset."),
        nextStep: tr("Selecciona columnas y sentido de ordenamiento.", "Select columns and sort direction."),
      };
    case "etl_cast_types":
      return {
        purpose: tr("Convierte tipos de columnas para preparar cálculos o salidas.", "Casts column types to prepare calculations or outputs."),
        firstStep: tr("Conecta el dataset de entrada.", "Connect the input dataset."),
        nextStep: tr("Asigna el tipo esperado por columna.", "Assign the expected type per column."),
      };
    case "etl_add_column":
      return {
        purpose: tr("Crea una columna nueva a partir de una expresión o valor.", "Creates a new column from an expression or value."),
        firstStep: tr("Conecta el dataset de entrada.", "Connect the input dataset."),
        nextStep: tr("Define nombre, expresión y tipo de columna.", "Define column name, expression, and type."),
      };
    case "etl_drop_duplicates":
      return {
        purpose: tr("Elimina duplicados usando todo el dataset o un subconjunto.", "Removes duplicates using the full dataset or a subset."),
        firstStep: tr("Conecta el dataset de entrada.", "Connect the input dataset."),
        nextStep: tr("Ajusta el subconjunto de columnas si aplica.", "Adjust the column subset if needed."),
      };
    case "etl_dataset_comparison":
      return {
        purpose: tr("Compara dos datasets y reporta diferencias por llaves.", "Compares two datasets and reports differences by keys."),
        firstStep: tr("Conecta dataset izquierdo y derecho.", "Connect the left and right datasets."),
        nextStep: tr("Define llaves y columnas de comparación.", "Define keys and comparison columns."),
      };
    case "etl_model_backtesting":
      return {
        purpose: tr("Evalúa desempeño histórico de un modelo con etiquetas y scores.", "Evaluates historical model performance with labels and scores."),
        firstStep: tr("Conecta el dataset con objetivo y score.", "Connect the dataset with target and score."),
        nextStep: tr("Selecciona columnas y revisa métricas por periodo.", "Select columns and review metrics by period."),
      };
    case "etl_model_scoring":
      return {
        purpose: tr("Aplica un artefacto de modelo sobre un dataset del flujo.", "Applies a model artifact to a flow dataset."),
        firstStep: tr("Conecta el dataset y carga el archivo del modelo.", "Connect the dataset and load the model file."),
        nextStep: tr("Verifica variables esperadas y versión de scikit-learn.", "Verify expected variables and scikit-learn version."),
      };
    case "etl_psi":
      return {
        purpose: tr("Mide estabilidad poblacional entre periodos.", "Measures population stability across periods."),
        firstStep: tr("Conecta el dataset y selecciona fecha o periodo.", "Connect the dataset and select date or period."),
        nextStep: tr("Elige variables y revisa segmentos con mayor deriva.", "Choose variables and review segments with the largest drift."),
      };
    case "etl_data_quality_profile":
      return {
        purpose: tr("Genera un perfil de calidad y salud del dataset.", "Generates a quality and health profile for the dataset."),
        firstStep: tr("Conecta el dataset de entrada.", "Connect the input dataset."),
        nextStep: tr("Selecciona reportes y ejecuta para diagnosticar.", "Select reports and run diagnostics."),
      };
    case "etl_missing_values":
      return {
        purpose: tr("Analiza valores faltantes por columna.", "Analyzes missing values by column."),
        firstStep: tr("Conecta el dataset de entrada.", "Connect the input dataset."),
        nextStep: tr("Ejecuta y revisa columnas con mayor ausencia.", "Run and review columns with most missing values."),
      };
    case "etl_duplicate_analysis":
      return {
        purpose: tr("Detecta duplicados y ayuda a definir reglas de limpieza.", "Detects duplicates and helps define cleanup rules."),
        firstStep: tr("Conecta el dataset de entrada.", "Connect the input dataset."),
        nextStep: tr("Define subconjunto de columnas si aplica.", "Define a column subset if needed."),
      };
    case "etl_table_preview":
      return {
        purpose: tr("Inspecciona una muestra del dataset sin transformarlo.", "Inspects a sample of the dataset without transforming it."),
        firstStep: tr("Conecta el dataset que quieres revisar.", "Connect the dataset to inspect."),
        nextStep: tr("Ejecuta la previsualización y confirma columnas/tipos.", "Run the preview and confirm columns/types."),
      };
    default:
      break;
  }
  return {
    purpose: tr(`Configura y ejecuta ${nodeTypeLabel} dentro del flujo.`, `Configures and runs ${nodeTypeLabel} inside the flow.`),
    firstStep: tr("Completa los campos obligatorios primero.", "Complete required fields first."),
    nextStep: tr("Guarda, conecta y prueba el nodo.", "Save, connect, and test the node."),
  };
}
