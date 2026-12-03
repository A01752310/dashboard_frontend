"""Cloud v1.1: Python canonicalization, without normalization or JCS."""
import hashlib
import json
from pathlib import Path
import uuid
import re
from datetime import datetime, timezone
from jsonschema import Draft202012Validator, FormatChecker
from core import VerifiedEvent

ROOT = Path(__file__).parent
SCHEMA = json.loads((ROOT/'contract_handoff/contracts/cloud-telemetry-1.1.schema.json').read_text())
VALIDATOR = Draft202012Validator(SCHEMA, format_checker=FormatChecker())

class Invalid(ValueError): pass

def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode('utf-8')

def pairs(items):
    result = {}
    for key, value in items:
        if key in result: raise Invalid('duplicate_key')
        result[key] = value
    return result

def strict_load(payload):
    if not isinstance(payload, bytes) or len(payload) > 65536: raise Invalid('payload_size_or_type')
    try:
        return json.loads(payload.decode('utf-8'), object_pairs_hook=pairs,
                          parse_constant=lambda _: (_ for _ in ()).throw(Invalid('nonfinite')))
    except (ValueError, UnicodeError, RecursionError) as error:
        raise Invalid('invalid_json') from error

class CloudContract:
    def decode_verified(self, payload):
        obj = strict_load(payload)
        if not isinstance(obj, dict): raise Invalid('object_required')
        if list(VALIDATOR.iter_errors(obj)): raise Invalid('schema_invalid')
        for key in ('restore_generation','cursor','seq','legacy_id'):
            if obj[key] is not None and type(obj[key]) is not int: raise Invalid('integer_required')
        stream = obj['stream_id']
        if str(uuid.UUID(stream)) != stream: raise Invalid('uuid_not_canonical')
        if obj['event_id'] != f"hist:{stream}:{obj['restore_generation']}:{obj['cursor']}": raise Invalid('identity_mismatch')
        if obj['source_event_id'] != f"hist:{stream}:{obj['cursor']}": raise Invalid('source_identity_mismatch')
        for key in ('run_id','source'):
            if obj[key] != obj[key].strip(): raise Invalid('text_whitespace')
        for key in ('timestamp','received_at','exported_at'):
            value = obj[key]
            if value is None: continue
            if not re.fullmatch(r'\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])', value): raise Invalid('timestamp_format')
            try:
                parsed = datetime.fromisoformat(value.upper().replace('Z','+00:00'))
                if parsed.tzinfo is None: raise ValueError('zone')
            except ValueError as error: raise Invalid('timestamp_invalid') from error
        body = {k:v for k,v in obj.items() if k != 'payload_sha256'}
        try: digest = hashlib.sha256(canonical(body)).hexdigest()
        except (ValueError, UnicodeError) as error: raise Invalid('canonicalization') from error
        if digest != obj['payload_sha256']: raise Invalid('digest_mismatch')
        return VerifiedEvent(obj['event_id'], canonical(obj), digest)

    def persisted_ack(self, event):
        return ack(event, 'accepted')

def ack(event, status):
    if status not in ('accepted','duplicate','conflict'): raise ValueError('unsupported status')
    return canonical({'event_id':event.identity, 'payload_sha256':event.digest,
                      'status':status, 'persisted_at':datetime.now(timezone.utc).isoformat(timespec='microseconds').replace('+00:00','Z')})
