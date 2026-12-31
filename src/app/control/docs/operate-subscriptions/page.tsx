import React from 'react';
import Link from 'next/link';
import ControlDoc, { Box, Table, SeeAlso } from '../ControlDoc';

export default function Page() {
  return (
    <ControlDoc slug="operate-subscriptions">
      <h2>What happens to a school over time</h2>
      <Table
        head={['Stage', 'When', 'What the school can do']}
        rows={[
          ['Active', 'Up to and including the end date', 'Everything in its plan.'],
          ['Grace', 'The 7 days after the end date', 'Everything still works. A banner asks them to renew.'],
          ['Expired', 'From the 8th day', <>Sign in, look, download and pay. Nothing can be changed. They see the subscription page when they sign in.</>],
          ['Expired over 180 days', 'Later', <>The same. The school is only flagged for you. <b>DRAIS never deletes a school by itself.</b></>],
        ]}
      />
      <p>All dates are days in Uganda. A school without an end date never expires.</p>

      <h2>Online prices</h2>
      <p>
        In <Link href="/control/plans">Plans</Link>, open <b>Edit</b> and fill in the online price for a month, a term (4 months) or a
        year. Schools are offered only the ones you fill in. A price you change later does not touch payments already started.
      </p>
      <p>
        The installation fee is added once, for a school buying for the first time after its free trial. A school you set up
        yourself, or that already has an end date, a bill or a payment, is not charged it.
      </p>

      <h2>Themes</h2>
      <p>
        Each school chooses its own look in Settings, School Theme, and only that school changes. In{' '}
        <Link href="/control/plans">Plans</Link>, press <b>Themes</b> on a plan to allow only some of the colour sets. Until you do, every
        one is allowed. DRAIS Blue is always included, and a school keeps the colours it already uses until it changes them.
        Each person can still change their own screen in Appearance.
      </p>

      <h2>How the Control Center and the login pages look</h2>
      <ul>
        <li><Link href="/control/theme">Theme</Link> changes the Control Center for every operator. No school is touched. The light, dark and contrast button at the top is still each operator&apos;s own.</li>
        <li><Link href="/control/login-design">Login Pages &amp; Greetings</Link> changes the login and sign-up pages for everyone. Check the computer and phone previews, then press <b>Publish</b>. <b>Save draft</b> keeps your work without showing it to anyone.</li>
        <li>The last ten versions are kept. <b>Bring back</b> makes one live again, and <b>Use the original pages</b> removes the design.</li>
        <li><b>Greetings</b> on the same page: the login page wishes people a happy New Year, Christmas, Easter, Eid and the national days by itself. Untick the ones you do not want, or add your own message with dates.</li>
        <li>Signing in itself never changes. Operators other than super admins need the Theme &amp; Login Pages permission.</li>
      </ul>

      <h2>When a school pays</h2>
      <ul>
        <li>Paying early, or during the grace period, adds time after the current end date. No days are lost.</li>
        <li>Paying after expiry starts the new time that day.</li>
        <li>A different plan starts when the current time ends. For a trial or an expired school it starts at once.</li>
        <li>An expired school works again as soon as the payment is confirmed. Nobody has to press anything.</li>
      </ul>
      <p>Schools pay from their own <b>Subscription</b> page. Their administrator, head teacher, director or bursar can pay.</p>

      <h2>Extending a school yourself</h2>
      <p>
        Open the school under <Link href="/control/schools">Schools</Link>. Use <b>+30d</b>, <b>+90d</b> or <b>+365d</b>, or set the date and save. To record
        cash or a bank deposit, generate an invoice there and record the payment. Every change is in the audit log.
      </p>

      <h2>Reminders</h2>
      <p>
        Schools are reminded 14, 7, 3 and 1 days before the end, when it ends, and when changes stop. These appear inside DRAIS.
        A super admin can switch on <b>Text message reminders</b> under <Link href="/control/subscriptions">Subscriptions</Link> to send them by SMS too.
      </p>

      <h2>Looking for a payment</h2>
      <p>Search <Link href="/control/payments">Payments</Link> by school, receipt number or phone. Open it to see each step.</p>
      <Table
        head={['It says', 'Meaning', 'What to do']}
        rows={[
          ['Waiting for approval', 'The school has not approved it on the phone yet, or MarzPay has not answered.', 'Wait. DRAIS keeps asking for up to 72 hours.'],
          ['Paid', 'MarzPay confirmed the money, and what was bought has been added.', 'Nothing.'],
          ['Not completed', 'It was refused or cancelled.', 'The school can try again.'],
          ['Not approved in time', 'No approval within 30 minutes.', <>Nothing. If the money does arrive later it is still added. Use <b>Recheck with MarzPay</b> if the school was charged.</>],
          ['Needs your review', "MarzPay's answer does not match what was asked for, for example another amount.", <>Compare it with the MarzPay dashboard, then <b>Recheck with MarzPay</b>. Nothing was added.</>],
        ]}
      />
      <Box kind="invariant" title="Never add time because of a screenshot">
        <p>
          A message on a phone is not proof. DRAIS adds what was bought only after asking MarzPay directly. If the school was
          charged, <b>Recheck with MarzPay</b> finds the payment. You can also give it MarzPay&apos;s transaction ID.
        </p>
      </Box>

      <h2>Card payments</h2>
      <p>
        Ask MarzPay to enable cards on your account, then switch on <b>Schools can pay by card</b> under Payments. The school types
        its card on MarzPay&apos;s page, never in DRAIS. MarzPay keeps 5% and holds the rest for 7 days, or 30 for an individual
        account, in a separate card wallet.
      </p>
      <SeeAlso slugs={['operate-money', 'operate-machines', 'payments']} />
    </ControlDoc>
  );
}
