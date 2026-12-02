Transporte MQTT actual y parámetros

Perfil del laboratorio implementado
- MQTT 3.1.1, clean session, QoS 1 para PUBLISH y retain=false.
- El transport Paho espera CONNACK/SUBACK/PUBACK; `wait_for_publish` confirma
  PUBACK solamente. El ACK de aplicación llega aparte y se drena en poll().
- Payload: bytes UTF-8 de un objeto JSON Cloud Telemetry v1.1, serializado
  compacto con claves ordenadas; no se publica una envoltura adicional.
- Telemetría: el exportador publica en
  `cloud/telemetry/` + stream_id, por ejemplo
  `cloud/telemetry/11111111-1111-4111-8111-111111111111`.
- ACK: la ingesta publica en `cloud/ack/` + stream_id. El exportador se
  suscribe a `cloud/ack/+`.
- Estos son topics de laboratorio del código actual, no topics AWS definitivos.
  No se copia al paquete ningún candidato de topic AWS.

Configuración observada
- SecureExporterConfig: db_path, source_url, broker_host, broker_port, CA,
  HTTPS cert/key, MQTT cert/key, client_id (default cloud04-exporter),
  telemetry_prefix (default cloud/telemetry/), ack_filter (default
  cloud/ack/+), page_limit (10), max_pages_per_cycle (100),
  max_pending_events (1000), delivery_batch (50), max_attempts (5),
  request_timeout (5 s), retry_backoff (0.2 s), poll_seconds (1 s),
  ack_timeout (3 s), environment (simulation), transport (sim).
- CLI expone broker host/port, rutas CA/certificados, client ID, límites,
  timeouts y `--transport sim|paho`; no expone prefijo/filtro de topics.
- IngestConfig: broker host/port, CA/cert/key, db_path, client_id (default
  cloud04-ingest), telemetry_filter (cloud/telemetry/+), ack_prefix
  (cloud/ack/) y status_path. El CLI no expone esos dos topics.
- PahoTransport usa MQTTv311, clean_session=true, keepalive=60, QoS=1 y
  retain=false. El entorno non-simulation es rechazado por SecureExporter.
- El transporte `sim` es el predeterminado. Seleccionar `paho` requiere la
  dependencia opcional Paho. La prueba local con Mosquitto no prueba AWS IoT.

Para entorno AWS
No hay endpoint, topic, policy, client identity, certificados ni parámetros
AWS aprobados aquí. Deben decidirse fuera de este paquete y no deben copiarse
los topics de laboratorio como nombres definitivos. `environment=simulation`
y el bloqueo de otros entornos indican que el código actual no es un backend
productivo configurable por valores solamente.
