/**
 * /print-snapshot/{type}/{snapshotId}
 *
 * Naked DRCE rendering surface — no sidebar, no topbar, no app shell.
 * Used for two purposes:
 *   1. Browser print target — operator opens this URL in a new tab
 *      and clicks Print. The browser sees only the report.
 *   2. Puppeteer target — the /pdf Route Handler navigates a headless
 *      Chromium here, waits for hydration, captures PDF.
 *
 * WHY THIS PAGE EXISTS:
 *   The previous /print Route Handler used react-dom/server.
 *   renderToStaticMarkup() on DRCEDocumentRenderer. That component
 *   is `'use client'` (transitively pulls in client-only section
 *   plugins, an Error Boundary class component, QRCodeSVG). Next.js
 *   15's RSC runtime refuses to call client functions from server
 *   code, even via dynamic import, throwing:
 *     "Attempted to call DRCEDocumentRenderer() from the server but
 *      DRCEDocumentRenderer is on the client."
 *   Pages render client components correctly via standard SSR +
 *   hydration, so we render through a Page instead.
 *
 * Query params:
 *   ?class_id=<idx>      filter to one class (zero-based)
 *   ?student_id=<dbId>   filter to one student (numeric studentDbId)
 *   ?template=<id>       DRCE template id (built-in or numeric DB id)
 *   ?one_design=1        use that template for everybody, even where the
 *                        report setup gives a programme its own design
 */
'use client';

import { use, useEffect, useMemo, useRef, useState } from 'react';
import { DRCEDocumentRenderer, WatermarkLayer } from '@/components/drce/DRCEDocumentRenderer';
import type { DRCEDocument } from '@/lib/drce/schema';
import { PageBackdrop } from '@/components/drce/PageBackdrop';
import { resolvePageStyle } from '@/lib/drce/styleResolver';
import { printRules, sharedBackdrop } from '@/lib/snapshots/print-css';
import { type PersistedOverride } from '@/lib/drce/overrides';
import type { ReportSnapshot, SnapshotType } from '@/lib/snapshots/types';
import { resolveActiveTemplateId } from '@/lib/snapshots/active-template';
import { buildSnapshotRenderState, profileOf } from '@/lib/snapshots/print-state';
import type { CommentBankRule } from '@/lib/drce/commentEngine';

interface PageProps {
  params: Promise<{ type: string; snapshotId: string }>;
}

interface State {
  snapshot:   ReportSnapshot | null;
  document:   DRCEDocument   | null;
  /** Designs that the report setup gives to some programmes, by design number. */
  own:        Record<string, DRCEDocument>;
  overrides:  PersistedOverride[];
  error:      string | null;
  loaded:     boolean;
  /** Snapshot-level verify URL — for QR shapes bound to
   *  `meta.verificationUrl`. */
  verifyUrl?: string;
  /** Per-learner verify URLs keyed by studentDbId — for QR shapes
   *  bound to `student.verificationUrl`. */
  verifyByStudent: Record<number, string>;
  /** Overall-comment rules scoped to the active template, fetched fresh on
   *  every load (staff session only — parent/verify-token visitors have no
   *  session to fetch these with, so they always see the frozen snapshot
   *  values). Empty in those modes, which is a safe no-op for
   *  buildSnapshotRenderState. */
  overallCommentRules: CommentBankRule[];
}

const DEFAULT_DRCE_BY_TYPE: Record<SnapshotType, string> = {
  secular:  'drce-emergency-secular',
  theology: 'drce-emergency-theology',
  mixed:    'drce-emergency-secular',
};

export default function PrintSnapshotPage({ params }: PageProps) {
  const { type, snapshotId } = use(params);
  const [state, setState] = useState<State>({
    snapshot: null, document: null, own: {}, overrides: [], error: null, loaded: false,
    verifyByStudent: {}, overallCommentRules: [],
  });

  // Read URL params on the client. We avoid Next's searchParams prop so the
  // page stays naked-client and we can be sure puppeteer sees a hydrated tree.
  const [sp, setSp] = useState<URLSearchParams | null>(null);
  const [editMode, setEditMode] = useState(false);
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      setSp(params);
      setEditMode(params.get('edit') === '1' || params.get('edit') === 'true');
    }
  }, []);

  useEffect(() => {
    if (sp === null) return;
    let cancelled = false;
    const requestedTemplateId = sp.get('template') || '';
    const fallbackTemplateId = DEFAULT_DRCE_BY_TYPE[type as SnapshotType] || 'drce-emergency-secular';
    // THREE FETCH MODES — picked by URL param, fall through in order:
    //   1. ?verify_token=<t>  → public token-gated /api/verify/<t>/…
    //   2. ?parent=1          → portal session /api/portal/snapshots/…
    //   3. (default)          → staff session /api/snapshots/…
    const verifyToken = sp.get('verify_token') || '';
    const isParent    = sp.get('parent') === '1';
    const snapshotApiBase =
      verifyToken ? `/api/verify/${encodeURIComponent(verifyToken)}` :
      isParent    ? '/api/portal/snapshots'                          :
                    '/api/snapshots';

    // URL shape diverges in verify mode: the token-gated routes don't
    // re-encode the snapshot id (it's baked into the token already).
    // Staff + portal both keep the legacy /…/<snapshotId>/[overrides]
    // shape.
    const snapUrl = verifyToken
      ? `${snapshotApiBase}/snapshot`
      : `${snapshotApiBase}/${encodeURIComponent(snapshotId)}`;
    const ovUrl   = verifyToken
      ? `${snapshotApiBase}/overrides`
      : `${snapshotApiBase}/${encodeURIComponent(snapshotId)}/overrides`;

    (async () => {
      try {
        // A parent or someone checking a QR code has no staff session: the
        // school's design comes along with their copy of the report.
        const outsider = Boolean(verifyToken || isParent);
        const selectedTemplateId = requestedTemplateId.trim() || outsider
          ? requestedTemplateId.trim()
          : await fetch('/api/dvcf/active?type=report_card')
              .then(async r => {
                if (!r.ok) return '';
                const json = await r.json().catch(() => ({}));
                const id = json?.document?.meta?.id;
                return typeof id === 'string' ? id.trim() : '';
              })
              .catch(() => '');

        const templateId = resolveActiveTemplateId({
          mode: 'drce',
          selectedDrceTemplateId: selectedTemplateId,
          activeDrceTemplateId: selectedTemplateId,
          fallbackTemplateId,
        });

        // Overall-comment rules need a STAFF session (getSessionSchoolId) —
        // parent-portal and public verify-token visitors have no such
        // cookie, so skip the fetch there and let comments fall back to
        // whatever was frozen into the snapshot (same as before this
        // existed), rather than firing a 401 every load.
        const canFetchCommentRules = !verifyToken && !isParent && /^\d+$/.test(templateId);

        const [snapRes, ovRes, docRes, commentRulesRes] = await Promise.all([
          fetch(snapUrl),
          fetch(ovUrl),
          // DRCE built-in templates resolve via /api/drce/builtin/<id>
          // which only requires SOME authenticated session — both staff
          // and portal sessions pass that bar today via their
          // respective cookies travelling on every same-origin fetch.
          /^\d+$/.test(templateId)
            ? fetch(`/api/dvcf/documents/${encodeURIComponent(templateId)}`)
            : fetch(`/api/drce/builtin/${encodeURIComponent(templateId)}`),
          canFetchCommentRules
            ? fetch(`/api/report-comments/overall?template_id=${encodeURIComponent(templateId)}`).catch(() => null)
            : Promise.resolve(null),
        ]);
        if (cancelled) return;

        if (!snapRes.ok) throw new Error(`Snapshot load failed (${snapRes.status})`);
        const snapJson = await snapRes.json();
        const snapshot = snapJson.snapshot as ReportSnapshot;
        if (!snapshot) throw new Error('Snapshot payload missing');

        const ovJson  = ovRes.ok ? await ovRes.json() : { overrides: [] };
        const overrides = Array.isArray(ovJson.overrides) ? ovJson.overrides : [];

        let document = (outsider && !requestedTemplateId.trim() ? snapJson.document : null) as DRCEDocument | null;
        if (!document) {
          if (!docRes.ok) throw new Error(`Template load failed (${docRes.status})`);
          const docJson = await docRes.json();
          document = (docJson.document ?? docJson) as DRCEDocument;
        }
        if (!document) throw new Error('Template payload missing');

        // Designs of the programmes in this report. One that is missing falls back to the chosen design.
        const own: Record<string, DRCEDocument> = {};
        if (sp.get('one_design') !== '1') {
          if (outsider) Object.assign(own, snapJson.documents ?? {});
          else {
            const wanted = [...new Set(Object.values(snapshot.setup?.profiles ?? {}).map(p => p.templateId).filter((t): t is string => !!t))];
            await Promise.all(wanted.map(async id => {
              const r = await fetch(/^\d+$/.test(id) ? `/api/dvcf/documents/${id}` : `/api/drce/builtin/${encodeURIComponent(id)}`).catch(() => null);
              const j = r?.ok ? await r.json().catch(() => null) : null;
              if (j) own[id] = (j.document ?? j) as DRCEDocument;
            }));
          }
          if (cancelled) return;
        }

        let overallCommentRules: CommentBankRule[] = [];
        if (commentRulesRes?.ok) {
          const crJson = await commentRulesRes.json().catch(() => ({}));
          overallCommentRules = Array.isArray(crJson.rules) ? crJson.rules : [];
        }

        // Links for the QR codes: one for the class and one per learner being
        // printed. Without them a QR code falls back to what the design says.
        const verifyByStudent: Record<number, string> = {};
        let snapshotVerifyUrl: string | undefined;
        const mint = (q: string) => fetch(`/api/verify-token/mint?snapshot_id=${encodeURIComponent(snapshotId)}${q}`)
          .then(r => (r.ok ? r.json() : null)).catch(() => null);
        if (verifyToken) {
          // Already opened from such a link: the printed copy carries the same one.
          snapshotVerifyUrl = `${window.location.origin}/verify/${verifyToken}`;
        } else {
          const onlyClass = sp.get('class_id'), onlyStudent = Number(sp.get('student_id') || 0);
          const ids = snapshot.classes
            .filter((_, i) => onlyClass === null || Number.isNaN(Number(onlyClass)) || i === Number(onlyClass))
            .flatMap(c => c.students.map(x => x.studentDbId))
            .filter(id => !onlyStudent || Number(id) === onlyStudent);
          if (isParent) {
            await Promise.all(ids.map(async id => { const j = await mint(`&student_id=${id}`); if (j?.url) verifyByStudent[id] = j.url; }));
          } else {
            const groups = [];
            for (let i = 0; i < ids.length; i += 300) groups.push(ids.slice(i, i + 300));
            const [all, ...some] = await Promise.all([mint(''), ...groups.map(g => mint(`&student_ids=${g.join(',')}`))]);
            if (all?.url) snapshotVerifyUrl = all.url;
            for (const g of some) Object.assign(verifyByStudent, g?.urls ?? {});
          }
        }

        setState({
          snapshot, document, own, overrides, error: null, loaded: true,
          verifyUrl: snapshotVerifyUrl, verifyByStudent, overallCommentRules,
        });
      } catch (e: any) {
        if (cancelled) return;
        setState(s => ({ ...s, error: e?.message || 'load failed', loaded: true, verifyByStudent: {} }));
      }
    })();
    return () => { cancelled = true; };
  }, [sp, snapshotId, type]);

  // True when some learner's content is taller than a sheet of paper.
  const [long, setLong] = useState(false);
  const blocksRef = useRef<HTMLDivElement>(null);
  const docs = useMemo(() => (state.document ? [state.document, ...Object.values(state.own)] : []), [state.document, state.own]);
  const css = useMemo(() => (state.snapshot ? docs.map((d, i) => printRules(d, state.snapshot!, long, docs.length > 1 ? `d${i}` : '').css).join('\n') : ''), [state.snapshot, docs, long]);

  // Say we are ready ([data-print-ready], which the PDF waits for) once fonts
  // and pictures are in and we know whether anything runs over a sheet.
  const ready = Boolean(state.loaded && state.snapshot && state.document);
  useEffect(() => {
    if (!ready || !state.document || !state.snapshot) return;
    let stop = false;
    (async () => {
      const root = blocksRef.current;
      await document.fonts?.ready;
      await Promise.race([
        Promise.all([...(root?.querySelectorAll('img') ?? [])].map(img => (img.complete ? null : new Promise(done => { img.onload = img.onerror = done; })))),
        new Promise(done => setTimeout(done, 8000)),
      ]);
      if (stop) return;
      const sizes = docs.map(d => printRules(d, state.snapshot!).heights);
      const tall = [...(root?.querySelectorAll<HTMLElement>('.student-block') ?? [])].some(block => {
        const pages = [...block.querySelectorAll<HTMLElement>('.drce-page')];
        const k = Number((block.dataset.doc ?? 'd0').slice(1)), heights = sizes[k];
        return (pages.length ? pages : [block.firstElementChild as HTMLElement]).some(el => {
          const i = pages.length ? docs[k].pages!.findIndex(p => p.id === el.dataset.drcePageId) : 0;
          // The page is at least one sheet high on screen; measure it without that.
          const was = el.style.minHeight; el.style.minHeight = '0';
          const room = (heights[Math.max(0, i)] ?? Infinity) + 1, fit = el.querySelector<HTMLElement>('[data-drce-fit]');
          // "Fit on one sheet": a little smaller each time until it fits, never so small it cannot be read.
          if (fit) { fit.style.zoom = ''; if (el.offsetHeight > room) for (let z = 98; el.offsetHeight > room - 12 && z >= 60; z -= 2) fit.style.zoom = String(z / 100); }
          const h = el.offsetHeight; el.style.minHeight = was;
          return h > room;
        });
      });
      setLong(tall);
      requestAnimationFrame(() => {
        if (stop || document.querySelector('[data-print-ready]')) return;
        const flag = document.createElement('div');
        flag.setAttribute('data-print-ready', '1');
        flag.style.display = 'none';
        document.body.appendChild(flag);
      });
    })();
    return () => { stop = true; };
  }, [ready, state.document, state.snapshot, docs]);

  if (state.error) {
    return (
      <div style={{ padding: 40, fontFamily: 'system-ui', maxWidth: 720, margin: '0 auto' }}>
        <h1 style={{ color: '#b91c1c' }}>Could not build this report</h1>
        <pre style={{ background: '#f3f4f6', padding: 16, borderRadius: 8, whiteSpace: 'pre-wrap', fontSize: 12 }}>
          {state.error}
        </pre>
      </div>
    );
  }
  if (!state.loaded || !state.snapshot || !state.document) {
    return <div style={{ padding: 40, color: '#666' }}>Loading…</div>;
  }

  const filterClassIdx = sp?.get('class_id') !== null ? Number(sp?.get('class_id')) : null;
  const filterStudentDbId = sp?.get('student_id') !== null ? Number(sp?.get('student_id')) : null;

  const blocks: React.ReactNode[] = [];
  state.snapshot.classes.forEach((cls, classIdx) => {
    if (filterClassIdx !== null && !Number.isNaN(filterClassIdx) && classIdx !== filterClassIdx) return;
    cls.students.forEach((stu, studentIdx) => {
      if (filterStudentDbId !== null && !Number.isNaN(filterStudentDbId) && Number(stu.studentDbId) !== filterStudentDbId) return;

      const ownId = profileOf(state.snapshot!, stu.studentDbId)?.templateId;
      const design = (ownId && state.own[ownId]) || state.document!;
      const mine = state.verifyByStudent[stu.studentDbId];
      const renderState = buildSnapshotRenderState({
        snapshot: state.snapshot!,
        document: design,
        classIdx,
        studentIdx,
        overrides: state.overrides,
        verifyCtx: {
          // A learner's paper carries the learner's own link, also in designs made for the class link.
          snapshotUrl: mine ?? state.verifyUrl,
          studentUrl:  mine,
        },
        overallCommentRules: state.overallCommentRules,
        renderCtx: {
          school: state.snapshot!.meta.branding
            ? {
                name:            state.snapshot!.meta.branding.schoolName,
                arabic_name:     state.snapshot!.meta.branding.arabicName,
                address:         state.snapshot!.meta.branding.address,
                contact:         state.snapshot!.meta.branding.phone || state.snapshot!.meta.branding.email,
                center_no:       state.snapshot!.meta.branding.centerNo,
                registration_no: state.snapshot!.meta.branding.registrationNumber,
                logo_url:        state.snapshot!.meta.branding.logoUrl,
              }
            : { name: state.snapshot!.meta.schoolName },
          isPrint: true,
          editMode,
          language: state.snapshot!.meta.language,
          isRTL:    state.snapshot!.meta.numerals === 'arabic',
        },
      });

      blocks.push(
        <div key={`${classIdx}-${stu.studentDbId}`} className="student-block" data-doc={`d${docs.indexOf(design)}`}>
          <DRCEDocumentRenderer
            document={renderState.document}
            dataCtx={renderState.dataCtx}
            renderCtx={renderState.renderCtx}
          />
        </div>
      );
    });
  });

  if (blocks.length === 0) {
    return <div style={{ padding: 40, color: '#666' }}>No results to display</div>;
  }

  // A learner whose content needs more sheets: the frame, background and mark
  // are drawn once per sheet of paper instead of once around everything.
  const backdrop = long && docs.length === 1 ? sharedBackdrop(state.document) : null;

  return (
    <>
      <style>{css}</style>
      <style>{`
        /* Paper size, direction and edges come from the design: see
           src/lib/snapshots/print-css.ts. */
        html, body {
          margin: 0;
          padding: 0;
          background: #fff;
          /* Stop Chrome/Safari from auto-scaling text up — the DRCE
             theme.baseFontSize is the authority. */
          -webkit-text-size-adjust: 100%;
          text-size-adjust: 100%;
        }
        .student-block {
          page-break-after: always;
          break-after: page;
          /* Keep each report card on its own physical page even if its
             content is shorter than A4. */
        }
        .student-block:last-child {
          page-break-after: auto;
          break-after: auto;
        }
        .print-backdrop { display: none; }
        /* WYSIWYG: stop borders / backgrounds from being clipped by
           Chromium's default print color-adjust. */
        * {
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
        }
        @media print {
          .no-print { display: none !important; }
          /* The app's own tinted, full-height shell must not reach the paper. */
          html, body, body *:has(.student-block) { background: #fff none !important; min-height: 0 !important; height: auto !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; }
          ${backdrop ? `
          .print-backdrop { display: block; position: fixed; inset: 0; z-index: 0; }
          body *:has(.student-block) { background: transparent !important; }
          .student-block { position: relative; z-index: 1; }
          .student-block > div:not(:has(.drce-page)), .drce-page { background: none !important; border-color: transparent !important; -webkit-box-decoration-break: clone; box-decoration-break: clone; overflow: visible !important; }
          .student-block [data-drce-backdrop], .student-block [data-drce-mark] { display: none !important; }` : ''}
        }
        /* Screen-only viewport — centre the page like the editor canvas
           so the operator's screen view matches what they'll see when
           it lands on paper. */
        @media screen {
          body {
            background: #e5e7eb;
            padding: 24px 0;
          }
          .student-block {
            margin: 0 auto 24px auto;
            box-shadow: 0 4px 32px rgba(0,0,0,0.12);
            border-radius: 2px;
            background: #fff;
            /* Stop screen-rendered children from leaking outside the
               page width (rare but possible for images / oversized
               sections). */
            overflow: hidden;
          }
        }
        .print-toolbar {
          position: fixed; top: 12px; right: 12px; z-index: 9999;
          background: #fff; border: 1px solid #ccc; padding: 10px;
          border-radius: 6px; box-shadow: 0 2px 8px rgba(0,0,0,0.12);
          font: 12px Arial;
        }
        .print-toolbar button {
          padding: 8px 12px; background: #09a12a; color: #fff;
          border: 0; border-radius: 4px; cursor: pointer; font-weight: 700;
        }
      `}</style>
      <div className="no-print print-toolbar">
        <button onClick={() => window.print()}>🖨️ Print</button>
      </div>
      {backdrop && (
        <div className="print-backdrop" aria-hidden style={{ ...resolvePageStyle(backdrop), position: undefined, padding: 0, boxSizing: 'border-box' }}>
          <PageBackdrop theme={backdrop} />
          {state.document.watermark?.enabled && <WatermarkLayer watermark={state.document.watermark} />}
        </div>
      )}
      <div ref={blocksRef}>{blocks}</div>
    </>
  );
}
