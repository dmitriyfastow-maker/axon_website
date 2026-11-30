-- VAXO AI Reserve Management (30.11.2026): the AI limit lives for the paid period, which starts at the moment of payment.
ALTER TABLE invoices ADD COLUMN paid_at TEXT;
UPDATE invoices SET paid_at = at WHERE status = 'paid' AND paid_at IS NULL;
