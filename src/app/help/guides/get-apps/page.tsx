import React from 'react';
import HelpDoc, { Callout, GoTo, DefTable, Steps, Step } from '@/components/help/HelpDoc';

export default function Page() {
  return (
    <HelpDoc slug="get-apps">
      <p>DRAIS works in any browser. There are also apps for Windows, Android and Linux.</p>

      <h2>Which one to choose</h2>
      <DefTable rows={[
        ['Android', 'For phones and tablets. It opens your online DRAIS, so it needs internet. New features appear without updating the app.'],
        ['Windows', 'For Windows 10 or 11. Choose the installer. The portable version runs without installing.'],
        ['Linux', 'The .deb file for Ubuntu, Debian and Linux Mint. The AppImage for other systems.'],
      ]} />

      <h2>How to install</h2>
      <Steps>
        <Step title="Open Get DRAIS apps">It is under Settings in the menu, and on the sign-in page.</Step>
        <Step title="Download the one for your device">The Windows and Linux files are large, so use Wi-Fi or a good connection.</Step>
        <Step title="Open the downloaded file">On Windows, if it says it protected your PC, choose More info, then Run anyway. On Android, allow the install when asked.</Step>
      </Steps>
      <p><GoTo href="/download">Get DRAIS apps</GoTo></p>

      <Callout kind="note" title="The computer apps work without internet">
        <p>
          The first time, choose Offline (Local SQLite) at sign-in and select your school&apos;s data file. An administrator can make that file
          under Settings, Offline Database.
        </p>
      </Callout>
    </HelpDoc>
  );
}
