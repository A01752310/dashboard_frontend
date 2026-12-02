"""Candidate orchestration, NOT a deployed Lambda or a Cloud v1.1 adapter.

Contract.decode_verified must validate schema, identity and content digest using
team-owned specifications. No default adapter exists: missing contracts fail closed.
"""
from dataclasses import dataclass
from typing import Protocol


class Conflict(Exception):
    """An existing identity has different canonical content."""


@dataclass(frozen=True)
class VerifiedEvent:
    identity: str
    canonical_content: bytes
    digest: str


class Contract(Protocol):
    def decode_verified(self, payload: bytes) -> VerifiedEvent: ...
    def persisted_ack(self, event: VerifiedEvent) -> bytes: ...


class Repository(Protocol):
    def persist_or_verify(self, event: VerifiedEvent) -> str:
        """Atomically insert, or verify exact stored canonical bytes AND digest.

        Return 'inserted'/'duplicate' only with durable persistence established.
        Raise Conflict on mismatch; raise on all storage/uncertain outcomes.
        """
        ...


class Publisher(Protocol):
    def publish(self, payload: bytes) -> None: ...


def process(payload: bytes, contract: Contract, repository: Repository,
            publisher: Publisher) -> str:
    event = contract.decode_verified(payload)
    if not isinstance(event, VerifiedEvent):
        raise TypeError('Contract adapter must return VerifiedEvent')
    result = repository.persist_or_verify(event)
    if result not in ('inserted', 'duplicate'):
        raise RuntimeError('Persistence not established')
    # A publish failure propagates. Retry must find persisted content and re-ACK.
    publisher.publish(contract.persisted_ack(event))
    return result
