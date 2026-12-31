import React from 'react';
import Link from 'next/link';
import ControlDoc, { Box, Table, SeeAlso } from '../ControlDoc';

export default function Page() {
  return (
    <ControlDoc slug="operate-sms">
      <h2>Providers</h2>
      <p>
        A provider is the company that carries the messages. DRAIS supports Africa&apos;s Talking, Yoola SMS, UgaText and EgoSMS.
        Add one under <Link href="/control/sms/providers">SMS Providers</Link>, press <b>Test connection</b>, then <b>Activate</b> it to make it the main one. Keys are
        encrypted when saved and never shown again. To change one, type a new value; leave the box empty to keep the old one.
      </p>

      <h2>Setting up EgoSMS</h2>
      <ol>
        <li>Choose <b>EgoSMS</b> and enter the username and password of your EgoSMS account.</li>
        <li>Choose the sandbox to try it, or live to send real messages. A sandbox message reaches nobody.</li>
        <li>Give a sender name of at most 11 characters, if you have one.</li>
        <li>After saving, copy the <b>delivery reports</b> address from its card into EgoSMS, under Settings, API Settings. Keep that address private.</li>
        <li>Send one test message to your own phone, then activate it.</li>
      </ol>

      <h2>A fallback provider</h2>
      <p>
        Choose a second provider under <b>Fallback provider</b>. When the main one clearly refuses a message, the fallback sends it. When it
        is not known whether a message went out, it is <b>not</b> sent again, so no parent gets it twice. That message is marked so you can see it.
      </p>

      <h2>Low balance</h2>
      <p>
        DRAIS checks the main and the fallback provider about once an hour. Set <b>Warn when the balance is below</b> on the provider.
        People who may see SMS providers find the warning on the dashboard. It also goes by SMS, at most once a day, to the alert phone set
        under <Link href="/control/sentinel">Sentinel</Link>.
      </p>

      <h2>Which provider a school uses</h2>
      <p>
        Schools use the main provider unless you decide otherwise under <Link href="/control/sms/routing">School SMS Routing</Link>. A school can be given one certain
        provider, its own account, or whatever another school uses. If that account is wrong, the message fails with the reason
        and is not sent through somebody else&apos;s account.
      </p>

      <h2>What schools pay</h2>
      <p>
        Set the price for one SMS, for everyone or for one school, under <Link href="/control/sms/pricing">SMS Pricing &amp; Top-ups</Link>. Schools buy with mobile
        money, or by card when cards are on. The number of SMS is fixed when they pay.
      </p>

      <h2>A parent says no message came</h2>
      <Table
        head={['Look at', 'For']}
        rows={[
          [<><b>Latest messages</b> on SMS Providers</>, 'Every message handed to a provider, with its cost and result.'],
          [<Link href="/control/sms">SMS</Link>, 'Whether the school had any SMS left.'],
          [<Link href="/control/subscriptions">Subscriptions</Link>, 'Whether the school has expired and SMS of expired schools are stopped.'],
          [<Link href="/control/comm">Comms</Link>, 'Delivery across all schools.'],
        ]}
      />
      <Box kind="note">
        <p>One SMS holds 160 characters, or 70 with Arabic or emoji. A longer message counts as more than one.</p>
      </Box>
      <SeeAlso slugs={['operate-access', 'attendance-decisions', 'payments']} />
    </ControlDoc>
  );
}
