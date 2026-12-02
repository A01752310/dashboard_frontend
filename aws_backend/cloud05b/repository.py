"""Private, separate DynamoDB table; PK event_id. Inject a Table double in tests."""
import base64
from core import Conflict

class UncertainStorage(RuntimeError): pass

class DynamoRepository:
    def __init__(self, table): self.table = table

    @staticmethod
    def item(event):
        return {'event_id':event.identity, 'payload_sha256':event.digest,
                'canonical_b64':base64.b64encode(event.canonical_content).decode('ascii')}

    def persist_or_verify(self, event):
        item = self.item(event)
        try:
            self.table.put_item(Item=item, ConditionExpression='attribute_not_exists(event_id)')
            return 'inserted'
        except Exception as write_error:
            # Timeout may mean committed write. Consistent read is proof, not error text.
            try:
                stored = self.table.get_item(Key={'event_id':event.identity}, ConsistentRead=True).get('Item')
            except Exception as read_error:
                raise UncertainStorage('read_after_failed_write') from read_error
            if stored is None: raise UncertainStorage('persistence_not_proven') from write_error
            if stored != item: raise Conflict('identity_content_conflict') from write_error
            return 'duplicate'
