# Wait: edición de duración sin saltos

## Causa y alcance

El formulario convertía cada pulsación directamente a un número (`Number("")` produce `0`) e infería la unidad de nuevo a partir de los segundos. Por eso no se podía vaciar el campo y la selección de minutos u horas cambiaba durante la edición.

Se separaron el texto en edición y la unidad seleccionada del valor de ejecución, que sigue guardándose exclusivamente como `config.seconds`. No se modificó el ejecutor ni el planificador.

- El campo puede quedar vacío mientras se edita, sin introducir un cero automáticamente, incluso después de perder el foco.
- Segundos, minutos y horas se mantienen durante la edición, también al escribir cero o cruzar múltiplos de 60.
- Se admiten decimales sin redondearlos previamente: 1.5 minutos son 90 segundos.
- Los botones rápidos eligen una duración y una unidad explícitamente.
- Vacío, valores negativos y valores no finitos impiden guardar o ejecutar; un cero explícito es válido.
- Cancelar descarta el borrador. Otro nodo no hereda su unidad ni su texto.
- Ejecutar desde el inspector de Wait utiliza la configuración recién editada.
- Al reabrir se puede elegir una unidad equivalente a partir de los segundos guardados; no se añade un campo visual al contrato persistido.

El manual incluido en Ayuda también describe este comportamiento.

## Verificación

- `npm run test:unit -- --maxWorkers=2`: 177 pruebas correctas (25 nuevas para duración y validación de Wait).
- `npm run lint`: correcto.
- `pytest backend/tests/test_user_manual.py backend/tests/test_frontend_static_manifest.py backend/tests/test_runner_concurrency.py -q`: 31 pruebas correctas.
- `npx playwright test wait-node-config.spec.ts --workers=2`: 10 pruebas correctas en Chromium y WebKit. Edición, vacío, pérdida de foco, cambios de unidad, cero, negativos, decimales, botones rápidos, cancelación, aislamiento entre nodos y persistencia, con temas claro y oscuro.
- La prueba de ejecución real modificó cinco minutos a 0.005 minutos desde el inspector, pulsó Ejecutar sin Guardar y confirmó éxito y `Waiting 0.3s` en los logs. La otra rama no se ejecutó.
- Capturas revisadas visualmente en ambos temas.
- Compilación de producción y actualización de ambas carpetas estáticas y del árbol preparado para GitHub.

Las pruebas de navegador se ejecutaron en macOS contra un perfil temporal aislado, sin usar flujos del usuario. No se probó un ejecutable de Windows en esta revisión.
