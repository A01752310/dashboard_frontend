"""Offset limits must hold even when JSON Schema format is not enabled."""
import hashlib
import json
from unittest.mock import patch
import unittest
from jsonschema import Draft202012Validator
import contract
from handler import ingest
from test_contractual import ROOT, Table, Publisher
from repository import DynamoRepository

class TimezoneRegressionTests(unittest.TestCase):
    def payload(self, field, suffix):
        obj=json.loads((ROOT/'fixtures/valid/cloud-event-v1.1.json').read_bytes())
        obj[field]='2026-01-01T00:00:00'+suffix
        obj['payload_sha256']=hashlib.sha256(contract.canonical({k:v for k,v in obj.items() if k!='payload_sha256'})).hexdigest()
        return contract.canonical(obj)
    def test_invalid_offsets_no_write_no_ack_without_format_checker(self):
        with patch.object(contract,'VALIDATOR',Draft202012Validator(contract.SCHEMA)):
            for field in ('timestamp','received_at','exported_at'):
                for suffix in ('+00:60','-00:60','+01:99','-23:60','+24:00','-24:00','+99:00'):
                    with self.subTest(field=field,suffix=suffix):
                        table=Table(); pub=Publisher(table)
                        result=ingest(self.payload(field,suffix),contract.CloudContract(),DynamoRepository(table),pub,'synthetic-ack')
                        self.assertEqual(result,{'status':'invalid','confirmed':False})
                        self.assertEqual(table.writes,0); self.assertEqual(pub.sent,[])
    def test_valid_offsets_and_z_keep_original_content_and_digest(self):
        with patch.object(contract,'VALIDATOR',Draft202012Validator(contract.SCHEMA)):
            for field in ('timestamp','received_at','exported_at'):
                for suffix in ('Z','+00:00','-06:00','+05:30','+23:59','-23:59'):
                    with self.subTest(field=field,suffix=suffix):
                        raw=self.payload(field,suffix)
                        verified=contract.CloudContract().decode_verified(raw)
                        self.assertEqual(verified.canonical_content,raw)
                        table=Table(); pub=Publisher(table)
                        self.assertEqual(ingest(raw,contract.CloudContract(),DynamoRepository(table),pub,'synthetic-ack')['status'],'accepted')
                        self.assertEqual(table.writes,1)
                        self.assertEqual(pub.sent[0][1]['payload_sha256'],verified.digest)
