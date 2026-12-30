-- 069 - Card payments (MarzPay). A card payment is an online_payments row whose network is 'card'.
--
-- pay_url : MarzPay's own page where the payer types the card. DRAIS never sees a card number.
--
-- Safe to run before or after the deploy: the application adds the same column if it is missing.
--
-- ROLLBACK:
--   ALTER TABLE online_payments DROP COLUMN pay_url;

ALTER TABLE online_payments ADD COLUMN IF NOT EXISTS pay_url TEXT DEFAULT NULL;
