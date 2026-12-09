DO $migration$
DECLARE
    old_name TEXT := 'CustomerMoneyLedgerEntry_sourceOperation_sourceRecordId_typ_key';
    desired_name TEXT := 'CustomerMoneyLedgerEntry_sourceOperation_sourceRecordId_type_ke';
    old_exists BOOLEAN;
    desired_exists BOOLEAN;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = '"CustomerMoneyLedgerEntry"'::regclass AND conname = old_name
    ) INTO old_exists;
    SELECT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = '"CustomerMoneyLedgerEntry"'::regclass AND conname = desired_name
    ) INTO desired_exists;

    IF old_exists AND NOT desired_exists THEN
        ALTER TABLE "CustomerMoneyLedgerEntry"
            RENAME CONSTRAINT "CustomerMoneyLedgerEntry_sourceOperation_sourceRecordId_typ_key"
            TO "CustomerMoneyLedgerEntry_sourceOperation_sourceRecordId_type_ke";
    ELSIF NOT desired_exists THEN
        RAISE EXCEPTION 'Expected Customer Money source uniqueness constraint is missing.';
    END IF;
END
$migration$;
