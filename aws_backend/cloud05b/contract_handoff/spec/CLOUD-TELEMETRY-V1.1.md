Cloud Telemetry Envelope v1.1 — contrato efectivo

Fuente ejecutable: cloud-integration/exporter/contracts.py, principalmente
CLOUD_ALLOWED, build_cloud_event() y validate_cloud_event(). El artefacto JSON
Schema entregado es contracts/cloud-telemetry-1.1.schema.json.

Estructura
- Raíz: objeto JSON; additionalProperties=false. El validador del exportador
  exige exactamente todos los campos de abajo (19 campos).
- schema_version: string constante "1.1".
- event_id: string `hist:<stream_id>:<restore_generation>:<cursor>`.
- source_event_id: string `hist:<stream_id>:<cursor>`.
- source_event_sha256: string de 64 dígitos hexadecimales minúsculos.
- stream_id: UUID en forma canónica minúscula.
- restore_generation: entero >= 1; booleanos no cuentan como enteros.
- cursor: entero >= 1; booleanos no cuentan como enteros.
- legacy_id: null o entero >= 1; booleanos no cuentan como enteros.
- run_id, source: string de 1..128 caracteres, sin espacios al inicio/final.
- seq: entero >= 1; booleanos no cuentan como enteros.
- timestamp: null o fecha/hora RFC3339 válida con zona horaria.
- timestamp_quality: plc | historian | unknown | suspect.
- received_at, exported_at: fecha/hora RFC3339 válida con zona horaria.
- environment: lab-real | simulation | test.
- variables: objeto cerrado con exactamente piston1_act, piston2_act,
  piston3_act; cada valor es booleano JSON.
- payload_sha256: SHA-256 hex minúscula de 64 caracteres.

El JSON Schema requiere todos estos campos y cierra la raíz y variables. El
validador Python también verifica la relación entre event_id, stream_id,
generación y cursor; la relación de source_event_id con stream/cursor; formato
UUID canónico minúsculo; valores de texto sin espacios extremos; timestamps
reales con zona; y payload_sha256 recalculado. Esas relaciones cruzadas no
están codificadas por el JSON Schema.

No son campos del envelope Cloud v1.1: accepted_at, raw_sha256 y event_sha256.
`source_event_sha256` sí se conserva; no es el digest del envelope Cloud.

El schema declara Draft 2020-12 y `$id` `https://itot.local/contracts/
cloud-telemetry-1.1.schema.json`. No contiene `$ref` ni dependencias externas.
Los schemas de Historian export y checkpoint incluidos son contratos
compañeros/contextuales, no imports del schema Cloud.

Límites del schema
El patrón JSON Schema de UUID/event IDs admite más representaciones que el
validador Python (incluye mayúsculas y no comprueba todas las relaciones entre
campos). `format: date-time` puede ser una anotación según el validador usado;
la implementación Python sí hace parseo y exige zona. El schema no puede
verificar el digest ni la consistencia semántica del ID por sí solo.
