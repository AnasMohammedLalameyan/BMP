from app.exchange.models.models import Event, EventDefinition, Filing, STATUS
from app.exchange.models.domain import Obligation
from app.exchange.sources import SourceManifest
from app.exchange.util import get_indian_now, ensure_indian

#: Statuses that assert wrongdoing purely from an absence of evidence. If the
#: source could not be collected, "no evidence" means "we did not look" - so
#: these downgrade to UNVERIFIED. LATE is absent on purpose: it comes from a
#: filing we did see, so a failed run elsewhere does not weaken it.
STATUSES_ASSERTED_FROM_ABSENCE = frozenset({STATUS.NOT_FILED, STATUS.ABSENT})


class Checker:
    def __init__(self, source_list: list[SourceManifest], event_definitions: dict[str, EventDefinition],
                 unverified_sources: frozenset[str] = frozenset()):
        self.source_list = source_list
        self.event_definitions = event_definitions
        self.unverified_sources = unverified_sources

    def check_obligations(self, event: Event, obligation: Obligation, filings: list[Filing]) -> Obligation:
        event_def = self.event_definitions.get(event.event_type)
        obligation_def = event_def.obligations.get(obligation.obligation_type)
        status = obligation.status
        if ensure_indian(get_indian_now()) < ensure_indian(obligation.due_at):
            status = STATUS.PENDING
        for filing in filings:
            obligation.evidence_filings.append(filing)
            obligation_checking = obligation.due_at
            filing_datetime_column = obligation_def.evidence[filing.exchange].key
            if filing_datetime_column == 'filing_dissemination_datetime':
                filing_datetime = filing.filing_dissemination_datetime
            elif filing_datetime_column == 'filing_submission_datetime':
                filing_datetime = filing.filing_submission_datetime
            elif filing_datetime_column:
                key = filing_datetime_column
                filing_datetime = filing.file_metadata.get(key)
                obligation_checking = event.event_metadata.get(key)
                if filing_datetime == obligation_checking:
                    status = STATUS.PRESENT
                    break
                else:
                    status = STATUS.ABSENT
                    continue
            else:
                continue
            obligation_checking = ensure_indian(obligation_checking)
            filing_datetime = ensure_indian(filing_datetime)
            if obligation_checking >= filing_datetime:
                status = STATUS.FILED
                break
            elif filing_datetime > obligation_checking:
                status = STATUS.LATE
        obligation.status = self._downgrade_if_unverified(event, obligation_def, status)
        return obligation

    def _downgrade_if_unverified(self, event: Event, obligation_def, status: str) -> str:
        """Refuse to report a violation we inferred from evidence we never
        managed to collect."""
        if status not in STATUSES_ASSERTED_FROM_ABSENCE:
            return status
        evidence = (obligation_def.evidence or {}).get(event.exchange)
        if evidence and evidence.source_id in self.unverified_sources:
            return STATUS.UNVERIFIED
        return status
