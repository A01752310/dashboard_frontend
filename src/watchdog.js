// Contrato de presentación del watchdog. Solo transforma la instantánea que
// publica el host; no calcula salud por su cuenta ni inventa lecturas.
export const WATCHDOG_STALE_MS = 30000;
export const WATCHDOG_POLL_MS = 2000;

export const WATCHDOG_NODES = [
  ['historian_ok', 'Historian / PLC'],
  ['mqtt_connected', 'Broker MQTT'],
  ['mqtt_subscribed', 'Suscripción MQTT'],
  ['cloud_ok', 'Nube AWS'],
  ['emitter_ok', 'Emisor del host'],
  ['tcp_8081', 'Puerto 8081'],
];

export const SEVERITY_LABEL = {
  critical: 'Crítico',
  warning: 'Aviso',
  info: 'Info',
};

const stamp = view => view?.snapshot?.generated_at ?? view?.received_at ?? null;

export function watchdogAge(view, now = Date.now()) {
  const value = stamp(view);
  const epoch = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(epoch)) return null;
  return Math.max(0, Math.floor((now - epoch) / 1000));
}

export function isWatchdogStale(view, now = Date.now(), staleMs = WATCHDOG_STALE_MS) {
  if (!view?.available) return true;
  const age = watchdogAge(view, now);
  if (age === null) return view.stale !== false;
  return age * 1000 > staleMs;
}

export function watchdogBadge(view, now = Date.now()) {
  if (!view?.available) return { key: 'offline', tone: 'waiting', label: 'Watchdog sin conexión' };
  if (isWatchdogStale(view, now)) return { key: 'stale', tone: 'waiting', label: 'Watchdog sin latido' };
  const status = view?.snapshot?.status;
  if (status === 'critical') return { key: 'critical', tone: 'error', label: 'Fallo crítico' };
  if (status === 'warning') return { key: 'warning', tone: 'waiting', label: 'Con avisos' };
  return { key: 'ok', tone: 'online', label: 'Cadena sana' };
}

function nodeDetail(key, health) {
  const age = health?.plc_age_s;
  const seconds = typeof age === 'number' && Number.isFinite(age) ? `${Math.round(age)} s` : null;
  switch (key) {
    case 'historian_ok':
      return health?.plc_last_seen ? `Última lectura ${seconds ? `hace ${seconds}` : 'registrada'}` : 'Sin lectura registrada';
    case 'mqtt_connected':
      return health?.mqtt_connected ? 'Conectado' : 'Desconectado';
    case 'mqtt_subscribed':
      return health?.mqtt_subscribed ? 'Suscrito al tema' : 'Sin suscripción';
    case 'cloud_ok':
      return health?.cloud_last_received_at ? `API EC2 · última ${health.cloud_last_received_at}` : 'API EC2 sin respuesta';
    case 'emitter_ok':
      return health?.emitter_ok ? 'Proceso corriendo' : 'Proceso detenido o sin estado';
    case 'tcp_8081':
      return health?.tcp_8081 ? 'Puerto abierto' : 'Puerto cerrado';
    default:
      return '';
  }
}

export function watchdogNodes(view) {
  const health = view?.snapshot?.health ?? {};
  return WATCHDOG_NODES.map(([key, label]) => ({
    key,
    label,
    ok: health[key] === true,
    known: typeof health[key] === 'boolean',
    detail: nodeDetail(key, health),
  }));
}

export function watchdogMetrics(view) {
  const metrics = view?.snapshot?.metrics ?? {};
  return {
    open: Number.isFinite(metrics.open) ? metrics.open : 0,
    critical: Number.isFinite(metrics.critical) ? metrics.critical : 0,
    warning: Number.isFinite(metrics.warning) ? metrics.warning : 0,
  };
}

export function watchdogIncidents(view) {
  const rows = Array.isArray(view?.snapshot?.incidents) ? view.snapshot.incidents : [];
  const rank = { critical: 0, warning: 1, info: 2 };
  return rows
    .filter(row => row && row.status !== 'resolved')
    .sort((a, b) => (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9)
      || String(b.last_seen ?? '').localeCompare(String(a.last_seen ?? '')));
}

export function watchdogHost(view) {
  const host = view?.snapshot?.host;
  return typeof host === 'string' && host.trim() ? host : 'host sin identificar';
}
