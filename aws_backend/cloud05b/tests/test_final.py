import base64
import json
import unittest
from unittest.mock import Mock
from contract import CloudContract, Invalid
from core import Conflict
from handler import handle, ingest
from test_contractual import ROOT, Table, Publisher
from repository import DynamoRepository, UncertainStorage

class FinalTests(unittest.TestCase):
    def setUp(self):
        self.raw=(ROOT/'fixtures/valid/cloud-event-v1.1.json').read_bytes()
        self.stream=json.loads(self.raw)['stream_id']
        self.c=Mock(wraps=CloudContract())
        self.t=Table(); self.r=DynamoRepository(self.t); self.p=Publisher(self.t)
        self.envelope={'payload_b64':base64.b64encode(self.raw).decode(),'mqtt_topic':'synthetic-topic','principal':'synthetic-principal'}
    def call(self, stream=None):
        return handle(self.envelope,self.c,self.r,self.p,stream or self.stream,'synthetic-principal','synthetic-topic','synthetic-ack',invocation_id='synthetic-invocation')
    def capture(self): return self.assertLogs('handler',level='INFO')
    def test_one_validation_handle(self):
        with self.capture(): self.call()
        self.c.decode_verified.assert_called_once_with(self.raw)
    def test_one_validation_ingest(self):
        with self.capture(): ingest(self.raw,self.c,self.r,self.p,'ack')
        self.c.decode_verified.assert_called_once_with(self.raw)
    def test_sender_rejected_before_decode_and_write(self):
        self.envelope['principal']='UNVALIDATED_SECRET'
        with self.capture() as logs:
            with self.assertRaises(Invalid): self.call()
        self.c.decode_verified.assert_not_called()
        self.assertEqual(self.t.writes,0); self.assertEqual(self.p.sent,[])
        self.assertNotIn('UNVALIDATED_SECRET',''.join(logs.output))
        self.assertIn('sender_binding_rejected',logs.output[0])
    def test_stream_rejected_after_decode_before_write(self):
        with self.capture() as logs:
            with self.assertRaises(Invalid): self.call('other')
        self.c.decode_verified.assert_called_once()
        self.assertEqual(self.t.writes,0); self.assertEqual(self.p.sent,[])
        self.assertIn('stream_binding_rejected',logs.output[0])
    def test_invalid_no_reflection(self):
        self.envelope['payload_b64']=base64.b64encode(b'{"secret":"UNVALIDATED_SECRET"}').decode()
        with self.capture() as logs: self.assertFalse(self.call()['confirmed'])
        self.assertEqual(self.t.writes,0); self.assertEqual(self.p.sent,[])
        self.assertNotIn('UNVALIDATED_SECRET',''.join(logs.output))
        obj=json.loads(logs.records[0].getMessage()); self.assertNotIn('event_id',obj)
    def test_storage_exception_propagated_and_sanitized(self):
        self.r.persist_or_verify=Mock(side_effect=OSError('CREDENTIAL_SECRET'))
        with self.capture() as logs:
            with self.assertRaises(OSError): self.call()
        self.assertEqual(self.p.sent,[])
        self.assertIn('storage_error',logs.output[0]); self.assertNotIn('CREDENTIAL_SECRET',''.join(logs.output))
    def test_publish_failure_after_persistence_and_recovery(self):
        self.p.fail=True
        with self.capture() as logs:
            with self.assertRaises(OSError): self.call()
        self.assertEqual(self.t.writes,1); self.assertIn('ack_error',logs.output[0])
        self.p.fail=False
        with self.capture(): self.assertEqual(self.call()['status'],'duplicate')
        self.assertEqual(self.t.writes,1)
    def test_conflict_logs_and_no_success_ack(self):
        self.r.persist_or_verify=Mock(side_effect=Conflict())
        with self.capture() as logs: self.assertFalse(self.call()['confirmed'])
        self.assertEqual(self.p.sent[0][1]['status'],'conflict')
        self.assertIn('conflict',logs.output[0])
    def test_structured_allowlist_and_utc(self):
        with self.capture() as logs:
            self.call(); self.call()
        for entry in logs.records:
            obj=json.loads(entry.getMessage())
            self.assertEqual(set(obj),{'utc','result','error_code','event_id','invocation_id'})
            self.assertTrue(obj['utc'].endswith('Z'))
            self.assertEqual(obj['invocation_id'],'synthetic-invocation')
            self.assertNotIn('variables',obj)
        self.assertEqual([json.loads(x.getMessage())['result'] for x in logs.records],['accepted','duplicate'])
    def test_bad_base64_no_write(self):
        self.envelope['payload_b64']='%%%'
        with self.capture():
            with self.assertRaises(Invalid): self.call()
        self.assertEqual(self.t.writes,0); self.assertEqual(self.p.sent,[])

if __name__=='__main__': unittest.main()
