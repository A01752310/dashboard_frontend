import base64
import hashlib
import json
from pathlib import Path
import unittest
from unittest.mock import patch

from aws_backend import handler as api
from aws_backend.live_projection import handler as projection

FIXTURE = (Path(__file__).parents[1] / 'aws_backend/cloud05b/contract_handoff'
           / 'fixtures/valid/cloud-event-v1.1.json')


def stream_insert(environment='lab-real', sequence='1', **overrides):
    event = json.loads(FIXTURE.read_text())
    event.update(environment=environment, **overrides)
    del event['payload_sha256']
    encode = lambda value: json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()
    event['payload_sha256'] = hashlib.sha256(encode(event)).hexdigest()
    return {
        'eventName': 'INSERT',
        'dynamodb': {
            'SequenceNumber': sequence,
            'NewImage': {
                'event_id': {'S': event['event_id']},
                'canonical_b64': {'S': base64.b64encode(encode(event)).decode()},
                'payload_sha256': {'S': event['payload_sha256']},
            },
        },
    }


class Duplicate(Exception):
    response = {'Error': {'Code': 'ConditionalCheckFailedException'}}


class FakeProjectionTable:
    def __init__(self):
        self.rows = {}
        self.last_query = None

    def put_item(self, Item, ConditionExpression):
        assert ConditionExpression == 'attribute_not_exists(record_order)'
        key = (Item['run_id'], Item['record_order'])
        if key in self.rows:
            raise Duplicate()
        self.rows[key] = Item

    def query(self, **arguments):
        self.last_query = arguments
        run_id = arguments['ExpressionAttributeValues'][':run']
        rows = [item for (run, _), item in self.rows.items() if run == run_id]
        rows.sort(key=lambda item: item['record_order'], reverse=not arguments['ScanIndexForward'])
        return {'Items': rows[:arguments['Limit']]}


class LiveProjectionTests(unittest.TestCase):
    def test_stream_replay_and_read_only_latest_telemetry_by_run(self):
        table = FakeProjectionTable()
        run_id = 'Montaje línea 1'
        first = stream_insert(run_id=run_id, received_at='2026-11-27T00:35:00Z')
        latest = stream_insert(
            run_id=run_id, seq=43, sequence='2',
            received_at='2026-11-26T19:36:00-05:00', timestamp=None,
            event_id='hist:11111111-1111-4111-8111-111111111111:1:2', cursor=2,
        )
        result = projection.consume([latest, first, latest, stream_insert('simulation')], table)
        self.assertEqual(result, {'batchItemFailures': []})
        self.assertEqual(len(table.rows), 2)
        with patch.object(api, 'LIVE_TABLE_NAME', 'projection'), patch.object(api, '_live_table', table):
            response = api.handler({
                'requestContext': {'http': {'method': 'GET'}, 'stage': 'lab'},
                'rawPath': '/lab/telemetry',
                'queryStringParameters': {'run_id': run_id, 'limit': '1'},
            }, None)
            self.assertEqual(api.query_records({'run_id': 'Otra corrida'})['body'], '[]')
        self.assertEqual(response['statusCode'], 200)
        row, = json.loads(response['body'])
        self.assertEqual(row['seq'], 43)
        self.assertEqual(row['received_at'], '2026-11-27T00:36:00.000000+00:00')
        self.assertIsNone(row['timestamp'])
        self.assertEqual(row['data_origin'], 'live')
        self.assertTrue(row['event_id'].endswith(':1:2'))
        self.assertNotIn('record_order', row)
        self.assertNotIn('canonical_b64', row)
        self.assertTrue(table.last_query['ConsistentRead'])
        self.assertFalse(table.last_query['ScanIndexForward'])

    def test_missing_image_does_not_ack_failed_stream_record(self):
        table = FakeProjectionTable()
        invalid = stream_insert(sequence='99')
        invalid['dynamodb']['NewImage']['canonical_b64']['S'] = 'invalid!'
        with self.assertLogs(projection.LOGGER, 'ERROR'):
            result = projection.consume([invalid, stream_insert()], table)
        self.assertEqual(result, {'batchItemFailures': [{'itemIdentifier': '99'}]})
        self.assertEqual(len(table.rows), 1)
