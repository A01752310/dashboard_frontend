# Backend AWS del laboratorio IT/OT

Este documento describe la API HTTP IAM que consulta el dashboard. La [ingesta MQTT de CLOUD-05C](cloud05b/README.md) usa una Lambda y una tabla de prueba propias.

Estado: tabla y función desplegadas en `us-east-2`; API Gateway `rg4cpo9xo2` configurado con integración Lambda, etapa `lab` y tres rutas `AWS_IAM`. El endpoint está habilitado con autorización explícita del propietario. Se verificaron consultas HTTPS firmadas con respuesta 200 y rechazo 403 de la consulta sin autenticación. El dashboard permanece en simulación por defecto. Hay un proxy AWS opcional de solo lectura; su handler se verificó contra la API real sin abrir un socket local. Falta la revisión visual del navegador. No se ha configurado un enlace desde OT ni desde el Historian.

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
- Las rutas HTTP deben configurarse con `AWS_IAM`; no se debe publicar un endpoint anónimo. La prueba completada usa invocación Lambda autenticada por IAM. También se verificó el recorrido real API Gateway→Lambda→DynamoDB mediante solicitudes HTTPS firmadas.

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

## Consulta desde React

```sh
npm run build
python3 server.py --backend aws --aws-profile ciberseguridad --enable-api
```

Abrir `http://127.0.0.1:8080/?sim=0&run_id=INTEGRACION-001` en la misma computadora. El navegador consulta únicamente `/api/telemetry`; el servidor firma SigV4 usando la sesión temporal del perfil local. `client.py` entrega credenciales a curl por stdin, nunca por argumentos ni archivos. El proxy AWS solo escucha en loopback y exige un Host/Origin local para evitar que otro sitio aproveche la sesión.

El backend indica `data_origin=simulated` para los datos de esta fase. El frontend conserva esa marca y muestra un banner de datos de prueba en AWS. Recibir una respuesta de la nube no equivale a recibir telemetría física del PLC.

Diagnóstico por Terminal:

```sh
python3 aws_backend/client.py --profile ciberseguridad --run-id INTEGRACION-001
```

La sesión se renueva con `aws login --profile ciberseguridad` cuando expira. No se crearon claves permanentes. Durante el trabajo del agente, la renovación de la caché puede requerir ejecutar un comando AWS desde la Terminal del propietario.

## Ejecutar el proxy desde EC2

Instala Boto3 en el entorno Python del servicio y asígnale a la instancia un perfil de EC2 con permiso `execute-api:Invoke` limitado a `GET /health` y `GET /telemetry` de la etapa `lab`. Conserva el proxy en loopback:

```sh
python3 server.py --backend aws --aws-instance-role --enable-api
```

Sirve el frontend desde el servidor web de EC2. Durante la fase pública, publica el build de simulación. Para el acceso a datos de AWS, habilita el reenvío a `/api/` en el servidor web únicamente para el acceso autorizado del equipo. El servicio usa las credenciales temporales del rol de la instancia.

## Validación actual

30 pruebas automatizadas (11 Node y 19 Python) y build React correctos. Incluyen el cliente firmado con credenciales ficticias, conservación de respuestas 403, ausencia de secretos en argumentos, control de Host/Origin del proxy y rutas de etapa nombrada. Además se completaron pruebas HTTPS reales: GET /health 200, GET /telemetry 200 con los dos registros, POST del fixture ya existente 200 duplicate y consulta sin credenciales 403. El handler del proxy local recuperó los mismos dos registros desde AWS. No se completó una prueba de navegador ni de socket HTTP local; las pruebas físicas siguen pendientes.

## Pendientes

1. Habilitación autorizada y prueba HTTPS autenticada: completadas.
2. Comprobación de rechazo sin autenticar y de duplicados: completadas.
3. Validar visualmente el dashboard y el recorrido HTTP desde el navegador al servidor local.
4. Incorporar el emisor IT y las pruebas físicas con autorización y acceso al montaje (AC-11).
5. Incorporar un índice temporal antes de superar 1,000 registros por corrida; separar identidades de lectura e ingesta antes de un uso multiusuario.
6. Revisar retención de logs y costes antes de uso prolongado. Los límites de tasa no son un presupuesto de gasto.
