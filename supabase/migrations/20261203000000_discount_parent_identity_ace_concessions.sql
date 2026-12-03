ALTER TABLE students
  ADD COLUMN IF NOT EXISTS parent_name TEXT;

ALTER TABLE applicants
  ADD COLUMN IF NOT EXISTS parent_name TEXT;

ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS discount_reason TEXT;

CREATE OR REPLACE FUNCTION public.commit_cashier_checkout(
  p_client_transaction_id uuid,
  p_request jsonb,
  p_transaction jsonb,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_issuances jsonb DEFAULT '[]'::jsonb,
  p_stock_changes jsonb DEFAULT '[]'::jsonb,
  p_ledger_entries jsonb DEFAULT '[]'::jsonb,
  p_fee_update jsonb DEFAULT NULL,
  p_applicant_payment jsonb DEFAULT NULL,
  p_ledger_updates jsonb DEFAULT '[]'::jsonb,
  p_mark_applicant_eligible integer DEFAULT NULL,
  p_performed_by text DEFAULT 'Cashier'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  checkout_result jsonb;
BEGIN
  IF p_request->>'kind' IN ('FEE_PAYMENT', 'BUNDLE_BALANCE_PAYMENT') THEN
    p_transaction := p_transaction ||
      jsonb_build_object('type', 'FEES_CASH_COLLECTION');
  END IF;

  checkout_result := public.commit_cashier_checkout_impl(
    p_client_transaction_id,
    p_request,
    p_transaction,
    p_items,
    p_issuances,
    p_stock_changes,
    p_ledger_entries,
    p_fee_update,
    p_applicant_payment,
    p_ledger_updates,
    p_mark_applicant_eligible,
    p_performed_by
  );

  IF NOT COALESCE((checkout_result->>'duplicate')::boolean, false)
    AND NULLIF(BTRIM(p_transaction->>'discount_reason'), '') IS NOT NULL THEN
    UPDATE transactions
    SET discount_reason = BTRIM(p_transaction->>'discount_reason')
    WHERE transaction_id = (checkout_result->>'transaction_id')::integer;
  END IF;

  RETURN checkout_result;
END;
$$;

CREATE TEMP TABLE ace_fee_adjustment_targets AS
SELECT DISTINCT ON (sf.student_id)
  sf.id AS fee_id,
  sf.student_id,
  sf.fee_type_id,
  ft.name AS fee_name
FROM student_fees sf
JOIN fee_types ft ON ft.id = sf.fee_type_id
JOIN school_settings settings ON settings.id = 1
WHERE sf.student_id IN ('OIS-081', 'OIS-009')
  AND ft.fee_category = 'standard'
  AND ft.name ~* '(^|[^[:alpha:]])A[.]?C[.]?E[.]?([^[:alpha:]]|$)'
  AND (
    (sf.amount_due = 90000 AND COALESCE(sf.discount_amount, 0) = 0)
    OR (sf.amount_due = 85000 AND COALESCE(sf.discount_amount, 0) >= 5000)
  )
  AND (
    ft.academic_session IS NULL
    OR ft.academic_session = COALESCE(settings.academic_session, '2026/2027')
  )
  AND (
    ft.term IS NULL
    OR ft.term = COALESCE(settings.current_term, 'First Term')
  )
ORDER BY
  sf.student_id,
  (ft.academic_session = COALESCE((SELECT academic_session FROM school_settings WHERE id = 1), '2026/2027')) DESC,
  (ft.term = COALESCE((SELECT current_term FROM school_settings WHERE id = 1), 'First Term')) DESC,
  sf.id DESC;

DO $$
DECLARE
  missing_students text[];
BEGIN
  SELECT array_agg(target.student_id)
  INTO missing_students
  FROM (VALUES ('OIS-081'), ('OIS-009')) AS target(student_id)
  WHERE NOT EXISTS (
    SELECT 1
    FROM ace_fee_adjustment_targets
    WHERE ace_fee_adjustment_targets.student_id = target.student_id
  );

  IF missing_students IS NOT NULL THEN
    RAISE EXCEPTION
      'Could not safely locate the current ₦90,000 ACE fee for student(s): %',
      array_to_string(missing_students, ', ');
  END IF;
END;
$$;

UPDATE student_fees sf
SET amount_due = 85000,
    discount_amount = COALESCE(sf.discount_amount, 0) + 5000
FROM ace_fee_adjustment_targets target
WHERE sf.id = target.fee_id
  AND sf.amount_due = 90000
  AND COALESCE(sf.discount_amount, 0) = 0;

DELETE FROM ledger_entries
WHERE student_id IN ('OIS-081', 'OIS-009')
  AND entry_type = 'debit'
  AND transaction_id IS NULL
  AND (
    fee_type_name LIKE 'Class Fee — %'
    OR fee_type_name LIKE 'Arrears B/F — %'
  );

INSERT INTO ledger_entries (
  student_id, entry_type, fee_type_name, amount, academic_term
)
SELECT
  sf.student_id,
  'debit',
  CASE
    WHEN (
      (ft.academic_session IS NOT NULL
        AND ft.academic_session <> COALESCE(settings.academic_session, '2026/2027'))
      OR (ft.term IS NOT NULL
        AND ft.term <> COALESCE(settings.current_term, 'First Term'))
    )
    THEN 'Arrears B/F — ' || ft.name ||
      CASE
        WHEN NULLIF(concat_ws(' · ', ft.academic_session, ft.term), '') IS NOT NULL
        THEN ' (' || concat_ws(' · ', ft.academic_session, ft.term) || ')'
        ELSE ''
      END
    ELSE 'Class Fee — ' || ft.name || ' Remaining Balance'
  END,
  GREATEST(0, sf.amount_due - sf.amount_paid),
  ft.term
FROM student_fees sf
JOIN fee_types ft ON ft.id = sf.fee_type_id
JOIN school_settings settings ON settings.id = 1
WHERE sf.student_id IN ('OIS-081', 'OIS-009')
  AND GREATEST(0, sf.amount_due - sf.amount_paid) > 0;

INSERT INTO ledger_entries (
  student_id, entry_type, fee_type_name, amount
)
SELECT
  target.student_id,
  'debit',
  'ACE Fee Original Bill Adjustment',
  5000
FROM ace_fee_adjustment_targets target
WHERE NOT EXISTS (
  SELECT 1
  FROM ledger_entries entry
  WHERE entry.student_id = target.student_id
    AND entry.entry_type = 'debit'
    AND entry.fee_type_name = 'ACE Fee Original Bill Adjustment'
    AND entry.amount = 5000
    AND entry.transaction_id IS NULL
);

INSERT INTO ledger_entries (
  student_id, entry_type, fee_type_name, amount
)
SELECT
  target.student_id,
  'credit',
  'ACE Fee Concession',
  5000
FROM ace_fee_adjustment_targets target
WHERE NOT EXISTS (
  SELECT 1
  FROM ledger_entries entry
  WHERE entry.student_id = target.student_id
    AND entry.entry_type = 'credit'
    AND entry.fee_type_name = 'ACE Fee Concession'
    AND entry.amount = 5000
    AND entry.transaction_id IS NULL
);

UPDATE students student
SET current_fees_owed =
  COALESCE((
    SELECT SUM(GREATEST(0, fee.amount_due - fee.amount_paid))
    FROM student_fees fee
    WHERE fee.student_id = student.student_id
  ), 0)
  + COALESCE((
    SELECT SUM(entry.amount)
    FROM ledger_entries entry
    WHERE entry.student_id = student.student_id
      AND entry.entry_type = 'debit'
      AND (
        entry.fee_type_name ILIKE '%Remaining Balance%'
        OR entry.fee_type_name ILIKE '%Outstanding Balance Forward%'
      )
      AND entry.fee_type_name NOT LIKE 'Class Fee — %'
  ), 0),
  updated_at = now()
WHERE student.student_id IN ('OIS-081', 'OIS-009');

DROP TABLE ace_fee_adjustment_targets;
