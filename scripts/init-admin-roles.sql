-- Mevcut kurulumda bir kez çalıştırılır. owner_id ve admin_id doğrulanmış üye kimlikleridir.
-- psql -X -v ON_ERROR_STOP=1 -v owner_id=... -v admin_id=... -f scripts/init-admin-roles.sql
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '10s';
-- Alan varsa dur. Önceden verilmiş veya kaldırılmış yetkileri değiştirme.
ALTER TABLE public.members ADD COLUMN admin_role TEXT NOT NULL DEFAULT 'member';
UPDATE public.members SET admin_role = 'owner' WHERE id = :'owner_id';
UPDATE public.members SET admin_role = 'admin' WHERE id = :'admin_id';
DO $$
BEGIN
    IF (SELECT count(*) FROM public.members WHERE admin_role = 'owner') <> 1 OR
       (SELECT count(*) FROM public.members WHERE admin_role = 'admin') <> 1 THEN
        RAISE EXCEPTION 'İki farklı mevcut hesabı doğrulayın';
    END IF;
END $$;
COMMIT;
