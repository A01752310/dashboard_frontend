Discrepancias y límites contractuales

1. Canonicalización. El documento histórico
`07_CLOUD_00_INFORME.md` describe JCS/RFC 8785. El código vigente de
`exporter/contracts.py` usa `json.dumps(sort_keys=True, separators=(",", ":"),
ensure_ascii=False, allow_nan=False)` y UTF-8. No es implementación RFC 8785.
El backend debe reproducir el código actual; arquitectura/operación debe decidir
si formaliza este algoritmo o cambia de versión antes de una migración futura.

2. ACK histórico frente a efectivo. `03_CONTRATOS.md` contiene una propuesta
anterior con otros nombres de estado/campos y un topic candidato. No es el ACK
implementado. El código emite accepted, duplicate, conflict o invalid; no emite
schema_version; usa persisted_at y opcionalmente error. Ningún topic AWS se
considera definitivo ni se incluye en este paquete.

3. Persistencia del ACK. `10_CLOUD_04_INFORME.md` y ADR-037 describen ACK de
aplicación tras persistencia. En `cloud04/ingest.py`, la respuesta invalid se
puede emitir sin llamar a IngestStore.accept ni persistir el evento. `persisted_at`
se añade igualmente en invalid y conflict; no equivale siempre a commit del
evento. En conflict se audita el resultado pero no se sobrescribe la fila
existente.

4. Validación del topic ACK. La documentación de seguridad habla de topic
exacto. El handler vigente en `cloud04/exporter_service.py` comprueba solo el
prefijo `cloud/ack/`, no que el sufijo del topic coincida con el stream del
evento. La ingesta local sí construye el topic con su stream_id. Es una brecha
entre documentación y validación receptora; el paquete no endurece el código.

5. Nombres de estados outbox. Documentación histórica usa `app_acked`/`delivered`
y puede describir `failed` para contrato inválido. El Store persistente usa
`delivered` (con `app_delivered` en audit); inválido/conflict termina como
`conflict`; `failed` se produce al agotar fallos de entrega/transporte.

6. JSON Schema vs validador. El schema v1.1 es autoconclusivo, pero sus patrones
UUID/IDs son más permisivos que la validación Python. No expresa relaciones
entre event_id, stream_id, restore_generation y cursor, ni recalcula digests.
El validador Python sí aplica esas reglas. Los consumers deben aplicar ambos
niveles, no tratar JSON Schema como equivalente al validador ejecutable.

7. Cobertura. `tests/test_contracts.py` carga los schemas v1.0
(`cloud-telemetry.schema.json`) para sus pruebas de schema; el código valida
Cloud v1.1 con `validate_cloud_event`, pero los tests vigentes no cargan
`cloud-telemetry-1.1.schema.json`. No se afirma que la suite haya validado ese
archivo. En este handoff se valida el fixture contra Draft 2020-12 como chequeo
específico del paquete, no como resultado de la suite original.

8. Perfil AWS. La documentación CLOUD-05A deja identidad, topics exactos,
policy, endpoint y storage como decisiones/salidas futuras de CLOUD-05B. El
código solo implementa valores de laboratorio `cloud/telemetry/*` y
`cloud/ack/*`, y fuerza environment=simulation. No se pueden declarar
compatibles ni definitivos los topics AWS desde este paquete.

Fuentes contrastadas: `cloud-integration/exporter/contracts.py`,
`exporter/store.py`, `historian_dev/contracts.py`, `cloud04/ingest.py`,
`cloud04/exporter_service.py`, tests `test_contracts.py`,
`test_cloud03_exporter.py`, `test_cloud04_units.py`; documentación
`03_CONTRATOS.md`, `07_CLOUD_00_INFORME.md`, `10_CLOUD_04_INFORME.md`,
`11_CLOUD_05A_MQTT_ADAPTER_IMPLEMENTATION.md`, `STATUS.md` y `DECISIONS.md`.

Dictamen documental: CONTRACT_HANDOFF_WITH_LIMITATIONS. Los contratos
implementados pueden entregarse como referencia para la implementación del
backend, pero la canonicalización, el ACK formal/persistencia y el binding del
topic requieren decisión antes de declarar una interoperabilidad AWS cerrada.
