Integridad y canonicalización efectivas

Algoritmo
- SHA-256 (`hashlib.sha256`), digest en hexadecimal minúsculo.
- Para objetos contractuales: serializar con Python
  `json.dumps(value, sort_keys=True, separators=(",", ":"),
  ensure_ascii=False, allow_nan=False).encode("utf-8")`, luego SHA-256.
- No se aplica RFC 8785/JCS. La mención histórica a JCS no describe el código
  vigente; ver DOCUMENTATION-DISCREPANCIES.md.
- strict_json_loads exige UTF-8, rechaza claves duplicadas y NaN/Infinity, y
  limita el payload a 64 KiB. El contrato de telemetría usa enteros/booleanos,
  no valores numéricos flotantes.

Digests distintos
- raw_sha256: SHA-256 de los bytes originales de telemetría recibidos por el
  Historian; no forma parte del envelope Cloud.
- event_sha256 (Historian v1.0): SHA-256 del objeto de evento fuente
  canonicalizado al quitar únicamente su propio campo event_sha256.
- event_sha256 (proyección Historian export v1.1): digest de la proyección
  v1.1, también excluyendo únicamente su campo event_sha256. Este digest se
  expone en el evento upstream, pero no se copia al Cloud envelope.
- source_event_sha256 del Cloud envelope: copia el event_sha256 del registro
  Historian v1.0 almacenado, no el event_sha256 de la proyección export v1.1.
- payload_sha256: SHA-256 del Cloud envelope completo después de retirar solo
  payload_sha256. Incluye schema_version, IDs, stream/generación/cursor,
  campos de negocio, timestamp, environment, variables y exported_at. Excluye
  payload_sha256 por definición; también excluye raw_sha256, accepted_at y
  event_sha256 porque no son campos del Cloud envelope.
- prefix_sha256 (checkpoint, no digest del evento): SHA-256 de UTF-8 de
  `"\n".join(ordered_source_event_sha256_values)`, sin LF final. El orden es
  cursor ascendente.

Representación publicada
La outbox serializa el objeto Cloud con las mismas opciones de orden,
separadores y UTF-8 y conserva el resultado; el transport publica esos bytes.
El digest no es SHA-256 de una forma arbitraria de reserializar el JSON MQTT.
El backend debe parsear el mensaje, retirar solo payload_sha256, reproducir el
algoritmo exacto y comparar.

Vectores completos y resultados: vectors/DIGEST-VECTORS.json. Allí se
incluyen source_event_sha256, el event_sha256 de la proyección, payload_sha256,
prefix_sha256 y una entrada del test de orden de claves.
