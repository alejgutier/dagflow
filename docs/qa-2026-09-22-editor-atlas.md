# QA — Editor, datasets, Loop y Atlas

Fecha: 22 de septiembre de 2026. Validación local en macOS; no certifica el
ejecutable ni la instalación corporativa de Windows.

## Cambios verificados

1. Título del flujo con mayor jerarquía visual, sin aumentar la altura de la
   cabecera. Capturas revisadas en tema claro y oscuro.
2. Barra adaptable: ejecutar, reiniciar y detener como acciones principales;
   herramientas secundarias en «Más acciones». Sin recorte de Reiniciar ni
   desbordamiento de la barra en 768, 1024, 1280 y 1440 px. Cierre mediante
   Escape y restauración del foco al botón.
3. Resolución de datasets a través de nodos que no los generan. Regresión real:
   Read CSV → dos Wait → Flow Control → Human Approval → Select Columns.
   Select Columns queda pendiente hasta aprobar, termina correctamente después
   y la ruta de rechazo se omite. Los controles conservan sus conexiones y
   políticas de ejecución. Un mismo origen se deduplica; varios datasets
   distintos requieren elección explícita, no se mezclan automáticamente.
4. Ambos extremos del Loop mensual aceptan período fijo, mes actual, mes
   anterior y hoy menos días/meses. Guardado y recarga conservan la expresión,
   sin convertirla en fecha fija. Pruebas de cambio de año, año bisiesto, fecha
   de Bogotá, valores vacíos/inválidos y límites de iteraciones.
5. Atlas busca un Python externo que tenga su entry point y PyQt6. La elección
   explícita no se sustituye silenciosamente. Se valida el lanzamiento separado,
   el entorno limpio de rutas Qt/Python del EXE, las sesiones de cada usuario y
   la detección de YAML. La prueba de navegador simula el proceso Atlas; no
   representa una apertura real de la librería corporativa.

## Resultados

- Frontend: 229 pruebas unitarias aprobadas en 38 archivos.
- Backend: 80 pruebas aprobadas de Atlas, Loop y empaquetador; una integración
  de calendarización excluida de esta pasada rápida.
- Navegadores: 9 pruebas aprobadas entre Chromium y WebKit, ambos temas.
- TypeScript/ESLint: aprobado.
- Frontend de producción compilado y verificado en `src/dagflow/static` y
  `backend/app/static`. Bundle: `73a9e2194eb9`.
- Las pruebas de ejecución usaron una instancia aislada y no la base de datos
  del usuario. No se publicó en GitHub ni se compiló un EXE de Windows.

## Repetir las pruebas

Desde la raíz del proyecto:

```sh
backend/.venv/bin/python -m pytest backend/tests/test_atlas_desktop.py backend/tests/test_loop_periods.py backend/tests/test_desktop_packager.py -q -k 'not scheduled_workflow'
```

Desde `frontend`, con una instancia de QA en el puerto 8067:

```sh
npm run lint
npm run test:unit
DAGFLOW_E2E_BASE_URL=http://127.0.0.1:8067 npm run e2e -- --project=chromium --project=webkit-smoke --workers=1 workflow-editor-refinements.spec.ts loop-monthly-range.spec.ts atlas-desktop.spec.ts
```

## Comprobación necesaria en Windows

El motor de Atlas está incluido en el EXE, pero los paquetes embebidos no se
instalan en el Python externo que abre su ventana. Si faltan dependencias,
preparar ese entorno con Atlas y PyQt6 desde el repositorio de paquetes
autorizado; instrucciones en [empaquetado Windows](windows-nuitka-packaging.md#nota-sobre-pyqt6).
Probar allí «Abrir Atlas», guardar un YAML y aceptar su uso en el nodo.
