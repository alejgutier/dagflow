# Proteccion enterprise del codigo Dagflow

Objetivo: reducir el riesgo de copia, redistribucion no autorizada o uso fuera de contrato sin romper la experiencia de instalacion interna.

## Linea base recomendada

1. Repositorios privados y acceso por grupo corporativo.
2. Builds versionados con hash, fecha, usuario que construyo y commit fuente.
3. Distribucion local firmada:
   - Windows: instalador o paquete de Dagflow con checksum verificable.
   - macOS: paquete firmado y notarizado para distribucion enterprise.
4. No poner secretos, reglas comerciales sensibles ni llaves de licencia en el frontend.
5. Mantener validaciones criticas en backend: permisos, ejecucion, rutas, scopes, secrets, conexiones y licencias.

## Protecciones tecnicas

- **Licenciamiento por instalacion**: guardar un `license_id` firmado en backend, asociado a organizacion, dominio, fecha de expiracion y capacidades habilitadas.
- **Firma de artefactos**: publicar checksums SHA-256 y firma de los instaladores o paquetes de Dagflow.
- **Watermark de build**: incluir metadata no secreta en `/api/system/info` o similar: version, build_id, commit y customer_id.
- **Minificacion/ofuscacion frontend**: util para desalentar copia casual, pero no debe considerarse seguridad fuerte.
- **Separacion de capacidades premium**: mantener la logica enterprise importante en backend y habilitarla por licencia.
- **Auditoria**: registrar exportaciones, transferencias operativas, instaladores descargados y cambios de permisos.

## Lo que no protege realmente

- Solo minificar JavaScript.
- Ocultar codigo en el navegador.
- Confiar en variables del frontend para activar/desactivar funciones.
- Distribuir ZIPs sin firma ni trazabilidad.

## Siguiente paso propuesto

Agregar una capa `license_service` en backend:

- valida una licencia firmada localmente;
- expone estado resumido al frontend;
- bloquea features enterprise desde backend;
- registra eventos de uso relevantes.
