"""Diagnostic-only entry point. Retain A's public result text with unknown provenance."""
import re

import bridge

app = bridge.app
_summary = bridge.evidence_summary


def evidence_summary(item):
    row = _summary(item)
    series = (bridge.active or {}).get('series', '')
    if (re.fullmatch(r'stage51-stability-[a-z]{1,2}-diagnostic2-baseline-(speed|balanced|quality)', series)
            and row['url'] and row['kind'] is None and row['status'] is None
            and isinstance(item.get('content'), str)):
        # A can return a snippet or an LLM summary. Neither is a verified original quote.
        row['legacy_context'] = item['content']
    return row


bridge.evidence_summary = evidence_summary
