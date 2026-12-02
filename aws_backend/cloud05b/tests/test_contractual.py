import base64
import hashlib
import json
from pathlib import Path
import unittest
from contract import CloudContract, Invalid, canonical
from core import Conflict
from repository import DynamoRepository, UncertainStorage
from handler import ingest, handle

ROOT = Path(__file__).parents[1]/'contract_handoff'

class Table:
    def __init__(self): self.rows={}; self.writes=0; self.mode='normal'; self.read_fail=False
    def put_item(self, Item, ConditionExpression):
        assert ConditionExpression == 'attribute_not_exists(event_id)'
        if Item['event_id'] in self.rows: raise RuntimeError('condition_failed')
        if self.mode == 'before': raise TimeoutError()
        self.rows[Item['event_id']] = dict(Item); self.writes += 1
        if self.mode == 'after': raise TimeoutError()
    def get_item(self, Key, ConsistentRead):
        assert ConsistentRead is True
        if self.read_fail: raise TimeoutError()
        return {'Item':self.rows[Key['event_id']]} if Key['event_id'] in self.rows else {}

class Publisher:
    def __init__(self, table): self.table=table; self.sent=[]; self.fail=False
    def publish(self, topic, payload):
        if self.fail: raise OSError('publish')
        obj=json.loads(payload)
        if obj['status'] in ('accepted','duplicate'):
            assert obj['event_id'] in self.table.rows
        self.sent.append((topic,obj))

class ContractTests(unittest.TestCase):
    def setUp(self):
        self.contract=CloudContract()
        self.raw=(ROOT/'fixtures/valid/cloud-event-v1.1.json').read_bytes()
        self.obj=json.loads(self.raw)
        self.table=Table(); self.repo=DynamoRepository(self.table); self.pub=Publisher(self.table)
    def call(self, raw=None): return ingest(self.raw if raw is None else raw,self.contract,self.repo,self.pub,'candidate-ack')
    def changed(self, **fields):
        obj=dict(self.obj); obj.update(fields)
        obj['payload_sha256']=hashlib.sha256(canonical({k:v for k,v in obj.items() if k!='payload_sha256'})).hexdigest()
        return canonical(obj)
    def test_schema_eighteen_fields(self): self.assertEqual(len(self.obj),18); self.contract.decode_verified(self.raw)
    def test_all_invalid_fixtures(self):
        for path in (ROOT/'fixtures/invalid').iterdir():
            with self.subTest(path=path.name):
                with self.assertRaises(Invalid): self.contract.decode_verified(path.read_bytes())
    def test_vectors(self):
        vectors=json.loads((ROOT/'vectors/DIGEST-VECTORS.json').read_text())['test_derivation']
        self.assertEqual(self.contract.decode_verified(self.raw).digest,vectors['cloud_fixture_vector']['payload_sha256'])
        v=vectors['key_order_vector']
        for key in ('input_left','input_right'):
            self.assertEqual(canonical(v[key]).decode(),v['canonical_utf8'])
            self.assertEqual(hashlib.sha256(canonical(v[key])).hexdigest(),v['sha256'])
        source=vectors['cloud_fixture_vector']['source_event_sha256']
        self.assertEqual(self.obj['source_event_sha256'],source)
        self.assertEqual(hashlib.sha256(source.encode()).hexdigest(),vectors['cloud_fixture_vector']['prefix_sha256_single_hash'])
    def test_semantic_invalids(self):
        for fields in ({'seq':True},{'cursor':1.0},{'run_id':' space '},{'stream_id':self.obj['stream_id'].upper().replace('1','A',1)},{'timestamp':'not-a-date'},{'source_event_id':'hist:'+self.obj['stream_id']+':99'}):
            with self.subTest(fields=fields):
                with self.assertRaises(Invalid): self.contract.decode_verified(self.changed(**fields))
    def test_strict_json(self):
        for raw in (b'{"x":NaN}',b'{"x":Infinity}',b'\xff',b' '*65537,b'{"a":{"x":1,"x":2}}'):
            with self.assertRaises(Invalid): self.contract.decode_verified(raw)
    def test_accepted_duplicate(self):
        self.assertEqual(self.call()['status'],'accepted')
        self.assertEqual(self.call()['status'],'duplicate')
        self.assertEqual(self.table.writes,1)
        self.assertEqual([a['status'] for _,a in self.pub.sent],['accepted','duplicate'])
    def test_conflict_preserves_original(self):
        self.call(); original=dict(self.table.rows)
        self.assertEqual(self.call(self.changed(source='another'))['status'],'conflict')
        self.assertEqual(self.table.rows,original)
        self.assertEqual(self.table.writes,1)
    def test_timeout_before_commit_no_ack(self):
        self.table.mode='before'
        with self.assertRaises(UncertainStorage): self.call()
        self.assertEqual(self.pub.sent,[])
    def test_timeout_after_commit_recovered(self):
        self.table.mode='after'
        self.assertEqual(self.call()['status'],'duplicate')
        self.assertEqual(self.table.writes,1)
    def test_read_failure_no_ack(self):
        self.table.mode='before'; self.table.read_fail=True
        with self.assertRaises(UncertainStorage): self.call()
        self.assertEqual(self.pub.sent,[])
    def test_ack_failed_then_recovery(self):
        self.pub.fail=True
        with self.assertRaises(OSError): self.call()
        self.pub.fail=False
        self.assertEqual(self.call()['status'],'duplicate')
        self.assertEqual(self.table.writes,1)
    def test_invalid_no_ack_no_storage(self):
        self.assertEqual(self.call(b'{}'),{'status':'invalid','confirmed':False})
        self.assertEqual(self.pub.sent,[]); self.assertEqual(self.table.writes,0)
    def test_base64_preserves_duplicate_keys_and_utf8(self):
        event={'payload_b64':base64.b64encode(self.raw).decode(),'mqtt_topic':'test','principal':'cert'}
        self.assertEqual(handle(event,self.contract,self.repo,self.pub,self.obj['stream_id'],'cert','test','ack')['status'],'accepted')
        event['principal']='attacker'
        with self.assertRaises(Invalid): handle(event,self.contract,self.repo,self.pub,self.obj['stream_id'],'cert','test','ack')
    def test_all_ack_fixtures(self):
        schema=json.loads((Path(__file__).parents[1]/'ack-candidate.schema.json').read_text())
        from jsonschema import Draft202012Validator,FormatChecker
        validator=Draft202012Validator(schema,format_checker=FormatChecker())
        for path in (ROOT/'fixtures/valid').glob('ack-*.json'):
            with self.subTest(path=path.name): validator.validate(json.loads(path.read_text()))

if __name__=='__main__': unittest.main()
