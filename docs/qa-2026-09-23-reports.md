# QA — Informes de ingestas y calidad

Fecha: 23 de septiembre de 2026. Validación local en macOS. No certifica
Outlook ni el ejecutable corporativo de Windows.

## Reglas verificadas

- Con referencia al 22/09/2026 y último período cerrado, `202608` está
  actualizado con cero meses de rezago; `202603` tiene cinco meses de rezago.
  La comparación usa días, meses o años según la precisión detectada.
- El período en curso puede exigirse explícitamente. Se cubren cambios de
  año, años bisiestos, fechas inválidas/futuras y particiones incompletas.
  Detectar una partición no certifica la integridad de su carga.
- Resultados y CSV muestran encabezados/estados en español. La proyección
  visible no renombra el parquet físico ni las claves XCom existentes.
  Los filtros visibles funcionan sobre los encabezados traducidos.
- La vista esencial oculta columnas técnicas y permite mostrarlas de nuevo.
  El antiguo cálculo en días sigue disponible como diagnóstico, no como
  criterio para clasificar una tabla mensual o anual.
- El dashboard de Data Quality LZ muestra cobertura, cumplimiento evaluable,
  distribución de resultados, volúmenes por tabla y hallazgos con umbrales.
  Errores, comparaciones no disponibles e informativos no cuentan como éxitos.
  Un mismo volumen no se suma por cada variable evaluada.
- El dashboard prioriza 100 incidencias; el correo, 30 controles. Ambos
  explicitan sus límites. Resultados y CSV conservan el detalle completo.
  El informe utiliza los agregados existentes, sin consultas SQL adicionales
  ni descarga de filas de negocio para generar gráficas.
- HTML con estilos en línea, tablas y contenido escapado; sin JavaScript,
  imágenes remotas ni fuentes externas. CSV con protección frente a fórmulas
  inyectadas en celdas de texto. El mensaje del usuario se conserva y los
  informes se insertan sin duplicar títulos.
- Se corrigió la habilitación de previsualizaciones de nodos productores de
  datasets fuera de ETL: Query LZ, Ingestion Status y Data Quality LZ.

## Resultados de la validación

- Backend: **139 pruebas aprobadas** de ingestas, presentación, calidad LZ,
  correos, contratos, manual e integridad del frontend estático.
- Frontend: **235 pruebas unitarias aprobadas**, 39 archivos.
- TypeScript/ESLint: aprobado. Build de producción aprobado.
- Navegadores Chromium y WebKit: **34 pruebas aprobadas** entre informes (4),
  manual (18), configuración de calidad (8) y correos por resultado (4).
  Dos casos opcionales antiguos requieren `DAGFLOW_DQ_DEMO_DSN` y se omiten;
  la nueva suite de informes crea sus propias tablas sintéticas y sí ejecuta
  ambos nodos mediante el backend real y el adaptador SQLite local.
- Temas claro/oscuro, dashboard a 1440 y 768 px, filtros, cambio Informe /
  Resultados y detalle técnico. HTML de correo revisado visualmente en ambos
  motores de navegador. Manual comprobado también a 390 px.
- Se actualizaron expectativas desfasadas del manual (39 secciones, 43 nodos).
  Las pruebas de configuración ahora esperan el encuadre inicial del canvas
  antes del doble clic y apuntan al título, no al centro de las acciones.
- Frontend canónico sincronizado en `src/dagflow/static` y
  `backend/app/static`, bundle `a5225f8cb260`. Permanece la advertencia de
  tamaño del chunk CodeEditor; no es un error de compilación.

Las pruebas usaron una base de datos separada y tablas sintéticas. No se
enviaron correos reales, no se consultó Impala empresarial y no se publicó en
GitHub. No se modificó la exportación ni el repositorio clonado y no se
compiló un EXE de Windows.

## Repetir las pruebas

Desde la raíz:

```sh
backend/.venv/bin/python -m pytest backend/tests/test_table_ingestion_stats.py backend/tests/test_report_presentation.py backend/tests/test_data_quality_lz.py backend/tests/test_send_email_attachments.py backend/tests/test_send_email_results.py backend/tests/test_user_manual.py backend/tests/test_frontend_static_manifest.py backend/tests/test_node_contracts.py -q
```

Desde `frontend`, con una instancia **de QA** en el puerto 8067:

```sh
npm run lint
npm run test:unit
DAGFLOW_E2E_BASE_URL=http://127.0.0.1:8067 npx playwright test tests/e2e/quality-reports.spec.ts tests/e2e/data-quality-lz.spec.ts tests/e2e/send-email-results.spec.ts tests/e2e/user-manual.spec.ts --workers=1
```

La suite de informes permite `DAGFLOW_E2E_CACHE_DIR` para situar la caché de
esa instancia en un directorio temporal de QA. No ejecutar estas pruebas
contra una instancia de producción.

## Validación pendiente en el entorno empresarial

1. Actualizar y reiniciar Dagflow; volver a ejecutar Ingestion Status y
   Data Quality LZ para regenerar los informes anteriores.
2. Revisar tablas diarias, mensuales y anuales reales en Impala; confirmar
   que sus particiones representan la temporalidad del dato esperada.
3. Enviar un correo de prueba autorizado con la tabla en el cuerpo y con
   adjuntos HTML/CSV. Comprobar Outlook de Windows, temas y anchos habituales.
4. Validar el empaquetado y arranque del EXE mediante el proceso corporativo.

La apariencia en Chromium/WebKit no sustituye la comprobación del motor de
renderizado de Outlook. No se afirma compatibilidad visual certificada hasta
completar esa revisión.
