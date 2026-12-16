# Dagflow

**Versión 1.1.0 · Fecha de producción: 16 de diciembre de 2026.**

Consulta las novedades, correcciones y limitaciones conocidas en
**Ayuda → Novedades** o en el [changelog completo](CHANGELOG.md).

Dagflow es una libreria local de Python para construir y ejecutar flujos de datos
desde una interfaz visual en `localhost`. Esta edición corre en una sola
máquina y resuelve rutas, procesos y runtimes directamente desde el motor
embebido de Dagflow, sin conectores auxiliares.

## Requisitos

- Python exacto: `3.9.12`
- Node.js 18+ solo si necesitas reconstruir el frontend

La restriccion de Python es deliberada: el launcher valida Python `3.9.12`
para evitar ejecuciones con interpretes incompatibles.

## Instalacion local

macOS / Linux:

```bash
cd /Users/alejandro/dagflow
python3.9 -m venv .venv
.venv/bin/python --version
.venv/bin/python -m pip install --upgrade pip
.venv/bin/python -m pip install -r backend/requirements.txt
```

Windows:

```powershell
cd C:\Dagflow\dagflow
py -3.9 -m venv .venv
.venv\Scripts\python --version
.venv\Scripts\python -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

El comando de version debe mostrar `Python 3.9.12`.

## Ejecutar

Desde la carpeta restaurada en Windows:

```powershell
.\.venv\Scripts\python.exe ejecutar_dagflow.py --port 8010
```

En macOS o Linux:

```bash
.venv/bin/python ejecutar_dagflow.py --port 8010
```

El lanzador abre el navegador cuando Dagflow está listo. En Windows, usa el
lanzador o el botón **Abrir Dagflow** de la bandeja para habilitar el acceso a
tu instancia. Si el puerto preferido está ocupado, Dagflow elige uno libre.

El directorio de datos predeterminado es `~/.dagflow`. Puedes elegir otro con
`dagflow --home RUTA`. En Windows, esa ruta debe estar dentro de tu perfil.

## Instalacion corporativa desde Artifactory

En un equipo corporativo, el camino recomendado es instalar Dagflow desde el
indice Python interno usando Python `3.9.12`. Si tu configuracion de `pip` ya
apunta a Artifactory, no necesitas pasar la URL en el comando:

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

Atlas Generator se instala con las dependencias base. Harbor y Sparky usan
entornos propios al ejecutarse:

```bash
python -m pip install sparky-bc==2.11.7
```

- `sparky-bc` solo se requiere para ejecutar nodos Sparky o proyectos exportados
  que contengan Sparky.
- Harbor prepara y reutiliza un entorno aislado con `harbor-transporter==1.0.4`.
  Si ya tienes un entorno compatible, indica su Python en el nodo y desactiva la instalación automática.
- `atlas-generator==1.2.1` queda disponible desde la instalación inicial de dependencias.
- El nodo Atlas Generator puede abrir la interfaz PyQt6 de `atlas` en un
  proceso separado y proponer automaticamente el YAML nuevo o modificado.
  El entry point `atlas` debe estar instalado en el Python externo usado por
  el nodo; PyQt6 no se carga dentro del proceso de Dagflow.
- CDP Job usa el API HTTP `/api/v2` de CML y una API key resuelta por entorno.
- Si un nodo selecciona explicitamente otro ejecutable de Python, ese ambiente
  debe poder instalar o importar la dependencia corporativa correspondiente.

Guia corporativa completa: [docs/corporate-onboarding.md](docs/corporate-onboarding.md).

## Ejecutar proyectos exportados

Un flujo exportado como **Proyecto Dagflow** se puede versionar y ejecutar sin
abrir la UI:

```bash
cd ruta/al/proyecto_exportado
python -m pip install -e .
dagflow project doctor --project .
dagflow project run --project . --max-workers 3
```

Tambien puedes ejecutar el paquete Python generado:

```bash
python -m nombre_del_flujo
```

Antes de correr en otra maquina, revisa recursos y secretos:

```bash
dagflow project resources --project .
dagflow project bind connection connection_mi_dsn --dsn MI_DSN --project .
dagflow project bind secret secret_mi_token --env MI_TOKEN --project .
dagflow project doctor --project .
```

Los valores reales de secretos nunca viajan dentro del proyecto exportado. El
archivo `secrets.resolve.yaml` solo describe aliases y providers esperados; el
valor real debe venir de variables de entorno, `.env.local`, vault corporativo o
el mecanismo aprobado por la empresa.

## Manual de usuario

La aplicación incluye una guía interactiva en **Ayuda** (`/help`). Para abrir
el manual HTML, agrega `/manual-usuario.html` a la dirección de tu instancia
local de Dagflow en la misma pestaña.

La revisión del **20 de septiembre de 2026** cubre los 43 nodos de la biblioteca,
con pasos de configuración, ejemplos, comprobaciones y diagnóstico de errores.
Incluye Ingestion Status, Human Approval, Atlas de escritorio, correo por
resultado con destinatarios independientes, adjuntos locales, horarios Bogotá,
Shell seguro de varios pasos, recuperación y transferencia operativa. Tiene búsqueda sin distinción de tildes,
índice por nodo y una versión imprimible completa en ambos temas.

La fuente es `frontend/public/manual-usuario.html`. Después de modificarla,
reconstruye el frontend para actualizar también el manual incluido en la
distribución; no edites por separado las copias de `static`.

## Desarrollo

Si editas el frontend, reconstruye el bundle y refresca el static que se
empaqueta dentro del wheel:

```bash
python scripts/prepare_frontend_static.py
```

El flujo sigue compilando todo el frontend. La sincronización compara el
contenido: copia solo archivos nuevos o modificados, elimina assets
obsoletos y deja intactos los archivos iguales. Esto también se aplica al
empaquetado de Python y a la sincronización del clon GitHub.

Luego vuelve a iniciar Dagflow desde la raíz:

```bash
cd /Users/alejandro/dagflow
.venv/bin/python ejecutar_dagflow.py
```

## Empaquetado de escritorio para Windows

Para generar un unico `Dagflow.exe` compilado con Nuitka desde el PC
empresarial, sin permisos de administrador:

```powershell
.venv\Scripts\python -m pip install --upgrade -r requirements-build.txt
.venv\Scripts\python empaquetar_dagflow.py
```

La interfaz PyQt6 permite cargar las imagenes que Kadabra transporta por
separado, validar Python, arquitectura, dependencias, frontend e icono, e
iniciar el build. Nuitka administra MinGW64 dentro del perfil del usuario: no
requiere MSVC, Inno Setup ni privilegios elevados. El empaquetador excluye
PyQt6 del proceso principal y conserva únicamente los runtimes aislados
utilizados por los nodos. El diagnóstico acepta `--doctor` o `doctor`; los comandos `onefile` y `standalone`
permanecen disponibles para automatizacion. La interfaz ofrece dos entregas:
el EXE portable en `exports\desktop\release\Dagflow.exe` y la edición rápida
en `exports\desktop\standalone\Dagflow-fast`, cuya carpeta completa debe
distribuirse junta. El nuevo zorro es la identidad única de
Home, favicon y ejecutable; el PNG se convierte internamente a un ICO nativo
multirresolución con Pillow, sin depender de `imageio`. El splash de marca se
muestra durante la extracción onefile y luego continúa con estados reales del
arranque. Consulta
[docs/windows-nuitka-packaging.md](docs/windows-nuitka-packaging.md) para el
flujo completo y los limites actuales del runtime de proyectos Python.

El perfil normal acelera Backend C con paralelismo ajustado a la CPU/RAM,
`ccache` persistente y LTO desactivado. La interfaz ofrece **Equipo con poca
memoria (mas lento)** unicamente como respaldo si el compilador agota la RAM;
por consola se puede usar `onefile --low-memory-build` o fijar `--jobs N`.

`Dagflow.exe` se genera sin terminal por defecto. Durante el arranque aparece
como una aplicación propia en la barra de tareas. Una vez listo abre el
navegador y se minimiza; cerrar esa ventana la retira de la barra, pero conserva
el icono en el área de notificación de Windows para abrir, reiniciar o cerrar
completamente el motor local. Una segunda apertura reutiliza la instancia existente. Los
errores de arranque muestran un aviso visual y quedan en
`%USERPROFILE%\.dagflow\logs`. Usa `onefile --console` únicamente para una
compilación de soporte con terminal técnica.

Usa **Generar edición rápida** o `standalone` para una instalación fija: evita
la extracción inicial y abre antes. Usa `onefile` cuando la prioridad sea
transportar un único archivo. Ambos formatos ejecutan el mismo autodiagnóstico,
preservan el artefacto anterior ante un fallo y reutilizan la cache de Nuitka.

`generar_kadabra.py` produce ademas
`dagflow_PACKAGER_KIT_<fecha>.txt`: un kit independiente, verificable y sin
imagenes que reconstruye la interfaz, el entrypoint y sus requisitos sobre un
proyecto Dagflow ya restaurado. Se instala con el mismo
`kadabra_builder_<fecha>.txt`, por lo que todo el transporte del empaquetador
permanece en formato TXT.

## Publicar cambios a GitHub

Desde el proyecto de trabajo, ejecuta:

```bash
python3 scripts/publicar_github.py
```

Solo pide el nombre del commit. Compila el frontend, verifica la copia estática,
prepara los archivos publicables y sincroniza el clon hermano
`dagflow-github-pr` sin tocar su directorio `.git` ni los archivos locales
ajenos a la entrega. Después crea el commit, publica la rama y abre un pull
request hacia `main`. Si `gh` no tiene una sesión iniciada, deja la rama
publicada y abre en el navegador el enlace para terminar el PR. Los comandos
de red no piden credenciales en la consola y tienen un tiempo límite.

Este flujo publica el código, el frontend compilado y la carpeta `kadabra/`
con `dagflow_FULL_KADABRA.txt` y `kadabra_build.py`. El TXT se genera a partir de
la misma copia filtrada y se actualiza cuando cambia su contenido. El ejecutable de Windows
se genera por separado con `empaquetar_dagflow.py` en un equipo Windows.

## QA regresivo

Antes de mover Dagflow a otro equipo o entregar cambios importantes, corre la
puerta de release candidate. Esta hace lint/build frontend, verifica que los
bundles estaticos esten alineados y corre los contratos criticos de ejecucion,
export/import y grafo:

```bash
python3 scripts/release_gate.py
```

Para una validacion rapida durante desarrollo:

```bash
python3 scripts/qa_regression.py --quick
```

Para una validacion completa con build frontend:

```bash
python3 scripts/qa_regression.py
```

Si Dagflow ya esta levantado y quieres validar canvas/API con navegador:

```bash
python3 scripts/qa_regression.py --with-e2e --base-url http://127.0.0.1:8000
```

Ese modo cubre los contratos visuales mas sensibles: progreso por nodo en vivo,
ramas paralelas sin cancelacion cruzada, reload del canvas y estados de error o
saltado sin falsos positivos.

Si el cambio toca UI y necesitas dejar el static listo para el paquete local:

```bash
python3 scripts/qa_regression.py --skip-backend --prepare-static
```

En Windows usa `py -3.9` en lugar de `python3`.

## Benchmarks de rendimiento

Para simular cargas grandes de Query LZ sin depender de Impala ni Hue, usa el
benchmark sintetico:

```bash
backend/.venv/bin/python scripts/benchmark_query_lz_synthetic.py --preset smoke
backend/.venv/bin/python scripts/benchmark_query_lz_synthetic.py --preset preview-100m-300c
backend/.venv/bin/python scripts/benchmark_query_lz_synthetic.py --preset schema-100m-5000c
```

La guia completa esta en
[docs/performance-benchmarks.md](docs/performance-benchmarks.md). Estos tests
miden las partes que controla Dagflow: lotes, Arrow/Polars, parquet, cache y
payload de preview para UI.

## Plano de ejecucion y reproducibilidad

Cada ejecucion produce metadatos versionados sin cambiar el contrato historico
de XCom:

- `DatasetHandle 1.0` referencia datasets por ruta, formato, schema, tamano y
  fingerprint sin cargar sus filas en memoria.
- `ExecutionCapsule 1.0` conserva grafo, parametros no sensibles, runtime,
  resultados y fingerprints para reproducir o auditar un run.
- `ExecutionTelemetry 1.0` correlaciona agente, cola, duracion, recursos,
  datasets y camino critico.
- Los motores integrados y workers externos registran leases para que Dagflow
  sepa quien posee cada ejecucion.

La huella se consulta desde el detalle de la ejecucion y la capacidad disponible
desde **Configuracion > Plano de ejecucion**. Guia operacional:
[docs/execution-platform.md](docs/execution-platform.md).

## Nodos de desarrollo

Abre Dagflow con su lanzador habitual y entra en **Configuración → Nodos de desarrollo**.
La primera vez crea una contraseña de desarrollo en la pestaña que abre el lanzador.
Después basta con la contraseña para desbloquear la consola local. Allí puedes habilitar
Semantic, Mimic, Paradox y Nexo por revisión y crear un flujo privado de prueba.
**Bloquear sesión** vuelve a ocultar los flujos de prueba y su historial en esa sesión.
Las revisiones habilitadas y sus versiones se conservan en tu perfil habitual.

En instalaciones con inicio de sesión, `DAGFLOW_DEVELOPMENT_ADMIN_EMAIL` identifica
la cuenta administradora autorizada para las pruebas.

La primera revisión de **Semantic** resuelve conceptos registrados en esa
consola sobre salidas Parquet ya publicadas por Dagflow. La definición registra
los nodos productores, la relación entre fuentes y las reglas de filtrado. El
flujo guarda la versión elegida y publica un dataset para los nodos siguientes.

La revisión 2 de **Semantic** prepara datasets de entrenamiento. Describe la
pregunta en el nodo para buscar en los nombres de columnas y en los alias de
los conceptos registrados sobre las salidas Parquet de tu cuenta. Si enumeras
`variables: uso mensual, antigüedad`, el asistente señala
cuáles de esos nombres carecen de coincidencias en el catálogo consultado.
Selecciona observaciones con etiqueta y fin de observación, e historial con
fecha de disponibilidad. Semantic cruza cada entidad con el registro más
reciente que ya existía en su fecha de corte, comprueba que las etiquetas cubran
el horizonte y registra la cobertura de las variables. Las fechas sin zona se
interpretan en hora Bogotá. El plan queda versionado con ambas salidas de origen.

La revisión 3, **Semantic · Asistente de modelación**, propone un dataset a partir
de una pregunta, explica las variables encontradas, detecta faltantes y calcula
ventanas históricas sobre varias fuentes. Para explorar el caso de cancelación
sin configurar fuentes, habilita la revisión 3 en tu consola privada y selecciona
**Probar con datos sintéticos** en el nodo. La [guía de Semantic](docs/semantic.md)
explica cómo pasar de la demostración a tus salidas de Dagflow, interpretar la
validación temporal y fijar una versión reproducible.

La revisión 4, **Semantic · Inteligencia semántica**, añade un modelo neuronal
local, un grafo de entidades y fuentes, consulta opcional de metadatos de Impala
y generación de etiquetas por eventos con evaluación temporal de cada variable.
La [demostración de Semantic 4](docs/semantic.md#revisión-4) permite comparar
horizontes de 15, 30 y 60 días sobre los mismos 180 casos sintéticos. Se habilita
por separado y conserva los planes y diccionarios anteriores.

La revisión 5, **Semantic · Laboratorio de modelación**, relaciona vocabulario
de negocio con columnas de Dagflow, propone fórmulas, compara conjuntos de
variables en varios cortes y recupera evidencia de modelos anteriores. También
permite seguir cambios de esquema en Impala desde una instalación local.
Consulta la [guía del laboratorio](docs/semantic.md#revisión-5) y la
[plantilla de catálogo](docs/semantic-catalogo-ejemplo.csv). Sigue siendo un
nodo de desarrollo con autorización independiente.

La revisión 6, **Semantic · Modelación asistida**, permite importar definiciones
externas, aclarar objetivos, aprender de decisiones privadas y generar un flujo
editable de preparación de datos con control de calidad. Incluye evaluaciones
sintéticas y una prueba para proyectos propios, con descarga de métricas agregadas.
Consulta la [guía de la revisión 6](docs/semantic.md#revisión-6). Requiere
habilitación independiente en la consola de desarrollo.

**Mimic · Aprender con ejemplos**, revisión 1, permite enseñar una transformación
con tablas de entrada y resultado, contrastar reglas posibles y validarlas con
un caso independiente. Una receta aprobada se puede ejecutar sobre publicaciones
de Dagflow y, cuando hay equivalencia, convertir en un flujo privado editable.
Su habilitación es independiente de Semantic. La [guía de Mimic](docs/mimic.md)
incluye una prueba sin archivos y un ejemplo para ejecutar de principio a fin.

La [revisión 2 de Mimic](docs/mimic-2.md) combina hasta cuatro fuentes,
acepta CSV y Excel, interpreta instrucciones breves y comprueba la receta
con casos independientes. Se activa por separado. El [ejemplo mensual](docs/mimic-2-ejemplo.zip)
incluye datos de enseñanza, validación, aplicación y evaluación.
En esa misma revisión, la [búsqueda profunda](docs/mimic-2.md#búsqueda-profunda)
permite descubrir y revisar transformaciones encadenadas. Es opcional y está
desactivada de forma predeterminada. Los [ejercicios avanzados](docs/mimic-avanzado.zip)
incluyen una cadena de ocho etapas y una decisión entre tres reglas.
Consulta también la [evaluación por lotes](docs/mimic-2.md#evaluar-por-lotes).

## DataFrames en Python Script

Un nodo **Python Script** puede recibir directamente el dataset publicado por
Query LZ, un nodo ETL u otro Python Script. En el inspector se elige el origen
conectado y el motor `Polars` o `Pandas`; durante la ejecucion
`dagflow_runtime.df` es un DataFrame real:

```python
import polars as pl
from dagflow_runtime import df, publish_dataframe

resultado = df.filter(pl.col("monto") > 0)
publish_dataframe(resultado)
```

`publish_dataframe(...)` es opcional. Cuando se utiliza, Dagflow escribe el
resultado de forma atomica en Parquet, publica `output_path`, `row_count` y
`schema`, y permite conectarlo a otro nodo de datos sin convertirlo a JSON.
Contrato completo y ejemplos para ambos motores:
[docs/python-script-dataframes.md](docs/python-script-dataframes.md).

## Gestion del historial de ejecuciones

En **Ejecuciones** se pueden seleccionar varias ejecuciones terminadas y
eliminarlas en una sola operacion. El borrado es atomico: si una ejecucion de
la seleccion esta activa, protegida por recuperacion o no es editable, Dagflow
no elimina ninguna. Las ejecuciones de recuperacion dependientes se validan y
se eliminan en orden seguro.

## Modo empresa

Para preparar un equipo empresarial, activa el checklist estricto:

```bash
DAGFLOW_ENTERPRISE_MODE=true dagflow
```

Luego entra a **Configuracion / Diagnostico del sistema** y revisa:

- readiness enterprise;
- autenticacion y permisos;
- auditoria;
- backups y recuperacion;
- frontend static;
- cache ETL y recursos globales.

Para migrar Dagflow entre usuarios o equipos sin compartir carpetas personales,
usa el backup portable de instancia desde esa misma pantalla. Incluye flujos,
variables, conexiones, proyectos, recursos y malla; excluye boveda, secretos,
logs, ejecuciones y caches. Guia completa:
[docs/instance-backup-restore.md](docs/instance-backup-restore.md).

## Kadabra

### Restaurar desde el repositorio

Descarga `kadabra/dagflow_FULL_KADABRA.txt` y `kadabra/kadabra_build.py`.
Desde la raíz del repositorio en PowerShell, ejecuta:

```powershell
py -3.9 .\kadabra\kadabra_build.py .\kadabra\dagflow_FULL_KADABRA.txt C:\Dagflow\dagflow
```

El decodificador solo necesita Python. Crea las carpetas, verifica el SHA-256
de cada archivo y pide un destino vacío para evitar sobreescrituras.

### Generar el paquete de transporte local

Para generar un paquete Kadabra limpio:

```bash
python3 generar_kadabra.py
```

Por defecto los archivos quedan en `exports/kadabra/`. El exportador excluye
artefactos de ejecucion y distribucion que no pertenecen a la libreria local:
bases SQLite, logs, backups, workspaces, caches, `.env` reales, `node_modules`,
entornos virtuales, instaladores `.bat/.cmd/.command`, Docker y restos de
servidor. Antes de exportar, el comando compila Vite, genera el manifiesto de
integridad y sincroniza `src/dagflow/static`. Esa es la unica copia del frontend
compilado incluida en Kadabra; `frontend/dist`, `backend/app/static`, las suites
de pruebas y los metadatos `*.egg-info` se omiten por ser
redundantes para la migracion al equipo empresarial.

## Estructura principal

```text
dagflow/
├── backend/                 FastAPI, motor ETL y API local
│   ├── app/
│   ├── requirements.txt
│   └── tests/
├── frontend/                React + Vite
│   ├── src/
│   └── tests/
├── scripts/                 utilidades de Kadabra y smoke tests
├── src/dagflow/             entry point de la libreria local
│   └── static/              frontend compilado incluido en el wheel
├── generar_kadabra.py
├── setup.py
└── MANIFEST.in
```

## Notas de modo local

- No necesitas crear un `.env` para ejecutar `dagflow`; el launcher configura
  SQLite, rutas locales, llaves internas y frontend servido desde `dagflow/static`.
- Los `.env` reales no se exportan por Kadabra y no deben compartirse.
- No subas `dist/` de Python al repositorio; Artifactory construye esos artefactos.
  El unico bundle estatico versionado debe vivir en `src/dagflow/static`.
- `scripts/prepare_frontend_static.py` usa `frontend/dist` solo como salida
  temporal de Vite: copia el bundle a `src/dagflow/static` y borra `frontend/dist`
  al finalizar, salvo que se ejecute con `--keep-dist`.
- No versionar `sample_data`, backups, bases SQLite ni caches locales. Las
  muestras de plantillas se generan de forma deterministica en el runtime local
  de Dagflow cuando hacen falta.
- Si alguna dependencia opcional de integracion no existe en el indice Python
  del equipo, mantenla fuera del flujo hasta que el nodo que la necesita la
  instale bajo demanda o se configure un mirror corporativo.
