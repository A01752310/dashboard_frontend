Correspondencia con Contract / Repository / Publisher

Este archivo asigna responsabilidad a partir del comportamiento local; no
prescribe una plataforma o producto AWS.

Contract
- Aplicar contracts/cloud-telemetry-1.1.schema.json y además las reglas
  semánticas de spec/CLOUD-TELEMETRY-V1.1.md.
- Recalcular payload_sha256 conforme a spec/INTEGRITY.md.
- ACK no tiene schema formal: spec/APPLICATION-ACK.md describe el shape
  observado y sus límites.

Repository
- Clave idempotente observada: event_id.
- Si event_id no existe: persistir el evento completo y digest antes de
  responder accepted.
- Si existe y el digest es idéntico: no duplicar el evento; responder
  duplicate.
- Si existe y el digest difiere: no sobrescribir; registrar/conflicto y
  responder conflict, no éxito.
- La implementación de laboratorio confirma la transacción antes de devolver
  el resultado; la persistencia AWS, transacción, índices, retención, capacidad,
  auditoría y recuperación no están elegidos aquí.

Publisher
- El publisher local de telemetría usa MQTT QoS 1, retain=false y espera
  PUBACK; el ACK de aplicación es un flujo aparte.
- Backend local ACK publica event_id, payload_sha256, status, persisted_at;
  invalid agrega error. El consumidor local no trata persisted_at como prueba
  suficiente ni procesa status desconocido.
- Topics, identidad, TLS/policy y configuración AWS exactos siguen pendientes.

No asumir exactamente-una-vez. La compatibilidad demostrada es at-least-once
con efectos idempotentes. La traducción a una implementación AWS requiere
resolver las limitaciones listadas en DOCUMENTATION-DISCREPANCIES.md.
