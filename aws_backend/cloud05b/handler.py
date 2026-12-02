"""Independent MQTT candidate. No AWS side effects at module import."""
import base64
import json
import logging
import os
from datetime import datetime, timezone
from contract import CloudContract, Invalid, ack
from core import Conflict
from repository import DynamoRepository

LOGGER = logging.getLogger(__name__)
LOGGER.setLevel(logging.INFO)


def record(result, code, verified=None, invocation_id=None):
    data = {'utc': datetime.now(timezone.utc).isoformat(timespec='microseconds').replace('+00:00','Z'),
            'result': result, 'error_code': code}
    if verified is not None: data['event_id'] = verified.identity
    if invocation_id is not None: data['invocation_id'] = invocation_id
    # Never serialize exceptions or unvalidated input.
    LOGGER.info(json.dumps(data, sort_keys=True, separators=(',', ':')))


class IoTPublisher:
    def __init__(self, client): self.client = client
    def publish(self, topic, payload):
        self.client.publish(topic=topic, qos=1, retain=False, payload=payload)


def ingest(raw, contract, repository, publisher, ack_topic, *, invocation_id=None,
           _binding_check=None):
    """All entry paths decode exactly once; optional binding precedes storage."""
    try:
        event = contract.decode_verified(raw)
    except Invalid:
        record('invalid', 'contract_invalid', invocation_id=invocation_id)
        return {'status':'invalid', 'confirmed':False}
    if _binding_check is not None:
        _binding_check(event)
    return _persist_verified(event, repository, publisher, ack_topic, invocation_id)


def _persist_verified(event, repository, publisher, ack_topic, invocation_id):
    """Internal stage, reachable from ingest only after contract/binding checks."""
    try:
        outcome = repository.persist_or_verify(event)
        if outcome not in ('inserted', 'duplicate'):
            raise RuntimeError('unproven_storage')
    except Conflict:
        record('conflict', 'identity_content_conflict', event, invocation_id)
        try:
            publisher.publish(ack_topic, ack(event, 'conflict'))
        except Exception:
            record('ack_error', 'ack_publish_failed', event, invocation_id)
            raise
        return {'status':'conflict', 'confirmed':False}
    except Exception:
        record('storage_error', 'persistence_not_proven', event, invocation_id)
        raise
    status = 'accepted' if outcome == 'inserted' else 'duplicate'
    try:
        publisher.publish(ack_topic, ack(event, status))
    except Exception:
        record('ack_error', 'ack_publish_failed', event, invocation_id)
        raise
    record(status, 'none', event, invocation_id)
    return {'status':status, 'confirmed':True}


def handle(event, contract, repository, publisher, stream, principal, topic, ack_topic,
           *, invocation_id=None):
    if not isinstance(event, dict) or set(event) != {'payload_b64','mqtt_topic','principal'}:
        record('invalid', 'rule_envelope', invocation_id=invocation_id)
        raise Invalid('rule_envelope')
    if event['principal'] != principal or event['mqtt_topic'] != topic:
        record('sender_binding_rejected', 'sender_binding', invocation_id=invocation_id)
        raise Invalid('sender_binding')
    try:
        raw = base64.b64decode(event['payload_b64'], validate=True)
    except (ValueError, TypeError) as error:
        record('invalid', 'base64', invocation_id=invocation_id)
        raise Invalid('base64') from error

    def check_binding(verified):
        if json.loads(verified.canonical_content)['stream_id'] != stream:
            record('stream_binding_rejected', 'stream_binding', verified, invocation_id)
            raise Invalid('stream_binding')

    return ingest(raw, contract, repository, publisher, ack_topic,
                  invocation_id=invocation_id, _binding_check=check_binding)


def handler(event, context):
    required = ('TEST_TABLE','EXPECTED_STREAM','EXPECTED_PRINCIPAL','TELEMETRY_TOPIC','ACK_TOPIC','IOT_DATA_ENDPOINT')
    config = {key:os.environ[key] for key in required}
    if config['TEST_TABLE'] == 'ciberseguridad-telemetria': raise RuntimeError('historical_table_forbidden')
    import boto3
    repository = DynamoRepository(boto3.resource('dynamodb').Table(config['TEST_TABLE']))
    publisher = IoTPublisher(boto3.client('iot-data', endpoint_url=config['IOT_DATA_ENDPOINT']))
    return handle(event, CloudContract(), repository, publisher, config['EXPECTED_STREAM'],
                  config['EXPECTED_PRINCIPAL'],config['TELEMETRY_TOPIC'],config['ACK_TOPIC'],
                  invocation_id=getattr(context, 'aws_request_id', None))
