Outbox, reintentos y retención

Estados persistidos por exporter/store.py
- pending: evento y checkpoint se confirmaron en la misma transacción; espera
  publicación o reintento.
- publishing: se inició PUBLISH; estado recuperable.
- broker_acked: se observó PUBACK QoS 1; no demuestra commit de aplicación y
  sigue seleccionable para reentrega.
- delivered: ACK de aplicación accepted/duplicate con event_id y digest
  coincidentes; terminal en el flujo normal.
- failed: intento de transporte alcanzó max_attempts. No se selecciona para
  entrega automática; requeue_failed() es acción explícita y resetea attempts.
- conflict: conflicto de identidad/digest o ACK conflict/invalid. No se entrega
  automáticamente; el Store no implementa una operación de requeue/clear para
  conflict.

Secuencia y recuperación
1. persist_page() valida el envelope y, en una transacción SQLite, inserta la
   outbox y avanza checkpoint. Si hay conflicto, falta de capacidad o fallo de
   escritura, revierte ambos.
2. Se marca publishing y se publica QoS 1. Al observar PUBACK se marca
   broker_acked; no se elimina la fila.
3. ACK de aplicación accepted/duplicate coincidente marca delivered. Si el ACK
   falta o se pierde, pending/publishing/broker_acked vuelven a seleccionarse
   y el mismo JSON persistido se publica otra vez (at-least-once).
4. Al reiniciar, recover_inflight() cambia publishing a pending. broker_acked
   permanece y se reenvía si no llegó ACK de aplicación.
5. Un error de transporte incrementa attempts; al llegar a max_attempts el
   estado se hace failed. El reintento fallido puede reencolarse solo mediante
   la acción explícita requeue_failed(). El ACK invalid/conflict no consume el
   contador de intentos: marca conflict.

Límites y retención
- max_pending_events (default 1000) cuenta todo estado distinto de delivered,
  incluidos failed y conflict. Estos estados pueden ocupar capacidad y detener
  nueva extracción hasta resolución.
- delivery_batch default 50; max_attempts default 5; ack_timeout default 3 s.
  El timeout de ACK no marca evento entregado ni borra la fila.
- `retry_backoff` está en SecureExporterConfig/CLI, pero
  cloud04/exporter_service.py no lo usa para el reintento de entrega. El
  servicio aplica backoff de reconexión de 1 a 10 s en excepciones de
  transporte/servicio y poll_seconds entre ciclos.
- No hay TTL, purga ni retención automática para filas outbox delivered,
  failed o conflict. delivered no consume la capacidad lógica, pero sigue
  ocupando SQLite. No se implementa retención de datos AWS en este contrato.
- SQLite de la copia es persistencia local de desarrollo, no el Repository AWS.
  La transacción local no ofrece atomicidad con MQTT ni con un backend cloud.

Garantía: entrega al menos una vez con efectos idempotentes; no exactly-once.
La retención, cuotas, DLQ/cuarentena y política de conflictos del backend AWS
son decisiones pendientes.
