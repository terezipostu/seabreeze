-- Only the DB role running the installer can use this private helper.
-- Never replace an existing schema or grant application privileges.
DO $install$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('seabreeze-install-registration-v1'));
  IF pg_catalog.to_regnamespace('sb_registration') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_namespace n JOIN pg_catalog.pg_proc p ON p.pronamespace = n.oid
      WHERE n.nspname = 'sb_registration' AND n.nspowner = current_user::regrole
        AND p.proowner = n.nspowner AND p.proname = 'reserve_v1'
        AND p.provolatile = 'v' AND NOT p.prosecdef
        AND pg_catalog.obj_description(p.oid, 'pg_proc') = 'sb-registration-v1:' || pg_catalog.md5(p.prosrc)
        AND p.oid = pg_catalog.to_regprocedure('sb_registration.reserve_v1(text,boolean)')
    ) THEN
      RAISE EXCEPTION 'Existing registration schema left untouched';
    END IF;
    RETURN;
  END IF;
  CREATE SCHEMA sb_registration;
  REVOKE ALL ON SCHEMA sb_registration FROM PUBLIC;

  -- Each command inside a VOLATILE function at READ COMMITTED gets a fresh
  -- snapshot. In particular, do not move the lookups into the caller's CTE:
  -- it cannot see transactions that commit while waiting for these locks.
  CREATE FUNCTION sb_registration.reserve_v1(invoice_key text, open_cargo boolean)
    RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY INVOKER
    SET search_path = pg_catalog, pg_temp
  AS $guard$
  DECLARE
    previous_id integer;
    cargo_number integer;
  BEGIN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION 'Registration requires read committed';
    END IF;
    IF invoice_key IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('invoice:' || invoice_key, 760033));
      SELECT id INTO previous_id FROM public.records
        WHERE operation_type = 'invoice' AND status <> 'cancelled'
          AND lower(document_no) = invoice_key ORDER BY id DESC LIMIT 1;
      IF FOUND THEN
        RAISE EXCEPTION 'duplicate invoice' USING ERRCODE = 'SB409', DETAIL = previous_id::text;
      END IF;
    END IF;
    IF open_cargo THEN
      PERFORM pg_advisory_xact_lock(760033);
      SELECT coalesce(max(number), 0) + 1 INTO cargo_number FROM public.warehouse_cargo;
    END IF;
    RETURN cargo_number;
  END
  $guard$;
  REVOKE ALL ON FUNCTION sb_registration.reserve_v1(text, boolean) FROM PUBLIC;
  -- A changed or unrelated implementation must fall back to the original path.
  EXECUTE pg_catalog.format('COMMENT ON FUNCTION sb_registration.reserve_v1(text,boolean) IS %L',
    (SELECT 'sb-registration-v1:' || pg_catalog.md5(prosrc) FROM pg_catalog.pg_proc
      WHERE oid = 'sb_registration.reserve_v1(text,boolean)'::regprocedure));
END
$install$;
