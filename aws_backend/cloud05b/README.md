# Ingesta MQTT en AWS IoT Core

La Lambda valida el origen y el contrato Cloud Telemetry v1.1, guarda cada evento en DynamoDB y publica el ACK de aplicación. **CLOUD-05C sintético pasó en AWS.** Está pendiente la integración física Historian → AWS → dashboard.

Esta ingesta usa una tabla de prueba con clave `event_id`. La [API HTTP IAM del dashboard](../README.md) consulta su propia tabla, con claves `run_id` y `source_seq`.

## Configuración verificada

| Recurso | Configuración |
| --- | --- |
| Región | Ohio, `us-east-2` |
| AWS IoT Core | Data ATS, MQTT 3.1.1 con TLS mutuo, TCP 8883, QoS 1, `retain=false` |
| Regla | `ciberseguridad_cloud05b_ingesta_prueba`, IoT SQL `2016-03-23` |
| Lambda | `ciberseguridad-cloud05b-ingesta`, Python 3.13, arm64, `handler.handler`, 128 MB, 10 s |
| DynamoDB | `ciberseguridad-cloud05b-prueba`, bajo demanda, clave `event_id` (String) |
| CloudWatch | `/aws/lambda/ciberseguridad-cloud05b-ingesta`, retención de 7 días |
| Rol | `ciberseguridad-cloud05b-lambda-role`, con lectura y escritura en la tabla de prueba, escritura al grupo de logs y publicación al tópico exacto de ACK |
| Cierre | Regla deshabilitada y certificado de prueba `INACTIVE` |

El cliente genera su clave privada local y entrega el CSR. La política IoT restringe `Connect` al Client ID registrado, `Publish` al tópico de telemetría, y `Subscribe` y `Receive` al tópico de ACK. El recurso de `Subscribe` usa `topicfilter` y el de `Receive` usa `topic`. La política de la función restringe la invocación a la cuenta y al ARN de la regla.

| Variable Lambda | Valor |
| --- | --- |
| `TEST_TABLE` | Nombre de la tabla de prueba |
| `EXPECTED_STREAM` | UUID del stream autorizado |
| `EXPECTED_PRINCIPAL` | Huella SHA-256 X.509 registrada por IoT Core, en minúsculas y sin separadores |
| `TELEMETRY_TOPIC` | `cloud/telemetry/<stream_id>` |
| `ACK_TOPIC` | `cloud/ack/<stream_id>` |
| `IOT_DATA_ENDPOINT` | `https://<hostname-ats>`. Para el cliente MQTT se usa el hostname sin esquema |

La regla envía a Lambda los bytes del mensaje y su contexto:

```sql
SELECT encode(*, 'base64') AS payload_b64,
       topic() AS mqtt_topic,
       principal() AS principal
FROM 'cloud/telemetry/<stream_id>'
```

[resources-candidate.json](resources-candidate.json) conserva la propuesta parametrizada original de políticas y recursos. Sus valores de concurrencia, reintentos y retención operativa son propuestas. La tabla anterior recoge los parámetros comprobados durante la prueba.

## Código y pruebas

- `handler.py` verifica el principal, tópico y stream, y publica el ACK después de comprobar la persistencia.
- `contract.py` valida el esquema, la identidad, las fechas y el digest. `contract_handoff/` contiene los esquemas, especificaciones y fixtures del contrato.
- `repository.py` escribe con una condición sobre `event_id`. Una lectura consistente identifica reenvíos idénticos o conflictos sin sobrescribir la fila.
- `DEPLOYED_SHA256.txt` fija el hash del ZIP comprobado contra el `CodeSha256` de la Lambda.

Desde esta carpeta, coloca en `build/wheels/` los archivos ARM64/Python 3.13 de `WHEELS_SHA256SUMS` o descárgalos desde un índice que tenga esas versiones:

```sh
python3 -m pip download --only-binary=:all: --no-deps \
  --platform manylinux2014_aarch64 --python-version 3.13 \
  --implementation cp --abi cp313 --dest build/wheels -r requirements.lock.txt
shasum -a 256 -c WHEELS_SHA256SUMS
python3 package_candidate.py
cmp build/ARTIFACT_SHA256.txt DEPLOYED_SHA256.txt
```

Para correr las pruebas del código, instala `jsonschema==4.26.0` en un entorno compatible con tu equipo. La prueba de estructura del ZIP requiere el paquete generado arriba. Las pruebas locales usan dobles y no necesitan credenciales AWS.

```sh
PYTHONPATH=. python3 -m unittest discover -s tests -v
```

`test_packaged_import.py` comprueba la importación del ZIP en Linux ARM64 con Python 3.13. La verificación de estructura y hash se puede ejecutar también desde macOS.

## Evidencia y cierre

Consulta [el resultado de CLOUD-05C](../../docs/aws/CLOUD-05C.md) y la [documentación técnica de AWS](../../docs/aws/Documentacion_Tecnica_AWS_Proyecto_IT_OT.docx). Para repetir la prueba, espera el SUBACK, publica una vez y reenvía los mismos bytes después del ACK `accepted`. Verifica `duplicate`, una sola fila y el SHA-256 de `canonical_b64` decodificado. Al cierre, deshabilita la regla y deja el certificado inactivo.
