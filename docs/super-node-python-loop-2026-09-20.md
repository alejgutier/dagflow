# Supernodos, rutas Python y Loop mensual — QA del 20 de septiembre de 2026

## Cambios acotados

- Se retiró el bloqueo de la consola en el editor interno del supernodo y se
  habilitó el acceso en tarjetas y menú. El controlador recibe los nodos del
  subgrafo activo; mantiene su ejecución y filtra los logs por nodo.
- Cuando todavía no existe la ejecución del nodo consultado, la consola la
  descubre mediante consulta periódica mientras está abierta. Al asociarse a
  una ejecución vuelve a usar su stream y sincronización existentes. Eventos
  tardíos de un stream cerrado no se incorporan a otra consola.
- Python script resuelve rutas relativas contra el `cwd` configurado, tanto en
  el formato de un script como en la lista de scripts. No se cambia la ruta
  guardada ni se busca automáticamente un archivo parecido al original.
- Loop Start muestra siempre año y mes (`yyyy-MM`) en sus selectores. El cierre
  se elige como mes actual, mes anterior o período fijo; los tokens internos
  dinámicos no se exponen como campos que el usuario deba escribir.
  Ambos extremos son inclusivos. Se resuelve una vez al comenzar el bloque,
  con fecha de Bogotá, y se generan valores `yyyyMM` para los parámetros de
  fecha existentes. Un inicio futuro produce cero vueltas; exceder el límite
  produce error, no truncamiento. Se conserva el modo de fechas manuales.
- La ejecución desde el inspector del Loop recibe la configuración actualmente
  editada. La vista previa nunca reemplaza las expresiones guardadas por fechas.
- Los valores antiguos con mes suelto se presentan con el año de Bogotá y se
  normalizan como `yyyy-MM` al guardar, manteniendo la compatibilidad de lectura.

## Verificación local

- 99 pruebas backend aprobadas: Loop, supernodos y ramas independientes,
  reejecución de Python, parámetros de runtime, scripts múltiples, procesos,
  persistencia/limpieza de estados, manual y manifiestos estáticos.
- 206 pruebas unitarias del frontend y lint aprobados.
- 8 casos E2E aprobados en Chromium y WebKit, claro y oscuro: consola en vivo,
  separación entre scripts, historial tras recarga, segunda ejecución real,
  estados internos independientes y guardado del Loop sin quemar fechas.
- Una comprobación visual adicional en Chromium cerró el aviso de inicio para
  inspeccionar directamente las tarjetas: un script exitoso y su rama hermana
  todavía en ejecución. Consola y formulario mensual inspeccionados en capturas.
- Dos ejecuciones programadas del mismo grafo con fechas simuladas de agosto y
  septiembre produjeron respectivamente tres y cuatro periodos desde junio,
  sin alterar la configuración persistida.
- Regresión adicional del selector mensual aprobada en Chromium y WebKit, en
  claro y oscuro: período inicial `yyyy-MM`, los tres tipos de cierre, contador,
  persistencia y ejecución sin convertir el cierre dinámico en una fecha fija.
- Compilación estática verificada en `src/dagflow/static` y
  `backend/app/static`, bundle `f84a2139761c`. Se mantiene el aviso previo de
  tamaño del chunk CodeEditors. No se preparó una nueva exportación GitHub.

Pruebas de navegador sobre una instancia aislada en el puerto 8019 y una base
SQLite temporal, con scripts sintéticos. Sin usar flujos de negocio ni servicios
corporativos. No equivale a una certificación en el Windows empresarial.

## Límite pendiente del reporte Python

No se reprodujo que Dagflow guardara la ruta de una copia temporal del script y
luego la perdiera. Sí se reprodujo y corrigió la resolución incorrecta de rutas
relativas. Dos ejecuciones reales, incluida una lista de dos scripts, conservaron
los originales y su configuración; los módulos auxiliares temporales de runtime
se recrearon y retiraron correctamente. Hace falta el error completo y la ruta
reportada por el usuario para cerrar el caso concreto de la copia inexistente.

Reiniciar Dagflow para cargar los cambios Python y recargar el navegador para
usar la interfaz y el manual compilados. No se modificó la instancia del usuario.
