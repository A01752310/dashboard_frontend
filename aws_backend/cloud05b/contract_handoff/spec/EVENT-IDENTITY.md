Identidad de evento y restore

Identificadores en el envelope Cloud Telemetry v1.1
- stream_id: UUID canónico minúsculo persistido por el Historian para el
  stream; en un mismo historial identifica el origen durable.
- restore_generation: entero >= 1, identifica la generación del timeline. No
  aumenta automáticamente al abrir una base respaldada; advance_generation()
  o el procedimiento explícito de restore lo incrementa.
- cursor: entero >= 1, cursor monotónico del registro del Historian dentro del
  timeline consultado.
- event_id: `hist:<stream_id>:<restore_generation>:<cursor>`; identidad de
  entrega usada por la outbox y la ingesta.
- source_event_id: `hist:<stream_id>:<cursor>`; ID del evento Historian
  subyacente, sin generación.

Ejemplo sintético
stream_id = 11111111-1111-4111-8111-111111111111
generation = 2; cursor = 42
source_event_id = hist:11111111-1111-4111-8111-111111111111:42
event_id = hist:11111111-1111-4111-8111-111111111111:2:42

Estabilidad
El evento se transforma y persiste en outbox con su exported_at, payload JSON
compacto y payload_sha256. Los reintentos/publicaciones recuperan el payload
persistido; no regeneran exported_at, event_id ni digest. La comparación de
reextracción ignora exported_at y payload_sha256 solo para reconocer el mismo
contenido semántico, pero conserva la versión originalmente guardada. El
backend debe idempotentizar por event_id y comparar payload_sha256: mismo ID y
mismo digest es duplicado; mismo ID y digest distinto es conflicto, nunca
sobrescritura silenciosa.

Restore
- Después de restaurar una base, el operador debe avanzar explícitamente la
  generación antes de exportar el nuevo timeline. Abrir/restaurar por sí solo
  no la avanza.
- El event_id de un cursor repetido cambia al cambiar restore_generation;
  source_event_id puede repetirse porque omite la generación.
- source_event_sha256 sigue representando el evento histórico original y puede
  mantenerse igual mientras event_id/payload_sha256 cambian.
- Un exportador con generación anterior recibe timeline_mismatch y detiene la
  extracción para reconciliation_required. El re-baseline exige acción
  explícita con stream, generación, cursor y confirmación; no se salta solo.
- La outbox antigua no se reescribe automáticamente. Eventos de generaciones
  previas permanecen bajo sus identidades y requieren reconciliación operativa.

No deduplicar solo por source_event_id, cursor, run_id o seq. La clave de
entrega implementada es event_id, con verificación adicional del digest.
