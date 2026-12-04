import React, {useState,useEffect} from 'react';
import {TAGS,date,key,label,age,liveReadingIsStale} from './core.js';
import {CONFIG} from './config.js';
import {useTelemetry} from './useTelemetry.js';
import {usePlayback} from './usePlayback.js';
import PneumaticDigitalTwin from './PneumaticDigitalTwin.jsx';
import WatchdogPanel from './WatchdogPanel.jsx';
import {useWatchdog} from './useWatchdog.js';
import {buildTwinView} from './twin/model.js';
import StationSimulation from './twin/StationSimulation.jsx';
const time = v => date(v) === null ? 'Sin lectura' : new Date(date(v)).toISOString().slice(11,19)+'Z';
const fullTime = v => date(v) === null ? 'Sin lectura' : new Date(date(v)).toISOString().replace('T',' ').slice(0,23)+'Z';
const signalClass = v => v === true ? 'active' : v === false ? 'inactive' : 'unknown';
export default function App(){
  const params = new URLSearchParams(location.search);
  const simulation = params.has('sim') ? params.get('sim') === '1' : CONFIG.SIMULATION;
  // La simulación local no monta la pantalla real: así no se activan sus
  // hooks, su polling ni ninguna consulta a la API.
  params.set('sim', simulation ? '0' : '1');
  const modeHref = `?${params}#gemelo`;
  if (simulation) return <StationSimulation dashboardHref={modeHref} />;
  return <RealDashboard simulationHref={modeHref} />;
}
function RealDashboard({ simulationHref }){
  const params = new URLSearchParams(location.search);
  const simulation = false;
  const runId = params.has('run_id') ? params.get('run_id') : CONFIG.RUN_ID;
  const [draftRun,setDraftRun]=useState(runId),[replay,setReplay]=useState(0),[replayMode,setReplayMode]=useState(false),[now,setNow]=useState(Date.now());
  const state=useTelemetry({simulation,runId,replay});
  const playback=usePlayback(state.rows,{enabled:!simulation});
  const watchdog=useWatchdog();
  useEffect(()=>{if(simulation)return;const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[simulation]);
  useEffect(()=>{if(!replayMode)return;const timer=setTimeout(()=>setReplayMode(false),7000);return()=>clearTimeout(timer);},[replayMode,replay]);
  const last=state.rows.at(-1),sources=[...new Set(state.rows.map(r=>r.source))];
  const twinRecord=playback.record??last;
  const twinView=buildTwinView({telemetry:twinRecord??null,status:state.status,simulation,replay:replayMode,now,activeRunId:runId});
  const stale=liveReadingIsStale(last,now,CONFIG.STALE_MS);
  const displayStatus=stale && state.status==='EN_LINEA' ? 'LECTURA_DESACTUALIZADA' : state.status;
  const [statusName,statusStyle]={CARGANDO:['Esperando datos','waiting'],SIMULACION:['Datos simulados','simulation'],EN_LINEA:['En línea','online'],ESPERANDO:['Esperando datos','waiting'],SIN_DATOS_NUEVOS:['Esperando datos','waiting'],LECTURA_DESACTUALIZADA:['Sin lecturas recientes','waiting'],INTERRUMPIDA:['Consulta interrumpida','error']}[displayStatus];
  const cloudTestData = !simulation && state.rows.some(r=>r.data_origin === 'simulated');
  function applyRun(e){e.preventDefault();const query=new URLSearchParams(location.search);query.set('run_id',draftRun.trim());query.set('sim',simulation?'1':'0');location.search=query.toString();}
  return <>
<a className="skip" href="#main">Ir al contenido</a>
<aside className="sidebar">
  <a className="brand" href="#main" aria-label="Alfa, inicio"><svg viewBox="0 0 36 36" aria-hidden="true"><path d="M4 21h9V9h10v18h9"/></svg><span>ALFA<span className="brand-sub">TELEMETRÍA INDUSTRIAL</span></span></a>
  <div className="nav-label">SUPERVISIÓN</div>
  <nav aria-label="Secciones de la pantalla"><a className="nav-active" href="#main"><span aria-hidden="true">▦</span> Vista general</a><a href="#gemelo"><span aria-hidden="true">⬡</span> Gemelo digital</a><a href="#watchdog"><span aria-hidden="true">◉</span> Salud IT/OT</a><a href="#historial"><span aria-hidden="true">≋</span> Historial de señales</a><a href="#registros"><span aria-hidden="true">☷</span> Registros recientes</a><a href="#arquitectura"><span aria-hidden="true">◇</span> Arquitectura de red</a></nav>
  <div className="side-bottom"><span className="read-icon" aria-hidden="true">◈</span><strong>Visor de solo lectura</strong><p>Telemetría de OT hacia IT.<br/>Sin acciones de control.</p><div className="side-rule"></div><span>RETO CIBERSEGURIDAD</span><small>Equipo 4 · Planta Alfa</small></div>
</aside>
<div className="workspace">
<header className="topbar"><div>Planta Alfa <span className="slash">/</span> <strong>Supervisión IT/OT</strong></div><span className="top-tag">PROTOTIPO</span></header>
<main id="main">
  <div className="page-heading"><div><p className="eyebrow">OPERACIÓN · VISUALIZACIÓN</p><h1>Telemetría IT/OT</h1><p className="subtitle">Lecturas lógicas, historial y trazabilidad de señales.</p></div><div className="heading-actions"><span id="query-state" className={`badge ${statusStyle}`}>{statusName}</span><button id="replay" type="button" hidden={!simulation} onClick={() => {setReplayMode(true);setReplay(x=>x+1);}}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6a7 7 0 1 1-1 7M4 2v5h5"/></svg>Reiniciar simulación</button></div></div>
  <div id="sim-banner" className="sim-banner" role="status" hidden={!simulation && !cloudTestData}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 4 10 8-10 8Z"/></svg><div><strong>{cloudTestData ? "Datos de prueba en AWS — recuperados desde la nube; no provienen del PLC." : "Datos simulados — modo simulación; no provienen del PLC."}</strong><span id="sim-progress">{cloudTestData ? "Conexión a la API de AWS con el fixture INTEGRACION-001. Integración física pendiente." : state.step === 2 ? "Secuencia 2 de 2 · Reproducción completa. La señal 1 cambió de false a true." : "Secuencia 1 de 2 · Las tres señales están inactivas. El siguiente registro llega a los 5 s."}</span></div><span className="banner-tag">SIN MONTAJE FÍSICO</span></div>
  <div id="error-banner" className="error-banner" role="alert" hidden={state.status !== "INTERRUMPIDA"}>Consulta interrumpida. Última recepción en Historian: {last ? fullTime(last.received_at ?? last.timestamp) : "Sin lectura"}. {state.error} Se conserva el historial y se reintentará la consulta.</div>
  <section className="context-panel" aria-label="Contexto de la consulta"><form id="run-form" onSubmit={applyRun}><label htmlFor="run-id">Corrida</label><div className="run-field"><input id="run-id" name="run_id" value={draftRun} onChange={e=>setDraftRun(e.target.value)} maxLength={150} autoComplete="off"/><button type="submit">Aplicar</button></div></form><div><span className="meta-label">Origen</span><strong id="source">{sources.join(" · ") || "Sin lectura"}</strong></div><div><span className="meta-label">Última consulta (UTC)</span><strong id="last-query">{state.lastQuery ? time(new Date(state.lastQuery).toISOString()) : "Sin lectura"}</strong></div><div><span className="meta-label">Hora del PLC (UTC)</span><strong id="last-record">{last ? time(last.timestamp) : "Sin lectura"}</strong></div><div className="age-meta"><span className="meta-label">Edad en Historian</span><strong id="age">{simulation ? "No aplica (datos simulados)" : age(last,now)}</strong></div><p id="filter-note">Filtro de corrida: {state.filterLocal ? "local" : runId ? "API" : "todas"} · Hasta 50 registros{state.limitLocal && " · Límite: local"}{state.status === "SIN_DATOS_NUEVOS" && " · Sin datos nuevos"}</p></section>
  <section aria-labelledby="signals-title"><div className="section-heading"><h2 id="signals-title">Estado de las señales</h2><span>Valores booleanos · Solo lectura</span></div><div id="signals" className="signal-grid" aria-live="polite">{TAGS.map((tag,i)=><SignalCard key={tag} tag={tag} index={i} record={last}/>)}</div></section>
  <section id="gemelo" className="twin-section" aria-labelledby="twin-title"><PneumaticDigitalTwin simulationHref={simulationHref} view={twinView} motionMs={playback.motionMs} playback={{enabled:!simulation,evPerSec:playback.intervalMs?1000/playback.intervalMs:null,lagMs:playback.lagMs,rate:playback.rate}}/></section>
  <section id="watchdog" className="watchdog-section" aria-labelledby="watchdog-title"><WatchdogPanel watchdog={watchdog} now={now}/></section>
  <section id="historial" className="panel history-panel" aria-labelledby="history-title"><div className="panel-heading"><div><h2 id="history-title">Historial de señales</h2><p>Secuencia de muestras · de la más antigua a la más reciente</p></div><span className="sample-count" id="history-count">{state.rows.length} / 50 registros</span></div><div className="history-legend"><span><i className="legend-active"></i>Señal activa</span><span><i></i>Señal inactiva</span><span><i className="legend-missing"></i>Sin lectura / hueco de secuencia</span></div><div id="lanes">{TAGS.map((tag,i)=><Lane key={tag} tag={tag} index={i} rows={state.rows}/>)}</div><div className="timeline-footer"><span id="first-time">{time(state.rows[0]?.timestamp)}</span><span>Muestras discretas · Sin interpolación</span><span id="last-time">{time(last?.timestamp)}</span></div></section>
  <section id="registros" className="panel" aria-labelledby="records-title"><div className="panel-heading"><div><h2 id="records-title">Registros recientes</h2><p>Últimas lecturas únicas de la corrida seleccionada</p></div><span id="row-count" className="sample-count">{state.rows.length} registro{state.rows.length !== 1 && "s"}</span></div><div className="table-scroll" tabIndex="0" role="region" aria-label="Tabla de registros recientes"><table><thead><tr><th scope="col">Hora PLC (UTC)</th><th scope="col">Seq</th><th scope="col">Señal 1</th><th scope="col">Señal 2</th><th scope="col">Señal 3</th><th scope="col">Recibido Historian (UTC)</th></tr></thead><tbody id="rows">{!state.rows.length ? <tr><td colSpan="6" className="empty">Sin registros para la corrida</td></tr> : [...state.rows].reverse().map(r=><RecordRow key={key(r)} record={r} showContext={state.filterLocal || !runId || sources.length>1}/>)}</tbody></table></div></section>
  <section id="arquitectura" className="panel network-panel" aria-labelledby="network-title"><div className="panel-heading"><div><h2 id="network-title">Recorrido de la telemetría</h2><p>Referencia de arquitectura · La simulación no verifica conectividad</p></div><span className="sample-count">OT / IDMZ / IT</span></div><div className="network-grid"><div><span className="zone">OT · VLAN 30</span><strong>Origen de telemetría</strong><code>192.168.30.1</code><small>Interfaz OT reportada</small></div><div><span className="zone">IDMZ · VLAN 10</span><strong>Intercambio segmentado</strong><code>192.168.10.1</code><small>Broker documentado: 192.168.10.10</small></div><div><span className="zone">IT · VLAN 20</span><strong>Consulta y visualización</strong><code>192.168.20.1</code><small>Historian: 192.168.20.20</small></div></div><details><summary>Ver direccionamiento y pendientes de montaje</summary><div className="network-details"><p>Las interfaces VLAN son referencias de red, no fuentes HTTP. El dashboard consultará únicamente la API del Historian desde IT mediante un proxy local.</p><dl><div><dt>Colector OT reportado</dt><dd><code>192.168.100.20</code> · El handoff lo excluye de la ruta actual; confirmar su uso.</dd></div><div><dt>Firewall reportado</dt><dd><code>192.168.20.254</code> · Conciliar con las interfaces Firepower del handoff (.10.1 / .20.1).</dd></div><div><dt>Destino de visualización</dt><dd>Red IT · VLAN 20. <code>192.168.20.1</code> es la interfaz de red; el cliente documentado es .20.10.</dd></div></dl><p>La sesión de consulta parte de IT hacia el Historian. No se envían datos ni comandos desde el navegador a OT, al colector o al firewall. AC-11: pendiente de montaje.</p></div></details></section>
  <footer><p><span aria-hidden="true">ⓘ</span> El significado físico de las señales está pendiente de confirmación.</p><span>Planta Alfa · Equipo 4</span></footer>
</main></div>
</>;
}
function SignalCard({tag,index,record}){
  const value=record?.variables[tag]??null;
  return <article className={`signal-card ${signalClass(value)}`}><div className="signal-top"><h3>Señal {index+1}</h3><span className="logic">{value===null?'—':String(value)}</span></div><code>{tag}</code><div className="signal-state"><span className="signal-dot" aria-hidden="true"/><span>{label(value)}</span></div><div className="signal-bottom"><span>Última: {value===null?'Sin lectura':time(record.timestamp)}</span><strong>{record?`Seq ${record.seq}`:'Sin lectura'}</strong></div></article>;
}
function Lane({tag,index,rows}){
  const entries=[];
  rows.forEach((r,i)=>{const prior=rows[i-1];if(prior&&prior.run_id===r.run_id&&prior.source===r.source&&r.seq>prior.seq+1)entries.push({gap:true,from:prior.seq+1,to:r.seq-1});entries.push({record:r});});
  const visible=entries.slice(-50),transitions=[];let priorValue=null;
  visible.forEach(e=>{const v=e.record?.variables[tag];if(typeof v==='boolean'){if(v!==priorValue)transitions.push(String(v));priorValue=v;}});
  const groups=new Set(rows.map(r=>JSON.stringify([r.run_id,r.source])));
  const caption=!rows.length?'Sin lectura':groups.size>1?'Varias fuentes':transitions.length>1?transitions.join(' → '):transitions.length?'Sin cambios':'Sin lectura';
  const description=visible.map(e=>e.gap?'Hueco de secuencia':`seq ${e.record.seq}, ${label(e.record.variables[tag])}`).join('; ')||'Sin lectura';
  return <div className="lane"><div className="lane-name">Señal {index+1}<small>{tag}</small></div><div className="samples" role="img" aria-label={`${tag}: ${description}`}>{visible.map((e,i)=>{const v=e.record?.variables[tag];return <span key={i} style={{gridColumn:51-visible.length+i}} className={`sample ${e.gap?'gap':v===true?'on':v===false?'off':'unknown'}`} title={e.gap?`Hueco de secuencia: ${e.from}–${e.to}`:`${e.record.run_id} · ${e.record.source} · Seq ${e.record.seq} · ${time(e.record.timestamp)} · ${label(v)}`}/>;})}</div><span className="lane-caption">{caption}</span></div>;
}
function RecordRow({record:r,showContext}){
 return <tr><td>{fullTime(r.timestamp)}{showContext&&<span className="record-context">{r.run_id} · {r.source}</span>}</td><td>{r.seq}</td>{TAGS.map(tag=><td key={tag}><span className={`cell-${signalClass(r.variables[tag])}`}>{label(r.variables[tag])}</span></td>)}<td><code>{fullTime(r.received_at)}</code></td></tr>;
}
