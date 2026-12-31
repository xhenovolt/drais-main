import React from 'react';
import Link from 'next/link';
import ControlDoc, { Box, Table, SeeAlso } from '../ControlDoc';

export default function Page() {
  return (
    <ControlDoc slug="operate-money">
      <p>
        Everything schools pay lands in one MarzPay account. Three things take money out of it: withdrawals, bills and airtime,
        and staff pay.
      </p>

      <h2>Before anyone can withdraw</h2>
      <ol>
        <li>Give the person <b>Withdraw money</b> or <b>Pay bills</b> under <Link href="/control/operators">Operators</Link>.</li>
        <li>Under <Link href="/control/wallet">Balance &amp; Withdrawals</Link>, approve the phone number or bank account the money may go to. DRAIS asks whose it is and shows you the name first.</li>
        <li>Set that person&apos;s limits on the same page.</li>
      </ol>
      <p>Only a super admin can do steps 2 and 3.</p>

      <h2>Limits</h2>
      <Table
        head={['Limit', 'Example']}
        rows={[
          ['Most per withdrawal', 'UGX 200,000 at a time'],
          ['Share of the balance', 'At most 30% of the money that is free right now'],
          ['Per day', 'UGX 300,000'],
          ['Per month', 'UGX 900,000'],
        ]}
      />
      <ul>
        <li><b>The lowest one always decides.</b> With UGX 500,000 free and a 30% share, the example person can take UGX 150,000.</li>
        <li>Withdrawals, bills and airtime count together.</li>
        <li>Someone without limits can take out nothing. A super admin without limits is held back only by the balance.</li>
        <li>Nobody can change their own limits, super admins included.</li>
      </ul>

      <h2>Fees</h2>
      <p>
        MarzPay&apos;s fee is taken from the balance on top of the amount, and shown before you confirm. For a phone the exact fee
        comes from MarzPay. For a bank, and for the UGX 1,200 charge on a bill, DRAIS uses the prices MarzPay published in
        December 2026. If MarzPay changes them, the amount shown will be out of date until DRAIS is updated.
      </p>

      <h2>If a withdrawal looks stuck</h2>
      <Table
        head={['It says', 'What to do']}
        rows={[
          ['Being sent', <>Wait. DRAIS keeps asking MarzPay. The amount stays set aside, so nobody can spend it twice.</>],
          ['Needs review', <>Look for it in the MarzPay dashboard. If it is there, leave it and refresh. If it is not there, a super admin can press <b>Mark as not sent</b>.</>],
        ]}
      />
      <Box kind="warning" title="Do not simply send it again">
        <p>
          When the answer from MarzPay is lost, the money may already have left. DRAIS never sends the same withdrawal twice by
          itself. Look in the MarzPay dashboard before you start another.
        </p>
      </Box>

      <h2>Bills and airtime</h2>
      <p>
        <Link href="/control/bills">Bills &amp; Airtime</Link> pays electricity (LIGHT), water (NWSC), DStv and GOtv, and buys airtime and data. Check the customer
        name it shows before you pay. After buying electricity, the code to type into the meter appears in the list below. If it
        is late, DRAIS keeps asking for it. MarzPay must enable these services on your account first.
      </p>

      <h2>Paying staff</h2>
      <p>On <Link href="/control/pay">Pay</Link>, a super admin chooses a person and an amount, then one of two ways:</p>
      <ul>
        <li><b>Send it now.</b> It goes straight to their approved account and counts toward your own limits.</li>
        <li><b>Add to their balance.</b> They withdraw it themselves, whole or in parts, from the same page. The company pays the fee.</li>
      </ul>
      <p>
        Their account is the approved number or bank account marked as belonging to them. Nobody can add pay for themselves.
        Every person in the Control Center sees only their own pay.
      </p>

      <h2>Password or authenticator code</h2>
      <p>
        Money leaving always needs the person&apos;s Control Center password. A super admin can also ask for an authenticator
        code, under <Link href="/control/settings">Settings</Link>. Set up your own app first, or you will be unable to pay until you do.
      </p>
      <SeeAlso slugs={['operate-access', 'operate-subscriptions', 'payments']} />
    </ControlDoc>
  );
}
