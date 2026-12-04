# IT/OT Watchdog

Detector de errores en tiempo real, con historial durable, para el lazo
PLC → broker → Historian → emisor → AWS/EC2. Es de **solo lectura**: no
publica al PLC, no cambia el broker y no escribe en el Historian.

## Qué hace

- Consulta el relay del Historian (`/health`, `/telemetry`) cada segundo.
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
- Para la nube, el build vivo del dashboard y un endpoint de incidentes en la
  EC2 son un corte aparte; esta versión guarda y muestra el historial en el
  host.
