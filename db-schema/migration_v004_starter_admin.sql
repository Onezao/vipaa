-- Vipaa Starter Admin Migration v004
-- Idempotently anchors the permanent root admin flag for superadmin@topee.top.
-- Safely no-ops when the auth-core `tauth.users` table does not exist yet.

DO $$
DECLARE
  admin_account_id TEXT;
BEGIN
  IF to_regclass('tauth.users') IS NOT NULL THEN
    SELECT u.id::text
      INTO admin_account_id
      FROM tauth.users u
     WHERE lower(u.email) = 'superadmin@topee.top'
       AND u.deleted_at IS NULL
     LIMIT 1;

    IF admin_account_id IS NOT NULL AND length(admin_account_id) <= 12 THEN
      INSERT INTO vipaa.user_profiles (account_id, is_permanent_root_admin)
      VALUES (admin_account_id, TRUE)
      ON CONFLICT (account_id) DO UPDATE
        SET is_permanent_root_admin = TRUE,
            updated_at = NOW();
    END IF;
  END IF;
END $$;
