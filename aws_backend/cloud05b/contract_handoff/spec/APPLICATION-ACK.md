ACK de aplicación — comportamiento implementado, no schema formal

No existe un JSON Schema ni una versión de contrato independiente para ACK.
La forma siguiente se extrae de cloud04/ingest.py y
cloud04/exporter_service.py. No asumir que campos adicionales son validados.

Campos emitidos por la ingesta
- event_id (string): ID del envelope solicitado. Es obligatorio para la
  respuesta normal; en el camino invalid se emite solo si el JSON puede
  parsearse y event_id es string.
- payload_sha256 (normalmente string): digest del envelope solicitado. Para
  accepted/duplicate/conflict es el digest validado. En invalid se copia el
  valor crudo del JSON; puede faltar, ser null o tener otro tipo.
- status (string): accepted | duplicate | conflict | invalid.
- persisted_at (string): hora UTC generada al construir la respuesta, en
  formato ISO-8601 con microsegundos y sufijo Z.
- error (string, solo invalid): código/mensaje de ExportContractError.

No se emiten schema_version ni stream_id en el JSON ACK. El stream se usa para
formar el topic. La ingesta serializa la respuesta como JSON UTF-8 y publica
QoS 1, retain=false en el broker local.

Estados y persistencia
- accepted: event_id nuevo; recibidos_events y su registro ingest_audit se
  insertan en una transacción SQLite y hacen COMMIT antes de formar ACK.
- duplicate: ya existe event_id con el mismo payload_sha256; no crea una
  segunda fila de evento; registra el resultado duplicate en ingest_audit.
- conflict: ya existe event_id con digest distinto; no sobrescribe el evento
  original; registra conflicto en ingest_audit y retorna el digest de la
  solicitud conflictiva.
- invalid: el envelope no pasa strict JSON/validate_cloud_event; no se llama a
  IngestStore.accept y no se persiste el evento. Si puede extraerse event_id y
  stream_id string, se intenta publicar ACK con status invalid, error y
  persisted_at; cualquier fallo al emitirlo se suprime.

`persisted_at` no es una prueba uniforme de persistencia del evento: se genera
al construir también ACK conflict/invalid, aunque el evento solicitado no se
haya insertado. En duplicate ya había una fila previa; en conflict solo se
confirma el registro de auditoría. Trátese como marca temporal de respuesta,
no como timestamp de commit del evento. Esto difiere de la descripción
histórica genérica “ACK solo después de persistir”.

Cómo procesa el exportador
- Ignora topics que no comienzan por `cloud/ack/`.
- Ignora JSON malformado/no-objeto, event_id/status no string, IDs no presentes
en la outbox y ACKs para eventos ya delivered.
- Compara payload_sha256 byte a byte con el digest guardado en la outbox.
  Diferente: marca el evento conocido como conflict, no delivered.
- accepted y duplicate con digest coincidente: marca delivered.
- conflict e invalid con digest coincidente: marca conflict (invalid conserva
  el texto error en detalle; persisted_at no se valida ni se usa).
- Un status desconocido se ignora silenciosamente.

Por tanto, un ACK con status invalid no confirma recepción durable. No se
confirma el evento con PUBACK: PUBACK solo mueve a broker_acked. No hay una
política formal implementada para volver a publicar ACK conflict/invalid ni
para reparar automáticamente una fila conflict.

Fixtures ACK son ejemplos sintéticos de las respuestas actuales, no una
especificación JSON Schema ni una decisión sobre formato AWS.
