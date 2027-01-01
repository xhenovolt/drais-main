import React from 'react';
import Link from 'next/link';
import ControlDoc, { Box, Table, SeeAlso } from '../ControlDoc';

export default function Page() {
  return (
    <ControlDoc slug="operate-access">
      <h2>What each person may do</h2>
      <p>
        Open <Link href="/control/operators">Operators</Link>, choose a person, and tick what they may see and do in each area. Start from a preset if one is close:
        Viewer, School support, Finance or Messaging operations. Changes apply on their next click.
      </p>
      <ul>
        <li>A page someone may not see is missing from their menu, and its data is refused by the server too.</li>
        <li>You can limit a person to some schools. They then lose the pages that mix all schools together.</li>
        <li><b>Temporary access</b> ends by itself at the time you choose.</li>
        <li>You cannot give a permission you do not hold.</li>
      </ul>

      <Table
        head={['Only for super admins', 'Why']}
        rows={[
          ['Permanently deleting a school', 'It cannot be undone.'],
          ['Withdrawal limits, approved accounts and staff pay', 'Money.'],
          ['Settings', 'They are the rules for everybody.'],
          ['Migrations', 'They change the live database.'],
          ['How many SMS operators may send', 'Cost.'],
        ]}
      />
      <Box kind="note" title="Not given by default">
        <p>
          Payments, Balance &amp; Withdrawals, Bills &amp; Airtime, Cloud Storage and Backups are never part of an older operator&apos;s
          access. Tick them for each person who needs them.
        </p>
      </Box>

      <h2>A school user cannot sign in</h2>
      <Table
        head={['Problem', 'Answer']}
        rows={[
          ['Forgot the password', <>They press <b>Forgot password</b> at sign-in and get a 6-digit code by SMS, valid for 10 minutes. It goes to the phone number on their account or staff record. They can ask 3 times an hour and 6 times a day.</>],
          ['No phone number is on record', 'Their own super admin sets a new password under Users.'],
          ['Locked after wrong passwords', <>Unlock them under <Link href="/control/user-locks">Account Locks</Link>. A correct SMS code also unlocks them.</>],
          ['Taken to the subscription page', 'The school has expired. They can renew, or look at their records.'],
          ['A page says they have no access', "The school's own super admin decides that under Roles & Permissions. If the whole module is missing, look at the plan."],
        ]}
      />

      <h2>Entering a school</h2>
      <p>
        <b>Open school</b> signs you in as that school&apos;s administrator for 2 hours, with a banner on every page. It is real access:
        what you change is changed. It is written in the audit log.
      </p>

      <h2>Working from Jeton</h2>
      <p>
        Xhenvolt staff can run DRAIS from inside Jeton. A super admin connects the two once, under <Link href="/control/jeton">Jeton</Link>: paste
        the key Jeton shows, then choose view only, view and change, or change and send money. Each person links from Jeton with their own Control Center
        password, and a super admin approves the link. They can do in Jeton only what they can do here. Withdrawals, bills and
        staff pay work from Jeton only with the last choice, and each one asks for the person&apos;s Control Center password. Permanent delete, operators and migrations stay here. Every change made from Jeton is marked &ldquo;via jeton&rdquo; in the audit log.
        If anything looks wrong, choose Off: it works at once.
      </p>

      <h2>Demo totals</h2>
      <p>
        A super admin can put a sample learner total and a sample school total on the dashboard for demonstrations. Super admins also
        see the real totals, and schools never see any of it. The &ldquo;Demo data&rdquo; badge is hidden unless a super admin switches it on
        under <Link href="/control/settings">Settings</Link>.
      </p>

      <h2>Database changes</h2>
      <p>
        Under <Link href="/control/migrations">Migrations</Link>, a super admin runs a change that ships with DRAIS, or pastes SQL. Read it first and take a{' '}
        <Link href="/control/backup">backup</Link>. DRAIS also creates the tables it needs for payments, machines and pay by itself on first use.
      </p>
      <SeeAlso slugs={['operate-money', 'security', 'module-control']} />
    </ControlDoc>
  );
}
