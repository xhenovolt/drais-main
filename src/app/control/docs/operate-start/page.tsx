import React from 'react';
import Link from 'next/link';
import ControlDoc, { Box, Table, SeeAlso } from '../ControlDoc';

export default function Page() {
  return (
    <ControlDoc slug="operate-start">
      <p>
        This part is for whoever runs DRAIS as a business, not for programmers. Each page says where to click, what happens
        next, and what to do when something looks wrong.
      </p>

      <h2>Where things are</h2>
      <Table
        head={['I want to…', 'Go to']}
        rows={[
          [<>Set what a plan costs, or let schools buy it online</>, <Link href="/control/plans">Plans</Link>],
          [<>See who has expired or is about to</>, <Link href="/control/subscriptions">Subscriptions</Link>],
          [<>Find a payment a school says it made</>, <Link href="/control/payments">Payments</Link>],
          [<>Take money out, or decide who may</>, <Link href="/control/wallet">Balance &amp; Withdrawals</Link>],
          [<>Pay electricity, water, TV, airtime or data</>, <Link href="/control/bills">Bills &amp; Airtime</Link>],
          [<>Pay a colleague, or withdraw my own pay</>, <Link href="/control/pay">Pay</Link>],
          [<>Stop, allow or charge for an attendance machine</>, <><Link href="/control/devices">Devices</Link>, then <b>Licences</b></>],
          [<>Change the SMS company, or see what was sent</>, <Link href="/control/sms/providers">SMS Providers</Link>],
          [<>Decide what a colleague can see and do</>, <Link href="/control/operators">Operators</Link>],
        ]}
      />

      <h2>What is switched off until you switch it on</h2>
      <p>
        These start off, so schools notice nothing until you decide. Only a super admin can change them. The fallback
        provider is the exception: anyone allowed to activate providers can set it.
      </p>
      <Table
        head={['Switch', 'Where', 'What it does when on']}
        rows={[
          ['Text message reminders', 'Subscriptions', <>Also sends the renewal reminders by SMS. Reminders inside DRAIS are always sent.</>],
          ['Stop SMS of expired schools', 'Subscriptions', <>Schools whose grace period is over cannot send SMS.</>],
          ['Machines follow the subscription', 'Devices, Licences', <>Machines of expired schools, and machines beyond the plan without a paid fee, stop counting scans.</>],
          ['Schools can pay by card', 'Payments', <>Adds a card button. MarzPay must enable cards on your account first.</>],
          ['Ask for an authenticator code when money leaves', 'Settings', <>Withdrawals, bills, airtime and pay need a code from an app as well as the password.</>],
          ['Fallback provider', 'SMS Providers', <>Sends a message through a second SMS company when the main one refuses it.</>],
        ]}
      />

      <h2>To start taking payments</h2>
      <ol>
        <li>Put the MarzPay keys in the server&apos;s settings. The names are in <code>.env.example</code>: <code>MARZPAY_API_KEY</code>, <code>MARZPAY_API_SECRET</code>, <code>MARZPAY_WEBHOOK_SECRET</code> and <code>APP_PUBLIC_URL</code>. Never type a key into a page, a message or the code.</li>
        <li>Set online prices on each plan. A plan without one cannot be bought by a school.</li>
        <li>Set the fee for an extra machine, if you charge one.</li>
        <li>Add the numbers and bank accounts money may go to, and set limits for each person who may withdraw.</li>
        <li>Make one small real payment, then find it under Payments.</li>
      </ol>

      <Box kind="note" title="The look of the Control Center">
        <p>
          It looks like DRAIS on purpose. The button beside your name changes between light, dark, high contrast and
          following your computer. Your choice is remembered in that browser.
        </p>
      </Box>

      <SeeAlso slugs={['operate-subscriptions', 'operate-money', 'operate-machines', 'operate-sms', 'operate-access']} />
    </ControlDoc>
  );
}
