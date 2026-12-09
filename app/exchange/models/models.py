from dataclasses import dataclass, field
import json

from app.exchange.models.domain import Event, Filing

# A source is described entirely by its sources.json manifest entry now; see
# sources.manifest.SourceManifest, which replaced the Source dataclass that
# used to live here alongside a separate AdapterSpec in adapters/specs.py.


def _code_at(code, idx: int) -> str:
    """One entry's `code`, where `id` is a list of ids sharing a definition.

    `code` mirrors the shape of `id`: a list of the same length beside a list
    of ids, a plain string beside a plain one. Missing entirely gives "", which
    `validate_config` rejects rather than letting an occurrence key be built
    out of nothing.
    """
    if isinstance(code, (list, tuple)):
        return code[idx] if idx < len(code) else ""
    return code or ""


@dataclass(frozen=True)
class Evidence:
    source_id: str
    result_key: list[str]
    key: str
    true_keys: list[str] | None = field(default_factory=list)

@dataclass
class ObligationDefinition:
    type: str
    name: str
    deadline: int
    time_period: str
    regulation: str
    evidence: dict[str, Evidence]

@dataclass
class EventDefinition:
    type: str
    name: str
    evidence: dict[str, Evidence]
    obligations: dict[str, ObligationDefinition]
    #: A short, unique, filename-safe abbreviation of `type` - `agm`, `bmfr`.
    #: Half of the occurrence key (`ev_bmfr_20250812T1430`), which is a primary
    #: key and lives in evidence file paths, so it must stay short and inside
    #: secure_filename's alphabet. `validate_config` enforces both.
    code: str = ""

    @staticmethod
    def load_events_from_file(file_path: str):
        with open(file_path, 'r') as file:
            data = json.load(file)
        events: dict[str, EventDefinition] = {}
        for event in data:
            if isinstance(event['id'], list):
                for idx, event_id in enumerate(event['id']):
                    evidence = {}
                    for key, value in event.get('evidence', {}).items():
                        evidence[key] = Evidence(source_id=value['source_id'],
                                                 result_key=value['result_key'],
                                                 true_keys=value.get('true_keys', []),
                                                 key=value['key'])
                        obligations = {}
                        for obligation in event['obligations']:
                            deadline = obligation['deadlines'][idx]
                            if deadline is None:
                                continue
                            obligation_evidence = {}
                            for e_key, e_value in obligation.get('evidence', {}).items():
                                obligation_evidence[e_key] = Evidence(source_id=e_value['source_id'],
                                                                      result_key=e_value['result_key'],
                                                                      true_keys=e_value.get('true_keys', []),
                                                                      key=e_value['key'])
                            obligations[obligation['id']] = ObligationDefinition(type=obligation['id'],
                                                                    name=obligation['name'],
                                                                    deadline=deadline,
                                                                    time_period=obligation['time_period'],
                                                                    regulation=obligation['regulation'],
                                                                    evidence=obligation_evidence)
                    new_event = EventDefinition(type=event_id,
                                name=event['name'][idx],
                                evidence=evidence,
                                obligations=obligations,
                                code=_code_at(event.get('code'), idx))
                    events[event_id] = new_event
            else:
                evidence = {}
                for key, value in event.get('evidence', {}).items():
                    evidence[key] = Evidence(source_id=value['source_id'],
                                             result_key=value['result_key'],
                                             true_keys=value.get('true_keys', []),
                                             key=value['key'])
                obligations = {}
                for obligation in event['obligations']:
                    obligation_evidence = {}
                    for e_key, e_value in obligation.get('evidence', {}).items():
                        obligation_evidence[e_key] = Evidence(source_id=e_value['source_id'],
                                                              result_key=e_value['result_key'],
                                                              true_keys=e_value.get('true_keys', []),
                                                              key=e_value['key'])
                    obligations[obligation['id']] = ObligationDefinition(type=obligation['id'],
                                                            name=obligation['name'],
                                                            deadline=obligation['deadlines'],
                                                            time_period=obligation['time_period'],
                                                            regulation=obligation['regulation'],
                                                            evidence=obligation_evidence)
                new_event = EventDefinition(type=event['id'],
                            name=event['name'],
                            evidence=evidence,
                            obligations=obligations,
                            code=event.get('code') or "")
                events[event['id']] = new_event
        return events
    
class STATUS:
    PENDING = "pending"
    FILED = "filed"
    NOT_FILED = "not_filed"
    LATE = "late"
    NOT_IMPLEMENTED = "not_implemented"
    PRESENT = "present"
    ABSENT = "absent"
    #: We could not collect the source this obligation is checked against, so
    #: we do not know. Distinct from NOT_FILED, which is a positive finding
    #: that the company did not file, and from NOT_IMPLEMENTED, which says no
    #: source exists for this obligation at all.
    UNVERIFIED = "unverified"

    def to_string(status):
        switcher = {
            STATUS.PENDING: "PENDING",
            STATUS.FILED: "FILED",
            STATUS.NOT_FILED: "NOT FILED",
            STATUS.NOT_IMPLEMENTED: "NOT IMPLEMENTED",
            STATUS.LATE: "LATE",
            STATUS.PRESENT: "PRESENT",
            STATUS.ABSENT: "ABSENT",
            STATUS.UNVERIFIED: "COULD NOT VERIFY"
        }
        if status in switcher:
            return switcher[status]
        else:
            return "UNKNOWN"

# The `Company`/`Event`/`Filing` imports above are deliberate re-exports that
# checker.py, extract.py and services/ import from here.
