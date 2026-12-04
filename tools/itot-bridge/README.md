# Puente de telemetría (AWS IoT Core → API del dashboard)

Servicio de **solo lectura** que se ejecuta junto al dashboard en la EC2.
Se suscribe por MQTT/TLS al tema de telemetría con el certificado X.509 del
equipo y expone los últimos registros a React. No publica comandos, no escribe
en DynamoDB y no habla con el PLC.

## Endpoints

| Ruta | Contenido |
|---|---|
| `GET /api/telemetry` | Últimos registros (`id`, `run_id`, `source`, `seq`, `timestamp`, `received_at`, `variables`, `data_origin`, `event_id`). |
| `GET /api/health` | Estado del puente, contadores y resumen del watchdog. |
| `GET /api/watchdog` | Última instantánea validada del watchdog (`available`, `stale`, `age_s`, `snapshot`). |

`/api/watchdog` devuelve `available: false` hasta que el host publique su
primer estado. El puente no calcula salud: solo valida y reenvía el contrato
`itot-watchdog` v1.

## Variables de entorno

```sh
MQTT_ENDPOINT=a30o4ckcizie34-ats.iot.us-east-2.amazonaws.com
MQTT_PORT=8883
MQTT_TOPIC=ciberseguridad/itot/telemetry
MQTT_WATCHDOG_TOPIC=ciberseguridad/itot/watchdog
MQTT_CLIENT_ID=dashboard-itot-lector
MQTT_CA=/etc/itot-certs/AmazonRootCA1.pem
MQTT_CERT=/etc/itot-certs/device.pem.crt
MQTT_KEY=/etc/itot-certs/private.pem.key
WATCHDOG_STALE_S=30
BIND=127.0.0.1
PORT=8080
MAX_ROWS=50
```

El certificado del puente necesita `iot:Subscribe` e `iot:Receive` sobre
`topicfilter/ciberseguridad/itot/watchdog` y `topic/ciberseguridad/itot/watchdog`,
además de los permisos actuales de telemetría. Sin esos permisos el watchdog
se publica pero el puente no lo recibe. Hay un ejemplo completo en
[`politica-iot.example.json`](politica-iot.example.json).

## Ejecución

```sh
python3 mqtt_bridge.py \
  --endpoint "$MQTT_ENDPOINT" --topic "$MQTT_TOPIC" \
  --watchdog-topic "$MQTT_WATCHDOG_TOPIC" \
  --ca "$MQTT_CA" --cert "$MQTT_CERT" --key "$MQTT_KEY"
```

En la EC2 se mantiene el servicio `itot-mqtt-bridge.service`; basta añadir
`MQTT_WATCHDOG_TOPIC` y `WATCHDOG_STALE_S` a `/etc/itot-bridge.env` y
reiniciar el servicio.

## Pruebas

```sh
python3 -m unittest discover -s tests -v
```
