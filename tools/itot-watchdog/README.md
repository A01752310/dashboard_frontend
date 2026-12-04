# IT/OT Watchdog

Detector de errores en tiempo real, con historial durable, para el lazo
PLC → broker → Historian → emisor → AWS/EC2. Es de **solo lectura**: no
publica al PLC, no cambia el broker y no escribe en el Historian.

## Qué hace

- Consulta el relay del Historian (`/health`, `/telemetry`) cada segundo.
  El ejemplo usa `http://192.168.20.20:18081` (relay de solo lectura). Si el
  host lee el Historian directo, cambia el puerto a `8081`.
- Consulta la API de la EC2 (`/api/health`).
- Vigila el emisor del host (estado, log, PID) y el espacio libre.
- Convierte las observaciones en incidentes con etapa, equipo, señal y
  evidencia.
- Guarda el historial en un log append-only con cadena de hashes
  (`incidents.jsonl`) y una proyección SQLite (`incidents.sqlite3`).
- Expone una API y una UI mínima en `http://127.0.0.1:19090/`.

## Reglas

| Regla | Qué detecta | Etapa |
|---|---|---|
| `historian_api_down` | el relay/API del Historian no responde | historian |
| `historian_telemetry_down` | `/health` responde pero `/telemetry` no | historian |
| `historian_mqtt_down` | el Historian perdió MQTT o la suscripción | broker |
| `plc_silent` | no llegan eventos en el umbral | plc o broker |
| `seq_gap` | hueco entre `seq` consecutivos | plc |
| `signal_missing` | falta `piston1_act`, `piston2_act` o `piston3_act` | plc |
| `signal_type` | la señal no es booleana | plc |
| `piston_stuck` | una señal no cambia mientras otra sí (inferido) | process |
| `payload_rejected` | el contador `rejected` del Historian subió | historian |
| `cloud_lag` | la EC2 no recibe datos recientes | cloud |
| `cloud_api_down` | la API de la EC2 no responde | cloud |
| `emitter_down` | el proceso emisor no está corriendo | emitter |
| `emitter_lag` | el emisor no publica aunque el Historian tiene datos | emitter |
| `emitter_error` | el log del emisor muestra un error reciente | emitter |
| `disk_pressure` | poco espacio libre en el host | host |
| `collector_error` | fallo interno de una pasada | watchdog |

`piston_stuck` es una **inferencia**: con los tres booleanos actuales no se
puede distinguir un pistón trabado de un pistón retraído correctamente. Para
afirmar una avería hacen falta finales de carrera, presión o el ciclo
esperado del PLC.

## Ejecución

```bash
cd tools/itot-watchdog
cp config.example.json config.json   # completar con los endpoints locales (no versionar)
python3 watchdog.py --config config.json
```

Una sola pasada (útil para diagnóstico):

```bash
python3 watchdog.py --config config.json --once
```

UI y API:

```text
http://127.0.0.1:19090/
GET /health
GET /incidents?status=open|resolved|all&stage=&device=&signal=&limit=
GET /incidents/{incident_id}
GET /incidents/{incident_id}/events
GET /metrics
GET /export.csv?status=all
```

## Publicación al dashboard

El watchdog puede publicar su instantánea por MQTT/TLS al tema
`ciberseguridad/itot/watchdog`. El puente de la EC2 la reenvía en
`GET /api/watchdog` y el dashboard la muestra en la sección **Salud IT/OT**.
El dashboard no consulta el host directamente.

En `config.json`:

```json
"publish": {
  "enabled": true,
  "endpoint": "a30o4ckcizie34-ats.iot.us-east-2.amazonaws.com",
  "port": 8883,
  "topic": "ciberseguridad/itot/watchdog",
  "client_id": "itot-watchdog-publisher",
  "ca": "/etc/itot-certs/AmazonRootCA1.pem",
  "cert": "/etc/itot-certs/device.pem.crt",
  "key": "/etc/itot-certs/private.pem.key",
  "interval_s": 5,
  "qos": 1,
  "retain": true
}
```

- Requiere `paho-mqtt` (el mismo cliente que usa el emisor).
- Si falta `paho-mqtt` o la configuración, el watchdog sigue funcionando y
  solo desactiva la publicación.
- El certificado necesita `iot:Publish` sobre
  `topic/ciberseguridad/itot/watchdog`; el puente necesita `iot:Subscribe` e
  `iot:Receive` sobre el mismo tema.
- `retain: true` deja el último estado disponible para el puente al
  reconectar. La marca de frescura se calcula con `generated_at`.
- La instantánea publicada omite la evidencia detallada de cada incidente
  (rutas, errores internos). Esa evidencia se queda en el host, en
  `incidents.jsonl` y en la UI local del watchdog.

Contrato publicado (v1):

```json
{
  "schema": 1,
  "kind": "itot-watchdog",
  "generated_at": "2026-12-04T14:00:00.000Z",
  "host": "host-ot",
  "status": "ok|warning|critical",
  "health": {"historian_ok": true, "mqtt_connected": true, "plc_age_s": 2},
  "metrics": {"open": 0, "critical": 0, "warning": 0},
  "incidents": []
}
```

## Historial

- `incidents.jsonl`: una línea JSON canónica por evento (`opened`, `updated`,
  `resolved`), con `seq`, `prev_hash` y `hash`. Es la fuente de verdad.
- `incidents.sqlite3`: proyección para consultas. `incident_events` tiene
  triggers que bloquean `UPDATE`/`DELETE`; `incidents` es el estado vigente.
- `rebuild()` reconstruye la proyección desde el log.
- La retención configurada es de 90 días para la vista; el log de evidencia no
  se purga automáticamente. Rotarlo/archivarlo será un corte aparte.

## Límites conocidos

- No hay sensores independientes de los pistones; `piston_stuck` es inferido.
- El watchdog no alcanza el broker ni el PLC directamente desde el host. La
  distinción PLC vs broker sale de `/health` (`mqtt_connected`) y del flujo de
  eventos; una sonda directa al broker/PLC requiere un agente en la Pi o en la
  VM del Historian (fase 2).
- La base del Historian vive en una VM con raíz RAM-backed; este watchdog no
  puede ver su espacio libre. Solo mide el disco del host.
- No reemplaza el `message_audit` del Historian: ese sigue siendo la evidencia
  forense de cada mensaje rechazado o duplicado.
- La instantánea publicada es una foto del estado, no un flujo de eventos: el
  dashboard muestra los incidentes abiertos y su último aviso, no todo el
  historial. El historial completo sigue en `incidents.jsonl` y en la UI local
  del host.
