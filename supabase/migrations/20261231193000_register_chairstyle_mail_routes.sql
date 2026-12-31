-- Register ChairStyle's Stalwart accounts with the RomyLabs unified mailbox router.
-- The accounts already exist in Stalwart; this migration wires inbound routing,
-- reply identity, and outbound credential lookup to the central mailbox owner.

BEGIN;

UPDATE public.credential_vault_entries
SET username = 'support@chairstyle.net', updated_at = now()
WHERE product_id = 'barbers_salons'
  AND service = 'Stalwart'
  AND username = 'suppoprt@chairstyle.net';

INSERT INTO public.romylabs_mailboxes
  (email_address, product_id, tenant_id, display_name, outbound_from, inbox_owner, active)
VALUES
  ('romy@chairstyle.net', 'barbers_salons', 'a0000000-0000-0000-0000-000000000001', 'ChairStyle', 'romy@chairstyle.net', 'info@romylabs.com', true),
  ('support@chairstyle.net', 'barbers_salons', 'a0000000-0000-0000-0000-000000000001', 'ChairStyle Support', 'support@chairstyle.net', 'info@romylabs.com', true),
  ('info@chairstyle.net', 'barbers_salons', 'a0000000-0000-0000-0000-000000000001', 'ChairStyle Website Email', 'info@chairstyle.net', 'info@romylabs.com', true)
ON CONFLICT (lower(email_address)) DO UPDATE SET
  product_id = EXCLUDED.product_id,
  tenant_id = EXCLUDED.tenant_id,
  display_name = EXCLUDED.display_name,
  outbound_from = EXCLUDED.outbound_from,
  inbox_owner = EXCLUDED.inbox_owner,
  active = EXCLUDED.active,
  updated_at = now();

COMMIT;
