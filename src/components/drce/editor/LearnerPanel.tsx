'use client';
/** Learner panel: its look, photo and code. */
import React from 'react';
import type { DRCEStudentInfoSection } from '@/lib/drce/schema';
import { Check, Color, Fold, Pick, Slide } from './controls';

export function LearnerPanel({ section, set }: { section: DRCEStudentInfoSection; set: (path: string, v: unknown) => void }) {
  const st = section.style, look = st.look ?? 'classic', code = st.code ?? 'bars';
  const choose = (v: string) => {
    set('look', v === 'classic' ? undefined : v);
    // The old bars cannot be scanned, so a new look starts with a code that can.
    if (v !== 'classic' && (st.code ?? 'bars') === 'bars') set('code', 'qr');
  };
  const chooseCode = (v: string) => {
    set('code', v);
    // A barcode needs room or no scanner reads it; a QR code is square and smaller.
    if ((v === 'code128') !== (code === 'code128')) set('codeSize', undefined);
  };
  return (
    <div className="-mx-3 -mt-3 mb-3 border-b border-gray-100 dark:border-slate-700">
      <Fold title="Look and code">
        <Pick label="Layout" value={look} options={[['classic', 'Classic'], ['cards', 'Cards'], ['rows', 'Rows'], ['wide', 'Open'], ['plain', 'Plain']]} onChange={choose} />
        <Pick label="Code" value={code} options={[...(look === 'classic' || code === 'bars' ? [['bars', 'Old bars'] as [typeof code, string]] : []), ['qr', 'QR, checks report'], ['code128', 'Barcode'], ['qr_number', 'QR, number'], ['none', 'None']]} onChange={chooseCode} />
        {code === 'bars' && <p className="text-xs text-amber-700 dark:text-amber-300">The old bars are only a picture. Scanners cannot read them.</p>}
        {code === 'qr' && <p className="text-xs text-gray-500 dark:text-gray-400">Opens a page that says the report is real. The code itself holds no name, marks or fees.</p>}
        {code !== 'bars' && code !== 'none' && <>
          <Slide label="Code width" value={st.codeSize} rest={code === 'code128' ? 150 : 76} min={50} max={260} onChange={v => set('codeSize', v)} />
          {code === 'code128' && (st.codeSize ?? 150) < 130 && <p className="text-xs text-amber-700 dark:text-amber-300">This is narrow. Long student numbers may not scan below 130.</p>}
          {code === 'code128' && <Slide label="Code height" value={st.codeHeight} rest={40} min={18} max={100} onChange={v => set('codeHeight', v)} />}
          <Check label="Words under the code" value={st.codeText !== false} onChange={v => set('codeText', v)} />
        </>}
        {look !== 'classic' && <>
          <Check label="Photo" value={st.showPhoto !== false} onChange={v => set('showPhoto', v)} />
          {st.showPhoto !== false && <>
            <Pick label="Photo shape" value={st.photoShape ?? 'square'} options={[['square', 'Square'], ['rounded', 'Soft'], ['circle', 'Round']]} onChange={v => set('photoShape', v)} />
            <Slide label="Photo width" value={st.photoWidth} rest={84} min={40} max={200} onChange={v => set('photoWidth', v)} />
            <Slide label="Photo height" value={st.photoHeight} rest={96} min={40} max={240} onChange={v => set('photoHeight', v)} />
          </>}
          <Slide label="Side by side" value={st.fieldsPerRow} rest={look === 'rows' ? 2 : 3} min={1} max={6} onChange={v => set('fieldsPerRow', v)} />
          <Slide label="Label size" value={st.labelFontSize} rest={9} min={6} max={18} step={0.5} onChange={v => set('labelFontSize', v)} />
          <Color label="Lines" value={st.ruleColor} onChange={v => set('ruleColor', v)} />
          {look === 'cards' && <Color label="Card colour" value={st.cellBackground} onChange={v => set('cellBackground', v)} />}
          <Check label="First field takes the whole width" value={st.nameWide !== false} onChange={v => set('nameWide', v)} />
          <Check label="Leave out empty fields" value={st.hideEmpty === true} onChange={v => set('hideEmpty', v)} />
        </>}
      </Fold>
    </div>
  );
}
