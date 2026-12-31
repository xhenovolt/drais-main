import React from 'react';
import HelpDoc, { Callout, GoTo, DefTable, Steps, Step } from '@/components/help/HelpDoc';

export default function Page() {
  return (
    <HelpDoc slug="subscription">
      <p>
        Your school uses DRAIS on a subscription. You can see when it ends and renew it yourself, any time, with MTN or Airtel
        Mobile Money.
      </p>

      <h2>How to renew</h2>
      <Steps>
        <Step title="Open Subscription">It is under Settings in the menu. It shows your plan and the date it ends.</Step>
        <Step title="Choose a plan and how long to pay for">A month, a term or a year, if they are offered for your plan. The total and the new end date are shown before you pay.</Step>
        <Step title="Enter the phone to pay from">You will get a prompt on that phone. If your school can pay by card, you can choose that instead.</Step>
        <Step title="Approve with your PIN">The subscription updates by itself, and a confirmation comes by SMS.</Step>
      </Steps>
      <p><GoTo href="/subscription">Subscription</GoTo></p>

      <h2>What happens at the end date</h2>
      <DefTable rows={[
        ['The first 7 days', 'Everything keeps working. A message at the top asks you to renew.'],
        ['After that', 'You can sign in, look at your records, download them and pay. You cannot change anything until you renew.'],
        ['Your records', 'They are kept. Renewing opens everything again at once.'],
      ]} />

      <Callout kind="tip" title="Paying early loses nothing">
        <p>The new time is added after your current end date.</p>
      </Callout>

      <Callout kind="success" title="If you paid but nothing changed">
        <p>
          Wait a few minutes: DRAIS checks again by itself. If the payment shows &ldquo;Being checked by Xhenvolt&rdquo;, it needs a quick look.
          Please do not pay twice; give Xhenvolt the receipt number instead.
        </p>
      </Callout>

      <Callout kind="note" title="Who can pay">
        <p>The administrator, head teacher, director or bursar. If you see no prices, online payment is not ready for your plan: contact Xhenvolt.</p>
      </Callout>
    </HelpDoc>
  );
}
