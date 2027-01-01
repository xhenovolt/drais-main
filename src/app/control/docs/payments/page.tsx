import React from 'react';
import Link from 'next/link';
import ControlDoc, { Box, Source, Table, Diagram, SeeAlso } from '../ControlDoc';

export default function Page() {
  return (
    <ControlDoc slug="payments">
      <p>
        How money enters and leaves DRAIS. The code is small on purpose: one service takes money, one ledger sends it, and the
        decisions are pure functions with tests. This is <strong>not</strong> school fees; those are in{' '}
        <Link href="/control/docs/module-finance">Finance</Link>.
      </p>

      <h2>The folders</h2>
      <Table
        head={['Folder', 'Owns']}
        rows={[
          [<code>src/lib/payments</code>, <>Taking mobile money and cards. <code>marzpay.ts</code> is the only file that talks to MarzPay; <code>purposes.ts</code> says what a payment buys.</>],
          [<code>src/lib/subscriptions</code>, <>Active, grace and expired; renewals; reminders; what an expired school may still call.</>],
          [<code>src/lib/machines</code>, <>Which attendance machines count, claiming one, the extra fee, scans kept while stopped.</>],
          [<code>src/lib/wallet</code>, <>Withdrawals, bills, airtime and staff pay, on one ledger with one set of limits.</>],
        ]}
      />

      <h2>Money coming in</h2>
      <Diagram caption="A callback or a browser can only make DRAIS look. It never proves a payment.">
{`  startPayment()  row saved first, then MarzPay is asked
        │
  approved on the phone, or on MarzPay's card page
        │
  callback · open page · schedule · Recheck ──▶ settle: ask MarzPay with our keys
        │
  completed + live + UGX + exact amount?  no ──▶ wait, failed or review
        │ yes
  ONE transaction, row locked:  successful + fulfil() + audit`}
      </Diagram>
      <Box kind="invariant" title="Exactly once">
        <p>
          <code>fulfil</code> runs on the connection of the transaction that marks the payment successful, so both are saved or neither is. It must use only that
          connection, and must throw if it cannot deliver. <code>successful</code> is final: nothing moves a payment out of it.
        </p>
      </Box>
      <Table
        head={['Status', 'May become']}
        rows={[
          [<code>initiated</code>, <>pending, successful, failed, expired, review</>],
          [<code>pending</code>, <>successful, failed, expired, review</>],
          [<code>expired</code>, <>successful, failed, review. The money can still arrive.</>],
          [<><code>failed</code>, <code>review</code></>, <>Changed only by a fresh answer from MarzPay.</>],
        ]}
      />
      <p>
        A start that gets no answer stays open and is found again by our own reference. Only a clear refusal (a 4xx) counts as
        failed, because after a timeout the prompt may already be on the phone.
      </p>

      <h2>Selling something new</h2>
      <ol>
        <li>Add an entry to <code>PURPOSES</code>: a label, <code>fulfil</code> and the confirmation SMS.</li>
        <li>Write a route that works out the price on the server and calls <code>startPayment</code>. Never take a price from the browser.</li>
        <li>Test the price and date rules as pure functions.</li>
      </ol>

      <h2>Money going out</h2>
      <Box kind="invariant">
        <p>
          The withdrawal is written down <strong>before</strong> MarzPay is asked, under a lock that also covers reading the balance and
          the limits. If the answer is lost it stays open, keeps counting toward the limits, and is looked up later. It is never sent
          a second time.
        </p>
      </Box>
      <ul>
        <li><code>effectiveLimit</code> returns the lowest of the limits, MarzPay&apos;s maximum and the free balance, and says which one decided.</li>
        <li>Bills and airtime ask MarzPay again for the account name and package price. If either differs from what the person confirmed, nothing is paid.</li>
        <li>The account holder&apos;s name is checked again before a bank or phone transfer.</li>
        <li><code>reauthenticate</code> asks for the password every time, and for a code when the setting is on.</li>
      </ul>

      <h2>Gates</h2>
      <Table
        head={['Gate', 'If it cannot decide']}
        rows={[
          [<><code>blockedWhileExpired</code>, for changes by an expired school</>, <>It is a pure rule on the address and method. Paying and looking always pass.</>],
          [<><code>machineGate</code>, asked by every way in for scans</>, <>The scan is let through. Losing a school&apos;s attendance is worse than counting a day too many.</>],
        ]}
      />

      <h2>Tables and settings</h2>
      <p>
        Migrations <code>062</code> to <code>071</code> in <code>database/migrations/tidb</code>. Each folder&apos;s <code>schema.ts</code> also creates its tables on first use. The switches are
        rows in the platform settings: <code>card_payments</code>, <code>machine_subscription_rule</code>, <code>machine_fee_ugx</code>, <code>subscription_sms_reminders</code>,{' '}
        <code>subscription_stop_expired_sms</code>, <code>subscription_sms_confirmation</code>. The confirmation messages are kept in <code>subscription_confirmations</code> (migration <code>076</code>), one for each school, plan and end date.
      </p>

      <h2>Testing</h2>
      <p>
        <code>npx tsx --test src/lib/payments/__tests__/*.test.mjs</code>, and the same for <code>wallet</code>, <code>subscriptions</code> and <code>machines</code>. Never test against live MarzPay: point{' '}
        <code>MARZPAY_BASE_URL</code> at a local stand-in.
      </p>

      <Source path="src/lib/payments/service.ts">Read the comment at the top first.</Source>
      <Source path="src/lib/wallet/service.ts">The ledger, its lock and the follow-up.</Source>
      <SeeAlso slugs={['operate-money', 'operate-subscriptions', 'module-control', 'security']} />
    </ControlDoc>
  );
}
