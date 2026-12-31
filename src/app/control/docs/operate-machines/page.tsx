import React from 'react';
import Link from 'next/link';
import ControlDoc, { Box, Table, SeeAlso } from '../ControlDoc';

export default function Page() {
  return (
    <ControlDoc slug="operate-machines">
      <p>
        A machine&apos;s scans can follow the school&apos;s subscription. The rule is <b>off</b> until a super admin switches it on under{' '}
        <Link href="/control/devices">Devices</Link>, <b>Licences</b>.
      </p>

      <h2>When the rule is on</h2>
      <Table
        head={['Machine', 'State', 'Why']}
        rows={[
          ['Linked, school active or in its 7 days of grace, within the plan', 'Active', 'Its scans count.'],
          ['More machines than the plan covers, fee not paid', 'Payment needed', 'The machines linked longest use the places in the plan. Pay the fee for the others, or raise the plan.'],
          ['School expired', 'Stopped', 'It works again by itself once the school pays.'],
          ['Linked to no school', 'Stopped', 'Link it to a school.'],
          ['Blocked by you', 'Stopped', 'Holds whether the rule is on or off. The school sees the reason you typed.'],
        ]}
      />
      <Box kind="tip" title="No scans are thrown away">
        <p>
          A stopped machine still connects and DRAIS keeps what it sends. When the machine is active again, press{' '}
          <b>Bring back scans</b>. Each scan is counted once, on the day it happened, and parents get no messages about past days.
        </p>
      </Box>

      <h2>Before you switch it on</h2>
      <ol>
        <li>Look at <b>Stopped by the rule</b>. While the rule is off, this list shows the machines that would stop.</li>
        <li>Correct any wrong end dates and plan limits first.</li>
        <li>For a school that needs time, use <b>Allow for some days</b>, from 1 to 365.</li>
        <li>Switch it on. All servers follow within half a minute. You can switch it off again at any time.</li>
      </ol>

      <h2>The fee for an extra machine</h2>
      <p>
        Set one amount under <b>Fee for one machine beyond the plan</b>. The school pays it with mobile money, or by card when cards
        are on, and it covers that machine until the current subscription ends. With no fee set, the school is told to contact you. Nobody is asked for the fee while the rule is off.
      </p>

      <h2>How a school adds a machine</h2>
      <ol>
        <li>In their DRAIS they open <b>Attendance</b>, <b>Devices</b>, press <b>Add new machine</b> and type the serial number.</li>
        <li>DRAIS shows the server address to type into the machine.</li>
        <li>They scan any finger, card or face on it within 10 minutes. That proves the machine is with them.</li>
      </ol>
      <p>
        If the machine belongs to another school, they are told to contact you. They are never told whose it is. To move it,
        press <b>Release</b> in the list of devices; the new school then adds it with a scan.
      </p>

      <h2>Secret address</h2>
      <p>
        A school can make a secret server address for a machine, so nobody can send false scans by copying its serial number. The
        ordinary address keeps working until the machine has used the secret one. Some models do not accept an address that long.
        Try it on one machine before asking schools to use it.
      </p>
      <SeeAlso slugs={['operate-subscriptions', 'module-attendance', 'payments']} />
    </ControlDoc>
  );
}
