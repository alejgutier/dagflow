# Dagflow: guia corporativa

Esta guia resume como instalar Dagflow, ejecutar flujos, resolver secretos y
versionar proyectos en un entorno corporativo.

## 1. Instalar Dagflow

Requisito obligatorio:

- Python `3.9.12`

Si `pip` ya esta configurado para Artifactory:

```bash
python -m pip install --upgrade pip
python -m pip install dagflow
dagflow
```

Windows:

```powershell
py -3.9 -m pip install --upgrade pip
py -3.9 -m pip install dagflow
dagflow
```

Si el equipo usa un ambiente virtual:

```bash
python -m venv .venv
. .venv/bin/activate
python -m pip install dagflow
dagflow
```

Windows:

```powershell
py -3.9 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install dagflow
dagflow
```

Dagflow guarda su estado local en `~/.dagflow` por defecto. Para usar otra ruta:

```bash
dagflow --home /ruta/dagflow-data
```

## 2. Dependencias corporativas

Desde la carpeta restaurada con Kadabra, instala `backend/requirements.txt` e
inicia `ejecutar_dagflow.py` con el Python del entorno. Las dependencias base
incluyen `atlas-generator==1.2.1` y `PyQt6>=6.10,<6.11` para su interfaz.
Harbor instala `harbor-transporter==1.0.4` en su propio entorno al ejecutar el
primer nodo; el entorno se reutiliza en ejecuciones posteriores.

El EXE contiene el motor y la interfaz de Atlas/PyQt6. «Abrir Atlas» la inicia
desde el mismo ejecutable en otro proceso y la muestra al frente, sin crear
otro entorno ni descargar paquetes. En una instalación desde Python se usa el
entorno donde ya está instalado Atlas; puedes elegir otro en «Entorno de Atlas».

Sparky permanece aislado y se instala solo cuando el flujo lo use:

```bash
python -m pip install sparky-bc==2.11.7
```

Si configuras un nodo Harbor o Atlas con un ejecutable de Python diferente al
ambiente de Dagflow, ese segundo ambiente debe poder instalar o importar su
dependencia corporativa.

Para proyectos exportados:

- Sparky usa `python -m dagflow.runners.sparky`.
- Harbor usa `python -m dagflow.runners.harbor`.
- CDP Job usa `python -m dagflow.runners.cdp_job`.

Puedes reemplazar un runner por uno propio:

```bash
export DAGFLOW_SPARKY_CLI="python -m mi_empresa.sparky_runner"
export DAGFLOW_HARBOR_CLI="python -m mi_empresa.harbor_runner"
export DAGFLOW_CDP_JOB_CLI="python -m mi_empresa.cdp_job_runner"
```

PowerShell:

```powershell
$env:DAGFLOW_SPARKY_CLI = "python -m mi_empresa.sparky_runner"
$env:DAGFLOW_HARBOR_CLI = "python -m mi_empresa.harbor_runner"
$env:DAGFLOW_CDP_JOB_CLI = "python -m mi_empresa.cdp_job_runner"
```

Validacion minima en PC corporativo:

| Runner | Prueba obligatoria | Resultado esperado |
| --- | --- | --- |
| Sparky | Ejecutar un nodo con dataframe cacheado y otro con archivo CSV pequeño. | Runtime aislado usa `sparky-bc==2.11.7`, convierte a pandas solo dentro del runner y deja log por nodo. |
| Harbor | Ejecutar transporte con credenciales de prueba y archivo pequeno. | No imprime credenciales y reporta estado terminal con `return_code=0`. |
| CDP Job | Ejecutar job CML con API key moderna. | Retorna `run_id`, URL de seguimiento y logs accionables si el API rechaza permisos. |
| Atlas Generator | Abrir Atlas desde el nodo, guardar un YAML y aceptar la ruta propuesta; luego ejecutar al menos un modulo/feature. | La UI PyQt6 abre como proceso externo, Dagflow detecta el YAML y `atlas-generator==1.2.1` ejecuta correctamente. |
| Send Email | Enviar correo sin adjuntos a dominio externo y con adjunto a dominio permitido. | Bloquea adjuntos externos y permite `bancolombia.com.co`, `bam.com.gt`, `bancoagricola.com.sv`. |

Si un runner corporativo no puede validarse en el equipo local, deja el contrato
CLI configurado y documenta el pendiente en el repo del flujo antes de hacer
handoff. La falla debe quedar como falta de entorno, no como ambiguedad tecnica.

## 3. Ejecutar Dagflow visual

```bash
dagflow
```

Con puerto especifico:

```bash
dagflow --port 8010
```

Abre `http://localhost:<puerto>`. Desde la UI puedes crear flujos, ejecutar
nodos, revisar consola por nodo, exportar proyectos y sincronizar con Azure.

## 4. Exportar un flujo como proyecto

En la vista **Flujos**, usa la opcion de exportacion avanzada del flujo. El
resultado es una carpeta o ZIP con esta idea:

```text
mi_flujo/
├── dagflow.yaml
├── dagflow.lock
├── secrets.resolve.yaml
├── conf/
├── contracts/
├── graph/
├── profiles/
├── steps/
├── src/
├── tests/
├── README.md
├── setup.py
├── pyproject.toml
└── MANIFEST.in
```

Archivos clave:

- `dagflow.yaml`: manifiesto canonico del proyecto.
- `steps/`: un archivo por paso del DAG; puedes activar o desactivar pasos.
- `profiles/local.yaml`: bindings locales de conexiones, secretos y proyectos.
- `secrets.resolve.yaml`: secretos que deben resolverse en el ambiente destino.
- `dagflow.lock`: checksums y contratos compilados para detectar cambios.
- `runs/`: se crea al ejecutar; no debe versionarse.

## 5. Ejecutar un proyecto exportado

Desde la carpeta del proyecto:

```bash
python -m pip install -e .
dagflow project doctor --project .
dagflow project run --project . --max-workers 3
```

Tambien puedes ejecutar el paquete:

```bash
python -m mi_flujo
```

Comandos principales:

| Comando | Uso |
| --- | --- |
| `dagflow project plan --project .` | Ver orden de ejecucion y pasos activos. |
| `dagflow project validate --project .` | Validar DAG y recursos antes de correr. |
| `dagflow project doctor --project .` | Diagnostico completo del proyecto. |
| `dagflow project run --project .` | Ejecutar el flujo completo. |
| `dagflow project run --project . --skip 3,n_email` | Saltar pasos solo en esa corrida. |
| `dagflow project disable 3 --project .` | Desactivar un paso editando YAML. |
| `dagflow project enable n_email --project .` | Reactivar un paso. |
| `dagflow project diff --project .` | Ver cambios contra `dagflow.lock`. |
| `dagflow project sync-lock --project .` | Actualizar lock despues de cambios revisados. |

## 6. Resolver conexiones y secretos

Primero lista pendientes:

```bash
dagflow project resources --project .
```

Conectar un DSN local:

```bash
dagflow project bind connection connection_impala --dsn MI_DSN --project .
```

Resolver un secreto por variable de entorno:

```bash
dagflow project bind secret secret_cdp_api_key --env DAGFLOW_CDP_API_KEY --project .
export DAGFLOW_CDP_API_KEY="valor-real"
```

PowerShell:

```powershell
dagflow project bind secret secret_cdp_api_key --env DAGFLOW_CDP_API_KEY --project .
$env:DAGFLOW_CDP_API_KEY = "valor-real"
```

Resolver un proyecto Python local:

```bash
dagflow project bind project project_modelo --path ../modelo --entry-point paquete.jobs --project .
```

Regla de seguridad:

- Nunca escribas passwords, API keys ni tokens reales en `dagflow.yaml`,
  `steps/`, `profiles/` o `conf/`.
- Versiona `secrets.resolve.yaml` porque contiene aliases, no valores reales.
- Usa variables de entorno, `.env.local`, vault corporativo o Key Vault segun la
  politica de la empresa.

Variables comunes:

```bash
export DAGFLOW_CDP_API_KEY="..."
export DAGFLOW_SPARKY_ONPREM_PASSWORD="..."
export DAGFLOW_HARBOR_ONPREM_PASSWORD="..."
export DAGFLOW_SMTP_FROM="dagflow@empresa.com"
export DAGFLOW_SMTP_HOST="smtp.empresa.com"
export DAGFLOW_SMTP_PORT="587"
```

## 7. Versionar flujos

Recomendacion para Git/Azure:

```bash
dagflow project doctor --project .
dagflow project diff --project .
dagflow project sync-lock --project .
git status
git add dagflow.yaml dagflow.lock secrets.resolve.yaml conf contracts graph profiles steps src tests README.md setup.py pyproject.toml MANIFEST.in
git commit -m "Update Dagflow project"
git push
```

No versionar:

- `runs/`
- `.venv/`
- `.env`
- `.env.local`
- caches locales
- archivos temporales de datos sensibles

Desde la UI tambien puedes publicar o sincronizar con Azure DevOps usando repo,
branch y Personal Access Token. La branch por defecto es `master`, pero puede
cambiarse segun el repositorio.

## 8. Trabajo colaborativo

Practica recomendada:

1. Exportar o sincronizar el flujo como Proyecto Dagflow.
2. Resolver recursos localmente sin commitear secretos.
3. Ejecutar `dagflow project doctor`.
4. Ejecutar `dagflow project run`.
5. Revisar `runs/<run-id>/logs/` y `runs/<run-id>/status.json`.
6. Hacer `diff` y `sync-lock` si cambiaste pasos.
7. Commit y push.

Para comentar un paso sin borrarlo:

```bash
dagflow project disable 3 --project .
```

Para saltarlo solo una vez:

```bash
dagflow project run --project . --skip 3
```

## 9. Troubleshooting rapido

`No se pudo importar sparky_bc`

- Instala `sparky-bc==2.11.7` en el ambiente que ejecuta el proyecto.
- Valida que `pip` apunte a Artifactory.

`Secreto sin resolver`

- Ejecuta `dagflow project resources --project .`.
- Usa `dagflow project bind secret ... --env ...`.
- Exporta la variable antes de correr.

`connection no tiene DSN local`

- Ejecuta `dagflow project bind connection <alias> --dsn <DSN> --project .`.
- Verifica que el DSN exista en el ODBC del equipo.

`CDP/CML no retorna run_id`

- Revisa host CML, API key y permisos sobre proyecto/job.
- Confirma que el host sea el dominio base o termine en `/api/v2`.

`Send Email bloquea adjuntos`

- Los adjuntos solo se permiten si todos los destinatarios son de dominios
  autorizados: `bancolombia.com.co`, `bam.com.gt`,
  `bancoagricola.com.sv`.

`La consola del nodo no avanza en vivo`

- Ejecuta `dagflow project run` o el flujo desde la UI y abre **Previsualizar consola** del nodo.
- Si el log se queda estatico, valida que el backend pueda abrir SSE/WebSocket
  desde el navegador corporativo y que el proxy no este cortando conexiones
  largas.

`Un nodo queda en progreso aunque otro ya termino`

- Corre `python3 scripts/qa_regression.py --with-e2e --base-url http://127.0.0.1:8000`.
- El contrato `live-canvas-state.spec.ts` valida ramas paralelas, reload del
  canvas, errores y nodos saltados.
