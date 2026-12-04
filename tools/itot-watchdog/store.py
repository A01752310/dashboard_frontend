"""Historial de incidentes: log append-only con cadena de hashes + proyección SQLite.

El log `incidents.jsonl` es la fuente de verdad. Cada línea es un evento
canónico (JSON con claves ordenadas) que incluye `seq`, `prev_hash` y `hash`.
La tabla `incident_events` es una proyección de solo lectura (triggers que
bloquean UPDATE/DELETE); la tabla `incidents` guarda el estado vigente y sí se
actualiza. `rebuild()` reconstruye ambas desde el log.
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import os
import sqlite3
import threading
import uuid
from pathlib import Path
from typing import Any

from rules import Finding, utc_now

GENESIS = "GENESIS"


class AuditChainError(RuntimeError):
    pass


def _canonical(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"),
                      ensure_ascii=False).encode("utf-8")


def _digest(value: Any) -> str:
    return hashlib.sha256(_canonical(value)).hexdigest()


class IncidentStore:
    def __init__(self, state_dir: str | Path):
        self.state_dir = Path(state_dir)
        self.state_dir.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(self.state_dir, 0o700)
        except PermissionError:
            pass
        self.log_path = self.state_dir / "incidents.jsonl"
        self.db_path = self.state_dir / "incidents.sqlite3"
        self.lock = threading.RLock()
        self.seq = 0
        self.head_hash = GENESIS
        self._verify_log()
        self.db = sqlite3.connect(str(self.db_path), timeout=10, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=DELETE")
        self.db.execute("PRAGMA synchronous=FULL")
        self.db.execute("PRAGMA busy_timeout=5000")
        self._create_schema()
        self._log_fh = open(self.log_path, "a", encoding="utf-8")
        # Si la proyección está vacía y el log no, se reconstruye.
        if self.seq and self.db.execute("SELECT COUNT(*) FROM incident_events").fetchone()[0] == 0:
            self.rebuild()

    # ---- esquema -------------------------------------------------------
    def _create_schema(self) -> None:
        with self.db:
            self.db.executescript(
                """
                CREATE TABLE IF NOT EXISTS incident_events (
                    seq INTEGER PRIMARY KEY,
                    event_id TEXT NOT NULL UNIQUE,
                    incident_id TEXT NOT NULL,
                    type TEXT NOT NULL,
                    rule_id TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    stage TEXT NOT NULL,
                    device_id TEXT NOT NULL,
                    signal TEXT,
                    occurred_at TEXT NOT NULL,
                    first_seen TEXT NOT NULL,
                    last_seen TEXT NOT NULL,
                    count INTEGER NOT NULL,
                    evidence_json TEXT NOT NULL,
                    prev_hash TEXT NOT NULL,
                    event_hash TEXT NOT NULL UNIQUE
                ) STRICT;

                CREATE TABLE IF NOT EXISTS incidents (
                    incident_id TEXT PRIMARY KEY,
                    rule_id TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    stage TEXT NOT NULL,
                    device_id TEXT NOT NULL,
                    signal TEXT,
                    status TEXT NOT NULL,
                    first_seen TEXT NOT NULL,
                    last_seen TEXT NOT NULL,
                    count INTEGER NOT NULL,
                    evidence_json TEXT NOT NULL,
                    last_event_seq INTEGER NOT NULL,
                    resolved_at TEXT
                ) STRICT;

                CREATE INDEX IF NOT EXISTS idx_incidents_status
                    ON incidents(status, last_seen DESC);
                CREATE INDEX IF NOT EXISTS idx_incidents_rule
                    ON incidents(rule_id, last_seen DESC);
                CREATE INDEX IF NOT EXISTS idx_events_incident
                    ON incident_events(incident_id, seq);
                """
            )
            self._triggers(create=True)

    def _triggers(self, create: bool) -> None:
        action = "CREATE TRIGGER" if create else "DROP TRIGGER"
        for name, op in (("incident_events_no_update", "UPDATE"),
                         ("incident_events_no_delete", "DELETE")):
            if create:
                self.db.execute(
                    f"CREATE TRIGGER IF NOT EXISTS {name} BEFORE {op} ON incident_events "
                    f"BEGIN SELECT RAISE(ABORT, 'incident_events_append_only'); END"
                )
            else:
                self.db.execute(f"DROP TRIGGER IF EXISTS {name}")

    # ---- log -----------------------------------------------------------
    def _verify_log(self) -> None:
        if not self.log_path.exists():
            return
        seq = 0
        head = GENESIS
        with open(self.log_path, "r", encoding="utf-8") as fh:
            for lineno, line in enumerate(fh, 1):
                if not line.strip():
                    continue
                try:
                    event = json.loads(line)
                except json.JSONDecodeError as exc:
                    raise AuditChainError(
                        f"línea {lineno}: JSON inválido: {exc}") from exc
                if event.get("seq") != seq + 1:
                    raise AuditChainError(
                        f"línea {lineno}: seq {event.get('seq')} != {seq + 1}")
                if event.get("prev_hash") != head:
                    raise AuditChainError(
                        f"línea {lineno}: prev_hash no coincide")
                body = {k: v for k, v in event.items() if k != "hash"}
                if _digest(body) != event.get("hash"):
                    raise AuditChainError(
                        f"línea {lineno}: hash no coincide")
                seq = event["seq"]
                head = event["hash"]
        self.seq = seq
        self.head_hash = head

    def _append_line(self, event: dict[str, Any]) -> None:
        line = json.dumps(event, sort_keys=True, separators=(",", ":"),
                          ensure_ascii=False) + "\n"
        self._log_fh.write(line)
        self._log_fh.flush()
        os.fsync(self._log_fh.fileno())
        self.seq = event["seq"]
        self.head_hash = event["hash"]

    def _next_event(self, incident_id: str, event_type: str, finding: Finding,
                    occurred_at: str, first_seen: str, last_seen: str,
                    count: int) -> dict[str, Any]:
        event = {
            "seq": self.seq + 1,
            "event_id": f"evt-{uuid.uuid4().hex}",
            "incident_id": incident_id,
            "type": event_type,
            "rule_id": finding.rule_id,
            "severity": finding.severity,
            "stage": finding.stage,
            "device_id": finding.device_id,
            "signal": finding.signal,
            "occurred_at": occurred_at,
            "first_seen": first_seen,
            "last_seen": last_seen,
            "count": count,
            "evidence": finding.evidence,
            "prev_hash": self.head_hash,
        }
        event["hash"] = _digest(event)
        return event

    # ---- operaciones ---------------------------------------------------
    def open_incident(self, incident_id: str, finding: Finding,
                      now_iso: str | None = None) -> dict[str, Any]:
        now_iso = now_iso or utc_now()
        with self.lock, self.db:
            event = self._next_event(incident_id, "opened", finding,
                                     now_iso, now_iso, now_iso, 1)
            self.db.execute(
                """INSERT INTO incident_events
                   (seq, event_id, incident_id, type, rule_id, severity, stage,
                    device_id, signal, occurred_at, first_seen, last_seen,
                    count, evidence_json, prev_hash, event_hash)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (event["seq"], event["event_id"], incident_id, "opened",
                 finding.rule_id, finding.severity, finding.stage,
                 finding.device_id, finding.signal, now_iso, now_iso, now_iso,
                 1, json.dumps(finding.evidence, ensure_ascii=False,
                               separators=(",", ":")),
                 event["prev_hash"], event["hash"]),
            )
            self.db.execute(
                """INSERT INTO incidents
                   (incident_id, rule_id, severity, stage, device_id, signal,
                    status, first_seen, last_seen, count, evidence_json,
                    last_event_seq, resolved_at)
                   VALUES (?,?,?,?,?,?, 'open', ?,?,1,?,?,NULL)""",
                (incident_id, finding.rule_id, finding.severity, finding.stage,
                 finding.device_id, finding.signal, now_iso, now_iso,
                 json.dumps(finding.evidence, ensure_ascii=False,
                            separators=(",", ":")), event["seq"]),
            )
            self._append_line(event)
        return event

    def update_incident(self, incident_id: str, finding: Finding,
                        first_seen: str, count: int,
                        now_iso: str | None = None) -> dict[str, Any]:
        now_iso = now_iso or utc_now()
        with self.lock, self.db:
            event = self._next_event(incident_id, "updated", finding,
                                     now_iso, first_seen, now_iso, count + 1)
            evidence = json.dumps(finding.evidence, ensure_ascii=False,
                                  separators=(",", ":"))
            self.db.execute(
                """INSERT INTO incident_events
                   (seq, event_id, incident_id, type, rule_id, severity, stage,
                    device_id, signal, occurred_at, first_seen, last_seen,
                    count, evidence_json, prev_hash, event_hash)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (event["seq"], event["event_id"], incident_id, "updated",
                 finding.rule_id, finding.severity, finding.stage,
                 finding.device_id, finding.signal, now_iso, first_seen, now_iso,
                 count + 1, evidence, event["prev_hash"], event["hash"]),
            )
            self.db.execute(
                """UPDATE incidents
                   SET severity=?, stage=?, device_id=?, signal=?, last_seen=?,
                       count=?, evidence_json=?, last_event_seq=?
                   WHERE incident_id=?""",
                (finding.severity, finding.stage, finding.device_id,
                 finding.signal, now_iso, count + 1, evidence, event["seq"],
                 incident_id),
            )
            self._append_line(event)
        return event

    def resolve_incident(self, incident_id: str, finding: Finding,
                         first_seen: str, count: int,
                         now_iso: str | None = None) -> dict[str, Any]:
        now_iso = now_iso or utc_now()
        with self.lock, self.db:
            event = self._next_event(incident_id, "resolved", finding,
                                     now_iso, first_seen, now_iso, count)
            evidence = json.dumps(finding.evidence, ensure_ascii=False,
                                  separators=(",", ":"))
            self.db.execute(
                """INSERT INTO incident_events
                   (seq, event_id, incident_id, type, rule_id, severity, stage,
                    device_id, signal, occurred_at, first_seen, last_seen,
                    count, evidence_json, prev_hash, event_hash)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (event["seq"], event["event_id"], incident_id, "resolved",
                 finding.rule_id, finding.severity, finding.stage,
                 finding.device_id, finding.signal, now_iso, first_seen, now_iso,
                 count, evidence, event["prev_hash"], event["hash"]),
            )
            self.db.execute(
                """UPDATE incidents
                   SET status='resolved', last_seen=?, evidence_json=?,
                       last_event_seq=?, resolved_at=?
                   WHERE incident_id=?""",
                (now_iso, evidence, event["seq"], now_iso, incident_id),
            )
            self._append_line(event)
        return event

    # ---- consultas -----------------------------------------------------
    def list_incidents(self, status: str = "all", stage: str | None = None,
                       device_id: str | None = None, signal: str | None = None,
                       rule_id: str | None = None, since: str | None = None,
                       until: str | None = None, limit: int = 100,
                       offset: int = 0) -> list[dict[str, Any]]:
        clauses: list[str] = []
        args: list[Any] = []
        if status in ("open", "resolved"):
            clauses.append("status = ?")
            args.append(status)
        for column, value in (("stage", stage), ("device_id", device_id),
                              ("signal", signal), ("rule_id", rule_id)):
            if value:
                clauses.append(f"{column} = ?")
                args.append(value)
        if since:
            clauses.append("last_seen >= ?")
            args.append(since)
        if until:
            clauses.append("last_seen <= ?")
            args.append(until)
        where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
        limit = max(1, min(int(limit), 500))
        offset = max(0, int(offset))
        with self.lock:
            rows = self.db.execute(
                "SELECT * FROM incidents" + where +
                " ORDER BY last_seen DESC, incident_id DESC LIMIT ? OFFSET ?",
                (*args, limit, offset),
            ).fetchall()
        return [self._incident_row(row) for row in rows]

    def get_incident(self, incident_id: str) -> dict[str, Any] | None:
        with self.lock:
            row = self.db.execute(
                "SELECT * FROM incidents WHERE incident_id=?", (incident_id,)
            ).fetchone()
        return self._incident_row(row) if row else None

    def list_events(self, incident_id: str, limit: int = 200) -> list[dict[str, Any]]:
        with self.lock:
            rows = self.db.execute(
                """SELECT * FROM incident_events WHERE incident_id=?
                   ORDER BY seq ASC LIMIT ?""", (incident_id, limit)
            ).fetchall()
        result = []
        for row in rows:
            item = dict(row)
            item["evidence"] = json.loads(item.pop("evidence_json"))
            result.append(item)
        return result

    def metrics(self) -> dict[str, Any]:
        with self.lock:
            by_status = {row["status"]: row["n"] for row in self.db.execute(
                "SELECT status, COUNT(*) AS n FROM incidents GROUP BY status")}
            by_severity = {row["severity"]: row["n"] for row in self.db.execute(
                "SELECT severity, COUNT(*) AS n FROM incidents WHERE status='open' GROUP BY severity")}
            events = self.db.execute("SELECT COUNT(*) FROM incident_events").fetchone()[0]
        return {"incidents": sum(by_status.values()), "by_status": by_status,
                "open_by_severity": by_severity, "events": events,
                "chain_seq": self.seq, "chain_head": self.head_hash}

    def _incident_row(self, row: sqlite3.Row) -> dict[str, Any]:
        item = dict(row)
        item["evidence"] = json.loads(item.pop("evidence_json"))
        item["open"] = item["status"] == "open"
        return item

    def export_csv(self, status: str = "all", since: str | None = None,
                   until: str | None = None) -> str:
        rows = self.list_incidents(status=status, since=since, until=until,
                                   limit=500)
        out = io.StringIO()
        writer = csv.writer(out)
        writer.writerow(["incident_id", "rule_id", "severity", "stage",
                         "device_id", "signal", "status", "first_seen",
                         "last_seen", "count", "evidence"])
        for row in rows:
            writer.writerow([row["incident_id"], row["rule_id"], row["severity"],
                             row["stage"], row["device_id"], row["signal"],
                             row["status"], row["first_seen"], row["last_seen"],
                             row["count"],
                             json.dumps(row["evidence"], ensure_ascii=False,
                                        separators=(",", ":"))])
        return out.getvalue()

    # ---- reconstruccion ------------------------------------------------
    def rebuild(self) -> dict[str, int]:
        """Reconstruye la proyección desde el log. Uso administrativo."""
        if not self.log_path.exists():
            return {"events": 0, "incidents": 0}
        with self.lock, self.db:
            self._triggers(create=False)
            self.db.execute("DELETE FROM incident_events")
            self.db.execute("DELETE FROM incidents")
            events = 0
            incidents = 0
            with open(self.log_path, "r", encoding="utf-8") as fh:
                for lineno, line in enumerate(fh, 1):
                    if not line.strip():
                        continue
                    event = json.loads(line)
                    body = {k: v for k, v in event.items() if k != "hash"}
                    if _digest(body) != event.get("hash"):
                        raise AuditChainError(f"línea {lineno}: hash no coincide")
                    evidence = json.dumps(event["evidence"], ensure_ascii=False,
                                          separators=(",", ":"))
                    self.db.execute(
                        """INSERT INTO incident_events
                           (seq, event_id, incident_id, type, rule_id, severity,
                            stage, device_id, signal, occurred_at, first_seen,
                            last_seen, count, evidence_json, prev_hash, event_hash)
                           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                        (event["seq"], event["event_id"], event["incident_id"],
                         event["type"], event["rule_id"], event["severity"],
                         event["stage"], event["device_id"], event["signal"],
                         event["occurred_at"], event["first_seen"],
                         event["last_seen"], event["count"], evidence,
                         event["prev_hash"], event["hash"]),
                    )
                    events += 1
                    if event["type"] == "opened":
                        self.db.execute(
                            """INSERT INTO incidents
                               (incident_id, rule_id, severity, stage, device_id,
                                signal, status, first_seen, last_seen, count,
                                evidence_json, last_event_seq, resolved_at)
                               VALUES (?,?,?,?,?,?, 'open', ?,?,?,?,?,NULL)""",
                            (event["incident_id"], event["rule_id"],
                             event["severity"], event["stage"],
                             event["device_id"], event["signal"],
                             event["first_seen"], event["last_seen"],
                             event["count"], evidence, event["seq"]),
                        )
                        incidents += 1
                    elif event["type"] == "updated":
                        self.db.execute(
                            """UPDATE incidents SET severity=?, stage=?,
                               device_id=?, signal=?, last_seen=?, count=?,
                               evidence_json=?, last_event_seq=?
                               WHERE incident_id=?""",
                            (event["severity"], event["stage"],
                             event["device_id"], event["signal"],
                             event["last_seen"], event["count"], evidence,
                             event["seq"], event["incident_id"]),
                        )
                    elif event["type"] == "resolved":
                        self.db.execute(
                            """UPDATE incidents SET status='resolved',
                               last_seen=?, evidence_json=?, last_event_seq=?,
                               resolved_at=? WHERE incident_id=?""",
                            (event["last_seen"], evidence, event["seq"],
                             event["occurred_at"], event["incident_id"]),
                        )
            self._triggers(create=True)
        return {"events": events, "incidents": incidents}

    def close(self) -> None:
        with self.lock:
            try:
                self._log_fh.close()
            finally:
                self.db.close()
