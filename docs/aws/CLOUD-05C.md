# CLOUD-05C · Evidencia de la prueba sintética AWS

**Resultado: PASS.** El cliente Paho aislado del exportador recibió `accepted` y `duplicate`. Una lectura consistente en DynamoDB confirmó una sola fila y la coincidencia de los bytes almacenados con el fixture sintético.

## Secuencia observada

Horas UTC del 2 de diciembre de 2026. Región AWS Ohio (`us-east-2`).

| Hora | Observación |
| --- | --- |
| 03:11:13 | Inicio de la ventana de prueba |
| 03:12:25.566 | CONNACK exitoso con mTLS |
| 03:12:25.636 | SUBACK en QoS 1 para el filtro exacto |
| 03:12:25.704 | PUBACK MQTT del primer envío |
| 03:12:34.808 | Lambda registró `accepted` con `error_code=none` |
| 03:12:34.871 | El cliente recibió el ACK `accepted` |
| 03:12:35.439 | PUBACK MQTT del reenvío idéntico |
| 03:12:36.133 | Lambda registró `duplicate` con `error_code=none` |
| 03:12:36.201 | El cliente recibió el ACK `duplicate`, con el mismo ID y digest |
| 03:12:36.202 | El cliente cerró la sesión |
| 03:14:04 | Ventana cerrada, regla deshabilitada y certificado `INACTIVE` |

El primer intento no recibió CONNACK. Antes de publicar se corrigió la comprobación de “Granted QoS 1” en el cliente. Los dos envíos corresponden a la corrida final.

## Persistencia verificada

| Comprobación | Resultado |
| --- | --- |
| Tabla | `ciberseguridad-cloud05b-prueba` |
| Registros para la clave del evento sintético de secuencia 900001 | 1 con lectura consistente |
| `payload_sha256` del registro y ambos ACK | `fdf60aefd0c32a4df6dddc75b8812238260019168228d19a228a4c6971fede25` |
| Tamaño de `canonical_b64` decodificado | 749 bytes |
| SHA-256 de los bytes decodificados y el fixture original | `cc89ea3d08404e3d129823503aecd0b55fa5cd34177585f233f27ec26b38578e` |
| Versión de Lambda y `CodeSha256` | `$LATEST`, `JPa8CyAvFQuypNNs2gYq00P30zwtev/VM45tIjQ/Hp0=` |

La corrida preliminar desde la Mac también obtuvo ambos ACK y una fila. En esa etapa se corrigió el archivo de CAs y se amplió el tiempo límite de Lambda de 3 a 10 segundos. Sigue pendiente probar telemetría real desde el Historian y verificar su visualización en el dashboard.
