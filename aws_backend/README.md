# Backend AWS del laboratorio IT/OT

Estado: tabla y función desplegadas en `us-east-2`; integración API Gateway pendiente del permiso de etiquetado y de permisos sobre el API que se cree. El dashboard permanece en simulación por defecto. No se ha configurado un enlace desde OT ni desde el Historian.

## Recursos creados

- Tabla DynamoDB `ciberseguridad-telemetria`: `PAY_PER_REQUEST`, protección contra borrado.
- Función Lambda `ciberseguridad-telemetria`: Python 3.13, ARM64, 128 MB, timeout 10 s.
- Rol existente `ciberseguridad-lambda`: creado por el propietario; Lambda tiene acceso a la tabla.
- Perfil local: `ciberseguridad`. Las credenciales se mantienen fuera del repositorio.

Estos recursos pueden generar cargos por uso; no se promete gratuidad. No se crearon EC2, NAT Gateway, RDS, balanceadores ni servicios de ejecución permanente.

## Contrato

- `GET /health`: estado de la aplicación; no verifica OT ni frescura de la telemetría.
- `GET /telemetry?run_id=INTEGRACION-001&limit=50`: arreglo JSON compatible con el visor, descendente por timestamp y seq.
- `POST /telemetry`: almacena una lectura validada. Solo las tres señales booleanas se conservan en variables; no acepta operaciones de control.
- Las rutas HTTP deben configurarse con `AWS_IAM`; no se debe publicar un endpoint anónimo. Actualmente se prueba con invocación Lambda autenticada por IAM.

## Modelo de datos de esta primera versión

Clave de partición: `run_id`. Clave de ordenación: `source_seq`, formada por source y seq. La escritura usa una condición de inexistencia para impedir duplicados de `(run_id, source, seq)`. Reentregas con los mismos datos devuelven `duplicate`; cambios de contenido con la misma clave devuelven 409.

Se conservan timestamp y received_at normalizados a UTC; cloud_received_at registra la entrada en AWS. Si el emisor no proporciona received_at, se asigna al recibir. El campo id se conserva si viene en el registro y no se utiliza para deduplicar.

Para no introducir un índice sin sus permisos, esta versión de laboratorio consulta y pagina una corrida completa, ordena en la función y devuelve hasta 50 registros. Admite hasta 1,000 registros por corrida: por encima responde 422, sin presentar un historial parcial como completo. Antes de ampliar el volumen, incorporar un índice temporal y la política de consulta correspondiente. No usa Scan ni agrega todas las corridas cuando falta run_id: por defecto consulta INTEGRACION-001.

## Evidencia de prueba

Se insertaron únicamente los dos registros simulados del fixture del repositorio. La consulta real Lambda→DynamoDB devolvió seq 2 y 1, con señal 1 activa solo en seq 2. Se comprobó la reentrega sin duplicación. Esta prueba usa servicios reales de AWS con datos de prueba; no demuestra el transporte desde el PLC o el Historian (AC-11 sigue pendiente).

Se añadieron 7 pruebas locales del backend: normalización estricta, duplicados, conflictos, paginación/orden, filtro y corrida vacía, límites, cuerpo inválido y rutas desconocidas. Ejecutar con:

```sh
python3 -m unittest discover -s tests -p 'test_*.py'
```

## Desplegar una actualización de código

La función requiere `handler.py` en la raíz del ZIP:

```sh
cd aws_backend
python3 -m zipfile -c /tmp/itot-lambda.zip handler.py
aws lambda update-function-code --function-name ciberseguridad-telemetria --zip-file fileb:///tmp/itot-lambda.zip --profile ciberseguridad --region us-east-2
```

## Pendientes

1. Completar permisos de etiquetado al crear API Gateway.
2. Crear el API deshabilitado, obtener su ID y limitar la política de gestión a ese ID.
3. Configurar integración, rutas AWS_IAM, etapa y límites de tasa antes de habilitar el endpoint.
4. Dar execute-api:Invoke solo para los métodos del proyecto.
5. Conectar la consulta del frontend mediante un componente de servidor que firme SigV4, sin credenciales AWS en React.
6. Incorporar el emisor IT y las pruebas físicas con autorización y acceso al montaje.
7. Revisar retención de logs, separación de permisos lectura/ingesta y costes antes de uso prolongado.
