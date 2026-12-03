import copy
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('aws_handler', ROOT / 'aws_backend' / 'handler.py')
backend = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backend)
FIXTURE = json.loads((ROOT / 'fixtures' / 'telemetry-INTEGRACION-001.json').read_text())

class ConditionalFailure(Exception):
    response = {'Error': {'Code': 'ConditionalCheckFailedException'}}

class FakeTable:
    def __init__(self): self.records = {}
    def put_item(self, Item, ConditionExpression):
        key = (Item['run_id'], Item['source_seq'])
        if key in self.records: raise ConditionalFailure()
        self.records[key] = copy.deepcopy(Item)
    def get_item(self, Key, ConsistentRead):
        return {'Item': self.records.get((Key['run_id'], Key['source_seq']))}
    def query(self, **arguments):
        run = arguments['ExpressionAttributeValues'][':run']
        items = sorted((v for v in self.records.values() if v['run_id'] == run), key=lambda r:r['source_seq'])
        cursor = arguments.get('ExclusiveStartKey', {}).get('offset', 0)
        limit = arguments['Limit']
        page = items[cursor:cursor+limit]
        result = {'Items': page}
        if cursor+limit < len(items): result['LastEvaluatedKey'] = {'offset': cursor+limit}
        return result

def event(method, body=None, params=None):
    return {'requestContext': {'http': {'method': method}}, 'rawPath': '/telemetry',
            'queryStringParameters': params, 'body': json.dumps(body) if body is not None else ''}

def call(e):
    result=backend.handler(e,None)
    return result['statusCode'],json.loads(result['body'])

class BackendTests(unittest.TestCase):
    def setUp(self): backend._table = FakeTable()
    def test_fixture_round_trip_and_unique_key(self):
        for row in reversed(FIXTURE):self.assertEqual(call(event('POST',row))[0],201)
        status,rows=call(event('GET',params={'run_id':'INTEGRACION-001','limit':'50'}))
        self.assertEqual(status,200)
        self.assertEqual([r['seq'] for r in rows],[2,1])
        self.assertEqual(rows[0]['variables'],FIXTURE[0]['variables'])
        self.assertNotIn('source_seq',rows[0])
        self.assertEqual(call(event('POST',FIXTURE[0]))[1]['status'],'duplicate')
        self.assertEqual(len(backend._table.records),2)
    def test_same_sequence_cannot_rewrite_values(self):
        row=copy.deepcopy(FIXTURE[0]);call(event('POST',row))
        row['variables']['piston1_act']=False
        self.assertEqual(call(event('POST',row))[0],409)
        self.assertTrue(call(event('GET'))[1][0]['variables']['piston1_act'])
    def test_strict_types_and_timestamp(self):
        for field,value in [('seq',True),('seq',-1),('timestamp','2026-11-24T10:00:00'),('source','../bad')]:
            row=copy.deepcopy(FIXTURE[0]);row[field]=value
            self.assertEqual(call(event('POST',row))[0],400)
        row=copy.deepcopy(FIXTURE[0]);row['variables']['piston1_act']='true'
        self.assertEqual(call(event('POST',row))[0],400)
    def test_pagination_sorts_by_timestamp_not_key(self):
        for seq in range(120):
            row=copy.deepcopy(FIXTURE[0]);row['seq']=seq;row['timestamp']=f'2026-11-24T{seq//60:02d}:{seq%60:02d}:00Z'
            call(event('POST',row))
        status,rows=call(event('GET',params={'limit':'2'}))
        self.assertEqual(status,200);self.assertEqual([r['seq'] for r in rows],[119,118])
    def test_run_filter_empty_and_limits(self):
        call(event('POST',FIXTURE[0]))
        self.assertEqual(call(event('GET',params={'run_id':'OTHER'})),(200,[]))
        for limit in ['0','51','NaN']:
            self.assertEqual(call(event('GET',params={'limit':limit}))[0],400)
    def test_oversized_partition_fails_instead_of_partial_history(self):
        for seq in range(1001):
            row=copy.deepcopy(FIXTURE[0]);row['seq']=seq
            backend.ingest(row)
        self.assertEqual(call(event('GET'))[0],422)
    def test_named_stage_and_provenance(self):
        call(event('POST',FIXTURE[0]))
        e=event('GET');e['rawPath']='/lab/telemetry';e['requestContext']['stage']='lab'
        status,rows=call(e)
        self.assertEqual(status,200);self.assertEqual(rows[0]['data_origin'],'simulated')
    def test_invalid_body_and_unknown_route(self):
        e=event('POST');e['body']='not JSON'
        self.assertEqual(call(e)[0],400)
        self.assertEqual(call(event('DELETE'))[0],404)
if __name__=='__main__': unittest.main()
