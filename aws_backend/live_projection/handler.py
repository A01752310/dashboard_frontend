"""Project validated Historian records from DynamoDB Streams for dashboard reads."""

import base64
from datetime import datetime, timezone
import json
import logging
import os

LOGGER = logging.getLogger(__name__)
LOGGER.setLevel(logging.INFO)
SIGNALS = ('piston1_act', 'piston2_act', 'piston3_act')
MAX_SAFE_INTEGER = 2**53 - 1


def utc(value):
    parsed = datetime.fromisoformat(value.upper().replace('Z', '+00:00'))
    if parsed.tzinfo is None:
        raise ValueError('timezone_required')
    return parsed.astimezone(timezone.utc).isoformat(timespec='microseconds')


def project(image):
    event = json.loads(base64.b64decode(image['canonical_b64']['S'], validate=True))
    if event['environment'] != 'lab-real':
        return None

    event_id = image['event_id']['S']
    if event_id != event['event_id'] or image['payload_sha256']['S'] != event['payload_sha256']:
        raise ValueError('record_identity_mismatch')

    seq = event['seq']
    if type(seq) is not int or not 1 <= seq <= MAX_SAFE_INTEGER:
        raise ValueError('unsupported_dashboard_sequence')

    received_at = utc(event['received_at'])
    item = {
        'run_id': event['run_id'],
        'record_order': f'{received_at}#{seq:016d}#{event_id}',
        'event_id': event_id,
        'source': event['source'],
        'seq': seq,
        'timestamp': utc(event['timestamp']) if event['timestamp'] is not None else None,
        'received_at': received_at,
        'variables': {signal: event['variables'][signal] for signal in SIGNALS},
        'data_origin': 'live',
    }
    legacy_id = event['legacy_id']
    if type(legacy_id) is int and 1 <= legacy_id <= MAX_SAFE_INTEGER:
        item['id'] = legacy_id
    return item


def consume(records, table):
    failures = []
    for record in records:
        if record['eventName'] != 'INSERT':
            continue
        change = record['dynamodb']
        sequence = change['SequenceNumber']
        try:
            item = project(change['NewImage'])
            if item is not None:
                table.put_item(Item=item, ConditionExpression='attribute_not_exists(record_order)')
        except Exception as error:
            code = getattr(error, 'response', {}).get('Error', {}).get('Code')
            # A stream replay computes exactly the same key from the immutable raw event.
            if code == 'ConditionalCheckFailedException':
                continue
            LOGGER.error('Projection failed for stream sequence %s (%s)', sequence, type(error).__name__)
            failures.append({'itemIdentifier': sequence})
    return {'batchItemFailures': failures}


def handler(event, context):
    import boto3

    table = boto3.resource('dynamodb').Table(os.environ['LIVE_TABLE_NAME'])
    return consume(event['Records'], table)
