"""IT/OT lab backend. API Gateway routes must use AWS_IAM authorization.

No control commands. One run per query; maximum 1,000 records per lab run.
Credentials come from the Lambda execution role, never the event or source.
"""
import base64
from datetime import datetime, timezone
from decimal import Decimal
import json
import logging
import os
import re

LOGGER = logging.getLogger(__name__)
TABLE_NAME = os.getenv('TABLE_NAME', 'ciberseguridad-telemetria')
LIVE_TABLE_NAME = os.getenv('LIVE_TABLE_NAME')
TAGS = ('piston1_act', 'piston2_act', 'piston3_act')
ID_PATTERN = re.compile(r'^[A-Za-z0-9_.-]{1,150}$')
MAX_RUN_RECORDS = 1000
_table = None
_live_table = None

class InvalidInput(ValueError):
    pass

class RunTooLarge(Exception):
    pass

def table():
    global _table
    if _table is None:
        import boto3
        _table = boto3.resource('dynamodb').Table(TABLE_NAME)
    return _table

def live_table():
    global _live_table
    if _live_table is None:
        import boto3
        _live_table = boto3.resource('dynamodb').Table(LIVE_TABLE_NAME)
    return _live_table

def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec='microseconds')

def timestamp(value):
    if not isinstance(value, str) or len(value) > 64:
        raise InvalidInput('timestamp must be an ISO 8601 date with timezone')
    try:
        parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
        if parsed.tzinfo is None:
            raise ValueError('timezone missing')
    except ValueError as error:
        raise InvalidInput('timestamp must be an ISO 8601 date with timezone') from error
    return parsed.astimezone(timezone.utc).isoformat(timespec='microseconds')

def identifier(value, field):
    if not isinstance(value, str) or not ID_PATTERN.fullmatch(value):
        raise InvalidInput(f'{field} must contain 1-150 letters, digits, dots, underscores or hyphens')
    return value

def normalize(record):
    if not isinstance(record, dict):
        raise InvalidInput('body must be a telemetry object')
    run_id = identifier(record.get('run_id'), 'run_id')
    source = identifier(record.get('source'), 'source')
    seq = record.get('seq')
    if type(seq) is not int or not 0 <= seq <= 9007199254740991:
        raise InvalidInput('seq must be a non-negative safe integer')
    variables = record.get('variables')
    if not isinstance(variables, dict) or any(type(variables.get(tag)) is not bool for tag in TAGS):
        raise InvalidInput('variables must include three boolean piston signals')
    item = {
        'run_id': run_id, 'source_seq': f'{source}#{seq:016d}',
        'source': source, 'seq': seq, 'timestamp': timestamp(record.get('timestamp')),
        'received_at': timestamp(record['received_at']) if record.get('received_at') is not None else utc_now(),
        'variables': {tag: variables[tag] for tag in TAGS},
        'data_origin': os.getenv('DATA_ORIGIN', 'simulated'),
        'cloud_received_at': utc_now()
    }
    if 'id' in record:
        if type(record['id']) is not int or not 0 <= record['id'] <= 9007199254740991:
            raise InvalidInput('id must be a non-negative safe integer')
        item['id'] = record['id']
    return item

def public_record(item):
    result = {key: item[key] for key in ('id', 'run_id', 'source', 'seq', 'timestamp', 'received_at', 'variables') if key in item}
    result['data_origin'] = item.get('data_origin', os.getenv('DATA_ORIGIN', 'simulated'))
    if result['data_origin'] == 'live' and 'event_id' in item:
        result['event_id'] = item['event_id']
    return result

def json_default(value):
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    raise TypeError('unsupported JSON value')

def response(status, body):
    return {'statusCode': status, 'headers': {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'},
            'body': json.dumps(body, default=json_default, ensure_ascii=False)}

def ingest(record):
    item = normalize(record)
    try:
        table().put_item(Item=item, ConditionExpression='attribute_not_exists(run_id)')
        return response(201, {'status': 'stored', 'record': public_record(item)})
    except Exception as error:
        code = getattr(error, 'response', {}).get('Error', {}).get('Code')
        if code != 'ConditionalCheckFailedException':
            raise
        existing = table().get_item(Key={'run_id': item['run_id'], 'source_seq': item['source_seq']}, ConsistentRead=True).get('Item')
        # A re-delivery cannot silently change the same functional record.
        fields = ('run_id', 'source', 'seq', 'timestamp', 'variables')
        if existing and all(existing.get(k) == item.get(k) for k in fields):
            return response(200, {'status': 'duplicate', 'record': public_record(existing)})
        return response(409, {'error': 'sequence_conflict'})

def query_records(params):
    if set(params) - {'run_id', 'limit'}:
        raise InvalidInput('unsupported query parameter')
    run_id = params.get('run_id') or os.getenv('DEFAULT_RUN_ID', 'INTEGRACION-001')
    if LIVE_TABLE_NAME:
        if not isinstance(run_id, str) or not 1 <= len(run_id) <= 128 or run_id.strip() != run_id:
            raise InvalidInput('run_id must contain 1-128 characters without surrounding whitespace')
    else:
        run_id = identifier(run_id, 'run_id')
    raw_limit = params.get('limit', '50')
    if not isinstance(raw_limit, str) or not raw_limit.isdigit() or not 1 <= int(raw_limit) <= 50:
        raise InvalidInput('limit must be between 1 and 50')
    limit = int(raw_limit)
    if LIVE_TABLE_NAME:
        result = live_table().query(
            KeyConditionExpression='#run = :run',
            ExpressionAttributeNames={'#run': 'run_id'},
            ExpressionAttributeValues={':run': run_id},
            ConsistentRead=True,
            ScanIndexForward=False,
            Limit=limit,
        )
        return response(200, [public_record(item) for item in result.get('Items', [])])
    items = []
    cursor = None
    # Complete this small lab partition before sorting; never return misleading partial history.
    while True:
        arguments = {'KeyConditionExpression': '#run = :run', 'ExpressionAttributeNames': {'#run': 'run_id'},
                     'ExpressionAttributeValues': {':run': run_id}, 'ConsistentRead': True,
                     'Limit': min(100, MAX_RUN_RECORDS + 1 - len(items))}
        if cursor:
            arguments['ExclusiveStartKey'] = cursor
        result = table().query(**arguments)
        items.extend(result.get('Items', []))
        if len(items) > MAX_RUN_RECORDS:
            raise RunTooLarge()
        cursor = result.get('LastEvaluatedKey')
        if not cursor:
            break
    items.sort(key=lambda r: (r['timestamp'], int(r['seq']), r['source']), reverse=True)
    return response(200, [public_record(item) for item in items[:limit]])

def handler(event, context):
    try:
        if not isinstance(event, dict):
            raise InvalidInput('invalid event')
        method = event.get('requestContext', {}).get('http', {}).get('method') or event.get('httpMethod')
        path = event.get('rawPath') or event.get('path')
        stage = event.get('requestContext', {}).get('stage')
        if stage and stage != '$default' and isinstance(path, str) and path.startswith('/' + stage + '/'):
            path = path[len(stage) + 1:]
        if method == 'GET' and path == '/health':
            # Checks application liveness only; not physical OT or data freshness.
            health = {'status': 'ok', 'backend': 'aws', 'table': TABLE_NAME, 'physical_integration': 'pending'}
            if LIVE_TABLE_NAME:
                health.update(table=LIVE_TABLE_NAME, telemetry_mode='live', physical_integration='unverified')
            return response(200, health)
        if method == 'GET' and path == '/telemetry':
            return query_records(event.get('queryStringParameters') or {})
        if method == 'POST' and path == '/telemetry':
            body = event.get('body', '')
            if event.get('isBase64Encoded'):
                body = base64.b64decode(body, validate=True).decode('utf-8')
            if not isinstance(body, str) or len(body.encode()) > 16384:
                raise InvalidInput('invalid body or body too large')
            return ingest(json.loads(body))
        return response(404, {'error': 'not_found'})
    except (InvalidInput, json.JSONDecodeError, UnicodeError, ValueError) as error:
        return response(400, {'error': 'invalid_request', 'message': str(error)})
    except RunTooLarge:
        return response(422, {'error': 'run_capacity_exceeded', 'message': 'Lab query supports up to 1000 records per run; add a time index before expanding.'})
    except Exception:
        LOGGER.exception('Telemetry operation failed')
        return response(500, {'error': 'backend_error'})
