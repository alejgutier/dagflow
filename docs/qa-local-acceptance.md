# Aceptación y carga local — 1 de diciembre de 2026

Esta revisión amplía la [QA de coherencia](qa-state-consistency.md) con carga por
HTTP real, sesiones autenticadas independientes, grafos grandes y recorridos de
interfaz. El entorno disponible es este Mac, con Python 3.9.12 y SQLite. Todas
las instancias, cuentas y archivos de prueba son temporales.

## Carga con usuarios simultáneos

Se levantó una instancia aislada con autenticación habilitada y el pool de base
de datos predeterminado. Cada usuario creó su propio flujo de veinte nodos Wait
y lo ejecutó mientras hacía ocho rondas de lecturas y modificaciones de variables.
Cada modificación se leyó inmediatamente para comprobar su valor. También se
comprobó que un usuario no pudiera consultar ni editar el flujo privado de otro.

| Usuarios simultáneos | Solicitudes medidas | Latencia p50 | Latencia p95 | Tiempo del escenario | Nodos correctos |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 50 | 5,13 ms | 21,32 ms | 2,01 s | 20 |
| 5 | 302 | 42,64 ms | 119,96 ms | 7,05 s | 100 |
| 10 | 720 | 194,17 ms | 458,72 ms | 21,11 s | 200 |

Resultado: **1.072 solicitudes medidas sin errores HTTP inesperados y 320 nodos
finalizados correctamente**. El proceso servidor alcanzó aproximadamente
**190,67 MB de memoria residente**; esa cifra no incluye el navegador.

Son medidas de una pasada local y de un patrón concreto de orquestación. Los
nodos Wait no representan el consumo de diez proyectos Python pesados o diez
consultas simultáneas al clúster. El p95 describe las solicitudes de esta prueba;
no es una garantía de latencia para cualquier carga o equipo.

El script reutilizable está en el árbol de desarrollo, `scripts/qa_runtime_load.py`:

```bash
backend/.venv/bin/python scripts/qa_runtime_load.py
```

Desde Windows, con las dependencias instaladas en el entorno activo:

```powershell
python scripts/qa_runtime_load.py
```

Solo inicia un servidor de loopback y genera recursos ficticios en una base
temporal. No utiliza las conexiones ni los proyectos configurados del usuario.
El resultado JSON queda de forma predeterminada en `exports/qa/artifacts/runtime-load.json`.
Los scripts y resultados de QA se excluyen de la copia filtrada de producción.

## Datos sintéticos

Se materializaron realmente **1.000.000 de filas y 40 columnas**, incluidas cuatro
columnas de texto, mediante lotes de 25.000 filas y escritura Parquet. El ensayo
incluyó un preview de 10.000 filas, conversión a Polars y serialización JSON.

- Generación por lotes y escritura del millón de filas: **2,90 s**.
- Ensayo completo: **4,57 s**.
- Parquet producido: **169.961.325 bytes**, aproximadamente 162,09 MiB.
- Lectura de 10.000 filas del cache: **61,8 ms**.
- Memoria máxima del proceso de benchmark: aproximadamente **174,4 MB**.

El archivo grande se eliminó al terminar; se conservaron las métricas. Este
ensayo mide Arrow, Polars y Parquet con datos generados localmente, sin driver
ODBC, red ni servidor Impala.

## Navegador, permisos y recuperación

- Se abrieron, navegaron y recargaron flujos de **100, 300 y 500 nodos**, con sus
  conexiones. Se comprobaron zoom, encuadre, conservación del grafo y ausencia de
  excepciones JavaScript.
- Tres sesiones de navegador usaron cookies de autenticación independientes.
  El editor pudo modificar un flujo compartido; el lector pudo verlo y recibió
  denegación al intentar modificarlo o ejecutarlo. El propietario pudo ejecutar
  el resultado correctamente.
- Dos recorridos ETL existentes pasaron con autenticación: unión de CSV con
  preview y fallo explícito de archivo ausente, y ejecución de la plantilla de
  scoring sin configuración adicional.
- Se repitieron **17 pruebas de fallos, recuperación y concurrencia tres veces**:
  las tres pasadas terminaron correctamente.

En la pasada final de Chromium, los tiempos hasta mostrar el editor y el primer
nodo fueron **878 ms para 100 nodos**, **1.477 ms para 300** y **2.170 ms para 500**.
Son medidas de apertura en este equipo; no son una medición de FPS ni de latencia
de cada interacción.

La interfaz actual está orientada al uso local: no expone una ruta de login ni
un indicador de colaboración en vivo. Por eso el ensayo de permisos autentica
por API y comprueba la modificación compartida al recargar. No demuestra edición
colaborativa simultánea ni resolución de conflictos de edición. Una prueba
antigua que exigía login visual y presencia en vivo no corresponde a esta interfaz.

## Problema de primera experiencia encontrado

El recorrido desde el dashboard, sin preparar el flujo por API, detectó que la
guía inicial de un flujo vacío podía desbordar el ancho y cubrir el lugar donde
pedía arrastrar el primer nodo.

Se ajustó su ancho al espacio restante y se recoge al empezar a usar una tarjeta
de la biblioteca. Sigue disponible mediante su pestaña. La prueba de regresión
comprueba el ancho de la guía y realiza creación, arrastre, configuración,
ejecución y reapertura desde la interfaz.

La pasada final de Chromium aprobó los cuatro escenarios: los tres tamaños de
grafo y el recorrido de primer flujo. El mismo recorrido de primer flujo también
pasó en WebKit. Las 320 pruebas unitarias del frontend,
TypeScript, el build de producción y ESLint del componente modificado también
terminaron correctamente.

## Validación que necesita otro entorno

- **Windows/Edge y ejecutable empaquetado:** falta ejecutarlos en Windows. Aquí
  se dispone de Chromium y WebKit en macOS, sin una máquina Windows disponible.
- **Integraciones corporativas:** faltan pruebas contra Outlook/Graph, CDP,
  Impala, Atlas y Harbor instalados y autorizados en la empresa. Sus simulaciones
  y los recorridos de configuración no acreditan una operación real de extremo
  a extremo en esa red.
- **Usabilidad con personas:** un recorrido automatizado encuentra bloqueos y
  errores de navegación, pero no mide cuánto entiende un compañero que usa
  Dagflow por primera vez. Esa observación sigue siendo una validación humana.

No se enviaron mensajes, lanzaron jobs corporativos ni transportaron tablas reales.
