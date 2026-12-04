#!/usr/bin/env python3
"""Puente de solo lectura AWS IoT Core (MQTT/TLS) -> API HTTP del dashboard.

Se suscribe al tema de telemetría con el certificado X.509 del equipo y
publica los últimos registros en `GET /api/telemetry` con el mismo contrato
que ya consume React (`id`, `run_id`, `source`, `seq`, `timestamp`,
`received_at`, `variables`). Añade `data_origin="live"` y `event_id`, que el
frontend usa para distinguir datos reales de la simulación.

También se suscribe al tema del watchdog (`ciberseguridad/itot/watchdog`) y
expone su último estado e incidentes en `GET /api/watchdog`. El watchdog es
quien observa PLC, broker, Historian, emisor y nube; el puente solo reenvía su
instantánea, sin calcular ni inventar salud.

No publica comandos, no escribe en DynamoDB y no habla con el PLC: únicamente
recibe copia de la telemetría y del estado del watchdog que ya viajan a AWS.

Configuración por variables de entorno (ver deploy/INSTALAR_EC2.md):

  MQTT_ENDPOINT   host Data-ATS de AWS IoT Core (obligatorio)
  MQTT_PORT       8883
  MQTT_TOPIC      ciberseguridad/itot/telemetry
  MQTT_WATCHDOG_TOPIC  ciberseguridad/itot/watchdog
  MQTT_CLIENT_ID  dashboard-itot-lector
  MQTT_CA         ruta a AmazonRootCA1.pem
  MQTT_CERT       ruta al certificado del dispositivo
  MQTT_KEY        ruta a la llave privada
  WATCHDOG_STALE_S  segundos sin estado del watchdog antes de marcarlo obsoleto
  BIND            127.0.0.1
  PORT            8080
  MAX_ROWS        50
"""
import argparse
import json
import os
import mimetypes
import signal
import ssl
import sys
import threading
import time
from collections import OrderedDict
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

ROOT = Path(__file__).resolve().parent
TAGS = ('piston1_act', 'piston2_act', 'piston3_act')
MAX_BODY = 2_000_000


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec='microseconds')


def is_iso8601(value):
    if not isinstance(value, str) or not value.strip():
        return False
    try:
        datetime.fromisoformat(value.replace('Z', '+00:00'))
    except ValueError:
        return False
    return True


def parse_event(raw, bridge_received_at=None):
    """Valida una lectura MQTT y devuelve la fila del contrato o lanza ValueError.

    Reglas tomadas de la guía de conexión: `run_id`, `source`, `seq` y
    `timestamp` obligatorios; las tres señales booleanas. Un mensaje que no
    cumple se descarta y se registra, nunca se inventan valores.
    """
    if isinstance(raw, (bytes, bytearray)):
        try:
            raw = raw.decode('utf-8')
        except UnicodeDecodeError as error:
            raise ValueError('payload no es UTF-8') from error
    if isinstance(raw, str):
        try:
            data = json.loads(raw)
        except json.JSONDecodeError as error:
            raise ValueError('payload no es JSON') from error
    else:
        data = raw
    if not isinstance(data, dict):
        raise ValueError('payload no es un objeto')

    run_id, source, seq = data.get('run_id'), data.get('source'), data.get('seq')
    if not isinstance(run_id, str) or not run_id.strip() or len(run_id) > 150:
        raise ValueError('run_id inválido')
    if not isinstance(source, str) or not source.strip() or len(source) > 150:
        raise ValueError('source inválido')
    if isinstance(seq, bool) or not isinstance(seq, int) or seq < 0:
        raise ValueError('seq inválido')
    timestamp = data.get('timestamp')
    if not is_iso8601(timestamp):
        raise ValueError('timestamp inválido')
    received_at = data.get('received_at')
    if not is_iso8601(received_at) or datetime.fromisoformat(received_at.replace('Z', '+00:00')).utcoffset() is None:
        received_at = None
    variables = data.get('variables')
    if not isinstance(variables, dict):
        raise ValueError('variables inválido')
    signals = {}
    for tag in TAGS:
        value = variables.get(tag)
        if not isinstance(value, bool):
            raise ValueError(f'variable {tag} inválida')
        signals[tag] = value

    event_id = data.get('event_id')
    if not isinstance(event_id, str) or not event_id.strip():
        event_id = f'mqtt:{run_id}:{source}:{seq}'
    return {
        'id': None,
        'run_id': run_id,
        'source': source,
        'seq': seq,
        'event_id': event_id[:200],
        'data_origin': 'live',
        'timestamp': timestamp,
        'received_at': received_at,
        'bridge_received_at': bridge_received_at or utc_now(),
        'variables': signals,
    }


class EventStore:
    """Últimos N registros únicos por (run_id, source, seq)."""

    def __init__(self, limit=50):
        self.limit = limit
        self._rows = OrderedDict()
        self._lock = threading.Lock()
        self.last_received_at = None
        self.accepted = 0
        self.rejected = 0

    def add(self, row):
        key = (row['run_id'], row['source'], row['seq'])
        with self._lock:
            self._rows.setdefault(key, row)
            while len(self._rows) > self.limit:
                self._rows.popitem(last=False)
            self.last_received_at = row['bridge_received_at']
            self.accepted += 1

    def reject(self):
        with self._lock:
            self.rejected += 1

    def query(self, run_id=None, limit=None):
        limit = min(limit or self.limit, self.limit)
        with self._lock:
            rows = list(self._rows.values())
        if run_id:
            rows = [row for row in rows if row['run_id'] == run_id]
        rows.sort(key=lambda r: (r['timestamp'], r['seq']))
        return rows[-limit:]

    def stats(self):
        with self._lock:
            return {'rows': len(self._rows), 'accepted': self.accepted,
                    'rejected': self.rejected, 'last_received_at': self.last_received_at}


WATCHDOG_SCHEMA = 1
WATCHDOG_MAX_INCIDENTS = 50
WATCHDOG_MAX_BYTES = 262_144


def _age_seconds(stamp, now=None):
    if not is_iso8601(stamp):
        return None
    then = datetime.fromisoformat(stamp.replace('Z', '+00:00')).timestamp()
    current = time.time() if now is None else float(now)
    return round(max(0.0, current - then), 1)


def _text(value, limit=200):
    if isinstance(value, str) and value.strip():
        return value.strip()[:limit]
    return None


def parse_watchdog(raw, bridge_received_at=None):
    """Valida la instantánea que publica el watchdog y la normaliza.

    El watchdog es la única fuente de verdad: si el mensaje no cumple el
    contrato se descarta entero, nunca se completa con valores inventados.
    """
    if isinstance(raw, (bytes, bytearray)):
        if len(raw) > WATCHDOG_MAX_BYTES:
            raise ValueError('snapshot demasiado grande')
        try:
            raw = raw.decode('utf-8')
        except UnicodeDecodeError as error:
            raise ValueError('snapshot no es UTF-8') from error
    if isinstance(raw, str):
        try:
            data = json.loads(raw)
        except json.JSONDecodeError as error:
            raise ValueError('snapshot no es JSON') from error
    else:
        data = raw
    if not isinstance(data, dict):
        raise ValueError('snapshot no es un objeto')
    if data.get('schema') != WATCHDOG_SCHEMA:
        raise ValueError('schema no soportado')
    if data.get('kind') != 'itot-watchdog':
        raise ValueError('kind inválido')
    if not is_iso8601(data.get('generated_at')):
        raise ValueError('generated_at inválido')
    status = data.get('status')
    if status not in ('ok', 'warning', 'critical'):
        raise ValueError('status inválido')
    health = data.get('health')
    if not isinstance(health, dict):
        raise ValueError('health inválido')
    metrics = data.get('metrics')
    if not isinstance(metrics, dict):
        metrics = {}
    incidents = data.get('incidents', [])
    if not isinstance(incidents, list):
        raise ValueError('incidents inválido')

    clean_health = {
        key: bool(health.get(key)) for key in
        ('historian_ok', 'mqtt_connected', 'mqtt_subscribed', 'cloud_ok',
         'emitter_ok', 'tcp_8081')
    }
    for key in ('plc_last_seen', 'cloud_last_received_at', 'emitter_last_publish',
                'last_poll'):
        clean_health[key] = _text(health.get(key), 80)
    for key in ('plc_age_s', 'cloud_age_s', 'emitter_age_s'):
        value = health.get(key)
        clean_health[key] = round(float(value), 1) if isinstance(value, (int, float)) \
            and not isinstance(value, bool) else None
    last_seq = health.get('last_seq')
    clean_health['last_seq'] = last_seq if isinstance(last_seq, int) \
        and not isinstance(last_seq, bool) else None
    clean_health['last_error'] = _text(health.get('last_error'), 300)

    clean_incidents = []
    for item in incidents[:WATCHDOG_MAX_INCIDENTS]:
        if not isinstance(item, dict):
            continue
        rule_id = _text(item.get('rule_id'), 80)
        stage = _text(item.get('stage'), 40)
        severity = item.get('severity')
        if not rule_id or not stage or severity not in ('critical', 'warning', 'info'):
            continue
        count = item.get('count')
        clean_incidents.append({
            'incident_id': _text(item.get('incident_id'), 120),
            'rule_id': rule_id,
            'severity': severity,
            'stage': stage,
            'device_id': _text(item.get('device_id'), 80),
            'signal': _text(item.get('signal'), 80),
            'status': _text(item.get('status'), 20) or 'open',
            'first_seen': _text(item.get('first_seen'), 40),
            'last_seen': _text(item.get('last_seen'), 40),
            'count': count if isinstance(count, int) and not isinstance(count, bool) else 0,
            'evidence': item.get('evidence') if isinstance(item.get('evidence'), dict) else {},
        })

    open_incidents = sum(1 for row in clean_incidents if row['status'] == 'open')
    critical = sum(1 for row in clean_incidents
                   if row['status'] == 'open' and row['severity'] == 'critical')
    return {
        'schema': WATCHDOG_SCHEMA,
        'kind': 'itot-watchdog',
        'generated_at': data['generated_at'],
        'host': _text(data.get('host'), 120),
        'status': status,
        'health': clean_health,
        'metrics': {
            'open': open_incidents,
            'critical': critical,
            'warning': max(0, open_incidents - critical),
        },
        'incidents': clean_incidents,
        'bridge_received_at': bridge_received_at or utc_now(),
    }


class WatchdogStore:
    """Última instantánea válida del watchdog, con antigüedad calculada localmente."""

    def __init__(self, stale_after_s=30):
        self.stale_after_s = max(1, int(stale_after_s))
        self._lock = threading.Lock()
        self._snapshot = None
        self.received_at = None
        self.accepted = 0
        self.rejected = 0

    def update(self, snapshot, received_at=None):
        with self._lock:
            self._snapshot = snapshot
            self.received_at = received_at or utc_now()
            self.accepted += 1

    def reject(self):
        with self._lock:
            self.rejected += 1

    def snapshot(self, now=None):
        with self._lock:
            snapshot = self._snapshot
            received_at = self.received_at
            accepted, rejected = self.accepted, self.rejected
        if snapshot is None:
            return {'available': False, 'received_at': None, 'age_s': None,
                    'stale': True, 'accepted': accepted, 'rejected': rejected,
                    'snapshot': None}
        age = _age_seconds(received_at, now)
        stale = age is None or age > self.stale_after_s
        return {'available': True, 'received_at': received_at, 'age_s': age,
                'stale': stale, 'accepted': accepted, 'rejected': rejected,
                'snapshot': snapshot}


class Handler(BaseHTTPRequestHandler):
    server_version = 'itot-bridge'

    def log_message(self, fmt, *args):  # noqa: D401 - silencio deliberado
        return

    def send(self, code, body, content_type='application/json; charset=utf-8'):
        self.send_response(code)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Security-Policy',
                         "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                         "img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; "
                         "base-uri 'self'; form-action 'self'")
        self.end_headers()
        self.wfile.write(body)

    def error(self, code, message):
        self.send(code, json.dumps({'error': message}).encode())

    def do_GET(self):
        target = urlsplit(self.path)
        if target.path.startswith('/api/'):
            return self.api(target)
        path = unquote(target.path)
        if '..' in path.split('/') or '\\' in path or '\x00' in path:
            return self.error(404, 'not_found')
        relative = 'index.html' if path == '/' else path.lstrip('/')
        file = (self.server.web_root / relative).resolve()
        if not file.is_relative_to(self.server.web_root) or not file.is_file():
            return self.error(404, 'not_found')
        self.send(200, file.read_bytes(), mimetypes.guess_type(file)[0] or 'application/octet-stream')

    def api(self, target):
        if target.path == '/api/health':
            watchdog = self.server.watchdog_store.snapshot()
            return self.send(200, json.dumps({
                'status': 'ok',
                'mqtt': 'connected' if self.server.mqtt_connected.is_set() else 'disconnected',
                'topic': self.server.topic,
                'watchdog': {
                    'available': watchdog['available'],
                    'received_at': watchdog['received_at'],
                    'age_s': watchdog['age_s'],
                    'stale': watchdog['stale'],
                    'accepted': watchdog['accepted'],
                    'rejected': watchdog['rejected'],
                },
                **self.server.store.stats(),
            }).encode())
        if target.path == '/api/watchdog':
            return self.send(200, json.dumps(
                self.server.watchdog_store.snapshot(), ensure_ascii=False).encode())
        if target.path != '/api/telemetry':
            return self.error(404, 'not_found')
        query = parse_qs(target.query, keep_blank_values=True)
        if set(query) - {'limit', 'run_id'} or any(len(v) != 1 for v in query.values()):
            return self.error(400, 'invalid_parameters')
        limit = None
        if 'limit' in query:
            raw = query['limit'][0]
            if not raw.isdigit() or not 1 <= int(raw) <= self.server.store.limit:
                return self.error(400, 'invalid_limit')
            limit = int(raw)
        run_id = query.get('run_id', [''])[0]
        if len(run_id) > 150:
            return self.error(400, 'invalid_run_id')
        rows = self.server.store.query(run_id or None, limit)
        self.send(200, json.dumps(rows, ensure_ascii=False).encode())

    def not_allowed(self):
        self.error(405, 'method_not_allowed')

    do_POST = do_PUT = do_DELETE = do_PATCH = do_HEAD = do_OPTIONS = do_CONNECT = do_TRACE = not_allowed


def make_server(bind='127.0.0.1', port=8080, web_root=None, store=None, topic='',
                mqtt_connected=None, watchdog_store=None, watchdog_topic=''):
    server = ThreadingHTTPServer((bind, port), Handler)
    server.daemon_threads = True
    server.web_root = Path(web_root or ROOT / 'dist').resolve()
    server.store = store or EventStore()
    server.topic = topic
    server.mqtt_connected = mqtt_connected or threading.Event()
    server.watchdog_store = watchdog_store or WatchdogStore()
    server.watchdog_topic = watchdog_topic
    return server


def start_mqtt(store, watchdog_store, connected, options):
    """Conecta a AWS IoT Core y mantiene la suscripción. Bloquea hasta error."""
    import paho.mqtt.client as mqtt

    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=options.client_id)
    client.tls_set(ca_certs=options.ca, certfile=options.cert, keyfile=options.key,
                   tls_version=ssl.PROTOCOL_TLS_CLIENT)
    client.tls_insecure_set(False)
    client.reconnect_delay_set(min_delay=1, max_delay=30)

    def on_connect(_client, _userdata, _flags, reason_code, _properties):
        if reason_code == 0:
            connected.set()
            print(f'MQTT conectado a {options.endpoint}:{options.port}', flush=True)
            _client.subscribe(options.topic, qos=1)
            print(f'MQTT suscrito a {options.topic}', flush=True)
            if options.watchdog_topic:
                _client.subscribe(options.watchdog_topic, qos=1)
                print(f'MQTT suscrito a {options.watchdog_topic}', flush=True)
        else:
            connected.clear()
            print(f'MQTT rechazado: {reason_code}', file=sys.stderr, flush=True)

    def on_disconnect(_client, _userdata, _flags, reason_code, _properties):
        connected.clear()
        print(f'MQTT desconectado: {reason_code}', file=sys.stderr, flush=True)

    def on_message(_client, _userdata, message):
        if options.watchdog_topic and message.topic == options.watchdog_topic:
            try:
                snapshot = parse_watchdog(message.payload)
            except ValueError as error:
                watchdog_store.reject()
                print(f'Watchdog descartado: {error}', file=sys.stderr, flush=True)
                return
            watchdog_store.update(snapshot)
            print(f'Watchdog {snapshot["status"]} '
                  f'({snapshot["metrics"]["open"]} abiertos)', flush=True)
            return
        try:
            row = parse_event(message.payload)
        except ValueError as error:
            store.reject()
            print(f'Mensaje descartado: {error}', file=sys.stderr, flush=True)
            return
        store.add(row)
        print(f'Recibido {row["run_id"]} seq={row["seq"]} {row["variables"]}', flush=True)

    client.on_connect = on_connect
    client.on_disconnect = on_disconnect
    client.on_message = on_message
    client.connect(options.endpoint, options.port, keepalive=30)
    client.loop_forever(retry_first_connection=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--endpoint', default=os.getenv('MQTT_ENDPOINT'))
    parser.add_argument('--port', type=int, default=int(os.getenv('MQTT_PORT', '8883')))
    parser.add_argument('--topic', default=os.getenv('MQTT_TOPIC', 'ciberseguridad/itot/telemetry'))
    parser.add_argument('--watchdog-topic', default=os.getenv('MQTT_WATCHDOG_TOPIC', 'ciberseguridad/itot/watchdog'))
    parser.add_argument('--watchdog-stale', type=int, default=int(os.getenv('WATCHDOG_STALE_S', '30')))
    parser.add_argument('--client-id', default=os.getenv('MQTT_CLIENT_ID', 'dashboard-itot-lector'))
    parser.add_argument('--ca', default=os.getenv('MQTT_CA', str(ROOT / 'certs' / 'AmazonRootCA1.pem')))
    parser.add_argument('--cert', default=os.getenv('MQTT_CERT', str(ROOT / 'certs' / 'device.pem.crt')))
    parser.add_argument('--key', default=os.getenv('MQTT_KEY', str(ROOT / 'certs' / 'private.pem.key')))
    parser.add_argument('--bind', default=os.getenv('BIND', '127.0.0.1'))
    parser.add_argument('--port-http', type=int, default=int(os.getenv('PORT', '8080')))
    parser.add_argument('--web', default=str(ROOT / 'dist'))
    parser.add_argument('--max-rows', type=int, default=int(os.getenv('MAX_ROWS', '50')))
    args = parser.parse_args(argv)

    web = Path(args.web)
    if not (web / 'index.html').is_file():
        for candidate in ('public', 'dist'):
            alternative = ROOT / candidate
            if (alternative / 'index.html').is_file():
                web = alternative
                break
    if not (web / 'index.html').is_file():
        parser.error('Falta el build de React. Ejecuta npm ci && npm run build.')
    if not args.endpoint:
        parser.error('Falta MQTT_ENDPOINT (host Data-ATS de AWS IoT Core).')
    for label, path in (('MQTT_CA', args.ca), ('MQTT_CERT', args.cert), ('MQTT_KEY', args.key)):
        if not Path(path).is_file():
            parser.error(f'No existe {label}: {path}')

    store = EventStore(args.max_rows)
    watchdog_store = WatchdogStore(args.watchdog_stale)
    connected = threading.Event()
    server = make_server(args.bind, args.port_http, web, store, args.topic, connected,
                         watchdog_store, args.watchdog_topic)
    thread = threading.Thread(target=start_mqtt,
                              args=(store, watchdog_store, connected, args), daemon=True)
    thread.start()

    def stop(_signum, _frame):
        print('Cerrando…', flush=True)
        server.shutdown()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    print(f'Dashboard en http://{args.bind}:{server.server_port}/', flush=True)
    print(f'Esperando MQTT en {args.endpoint}:{args.port} tema {args.topic}', flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
