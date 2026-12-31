import React from 'react';
import HelpDoc, { Callout, GoTo, DefTable, Steps, Step } from '@/components/help/HelpDoc';

export default function Page() {
  return (
    <HelpDoc slug="machines">
      <p>You can add an attendance machine to your school yourself. You need the machine with you, switched on and with internet.</p>

      <h2>How to add a machine</h2>
      <Steps>
        <Step title="Open Devices">In the menu, open Attendance, then Devices, and press Add new machine.</Step>
        <Step title="Type the serial number">It is printed on the back of the machine, and shown in its menu under System Info.</Step>
        <Step title="Connect the machine">In the machine&apos;s menu, open Comm., then Cloud Server or ADMS, and type the server address DRAIS shows you.</Step>
        <Step title="Scan once within 10 minutes">Any finger, card or face. This shows that the machine is with you, and it is added.</Step>
      </Steps>
      <p><GoTo href="/attendance/devices">Devices</GoTo></p>

      <h2>What the machine&apos;s state means</h2>
      <DefTable rows={[
        ['Active', 'Its scans are counted.'],
        ['Payment needed', 'You have more machines than your plan covers. Pay the machine fee, or ask Xhenvolt about a larger plan.'],
        ['Stopped', 'The reason is written beside it. If your subscription ended, renew it and the machine works again by itself.'],
      ]} />

      <Callout kind="note" title="Scans are not lost">
        <p>Scans made while a machine is stopped are kept. Ask Xhenvolt to bring them back once it is active.</p>
      </Callout>

      <Callout kind="warning" title="DRAIS says to contact support">
        <p>The machine may still be linked to another school, or be blocked. Xhenvolt can check and move it.</p>
      </Callout>

      <p>Next, put your learners&apos; and staff fingerprints on it.</p>
      <p><GoTo href="/help/guides/enrol-fingerprints">Enrolling fingerprints</GoTo></p>
    </HelpDoc>
  );
}
