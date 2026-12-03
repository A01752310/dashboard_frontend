"""Internal protocol doubles only: these are NOT Cloud v1.1 fixtures."""
import unittest
from core import Conflict, VerifiedEvent, process


class ContractDouble:
    def decode_verified(self, payload):
        if payload == b'invalid':
            raise ValueError('rejected by contract double')
        return VerifiedEvent('internal-test-id', payload, 'internal-test-digest')

    def persisted_ack(self, event):
        return b'internal-test-ack'


class StoreDouble:
    def __init__(self, trace):
        self.rows = {}
        self.writes = 0
        self.trace = trace
        self.fail = False

    def persist_or_verify(self, event):
        if self.fail:
            raise OSError('storage unavailable')
        existing = self.rows.get(event.identity)
        if existing is not None:
            if existing != event:
                raise Conflict()
            self.trace.append('verified')
            return 'duplicate'
        self.rows[event.identity] = event
        self.writes += 1
        self.trace.append('persisted')
        return 'inserted'


class PublisherDouble:
    def __init__(self, trace):
        self.trace = trace
        self.messages = []
        self.fail = False

    def publish(self, payload):
        if self.fail:
            raise OSError('publish unavailable')
        self.trace.append('ack')
        self.messages.append(payload)


class CoreTests(unittest.TestCase):
    def setUp(self):
        self.trace = []
        self.c = ContractDouble()
        self.s = StoreDouble(self.trace)
        self.p = PublisherDouble(self.trace)

    def call(self, payload=b'valid'):
        return process(payload, self.c, self.s, self.p)

    def test_accept_and_ack_after_persistence(self):
        self.assertEqual(self.call(), 'inserted')
        self.assertEqual(self.trace, ['persisted', 'ack'])

    def test_invalid_no_write_no_ack(self):
        with self.assertRaises(ValueError): self.call(b'invalid')
        self.assertEqual(self.s.writes, 0)
        self.assertEqual(self.p.messages, [])

    def test_retry_stable_identity_no_new_write(self):
        self.call()
        self.assertEqual(self.call(), 'duplicate')
        self.assertEqual(self.s.writes, 1)
        self.assertEqual(len(self.s.rows), 1)
        self.assertEqual(len(self.p.messages), 2)

    def test_conflict_never_overwrites_or_acks(self):
        self.call()
        with self.assertRaises(Conflict): self.call(b'different')
        self.assertEqual(self.s.writes, 1)
        self.assertEqual(len(self.p.messages), 1)
        self.assertEqual(self.s.rows['internal-test-id'].canonical_content, b'valid')

    def test_storage_failure_no_ack(self):
        self.s.fail = True
        with self.assertRaises(OSError): self.call()
        self.assertEqual(self.p.messages, [])

    def test_publish_failure_retry_reack_without_write(self):
        self.p.fail = True
        with self.assertRaises(OSError): self.call()
        self.p.fail = False
        self.assertEqual(self.call(), 'duplicate')
        self.assertEqual(self.s.writes, 1)
        self.assertEqual(self.trace, ['persisted', 'verified', 'ack'])

    def test_uncertain_storage_result_no_ack(self):
        self.s.persist_or_verify = lambda event: 'unknown'
        with self.assertRaises(RuntimeError): self.call()
        self.assertEqual(self.p.messages, [])


if __name__ == '__main__': unittest.main()
