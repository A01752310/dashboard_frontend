"""API HTTP de solo lectura y UI mínima del watchdog."""
from __future__ import annotations

import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, urlparse

from store import IncidentStore


INDEX_HTML = r"""<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>IT/OT Watchdog</title>
<style>
:root{color-scheme:dark;--bg:#0b1220;--panel:#111c2e;--line:#22314a;--text:#e6edf7;--muted:#8fa3bf;--ok:#34d399;--warn:#fbbf24;--bad:#f87171;--accent:#38bdf8}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
header{padding:18px 22px;border-bottom:1px solid var(--line);display:flex;gap:16px;align-items:baseline;flex-wrap:wrap}
h1{font-size:17px;margin:0;letter-spacing:.02em}
.sub{color:var(--muted);font-size:12px}
main{padding:18px 22px;max-width:1400px;margin:0 auto}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:16px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 12px}
.card .k{color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.08em}
.card .v{font-size:16px;margin-top:4px}
.ok{color:var(--ok)}.warn{color:var(--warn)}.bad{color:var(--bad)}
.bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:12px 0}
select,input,button{background:#0e1727;color:var(--text);border:1px solid var(--line);border-radius:8px;padding:7px 9px;font:inherit}
button{cursor:pointer}
button:hover{border-color:var(--accent)}
table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--line);border-radius:10px;overflow:hidden}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.06em}
tr.row{cursor:pointer}tr.row:hover{background:#15233a}
.sev-critical{color:var(--bad);font-weight:700}.sev-warning{color:var(--warn)}
.pill{display:inline-block;padding:1px 7px;border-radius:999px;border:1px solid var(--line);font-size:11px}
.detail{margin-top:16px;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px;display:none}
.detail h2{font-size:14px;margin:0 0 8px}
pre{white-space:pre-wrap;word-break:break-word;background:#0a111d;border:1px solid var(--line);border-radius:8px;padding:10px;overflow:auto;max-height:320px}
.muted{color:var(--muted)}
.empty{padding:22px;text-align:center;color:var(--muted)}
</style>
</head>
<body>
<header>
  <h1>IT/OT Watchdog</h1>
  <span class="sub">Solo lectura · incidentes en tiempo real · historial append-only</span>
  <span id="stamp" class="sub"></span>
</header>
<main>
  <section class="cards" id="cards"></section>
  <div class="bar">
    <label>Estado
      <select id="f-status">
        <option value="open">Abiertos</option>
        <option value="all">Todos</option>
        <option value="resolved">Resueltos</option>
      </select>
    </label>
    <label>Etapa <input id="f-stage" placeholder="plc, broker, cloud..." size="14"></label>
    <label>Señal <input id="f-signal" placeholder="piston1_act" size="16"></label>
    <button id="apply">Aplicar</button>
    <button id="csv">Exportar CSV</button>
    <span id="count" class="muted"></span>
  </div>
  <table>
    <thead><tr><th>Sev.</th><th>Regla</th><th>Etapa</th><th>Equipo</th><th>Señal</th><th>Primera vez</th><th>Última vez</th><th>N</th><th>Estado</th></tr></thead>
    <tbody id="tbody"></tbody>
  </table>
  <div id="empty" class="empty" style="display:none">Sin incidentes para el filtro actual.</div>
  <section class="detail" id="detail">
    <h2 id="d-title"></h2>
    <div id="d-meta" class="sub"></div>
    <pre id="d-evidence"></pre>
    <h2 style="margin-top:12px">Eventos</h2>
    <table><thead><tr><th>#</th><th>Tipo</th><th>Ocurrió</th><th>Última vez</th><th>N</th><th>Evidencia</th></tr></thead><tbody id="d-events"></tbody></table>
  </section>
</main>
<script>
const $ = (id) => document.getElementById(id);
let selected = null;
function el(tag, text, cls){const n=document.createElement(tag); if(text!==undefined&&text!==null)n.textContent=text; if(cls)n.className=cls; return n;}
function sev(s){return s==='critical'?'sev-critical':s==='warning'?'sev-warning':'';}
function card(k,v,cls){const d=el('div',null,'card'); d.append(el('div',k,'k'), el('div',v,'v '+(cls||''))); return d;}
async function getJSON(url){const r=await fetch(url,{cache:'no-store'}); if(!r.ok) throw new Error('HTTP '+r.status); return r.json();}
async function refresh(){
  try{
    const h=await getJSON('/health');
    $('stamp').textContent='actualizado '+new Date().toLocaleTimeString();
    const cards=$('cards'); cards.replaceChildren(
      card('Historian', h.historian_ok?'OK':'SIN RESPUESTA', h.historian_ok?'ok':'bad'),
      card('MQTT', h.mqtt_connected?'CONECTADO':'CAÍDO', h.mqtt_connected?'ok':'bad'),
      card('PLC', h.plc_last_seen?('últ. '+h.plc_last_seen):'SIN DATOS', h.plc_last_seen?'ok':'warn'),
      card('Emisor', h.emitter_ok?'OK':'ERROR', h.emitter_ok?'ok':'warn'),
      card('Nube', h.cloud_ok?'OK':'SIN RESPUESTA', h.cloud_ok?'ok':'warn'),
      card('Abiertos', String(h.open_incidents??0), (h.open_incidents??0)>0?'warn':'ok')
    );
  }catch(e){ $('stamp').textContent='API local sin respuesta: '+e.message; }
  const q=new URLSearchParams({status:$('f-status').value, limit:'200'});
  if($('f-stage').value.trim()) q.set('stage',$('f-stage').value.trim());
  if($('f-signal').value.trim()) q.set('signal',$('f-signal').value.trim());
  try{
    const rows=await getJSON('/incidents?'+q.toString());
    const tb=$('tbody'); tb.replaceChildren();
    for(const r of rows){
      const tr=el('tr',null,'row');
      tr.append(el('td',r.severity==='critical'?'CRIT':'WARN',sev(r.severity)),
        el('td',r.rule_id), el('td',r.stage), el('td',r.device_id), el('td',r.signal||'—'),
        el('td',r.first_seen), el('td',r.last_seen), el('td',String(r.count)),
        el('td',r.status));
      tr.onclick=()=>selectIncident(r.incident_id);
      tb.append(tr);
    }
    $('empty').style.display=rows.length?'none':'block';
    $('count').textContent=rows.length+' incidente(s)';
  }catch(e){ $('count').textContent='error: '+e.message; }
}
async function selectIncident(id){
  selected=id;
  try{
    const d=await getJSON('/incidents/'+encodeURIComponent(id));
    $('detail').style.display='block';
    $('d-title').textContent=d.rule_id+' · '+d.status;
    $('d-meta').textContent=`etapa ${d.stage} · equipo ${d.device_id}`+(d.signal?` · señal ${d.signal}`:'')+` · desde ${d.first_seen}`;
    $('d-evidence').textContent=JSON.stringify(d.evidence,null,2);
    const tb=$('d-events'); tb.replaceChildren();
    for(const e of (d.events||[])){
      const tr=el('tr');
      tr.append(el('td',String(e.seq)),el('td',e.type),el('td',e.occurred_at),el('td',e.last_seen),el('td',String(e.count)),el('td',JSON.stringify(e.evidence)));
      tb.append(tr);
    }
  }catch(e){ alert('No se pudo cargar el incidente: '+e.message); }
}
$('apply').onclick=refresh;
$('f-status').onchange=refresh;
$('csv').onclick=()=>{const q=new URLSearchParams({status:$('f-status').value}); window.open('/export.csv?'+q.toString(),'_blank');};
refresh();
setInterval(refresh, 2000);
</script>
</body>
</html>
"""


class ApiServer(ThreadingHTTPServer):
    allow_reuse_address = True

    def __init__(self, address: tuple[str, int], store: IncidentStore,
                 collector: Any):
        self.store = store
        self.collector = collector
        self.started_wall = time.time()
        super().__init__(address, Handler)


class Handler(BaseHTTPRequestHandler):
    server: ApiServer

    def log_message(self, fmt: str, *args: Any) -> None:
        return

    def _cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _json(self, status: int, payload: Any) -> None:
        data = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        self.wfile.write(data)

    def _text(self, status: int, payload: str, content_type: str,
              filename: str | None = None) -> None:
        data = payload.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self._cors()
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query, keep_blank_values=True)
        if path == "/":
            self._text(200, INDEX_HTML, "text/html; charset=utf-8")
            return
        if path == "/health":
            self._json(200, self._health())
            return
        if path == "/metrics":
            self._json(200, self._metrics())
            return
        if path == "/incidents":
            self._list_incidents(query)
            return
        if path.startswith("/incidents/"):
            parts = [p for p in path.split("/") if p]
            if len(parts) == 2:
                self._incident(parts[1])
                return
            if len(parts) == 3 and parts[2] == "events":
                self._events(parts[1], query)
                return
        if path == "/export.csv":
            status = (query.get("status", ["all"])[0] or "all")
            if status not in ("open", "resolved", "all"):
                self._json(400, {"error": "status inválido"})
                return
            csv_text = self.server.store.export_csv(status=status)
            self._text(200, csv_text, "text/csv; charset=utf-8",
                       filename="incidentes.csv")
            return
        self._json(404, {"error": "ruta inexistente"})

    def _health(self) -> dict[str, Any]:
        summary = self.server.collector.summary()
        metrics = self.server.store.metrics()
        summary["open_incidents"] = metrics["by_status"].get("open", 0)
        open_severity = metrics.get("open_by_severity", {})
        summary["status"] = ("critical" if open_severity.get("critical")
                             else "warning" if open_severity.get("warning")
                             else "ok")
        summary["uptime_s"] = round(time.time() - self.server.started_wall, 1)
        summary["version"] = "1.0"
        return summary

    def _metrics(self) -> dict[str, Any]:
        return self.server.store.metrics()

    def _list_incidents(self, query: dict[str, list[str]]) -> None:
        status = (query.get("status", ["all"])[0] or "all")
        if status not in ("open", "resolved", "all"):
            self._json(400, {"error": "status inválido"})
            return
        try:
            limit = int(query.get("limit", ["100"])[0])
            offset = int(query.get("offset", ["0"])[0])
        except ValueError:
            self._json(400, {"error": "limit/offset inválidos"})
            return
        rows = self.server.store.list_incidents(
            status=status,
            stage=query.get("stage", [None])[0],
            device_id=query.get("device", [None])[0],
            signal=query.get("signal", [None])[0],
            rule_id=query.get("rule", [None])[0],
            since=query.get("since", [None])[0],
            until=query.get("until", [None])[0],
            limit=limit, offset=offset,
        )
        self._json(200, rows)

    def _incident(self, incident_id: str) -> None:
        incident = self.server.store.get_incident(incident_id)
        if incident is None:
            self._json(404, {"error": "incidente inexistente"})
            return
        incident["events"] = self.server.store.list_events(incident_id)
        self._json(200, incident)

    def _events(self, incident_id: str, query: dict[str, list[str]]) -> None:
        if self.server.store.get_incident(incident_id) is None:
            self._json(404, {"error": "incidente inexistente"})
            return
        try:
            limit = int(query.get("limit", ["200"])[0])
        except ValueError:
            self._json(400, {"error": "limit inválido"})
            return
        self._json(200, self.server.store.list_events(incident_id, limit=limit))


def serve(address: tuple[str, int], store: IncidentStore,
          collector: Any) -> ApiServer:
    server = ApiServer(address, store, collector)
    return server
