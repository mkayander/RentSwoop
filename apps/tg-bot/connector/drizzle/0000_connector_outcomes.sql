CREATE TABLE connector_outcomes (
  recorded_ms INTEGER NOT NULL,
  label TEXT NOT NULL CHECK (label IN (
    'invalid',
    'journal_status probe', 'journal_status merge', 'journal_status direct', 'journal_status unconfirmed',
    'journal_read more', 'journal_read last', 'journal_read unconfirmed',
    'journal_append committed', 'journal_append unchanged', 'journal_append unconfirmed'
  ))
);
