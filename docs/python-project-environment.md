# Revisión del entorno de Python Project

Al pulsar **Ejecutar** en Flujos o **Ejecutar flujo completo** en el editor,
la revisión previa muestra el Python que se usará, su versión y las
dependencias que faltan o tienen versiones incompatibles. **Revisar de nuevo**
permite comprobar una reparación sin cerrar la ventana.

## Selección del entorno

- Con **Ambiente virtual externo**, Dagflow usa el Python de esa carpeta.
  La ruta puede ser absoluta o relativa a la raíz del proyecto. El nombre de
  la carpeta es libre. Debe contener `Scripts/python.exe` en Windows o
  `bin/python` en macOS/Linux. Dagflow verifica ese entorno sin instalar,
  actualizar ni reparar paquetes en él.
- La selección también se aplica si el punto de entrada invoca `python`
  desde el `venv` del proyecto. El proceso recibe el `VIRTUAL_ENV` elegido y
  sus comandos tienen prioridad en `PATH`. Las rutas heredadas de otros
  entornos se retiran de `PATH` y `PYTHONPATH`.
- Sin una carpeta externa, se conserva `venv` dentro del proyecto. Si ya
  existe, se reutiliza su Python. Si falta, se prepara con el **Ejecutable
  Python** configurado o con la alternativa disponible que se indica en la
  revisión. `virtualenv` recibe explícitamente ese intérprete.
- Otros entornos detectados, como `.venv` o una carpeta con `pyvenv.cfg` o
  `conda-meta`, se muestran como alternativas. Seleccionar uno es una decisión
  del usuario; no se cambia el entorno del proyecto automáticamente.

## Dependencias y preparación

La revisión consulta los metadatos del intérprete seleccionado. Comprueba los
requisitos de `requirements.txt`, sus archivos locales `-r` y restricciones
`-c`, marcadores de plataforma/Python, extras solicitados y dependencias
transitivas. Para la ejecución del paquete también revisa las dependencias y
`requires-python` declarados de forma estática en `pyproject.toml`.

Las dependencias que puede preparar Dagflow aparecen como advertencias antes
de la primera ejecución. Se conservan las políticas **Siempre**, **Primera
vez** y **Solo faltantes**. Un entorno externo incompatible muestra un bloqueo
con la acción sugerida. Con **Primera vez**, una instalación registrada que
ahora presenta conflictos requiere reparación o cambiar la política.

Después de la preparación habitual se comprueba nuevamente el entorno antes
de iniciar el código del proyecto. Esta comprobación también se aplica a
loops, supernodos y ejecuciones de versiones guardadas. Los nodos que comparten
un entorno sin cambios reutilizan brevemente sus metadatos; un fallo no se
conserva en esa caché.

Los cambios en requisitos incluidos o en restricciones invalidan la caché de
instalación, aunque `requirements.txt` no cambie. También se detectan cambios
en los metadatos de paquetes instalados. No se reinstalan dependencias solo
por abrir la revisión previa.

## Alcance

La revisión no clona repositorios, consulta índices privados ni ejecuta
`setup.py` o el programa del proyecto. Las referencias editables/remotas,
metadatos dinámicos y formatos no interpretables se indican como revisión
parcial; su preparación sigue a cargo del mecanismo existente de instalación.
No se garantiza detectar incompatibilidades binarias ni dependencias que el
programa usa sin declarar.

En Azure DevOps, la revisión utiliza el código local disponible. Las
diferencias de dependencias de esa copia se muestran como advertencias porque
el código se actualiza al ejecutar. La comprobación final utiliza los archivos
actualizados. Si el proyecto aún no se ha clonado, se indica que la revisión
del entorno está pendiente.

El listado de flujos conserva una revisión ligera: no inicia intérpretes por
cada tarjeta. La comprobación detallada se solicita al abrir la revisión de
ejecución y se repite al preparar el nodo.
