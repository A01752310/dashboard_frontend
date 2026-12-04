import React from 'react';
import {
  isWatchdogStale,
  SEVERITY_LABEL,
  watchdogAge,
  watchdogBadge,
  watchdogHost,
  watchdogIncidents,
  watchdogMetrics,
  watchdogNodes,
} from './watchdog.js';

const utc = value => {
  const epoch = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(epoch)
    ? new Date(epoch).toISOString().replace('T', ' ').slice(0, 19) + 'Z'
    : 'Sin lectura';
};

export default function WatchdogPanel({watchdog, now = Date.now()}){
  const badge = watchdogBadge(watchdog, now);
  const localWithoutSnapshot = typeof window !== 'undefined'
    && ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname)
    && !watchdog?.available && watchdog?.error !== 'no_endpoint';
  const age = watchdogAge(watchdog, now);
  const nodes = watchdogNodes(watchdog);
  const metrics = watchdogMetrics(watchdog);
  const incidents = watchdogIncidents(watchdog);
  const stale = isWatchdogStale(watchdog, now);
  const snapshot = watchdog?.snapshot;
  return <div className="panel watchdog-panel" data-testid="watchdog-panel">
    <div className="panel-heading">
      <div>
        <h2 id="watchdog-title">Salud de la cadena IT/OT</h2>
        <p>PLC → broker → Historian → emisor → AWS. Observado por el watchdog del host, en solo lectura.</p>
      </div>
      <div className="watchdog-head">
        <span className={`badge ${badge.tone}`} data-testid="watchdog-badge">{localWithoutSnapshot ? 'Sin errores reportados' : badge.label}</span>
        {snapshot && <span className="watchdog-age">{age === null ? 'Sin marca de tiempo' : `Latido hace ${age} s`}</span>}
      </div>
    </div>
    {!watchdog?.available ? (
      <div className="watchdog-empty" data-testid="watchdog-empty">
        <strong>{watchdog?.error === 'no_endpoint' ? 'El watchdog no está publicado en esta instancia' : localWithoutSnapshot ? 'Sin errores reportados por el watchdog' : 'Sin conexión con el watchdog'}</strong>
        <p>{watchdog?.error === 'no_endpoint'
          ? 'El puente de la EC2 aún no expone /api/watchdog. Cuando el host publique su estado, aparecerá aquí.'
          : 'No se recibió la instantánea del host. Se reintenta cada 2 s; no se muestran valores supuestos.'}</p>
      </div>
    ) : <>
      {stale && <div className="watchdog-stale" role="status">Último estado hace {age === null ? 'tiempo desconocido' : `${age} s`}; el watchdog dejó de publicar. Los valores pueden estar desactualizados.</div>}
      <div className="watchdog-grid">
        {nodes.map(node => <article key={node.key} className={`watchdog-node ${node.ok ? 'wd-ok' : node.known ? 'wd-bad' : 'wd-unknown'}`}>
          <div className="watchdog-node-top">
            <span className="watchdog-dot" aria-hidden="true"/>
            <strong>{node.label}</strong>
            <span className="watchdog-state">{node.known ? (node.ok ? 'OK' : 'Fallo') : 'Sin dato'}</span>
          </div>
          <p>{node.detail}</p>
        </article>)}
      </div>
      <div className="watchdog-metrics">
        <div><span>Incidentes abiertos</span><strong>{metrics.open}</strong></div>
        <div className={metrics.critical ? 'wd-metric-bad' : ''}><span>Críticos</span><strong>{metrics.critical}</strong></div>
        <div className={metrics.warning ? 'wd-metric-warn' : ''}><span>Avisos</span><strong>{metrics.warning}</strong></div>
        <div><span>Secuencia PLC</span><strong>{snapshot?.health?.last_seq ?? '—'}</strong></div>
        <div><span>Host</span><strong>{watchdogHost(watchdog)}</strong></div>
        <div><span>Generado (UTC)</span><strong>{utc(snapshot?.generated_at)}</strong></div>
      </div>
      <div className="watchdog-incidents">
        <div className="watchdog-incidents-head"><strong>Incidentes abiertos</strong><span>{incidents.length} de {metrics.open}</span></div>
        {incidents.length === 0
          ? <p className="watchdog-clear">Sin incidentes abiertos. La cadena reporta estado sano.</p>
          : <div className="table-scroll" tabIndex="0" role="region" aria-label="Incidentes abiertos del watchdog">
            <table>
              <thead><tr><th scope="col">Severidad</th><th scope="col">Etapa</th><th scope="col">Equipo</th><th scope="col">Señal</th><th scope="col">Regla</th><th scope="col">Veces</th><th scope="col">Último aviso (UTC)</th></tr></thead>
              <tbody>{incidents.map(row => <tr key={row.incident_id ?? `${row.rule_id}-${row.stage}-${row.device_id}-${row.signal}`}>
                <td><span className={`severity severity-${row.severity}`}>{SEVERITY_LABEL[row.severity] ?? row.severity}</span></td>
                <td>{row.stage ?? '—'}</td>
                <td>{row.device_id ?? '—'}</td>
                <td>{row.signal ?? '—'}</td>
                <td><code>{row.rule_id}</code></td>
                <td>{row.count ?? 0}</td>
                <td>{utc(row.last_seen)}</td>
              </tr>)}</tbody>
            </table>
          </div>}
      </div>
      <p className="watchdog-foot">Solo lectura. El watchdog no publica comandos al PLC, no cambia el broker y no escribe en el Historian.</p>
    </>}
  </div>;
}
