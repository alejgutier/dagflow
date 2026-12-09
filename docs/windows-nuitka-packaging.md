# Empaquetado de Dagflow para Windows

Dagflow ofrece dos distribuciones generadas con Nuitka: un `Dagflow.exe`
portable en modo **onefile** y una carpeta **standalone** de inicio rápido. El
equipo de compilacion necesita Python y las dependencias del proyecto; ninguno
de los resultados necesita Python, Node.js, MSVC ni Inno Setup para arrancar.

## Diseno sin permisos de administrador

- Python y las herramientas de build se instalan dentro de `.venv`.
- En Windows, Nuitka descarga y administra su propio MinGW64 con `--mingw64`.
- La cache vive en `%LOCALAPPDATA%\Dagflow\BuildCache` y no modifica el `PATH`.
- Los temporales de compilacion se crean fuera de la carpeta de entrega.
- El perfil predeterminado compila en paralelo con una cantidad prudente de
  trabajos segun CPU y RAM, desactiva LTO y conserva `ccache` entre builds.
- Existe un modo explicito de memoria limitada, mas lento, para equipos donde
  el compilador realmente agote la RAM.
- La entrega onefile recibe solamente `Dagflow.exe`; la edición rápida publica
  una carpeta autocontenida que debe conservarse completa.
- El ejecutable anterior se conserva si compilar, copiar o autodiagnosticar el
  nuevo artefacto falla.

No se necesitan MSVC Build Tools, Inno Setup ni permisos de administrador.
La primera compilacion necesita acceso a las descargas administradas por
Nuitka. Si la red corporativa las bloquea, se debe precargar la cache desde un
equipo Windows autorizado conservando la misma ruta relativa.

## Flujo recomendado

Desde PowerShell, en la raiz restaurada de Dagflow:

```powershell
py -3.9 -m venv .venv
.venv\Scripts\python -m pip install --upgrade pip
.venv\Scripts\python -m pip install -r backend\requirements.txt
.venv\Scripts\python -m pip install -r requirements-build.txt
.venv\Scripts\python empaquetar_dagflow.py
```

El ultimo comando abre la interfaz grafica. Carga las imagenes obligatorias,
pulsa **Volver a verificar** y elige **Generar Dagflow.exe** o **Generar edición
rápida**.

Por consola:

```powershell
.venv\Scripts\python empaquetar_dagflow.py --doctor
.venv\Scripts\python empaquetar_dagflow.py onefile
.venv\Scripts\python empaquetar_dagflow.py standalone
```

`--doctor` ejecuta las comprobaciones sin abrir la interfaz ni compilar. La
forma `doctor` también sigue disponible. El diagnóstico devuelve código 0 si
el entorno está listo y 2 si falta algún requisito; el empaquetado requiere Windows.

Las rutas de salida son:

```text
exports\desktop\release\Dagflow.exe
exports\desktop\standalone\Dagflow-fast\Dagflow.exe
```

El primer resultado es portable y comprimido. El segundo evita la extracción
onefile durante el arranque y es el recomendado para una instalación fija;
debe copiarse toda la carpeta `Dagflow-fast`, no solo su ejecutable.

Las carpetas internas de Nuitka quedan bajo el perfil del usuario y se limpian
de forma selectiva: los temporales se eliminan, pero las descargas, deteccion de
DLL y objetos C reutilizables permanecen bajo
`%LOCALAPPDATA%\Dagflow\BuildCache\nuitka`. No forman parte de la entrega.

## Rendimiento de compilacion

El modo normal es el recomendado. Dagflow calcula automaticamente el
paralelismo sin ocupar todos los nucleos del equipo: usa hasta 2 trabajos en
equipos con menos de 10 GiB de RAM, hasta 4 en equipos habituales y hasta 6 a
partir de 24 GiB. Tambien puede fijarse manualmente por consola:

```powershell
.venv\Scripts\python empaquetar_dagflow.py onefile --jobs 4
```

No borres la cache entre versiones normales: el primer build debe generar y
compilar miles de archivos C, mientras que los siguientes reutilizan objetos
sin cambios. Si el compilador reporta falta de memoria, activa **Equipo con poca
memoria (mas lento)** en la interfaz o ejecuta:

```powershell
.venv\Scripts\python empaquetar_dagflow.py onefile --low-memory-build
```

Ese modo usa un solo trabajo C. No debe mantenerse activo por defecto porque
puede alargar considerablemente el paso Backend C.

## Validaciones antes de publicar

El empaquetador aplica estas protecciones:

1. Verifica Python 3.9.12, arquitectura de 64 bits, cada version fijada
   exactamente en `backend/requirements.txt`, el grafo transitivo completo con
   `pip check`, dependencias y frontend.
2. Valida cada imagen contra el SHA-256 del manifiesto generado en el Mac.
3. Compila en una carpeta temporal unica.
4. Comprueba que el resultado tenga tamano razonable y cabecera PE de Windows.
5. Ejecuta `Dagflow.exe --packaged-self-test`, que valida imports criticos,
   SQLite, autenticacion, boveda y todos los recursos del frontend embebido.
6. Copia y vuelve a comprobar tamano y SHA-256.
7. Reemplaza `Dagflow.exe` atomicamente solo al terminar correctamente.

Después del empaquetado, ejecuta también la matriz de caja negra sobre el EXE
real desde una PowerShell **no elevada**. Valida arranque offline con ruta
Unicode/larga, endpoints reales, frontend embebido, doble apertura, reinicio
con el mismo perfil, puerto ocupado y metadatos de Windows; deja un reporte
JSON auditable:

```powershell
.venv\Scripts\python scripts\windows_packaged_qa.py `
  --exe exports\desktop\release\Dagflow.exe `
  --require-non-admin `
  --report exports\desktop\release\windows-qa.json
```

Si el empaquetador acaba de completar `--packaged-self-test`, se puede añadir
`--skip-self-test` para no repetir esa fase costosa. Los demás escenarios no
se omiten. El mismo control se integra al gate de release con
`scripts\release_gate.py --windows-exe ... --require-non-admin`.

Los manifiestos del frontend excluyen metadatos ajenos a la aplicacion como
`.DS_Store`, `Thumbs.db` y `desktop.ini`. Nuitka puede omitir esos archivos al
cambiar de sistema operativo, por lo que nunca deben formar parte del contrato
de integridad del bundle.

El empaquetador entrega a Nuitka exclusivamente el arbol ya verificado bajo
`src\dagflow\static`; no permite que una instalacion editable antigua aporte
otra copia de los assets. El repositorio marca este arbol como binario mediante
`.gitattributes`, de modo que Git tampoco cambia LF/CRLF al restaurarlo en
Windows. No copies archivos minificados desde el visor web a un editor: usa un
clone, Download ZIP o el bundle de transporte, que conservan los bytes.

El diagnostico tambien analiza e importa los modelos criticos directamente
desde `backend\app`. Si una copia manual dejo `admin_request.py` sin
`AdminRequest`, `AdminRequestStatus` o `AdminRequestType`, el build se bloquea
antes de invocar Nuitka e identifica el archivo que debe volver a copiarse.
Si el transporte manual ya ocurrio, el diagnostico puede corregir de forma
automatica un BOM, CRLF o el salto final de los archivos textuales. La reparacion
solo se aplica cuando el resultado coincide exactamente con el tamano y SHA-256
del manifiesto; un archivo truncado o con codigo distinto permanece bloqueado.
Los chunks JavaScript se generan con `esbuild.charset=ascii`: caracteres de
control como `0x1F` viajan como secuencias visibles y sobreviven Control+C /
Control+V. La preparacion del frontend valida este contrato antes de generar el
manifiesto para que un bundle incompatible nunca llegue al repositorio.
Para una entrega ya compilada, la normalizacion mantiene el nombre existente de
cada chunk y actualiza su registro en el manifiesto. No obliga a transportar de
nuevo assets que no contenian caracteres invisibles.

Si Nuitka termina de crear el EXE pero falla una validacion posterior, el
candidato ya no se elimina con el directorio temporal: se mueve a
`%LOCALAPPDATA%\Dagflow\BuildCache\recovery`. Puede publicarse, despues de
corregir la validacion, sin volver a compilar:

```powershell
.venv\Scripts\python empaquetar_dagflow.py recover
```

Para recuperar un candidato de una corrida antigua que aun permanezca en
`BuildCache\work`, se puede indicar su ruta exacta con `--candidate`. La opcion
`--skip-smoke-test` debe usarse solamente cuando la causa del fallo ya fue
identificada como no funcional y el EXE se probara manualmente.

Si Nuitka falla, la interfaz drena tambien el ultimo bloque de `stderr`, muestra
la causa concreta y guarda el log completo bajo
`%LOCALAPPDATA%\Dagflow\BuildCache\logs`. Este diagnostico queda fuera de la
carpeta de entrega, que sigue conteniendo solamente `Dagflow.exe`.

`--skip-smoke-test` existe unicamente para diagnostico y no debe usarse en una
entrega corporativa.

## Kit TXT generado por Kadabra

Cada ejecucion de `generar_kadabra.py` crea tambien:

```text
dagflow_PACKAGER_KIT_<fecha>.txt
kadabra_builder_<fecha>.txt
```

El kit permite instalar o actualizar el empaquetador sobre el proyecto
restaurado usando solo TXT:

```powershell
py -3.9 kadabra_builder_<fecha>.txt dagflow_PACKAGER_KIT_<fecha>.txt C:\Dagflow\dagflow --force
cd C:\Dagflow\dagflow
.venv\Scripts\python -m pip install --upgrade -r requirements-build.txt
.venv\Scripts\python empaquetar_dagflow.py
```

## Imagenes

Kadabra transporta HTML, JavaScript, CSS y fuentes bajo
`src/dagflow/static`, pero las imagenes se cargan manualmente:

```text
src\dagflow\static\dagflow-fox-head.png
src\dagflow\static\favicon.png
src\dagflow\static\dagflow-splash.png
src\dagflow\static\dagflow-splash.bmp
```

La interfaz comprueba tamano y SHA-256 antes de incorporarlas. Solo usa
`--rebuild-frontend` si modificaste el frontend directamente en Windows.
`dagflow-fox-head.png` es la fuente canonica del sidebar, el ejecutable, la
barra de tareas y el tray; `favicon.png` es su variante web. Antes de invocar
Nuitka, Dagflow convierte automaticamente la cabeza del zorro con Pillow a un
ICO nativo multirresolucion dentro del cache temporal del usuario. Por tanto,
el build no depende de `imageio` ni deja el icono convertido junto al EXE.
`dagflow-splash.png` cubre la extracción inicial de Nuitka y
`dagflow-splash.bmp` alimenta la ventana nativa que informa el estado real del
motor local; no son duplicados intercambiables, sino formatos para dos etapas
distintas del mismo arranque. El splash conserva el zorro completo y no debe
reemplazarse por la cabeza usada como icono.

El kit fija exactamente Nuitka 4.1.3, que conserva soporte para Python 3.9.
No reutilices una instalación anterior de Nuitka 2.x: sus reglas anti-bloat
pueden producir código inválido con versiones recientes de Streamlit. Dagflow
no usa esa interfaz opcional y la excluye del ejecutable, mientras incluye solo
los módulos operativos de Harbor y Atlas que necesita el runtime.

## Ejecucion y datos

Al abrirse por primera vez, el onefile prepara su runtime bajo
`%LOCALAPPDATA%\Dagflow\Runtime\<version>\<huella-del-build>`. El ejecutable
conserva compresion interna para mantener un tamano de entrega razonable. En las
siguientes aperturas, Nuitka reutiliza solamente el runtime de ese contenido
exacto. Por tanto, dos candidatos llamados `1.0.0` pero construidos con codigo
distinto no mezclan binarios extraidos. Nada se escribe junto a `Dagflow.exe`.
Antes del autodiagnostico de un build, Dagflow elimina unicamente la extraccion
que tenga la misma huella y la vuelve a materializar. La cache de compilacion
permanece intacta; una extraccion parcial o modificada por antivirus no puede
hacer fallar falsamente el candidato nuevo.
La edición standalone ya contiene esos binarios en `Dagflow-fast`, por lo que
no necesita esa etapa de extracción y conserva exactamente los mismos
contratos funcionales y de autodiagnóstico.

Los datos persistentes, llaves, logs, backups, caché ETL y workspaces se guardan bajo el
perfil de la cuenta de Windows (`%USERPROFILE%\.dagflow` por defecto). Las rutas
personalizadas por `DAGFLOW_HOME` o `--home` se admiten dentro de ese perfil.
Si una instalación anterior usaba una carpeta compartida, cada cuenta debe
revisar e importar los flujos y respaldos que le correspondan a su perfil privado.

Dos cuentas de Windows pueden mantener Dagflow abierto en paralelo. Si el
puerto preferido está ocupado, la segunda instancia toma un puerto libre.
Abre cada instancia desde su ejecutable o icono de bandeja, que habilita el
acceso de esa pestaña a su API local.

La matriz del EXE prueba dos directorios de datos simultáneos con el mismo
puerto preferido. Para comprobar el aislamiento entre cuentas, deja abierta
la primera sesión de Windows con un flujo de prueba, cambia a una segunda
cuenta estándar y abre el mismo EXE. Verifica que cada cuenta vea solo su
flujo y que una petición directa al puerto de la otra instancia devuelva 403.

El EXE incorpora el runtime necesario para Dagflow, pero los nodos que crean
ambientes o ejecutan proyectos Python externos pueden seguir necesitando el
Python corporativo y las librerias propias de esos proyectos.

Antes de publicar, el autodiagnóstico del artefacto ejecuta contratos reales y
no solamente imports: inicializa y consulta SQLite, verifica bcrypt y JWT, hace
un roundtrip cifrado con la bóveda, prueba Parquet y Excel, ejecuta una
transformación de scikit-learn, resuelve la zona `America/Bogota`, carga el
dialecto PostgreSQL `psycopg`, valida métricas de procesos y COM/ODBC en Windows,
y comprueba los runtimes materializables de Python Project, Sparky y Model
Scoring. Si cualquiera falla, el EXE candidato no reemplaza la última versión
buena.

Los runners aislados se transportan como fuente inerte y se copian a un
directorio temporal justo antes de ejecutarlos con su virtualenv. Esto evita
depender de archivos `.py` que Nuitka compila pero no deja físicamente dentro
del onefile. Del mismo modo, `Dagflow.exe` nunca se usa como si fuera
`python.exe`: Python Project, Model Scoring, la gestión de paquetes y los
proyectos exportados resuelven un intérprete externo válido o fallan con un
mensaje accionable.

Dependencias externas que un único EXE no puede fabricar son responsabilidad
del equipo destino: un Python corporativo para proyectos/venvs, el controlador
ODBC correspondiente al DSN, Outlook de escritorio para COM y Git para clonar
proyectos Azure DevOps. El build base garantiza Model Scoring con
pickle/joblib mediante un runtime aislado: usa la versión de scikit-learn
detectada en el artefacto y, si el PKL no conserva esa marca, el baseline exacto
1.5.2. La primera preparación necesita acceso al índice corporativo/PyPI o a un
repositorio de wheels autorizado.

XGBoost, LightGBM, CatBoost, TensorFlow, PyTorch y ONNX continúan siendo
capacidades de modo librería cuando sus paquetes están instalados. No deben
prometerse como contrato del EXE base: instalar esos frameworks después en el
equipo destino no modifica un backend ya compilado. Para habilitarlos en la
entrega onefile se debe añadir cada formato al runner aislado, fijar una matriz
Python/ABI y probar sus wheels en Windows. PMML y SafeTensors tampoco son
ejecutables por sí solos sin un runtime o arquitectura adicional.

La entrega final abre Dagflow en el navegador **sin dejar una terminal
visible**. Primero muestra un splash profesional en una ventana identificada en
la barra de tareas y actualiza el estado mientras prepara el motor, comprueba el
servicio y abre Dagflow. La ventana invalida solamente el tramo animado de la
barra de progreso para que el fondo y la marca permanezcan estables, y el HTML
inicial conserva la misma superficie oscura hasta que React termina de montar;
así no aparece una pantalla blanca entre etapas. Cuando queda listo, la ventana
se minimiza. Si el usuario la cierra, el servidor continúa y el icono del zorro
pasa al área de notificación de Windows. Sus acciones son:

- clic o **Abrir Dagflow**: vuelve a abrir la aplicación en el navegador;
- **Reiniciar Dagflow**: cierra ordenadamente el servidor y levanta uno nuevo;
- **Cerrar Dagflow por completo**: detiene Uvicorn, libera el puerto y termina el proceso.

Una segunda apertura de `Dagflow.exe` no duplica el servidor: abre la instancia
existente. El cierre tiene un watchdog acotado para que un servidor atascado no
permanezca indefinidamente como proceso invisible. No se cierra solo al cerrar
una pestaña porque sensores y ejecuciones pueden necesitar continuar en segundo
plano; el icono de bandeja mantiene ese estado siempre visible y controlable.

Los diagnósticos del modo sin terminal se conservan en:

```text
%USERPROFILE%\.dagflow\logs\desktop-AAAA-MM-DD.log
%USERPROFILE%\.dagflow\logs\startup-diagnostic-AAAAMMDD-HHMMSS.json
```

Si el arranque falla, Dagflow clasifica la evidencia disponible —puerto ocupado,
permisos/EDR, runtime incompleto o puesto en cuarentena, timeout de arranque,
SQLite y proxy/TLS— y muestra un aviso nativo con ambas rutas. Antivirus o
firewall se presentan como causas candidatas solamente cuando existe evidencia;
su mera presencia nunca se reporta como fallo.

El preflight puede ejecutarse sin levantar FastAPI ni abrir el navegador:

```powershell
Dagflow.exe --diagnose-startup --port 8000
```

Comprueba escritura en el perfil, frontend embebido, resolución de `localhost`,
capacidad de abrir el puerto, exclusión de proxy, marca de archivo descargado,
productos antivirus/EDR y perfiles/reglas de Windows Firewall. Si la aplicación
sí abre, **Configuración > Diagnóstico del sistema** muestra las mismas señales;
el paquete de soporte incorpora el último reporte de arranque sanitizado.

Para soporte técnico también se puede generar deliberadamente una variante con consola:

```powershell
.venv\Scripts\python empaquetar_dagflow.py onefile --console
```

La interfaz gráfica ofrece la misma opción como **Mostrar consola técnica**;
permanece desmarcada para la entrega a usuarios finales.

## Nota sobre PyQt6

`Dagflow.exe` incluye el motor, el punto de entrada gráfico de
`atlas-generator` y PyQt6. «Abrir Atlas» inicia un segundo proceso del mismo
ejecutable para mostrar la ventana. No crea un virtualenv ni descarga paquetes
en la primera apertura. El autodiagnóstico del ejecutable valida el import de
Qt y del punto de entrada de Atlas antes de publicar el build.

Harbor usa un Python externo y prepara `harbor-transporter==1.0.4` en un
entorno separado al ejecutar el primer nodo que lo necesite. Así mantiene las
dependencias de ImpalaHelper separadas del pandas incluido en el EXE.

En una instalación desde Python, Dagflow prueba primero su Python activo y
luego el entorno del comando `atlas`, el virtualenv activo y los Python
disponibles. En el nodo, «Entorno de Atlas»
permite indicar otro `python.exe`; también se admite la variable
`DAGFLOW_ATLAS_PYTHON`. Una selección explícita inválida se informa sin cambiarla
silenciosamente por otra instalación. Si Atlas no está instalado en ese Python,
instálalo en el entorno elegido:

```bat
"C:\ruta\entorno\Scripts\python.exe" -m pip install "atlas-generator==1.2.1" "PyQt6>=6.10,<6.11"
"C:\ruta\entorno\Scripts\atlas.exe"
```

Si Atlas abre correctamente con ese comando, selecciona ese mismo `python.exe`
en el nodo. Dagflow lanza el entry point en otro proceso, limpia las variables
de Qt/Python heredadas y trae la ventana al frente en Windows. Guardar un YAML
sigue proponiendo «Usar este YAML».
