// src/components/drce/editor/DRCEEditor.tsx
// Three-panel DRCE editor: Left=sections | Centre=live preview | Right=properties
'use client';

import React, { useLayoutEffect, useState, useCallback, useEffect, useRef } from 'react';
import { Undo2, Redo2, Save, Loader2, Eye, EyeOff, History, ZoomIn, ZoomOut, Magnet, Grid3x3, Maximize2, Minimize2 } from 'lucide-react';
import { VersionHistoryDrawer } from './VersionHistoryDrawer';
import { VariablePicker } from './VariablePicker';
import { selection, useSelection } from './selectionStore';
import { Stage, type Adding, type MoveMode } from './stage/Stage';
import { removeSelection, stepSection } from './stage/StageToolbar';
import { AddPanel } from './AddPanel';
import { uploadPicture } from './upload';
import { findSection, findShape } from './clipboardOps';
import { fitShape, r1, shapeBox } from '@/lib/drce/geometry';
import { allFontFaces } from '@/lib/drce/fonts';
import { newId } from '@/lib/drce/ids';
import type { DRCEDocument, DRCEMutation } from '@/lib/drce/schema';
import { useDRCECapabilities } from '@/components/drce/hooks/useDRCECapabilities';
import type { TemplateStatus, WorkflowAction } from '@/lib/drce/workflow';
import { allowedActions } from '@/lib/drce/workflow';
import { findKind } from '@/lib/drce/kinds';
import { KindAdvisories } from './KindAdvisories';
import { resolvePageDimensions } from '@/lib/drce/styleResolver';
import { useDRCEEditor } from './useDRCEEditor';
import { saveDraft, clearDraft, recoverableDraft, type DRCEDraft } from '@/lib/drce/draftStore';
import { copySelection, pasteClipboard, duplicateSelection } from './clipboardOps';
import { SectionListPanel } from './SectionListPanel';
import { PropertiesPanel } from './PropertiesPanel';
import { DrawingToolbar } from './DrawingToolbar';
import { PageNavigator } from './PageNavigator';
import { ShapePropertiesPanel } from './ShapePropertiesPanel';
import type { DrawTool } from '../canvas/ShapeCanvas';
import { DRCEDocumentRenderer } from '../DRCEDocumentRenderer';
import { showToast } from '@/lib/toast';
import { useI18n } from '@/components/i18n/I18nProvider';
import { inferDocumentDirection, inferDocumentLanguage } from '@/lib/drce/arabic';

// Demo data context for the live preview
import type { DRCEDataContext } from '@/lib/drce/schema';
import type { DRCERenderContext } from '../types';

const DEMO_DATA_CTX: DRCEDataContext = {
  student: {
    fullName:    'Nakato Sarah B.',
    firstName:   'Sarah',
    lastName:    'Nakato',
    gender:      'Female',
    className:   'P6 East',
    streamName:  'East',
    admissionNo: 'ADM/2026/0042',
    photoUrl:    null,
    dateOfBirth: null,
  },
  subjects: [
    { id: 1, name: 'Mathematics',   totalMarks: 100, subjectType: 'primary' },
    { id: 2, name: 'English',       totalMarks: 100, subjectType: 'primary' },
    { id: 3, name: 'Science',       totalMarks: 100, subjectType: 'primary' },
    { id: 4, name: 'Social Studies',totalMarks: 100, subjectType: 'primary' },
    { id: 5, name: 'Kiswahili',     totalMarks: 100, subjectType: 'primary' },
  ],
  results: [
    { subjectName: 'Mathematics',   midTermScore: 72, endTermScore: 85, total: 157, grade: 'D1', comment: 'Excellent progress',  initials: 'JO', teacherName: 'John Okello', subject: { id: 1, name: 'Mathematics', totalMarks: 100, subjectType: 'primary' } },
    { subjectName: 'English',       midTermScore: 65, endTermScore: 78, total: 143, grade: 'D2', comment: 'Very good work',      initials: 'AM', teacherName: 'Agnes Mutesi', subject: { id: 2, name: 'English', totalMarks: 100, subjectType: 'primary' } },
    { subjectName: 'Science',       midTermScore: 58, endTermScore: 69, total: 127, grade: 'C3', comment: 'Good',                initials: 'BK', teacherName: 'Brian Kasozi', subject: { id: 3, name: 'Science', totalMarks: 100, subjectType: 'primary' } },
    { subjectName: 'Social Studies',midTermScore: 70, endTermScore: 82, total: 152, grade: 'D1', comment: 'Outstanding',         initials: 'JO', teacherName: 'John Okello', subject: { id: 4, name: 'Social Studies', totalMarks: 100, subjectType: 'primary' } },
    { subjectName: 'Kiswahili',     midTermScore: 50, endTermScore: 60, total: 110, grade: 'C5', comment: 'Fair',                initials: 'NM', teacherName: 'Nanteza Mary', subject: { id: 5, name: 'Kiswahili', totalMarks: 100, subjectType: 'primary' } },
  ],
  assessment: {
    classPosition:  3,
    streamPosition: 2,
    aggregates:     8,
    division:       'I',
    totalStudents:  42,
  },
  comments: {
    classTeacher: 'Sarah is a diligent student who shows great promise.',
    dos:          'Keep up the excellent work.',
    headTeacher:  'Well done. Maintain the momentum.',
  },
  meta: {
    term:            'Term 1',
    year:            '2026',
    reportTitle:     'END OF TERM I REPORT CARD 2026',
    schoolName:      '',
    schoolAddress:   '',
    schoolContact:   '',
    schoolEmail:     '',
    centerNo:        '',
    registrationNo:  '',
    arabicName:      null,
    arabicAddress:   null,
    logoUrl:         null,
  },
};

/** Added to the example when a school wants to see a longer report. */
const MORE_SUBJECTS: DRCEDataContext['results'] = ([
  ['Religious Education', 61, 74, 'C3', 'Good'], ['Physical Education', 80, 88, 'D1', 'Excellent'], ['Luganda', 48, 55, 'C6', 'Can do better'], ['Music', 77, 81, 'D1', 'Excellent'],
  ['History', 59, 66, 'C4', 'Good'], ['Geography', 42, 47, 'P7', 'Needs more work'], ['Agriculture', 70, 76, 'D2', 'Very good'], ['Computer Studies', 83, 91, 'D1', 'Excellent'], ['Entrepreneurship', 28, 33, 'F9', 'See the teacher'],
] as const).map(([name, mid, end, grade, comment], i) => ({
  subjectName: name, midTermScore: mid, endTermScore: end, total: mid + end, grade, comment, initials: 'NM', teacherName: 'Nanteza Mary',
  subject: { id: 6 + i, name, totalMarks: 100, subjectType: i < 4 ? 'primary' as const : 'secondary' as const },
}));

/** Example values for everything else a report can show, so that no field looks broken while designing. */
const EXAMPLE_MORE = {
  student: {
    programme: 'Example programme', attendance: { present: 58, absent: 2, late: 1, recorded: 61 },
    fees: { thisTerm: '450,000', before: '50,000', charged: '500,000', paid: '350,000', balance: '150,000', lastReceipt: 'RC-0001' },
  },
  meta: { termEnds: '4 December 2026', nextTermBegins: '1 February 2027', nextTermEnds: '30 April 2027' },
};
const MEANING: Record<string, [string, number]> = { D: ['Distinction', 5], C: ['Credit', 3], P: ['Pass', 2], F: ['Fail', 0] };
/** As on a real report: the mark is the end of term mark, and each exam column has a mark of its own. */
const exampleRow = (r: DRCEDataContext['results'][number], keys: string[]) => {
  const [gradeLabel, points] = MEANING[String(r.grade)[0]] ?? ['', 0], end = Number(r.endTermScore), mid = Number(r.midTermScore);
  return { ...r, total: end, gradeLabel, gradeDescriptor: gradeLabel, points, exam: Object.fromEntries(keys.map((k, i) => [k, { score: i === keys.length - 1 ? end : Math.max(0, mid - i * 3) }])) };
};

const DEMO_RENDER_CTX: DRCERenderContext = {
  school: {
    name:            'DRAIS Model School',
    arabic_name:     'مدرسة درايس النموذجية',
    address:         'Plot 1, School Road, Kampala',
    contact:         '+256 700 000 000',
    center_no:       'CEN-001',
    registration_no: 'REG-2020',
    logo_url:        '/uploads/logo.png',
  },
  isPrint: false,
};

interface Props {
  initial: DRCEDocument;
  /** Called with the current document when Save is clicked */
  onSave: (doc: DRCEDocument) => Promise<void>;
}

export function DRCEEditor({ initial, onSave }: Props) {
  const { t } = useI18n();
  const { document, mutate, undo, redo, reset, markSaved, canUndo, canRedo, isDirty } = useDRCEEditor(initial);
  const scrollRef = useRef<HTMLElement | null>(null);
  const sel = useSelection();

  // What is picked lives in one place, the selection store; these are views of it.
  const selectedId = sel.primary?.kind === 'section' ? sel.primary.id : null;
  const selectedShapeId = sel.primary?.kind === 'shape' ? sel.primary.id : null;
  const setSelectedId = useCallback((id: string | null) => { if (id) selection.select('section', id); else if (selection.snapshot().primary?.kind === 'section') selection.clear(); }, []);
  const setSelectedShapeId = useCallback((id: string | null) => { if (id) selection.select('shape', id); else if (selection.snapshot().primary?.kind === 'shape') selection.clear(); }, []);
  useEffect(() => { selection.clear(); return () => selection.clear(); }, []);
  const [leftTab, setLeftTab] = useState<'add' | 'layers'>('add');
  const [adding, setAdding] = useState<Adding | null>(null);
  const [moveMode, setMoveMode] = useState<MoveMode>('order');
  const [snapOn, setSnapOn] = useState(true);
  const [gridOn, setGridOn] = useState(false);
  const [preview, setPreview] = useState(false);
  // The editor fills what is left under the top bar, or the whole window.
  const shellRef = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [top, setTop] = useState(0);
  useLayoutEffect(() => {
    if (full) return;
const read = () => {
      const el = shellRef.current; if (!el) return;
      let gap = el.getBoundingClientRect().top + window.scrollY;
      // Space the app keeps around its pages counts too, or the whole editor would slide about.
      for (let up = el.parentElement; up; up = up.parentElement) {
        const css = getComputedStyle(up);
        gap += up.scrollTop + (parseFloat(css.paddingBottom) || 0) + (parseFloat(css.borderBottomWidth) || 0);
      }
      setTop(Math.max(0, Math.round(gap)));
    };
    read(); window.addEventListener('resize', read);
    // Bars above it come and go a moment after the page opens.
    const later = [300, 1500, 4000].map(ms => setTimeout(read, ms));
    return () => { window.removeEventListener('resize', read); later.forEach(clearTimeout); };
  }, [full]);
  const [activeTool, setActiveTool] = useState<DrawTool>('select');
  const [propTab, setPropTab] = useState<'section' | 'theme' | 'watermark' | 'page' | 'rules'>('section');
  const [saving, setSaving] = useState(false);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [previewScale, setPreviewScale] = useState(0.65);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [currentVersionNo, setCurrentVersionNo] = useState<number | undefined>(undefined);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  // Phase 1 — crash-recovery: a draft found in localStorage that differs from
  // the server document, offered for restore via a dismissible banner.
  const [recoverable, setRecoverable] = useState<DRCEDraft | null>(null);
  // P4 — current workflow status. `initial.meta` may carry it; otherwise we
  // fetch it lazily so legacy callers keep working.
  const [status, setStatus] = useState<TemplateStatus>(
    ((initial.meta as { status?: TemplateStatus }).status as TemplateStatus) ?? 'draft',
  );
  const caps = useDRCECapabilities();
  // P5 — active page id. null = single-page mode (legacy doc.sections).
  // Initialized lazily once doc.pages exists.
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const pagesRef = useRef<string[]>([]);
  useEffect(() => {
    const pages = document.pages ?? [];
    if (!pages.length) { if (activePageId !== null) setActivePageId(null); return; }
    if (!activePageId || !pages.some(p => p.id === activePageId)) {
      setActivePageId(pages[0].id);
    }
    // A page just added is the one to work on.
    const was = pagesRef.current; pagesRef.current = pages.map(p => p.id);
    const fresh = was.length ? pages.filter(p => !was.includes(p.id)) : [];
    if (fresh.length === 1 && pages.length === was.length + 1) { setActivePageId(fresh[0].id); selection.clear(); }
  }, [document.pages, activePageId]);
  useEffect(() => { if (sel.primary?.kind === 'section') setPropTab('section'); }, [sel.primary]);
  const documentDbId = Number(initial.meta.id);
  const hasDbId = Number.isFinite(documentDbId) && documentDbId > 0;
  const previewLanguage = inferDocumentLanguage(document);
  const previewDirection = inferDocumentDirection(document, previewLanguage);
  const [exampleSize, setExampleSize] = useState(5);
  const [school, setSchool] = useState<(Partial<DRCEDataContext['meta']> & { arabicName?: string; centerNo?: string; regNo?: string }) | null>(null);
  // The example learner is made up; the school on the page is the real one.
  useEffect(() => {
    let on = true;
    fetch('/api/school-info').then(r => (r.ok ? r.json() : null)).then(j => {
      const d = j?.data; if (!on || !d?.school_name) return;
      setSchool({ schoolName: d.school_name, schoolAddress: d.school_address ?? '', schoolContact: d.school_contact ?? '', schoolEmail: d.school_email ?? '', logoUrl: d.school_logo || null, arabicName: d.arabic_name ?? '', centerNo: d.center_no ?? '', regNo: d.registration_number ?? '' });
    }).catch(() => { /* the example school stays */ });
    return () => { on = false; };
  }, []);
  const examKeys = React.useMemo(() => [...new Set([...JSON.stringify(document).matchAll(/result\.exam\.([\w-]+)\.score/g)].map(m => m[1]))].join(' '), [document]);
  const previewDataCtx = React.useMemo<DRCEDataContext>(() => {
    const extra = previewLanguage === 'ar' ? [] : MORE_SUBJECTS.slice(0, exampleSize - DEMO_DATA_CTX.subjects.length);
    const keys = examKeys ? examKeys.split(' ') : [];
    const rows = [...DEMO_DATA_CTX.results, ...extra].map(x => exampleRow(x, keys)), sum = rows.reduce((n, x) => n + Number(x.total), 0);
    const base: DRCEDataContext = {
    ...DEMO_DATA_CTX,
    assessment: { ...DEMO_DATA_CTX.assessment, position: '3 / 42', total: sum, average: Math.round((sum / rows.length) * 10) / 10 } as DRCEDataContext['assessment'],
    student: previewLanguage === 'ar'
      ? {
        ...DEMO_DATA_CTX.student,
        fullName: 'سارة ناكاتو',
        firstName: 'سارة',
        lastName: 'ناكاتو',
        gender: 'أنثى',
        className: 'السادس شرق',
        streamName: 'شرق',
      }
      : DEMO_DATA_CTX.student,
    subjects: previewLanguage === 'ar'
      ? [
        { id: 1, name: 'الرياضيات', totalMarks: 100, subjectType: 'primary' },
        { id: 2, name: 'اللغة الإنجليزية', totalMarks: 100, subjectType: 'primary' },
        { id: 3, name: 'العلوم', totalMarks: 100, subjectType: 'primary' },
        { id: 4, name: 'الدراسات الاجتماعية', totalMarks: 100, subjectType: 'primary' },
        { id: 5, name: 'السواحيلية', totalMarks: 100, subjectType: 'primary' },
      ]
      : [...DEMO_DATA_CTX.subjects, ...extra.map(x => x.subject)],
    results: previewLanguage === 'ar'
      ? rows.map((r, idx) => ({
        ...r,
        subjectName: ['الرياضيات', 'اللغة الإنجليزية', 'العلوم', 'الدراسات الاجتماعية', 'السواحيلية'][idx] ?? r.subjectName,
        comment: ['ممتاز', 'جيد جداً', 'جيد', 'متميز', 'مقبول'][idx] ?? r.comment,
      }))
      : rows,
    comments: previewLanguage === 'ar'
      ? {
        classTeacher: 'طالبة مجتهدة وتظهر تقدماً واضحاً.',
        dos: 'واصلي هذا الأداء الممتاز.',
        headTeacher: 'أحسنتِ، حافظي على هذا المستوى.',
      }
      : DEMO_DATA_CTX.comments,
    meta: {
      ...DEMO_DATA_CTX.meta,
      ...school,
      term: previewLanguage === 'ar' ? 'الفصل الأول' : DEMO_DATA_CTX.meta.term,
      reportTitle: previewLanguage === 'ar' ? 'تقرير نهاية الفصل الأول 2026' : DEMO_DATA_CTX.meta.reportTitle,
    },
    language: previewLanguage,
    };
    return { ...base, student: { ...base.student, ...EXAMPLE_MORE.student, total: String(sum), average: String(Math.round((sum / rows.length) * 10) / 10) }, meta: { ...base.meta, ...EXAMPLE_MORE.meta } } as DRCEDataContext;
  }, [previewLanguage, exampleSize, school, examKeys]);
  const previewRenderCtx = React.useMemo<DRCERenderContext>(() => ({
    ...DEMO_RENDER_CTX,
    school: school ? {
      ...DEMO_RENDER_CTX.school,
      name: school.schoolName || DEMO_RENDER_CTX.school.name, address: school.schoolAddress || '', contact: school.schoolContact || '',
      // What the school has not filled in will not print, so it is not shown here either.
      arabic_name: school.arabicName || '', center_no: school.centerNo || '', registration_no: school.regNo || '',
      logo_url: school.logoUrl || DEMO_RENDER_CTX.school.logo_url,
    } : DEMO_RENDER_CTX.school,
    language: previewLanguage,
    isRTL: previewDirection === 'rtl',
  }), [previewLanguage, previewDirection, school]);

  // Phase 2 — keep the current document readable from the keydown handler
  // (clipboard shortcuts) without re-binding the listener on every edit.
  const documentRef = useRef(document);
  useEffect(() => { documentRef.current = document; }, [document]);

  /** The page being edited, as lists. */
  function pageNow() {
    const d = documentRef.current, i = (d.pages ?? []).findIndex(p => p.id === activePageIdRef.current);
    const page = i >= 0 ? d.pages![i] : null;
    return { d, sections: page ? page.sections ?? [] : d.sections ?? [], shapes: [...(i > 0 ? [] : d.shapes ?? []), ...(page?.shapes ?? [])] };
  }

  /** Arrow keys: fixed things move by a pixel, sections in normal order move one place. */
  function nudge(key: string, by: number) {
    const s = selection.snapshot(), { d, sections } = pageNow();
    const dx = key === 'arrowleft' ? -by : key === 'arrowright' ? by : 0, dy = key === 'arrowup' ? -by : key === 'arrowdown' ? by : 0;
    const ms: DRCEMutation[] = [];
    for (const id of s.shapeIds) {
      const sh = findShape(d, id); if (!sh || sh.locked) continue;
      const b = shapeBox(sh); ms.push({ type: 'UPDATE_SHAPE', id, updates: fitShape(sh, { ...b, x: b.x + dx, y: b.y + dy }) });
    }
    for (const id of s.sectionIds) {
      const f = findSection(d, id)?.frame;
      if (f?.place === 'free' && !f.locked) ms.push({ type: 'SET_FRAME', sectionId: id, frame: { x: r1((f.x ?? 0) + dx), y: r1((f.y ?? 0) + dy) } });
    }
    if (ms.length) { mutate({ type: 'BATCH', mutations: ms }, `nudge/${[...s.shapeIds, ...s.sectionIds].join()}`); return; }
    if (s.sectionIds.size === 1 && (dx || dy)) {
      const id = [...s.sectionIds][0], m = findSection(d, id)?.frame?.locked ? null : stepSection(sections, id, dx + dy < 0 ? -1 : 1);
      if (m) mutate(m);
    }
  }

  function pageKeys(key: string, shift: boolean) {
    const s = selection.snapshot(), { d, sections, shapes } = pageNow();
    if (key === 'a') { selection.set(sections.map(x => x.id), shapes.filter(x => !x.hidden).map(x => x.id)); return; }
    const picked = [...s.shapeIds].map(id => findShape(d, id)).filter(x => !!x);
    if (!picked.length) return;
    if (key === 'g') {
      if (!shift && picked.length < 2) return;
      const g = shift ? undefined : newId('grp');
      mutate({ type: 'BATCH', mutations: picked.map(x => ({ type: 'UPDATE_SHAPE', id: x!.id, updates: { group: g } })) });
    } else mutate({ type: 'BATCH', mutations: picked.map(x => ({ type: 'ORDER_SHAPE', id: x!.id, to: key === ']' ? 'front' : 'back' })) });
  }

  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y / Delete keyboard shortcuts
  useEffect(() => {
    function handler(e: KeyboardEvent) {
      const cmd = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
      if (cmd && key === 's') { e.preventDefault(); saveRef.current(); return; }
      const typing = (() => {
        const el = e.target as HTMLElement | null;
        if (!el?.closest) return false;
        if (el.tagName === 'INPUT') return !['range', 'checkbox', 'color', 'radio', 'button', 'file'].includes((el as HTMLInputElement).type);
        return el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || !!el.closest('[contenteditable="true"]');
      })();
      // While typing in a box, Ctrl+Z belongs to that box.
      if (cmd && key === 'z' && !e.shiftKey && !typing) { e.preventDefault(); undo(); }
      if (cmd && (key === 'y' || (key === 'z' && e.shiftKey)) && !typing) { e.preventDefault(); redo(); }
      if (cmd && !typing && ['a', 'g', ']', '['].includes(key)) { e.preventDefault(); pageKeys(key, e.shiftKey); return; }
      if (!cmd && !typing && key.startsWith('arrow') && selection.snapshot().primary) {
        if ((e.target as HTMLElement)?.tagName === 'INPUT') return;    // a slider keeps its own arrows
        e.preventDefault(); nudge(key, e.shiftKey ? 10 : 1); return;
      }
      // Phase 2 — clipboard shortcuts (the toolbar buttons already advertise
      // these; wire them here so they actually work). Skip while editing text
      // so native copy/paste in inputs is untouched.
      if ((e.ctrlKey || e.metaKey) && ['c', 'v', 'd'].includes(e.key.toLowerCase())) {
        const t = e.target as HTMLElement | null;
        const tag = t?.tagName ?? '';
        const inText = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
          || !!t?.isContentEditable || !!(t?.closest && t.closest('[contenteditable="true"]'));
        if (!inText) {
          const k = e.key.toLowerCase();
          if (k === 'c') { if (copySelection(documentRef.current, selection.snapshot())) e.preventDefault(); }
          else if (k === 'v') { e.preventDefault(); pasteClipboard(handleMutate); }
          else if (k === 'd') { e.preventDefault(); duplicateSelection(documentRef.current, selection.snapshot(), handleMutate); }
        }
      }
      // Shortcut keys for drawing tools
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        // Phase 0 fix C2 — bail out for any field accepting text input, including:
        //   • input / textarea / select
        //   • contentEditable cells (X4 table cells, inline text edits)
        //   • elements inside a [contenteditable] ancestor
        const t = e.target as HTMLElement | null;
        const tag = t?.tagName ?? '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (t?.isContentEditable) return;
        if (t?.closest && t.closest('[contenteditable="true"]')) return;
        switch (e.key.toLowerCase()) {
          case 'v': setActiveTool('select');   break;
          case 'a': setActiveTool('arrow');    break;
          case 'l': setActiveTool('line');     break;
          case 'r': setActiveTool('rect');     break;
          case 'e': setActiveTool('ellipse');  break;
          case 't': setActiveTool('text');     break;
          case '3': setActiveTool('triangle'); break;
          case 'd': setActiveTool('diamond');  break;
          case '5': setActiveTool('pentagon'); break;
          case '6': setActiveTool('hexagon');  break;
          case '*': setActiveTool('star');     break;
          case 'delete': case 'backspace': {
            e.preventDefault();
            removeSelection(handleMutate);
            break;
          }
          case 'escape':
            setActiveTool('select');
            selection.clear();
            break;
        }
      }
    }
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undo, redo, mutate]);

  // ── Phase 1: crash recovery + unsaved-work guard ──────────────────────────
  // On mount, offer to restore a newer local draft (survives tab close/crash).
  useEffect(() => {
    if (!hasDbId) return;
    const draft = recoverableDraft(documentDbId, initial);
    if (draft) setRecoverable(draft);
  }, [documentDbId, hasDbId, initial]);

  // Autosave the working document to a local draft (debounced) while dirty, so
  // nothing is lost between manual (versioned) saves. Cleared on save/discard.
  useEffect(() => {
    if (!hasDbId || !isDirty) return;
    const h = setTimeout(() => saveDraft(documentDbId, document), 1200);
    return () => clearTimeout(h);
  }, [document, isDirty, hasDbId, documentDbId]);

  // Warn before leaving with unsaved changes (native browser prompt).
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  // P5 — transparently thread the active pageId into ADD_SECTION so newly
  // added sections land on the page the user is currently viewing.
  // REORDER_SECTIONS also picks up the page id when one is active.
  const activePageIdRef = useRef(activePageId);
  useEffect(() => { activePageIdRef.current = activePageId; }, [activePageId]);
  const handleMutate = useCallback((m: DRCEMutation, join?: string) => {
    const pid = activePageIdRef.current;
    // New things go to the page being looked at — also when they are part of a bigger change.
    const here = (x: DRCEMutation): DRCEMutation => {
      if (x.type === 'BATCH') return { ...x, mutations: x.mutations.map(here) };
      if (pid && (x.type === 'ADD_SECTION' || x.type === 'REORDER_SECTIONS' || x.type === 'ADD_SHAPE') && x.pageId == null) return { ...x, pageId: pid };
      return x;
    };
    mutate(here(m), join);
  }, [mutate]);

  // Round 1 — Save current document as a reusable starter for the school.
  async function saveAsStarter() {
    if (!hasDbId) { showToast('error', 'Save the document first'); return; }
    const k = findKind(document.meta.document_kind);
    const name = window.prompt(`Name this starter (it will appear in the "${k.label}" section of the gallery)`, document.meta.name);
    if (!name?.trim()) return;
    try {
      const res = await fetch('/api/drce/starters', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          name:           name.trim(),
          kind:           document.meta.document_kind ?? 'report',
          fromDocumentId: documentDbId,
          description:    `Saved from "${document.meta.name}"`,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        showToast('error', data?.error ?? 'Failed to save starter');
        return;
      }
      showToast('success', `Saved as starter under "${k.label}"`);
    } catch (e) {
      showToast('error', (e as Error).message);
    }
  }

  // P4 — workflow action handler. Drives the per-status buttons in the header.
  async function runWorkflow(action: WorkflowAction) {
    if (!hasDbId) return;
    let notes: string | undefined;
    if (action === 'reject' || action === 'approve') {
      const ans = window.prompt(
        action === 'reject'
          ? 'Reason for sending this back to draft? (optional)'
          : 'Optional approval note',
        '',
      );
      if (ans === null) return;  // cancelled
      notes = ans.trim() || undefined;
    } else if (action === 'archive') {
      if (!window.confirm('Archive this template? It stops appearing in the active list.')) return;
    }
    try {
      const res = await fetch(`/api/dvcf/documents/${documentDbId}/workflow`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, notes }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        showToast('error', data?.error ?? `Failed to ${action}`);
        return;
      }
      setStatus(data.status as TemplateStatus);
      showToast('success', `Template ${data.status.replace('_', ' ')}`);
    } catch (e) {
      showToast('error', (e as Error).message);
    }
  }

  async function handleSave() {
    if (saving) return;
    setSaving(true);
    try {
      await onSave(document);
      // Phase 0 fix H3 — pin savedIndex to the just-saved doc so isDirty
      // accurately reflects "differs from server" (not just "moved at all").
      markSaved();
      // Phase 1 — the server now holds this state; drop the recovery draft.
      if (hasDbId) clearDraft(documentDbId);
      setRecoverable(null);
      showToast('success', 'Template saved');
      setSavedAt(new Date());
      // Refresh the version chip — read the latest version number from the API.
      if (hasDbId) {
        try {
          const res = await fetch(`/api/dvcf/documents/${documentDbId}/versions`);
          const data = await res.json();
          if (data?.success && Array.isArray(data.versions) && data.versions.length > 0) {
            setCurrentVersionNo(Number(data.versions[0].version_no));
          }
        } catch { /* non-blocking */ }
      }
    } catch (e) {
      showToast('error', (e as Error)?.message || 'The design was not saved. Try again.');
    } finally {
      setSaving(false);
    }
  }

  const saveRef = useRef(handleSave);
  saveRef.current = handleSave;

  // Initial version chip — load the latest version_no once at mount.
  useEffect(() => {
    if (!hasDbId) return;
    fetch(`/api/dvcf/documents/${documentDbId}/versions`)
      .then(r => r.json())
      .then(data => {
        if (data?.success && Array.isArray(data.versions) && data.versions.length > 0) {
          setCurrentVersionNo(Number(data.versions[0].version_no));
        }
      })
      .catch(() => { /* silent */ });
  }, [documentDbId, hasDbId]);

  /** Make the whole page width (or height) visible. */
  function fit(how: 'width' | 'page') {
    const el = scrollRef.current; if (!el) return;
    const d = resolvePageDimensions({ ...document.theme, ...(document.pages?.find(p => p.id === activePageId)?.themeOverride ?? {}) } as DRCEDocument['theme']);
    const w = (el.clientWidth - 64) / d.width, h = (el.clientHeight - 64) / d.minHeight;
    setPreviewScale(Math.min(2, Math.max(0.25, Math.floor((how === 'width' ? w : Math.min(w, h)) * 100) / 100)));
  }

  return (
    <div ref={shellRef} style={full ? undefined : { height: `max(560px, calc(100dvh - ${top}px))` }} className={full ? 'fixed inset-0 z-[70] flex flex-col bg-white dark:bg-slate-950 overflow-hidden' : "flex flex-col bg-gradient-to-b from-slate-50 to-white dark:from-slate-950 dark:to-slate-900 overflow-hidden"}>
      {/* Report fonts, so the font list shows each in its own letters */}
      <style dangerouslySetInnerHTML={{ __html: allFontFaces() }} />
      {/* ── Phase 1: crash-recovery banner ──────────────────────────────────────── */}
      {recoverable && (
        <div className="flex items-center gap-3 px-4 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900 text-sm text-amber-800 dark:text-amber-200 flex-shrink-0">
          <span className="flex-1">
            Unsaved changes from your last session were recovered
            {` (${new Date(recoverable.savedAt).toLocaleString()})`}.
          </span>
          <button
            type="button"
            onClick={() => { reset(recoverable.doc); setRecoverable(null); showToast('success', 'Draft restored'); }}
            className="px-2.5 py-1 rounded-md bg-amber-600 text-white text-xs font-semibold hover:bg-amber-500"
          >
            Restore
          </button>
          <button
            type="button"
            onClick={() => { if (hasDbId) clearDraft(documentDbId); setRecoverable(null); }}
            className="px-2.5 py-1 rounded-md border border-amber-300 dark:border-amber-800 text-xs font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40"
          >
            Discard
          </button>
        </div>
      )}

      {/* ── Top bar (refreshed) ──────────────────────────────────────────────────── */}
      <div className="flex items-center gap-2 px-4 py-2 border-b border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex-shrink-0 shadow-sm">
        {/* Left: identity + save state pill */}
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold text-sm text-gray-800 dark:text-white truncate max-w-[14rem]">
            {document.meta.name}
          </span>
          {hasDbId && currentVersionNo != null && (
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              title={t('drce.versions')}
              className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full font-semibold bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-200 dark:hover:bg-indigo-900/60 transition-colors"
            >
              v{currentVersionNo}
            </button>
          )}
          {isDirty
            ? <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">● unsaved</span>
            : savedAt
              ? <span className="text-[11px] text-emerald-600 dark:text-emerald-400">✓ saved</span>
              : null}

          {/* Document-kind chip — Canva-style "what is this?" classifier */}
          {(() => {
            const k = findKind(document.meta.document_kind);
            return (
              <span
                className="inline-flex items-center text-[10px] px-1.5 py-0.5 rounded-full font-semibold bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300"
                title={`${k.description} (click "Save as starter" to share this layout under "${k.label}")`}
              >
                <span className="mr-0.5">{k.icon}</span>{k.label}
              </span>
            );
          })()}

          {/* P4 — workflow status badge */}
          {hasDbId && (
            <span
              className={[
                'inline-flex items-center text-[10px] px-1.5 py-0.5 rounded-full font-semibold uppercase tracking-wide',
                status === 'draft'            ? 'bg-gray-200 text-gray-700' :
                status === 'pending_approval' ? 'bg-amber-100 text-amber-700' :
                status === 'approved'         ? 'bg-blue-100 text-blue-700' :
                status === 'published'        ? 'bg-emerald-100 text-emerald-700' :
                                                'bg-rose-100 text-rose-700',
              ].join(' ')}
              title={`Workflow status: ${status.replace('_', ' ')}`}
            >
              {status.replace('_', ' ')}
            </span>
          )}
        </div>

        <div className="flex-1" />

        {/* Variable picker — insert {tokens} into any focused text field */}
        <VariablePicker />

        <div className="w-px h-5 bg-gray-200 dark:bg-slate-700" />

        {/* Zoom controls (clearer than the bare range slider) */}
        <button
          type="button"
          onClick={() => setPreviewScale(s => Math.max(0.25, Math.round((s - 0.1) * 100) / 100))}
          className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-slate-700 text-gray-500"
          title={t('common.less')}
        >
          <ZoomOut size={14} />
        </button>
        <button type="button" title="Show the whole page" onClick={() => fit('page')} onDoubleClick={() => fit('width')}
          className="text-[11px] w-10 py-1 rounded text-center text-gray-600 dark:text-gray-300 tabular-nums hover:bg-gray-100 dark:hover:bg-slate-700">{Math.round(previewScale * 100)}%</button>
        <button
          type="button"
          onClick={() => setPreviewScale(s => Math.min(2, Math.round((s + 0.1) * 100) / 100))}
          className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-slate-700 text-gray-500"
          title={t('common.more')}
        >
          <ZoomIn size={14} />
        </button>

        <div className="w-px h-5 bg-gray-200 dark:bg-slate-700" />

        <button type="button" title={`${t('actions.undo')} (Ctrl+Z)`} disabled={!canUndo} onClick={undo}
          className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-slate-700 text-gray-600 dark:text-gray-300 disabled:opacity-30">
          <Undo2 size={15} />
        </button>
        <button type="button" title={`${t('actions.redo')} (Ctrl+Y)`} disabled={!canRedo} onClick={redo}
          className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-slate-700 text-gray-600 dark:text-gray-300 disabled:opacity-30">
          <Redo2 size={15} />
        </button>

        {hasDbId && (
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            title={t('drce.versions')}
            className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-slate-700 text-gray-600 dark:text-gray-300"
          >
            <History size={15} />
          </button>
        )}

        {/* P4 — workflow buttons. Each appears only when the lifecycle AND
            the user's capabilities allow it. */}
        {hasDbId && allowedActions(status, caps).map(action => (
          <button
            key={action}
            type="button"
            onClick={() => runWorkflow(action)}
            className={[
              'text-[11px] font-semibold px-2.5 py-1.5 rounded-md transition-colors',
              action === 'submit'    ? 'bg-amber-500 text-white hover:bg-amber-400' :
              action === 'approve'   ? 'bg-blue-600 text-white hover:bg-blue-500' :
              action === 'publish'   ? 'bg-emerald-600 text-white hover:bg-emerald-500' :
              action === 'reject'    ? 'bg-rose-100 text-rose-700 hover:bg-rose-200' :
              action === 'archive'   ? 'bg-slate-200 text-slate-700 hover:bg-slate-300' :
              action === 'unarchive' ? 'bg-slate-200 text-slate-700 hover:bg-slate-300' :
                                       'bg-gray-200 text-gray-700',
            ].join(' ')}
            title={`${action.charAt(0).toUpperCase()}${action.slice(1)} template`}
          >
            {action === 'submit'    ? 'Submit for approval' :
             action === 'approve'   ? 'Approve' :
             action === 'reject'    ? 'Send back' :
             action === 'publish'   ? 'Publish' :
             action === 'archive'   ? 'Archive' :
             action === 'unarchive' ? 'Restore' : action}
          </button>
        ))}

        {/* Save as starter — surfaces the current doc as a reusable seed in the gallery. */}
        {hasDbId && (caps.edit || caps.admin) && (
          <button
            type="button"
            onClick={saveAsStarter}
            title={t('drce.saveAsBlock')}
            className="text-[11px] font-semibold px-2 py-1.5 rounded-md text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/30"
          >
            Save as starter
          </button>
        )}

        <button
          type="button"
          onClick={handleSave}
          disabled={saving || (!caps.edit && !caps.admin)}
          title={caps.edit || caps.admin ? `${t('actions.save')} (Ctrl+S)` : t('identity.youDontHavePermission')}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg shadow-sm disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          Save
        </button>
      </div>

      {hasDbId && (
        <VersionHistoryDrawer
          documentId={documentDbId}
          open={historyOpen}
          onClose={() => setHistoryOpen(false)}
          // The editor mounts with `initial`; swapping the active document
          // mid-session would require lifting the fetch out. A full reload is
          // the simplest correct boundary for restore, which is a rare action.
          onRestored={() => { window.location.reload(); }}
          currentVersion={currentVersionNo}
        />
      )}

      {/* ── Drawing toolbar ───────────────────────────────────────────────────────── */}
      <DrawingToolbar
        activeTool={activeTool}
        selectedShapeId={selectedShapeId}
        onToolChange={(t) => { setActiveTool(t); if (t !== 'select') setSelectedId(null); }}
        onAddImage={(url) => {
          // P3 — Image tool: drop a default 200×140 image at the top-left of
          // the canvas; the user can then drag/resize/rotate as usual.
          const id = 'sh_' + Math.random().toString(36).slice(2, 10);
          handleMutate({
            type: 'ADD_SHAPE',
            shape: { id, type: 'image', x: 40, y: 40, w: 200, h: 140,
              src: url, fit: 'contain', opacity: 1, rotation: 0 },
          });
          setSelectedShapeId(id);
          setActiveTool('select');
        }}
        onDeleteShape={() => removeSelection(handleMutate)}
      >
        <div className="flex items-center gap-1.5">
          <div role="radiogroup" aria-label="How dragging a section works" className="flex rounded-md border border-gray-200 dark:border-slate-600 overflow-hidden">
            {([['order', 'In order', 'Dragging a section changes its turn on the page, or puts it beside another'], ['free', 'Anywhere', 'Dragging a section fixes it exactly where you drop it']] as const).map(([v, t, h]) => (
              <button key={v} type="button" role="radio" aria-checked={moveMode === v} title={h} onClick={() => setMoveMode(v)}
                className={`px-2.5 py-1 text-xs whitespace-nowrap ${moveMode === v ? 'bg-indigo-600 text-white' : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-700'}`}>{t}</button>
            ))}
          </div>
          <TopToggle on={snapOn} title="Things line up with each other while you drag" onClick={() => setSnapOn(v => !v)} icon={<Magnet size={14} />} label="Line up" />
          <TopToggle on={gridOn} title="Show squares to place things evenly" onClick={() => setGridOn(v => !v)} icon={<Grid3x3 size={14} />} label="Grid" />
          {previewLanguage !== 'ar' && (
            <select aria-label="Subjects in the example" title="How long the example report is" value={exampleSize} onChange={e => setExampleSize(Number(e.target.value))}
              className="text-xs px-1.5 py-1 rounded-md border border-gray-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-gray-600 dark:text-gray-300">
              {[5, 9, 14].map(n => <option key={n} value={n}>{n} subjects</option>)}
            </select>
          )}
          <TopToggle on={preview} title="See the report without the design tools" onClick={() => { setPreview(v => !v); selection.clear(); setActiveTool('select'); }} icon={<Eye size={14} />} label="Preview" />
          <TopToggle on={full} title={full ? 'Back to the normal size' : 'Use the whole window for designing'} onClick={() => setFull(v => !v)} icon={full ? <Minimize2 size={14} /> : <Maximize2 size={14} />} label={full ? 'Smaller' : 'Full screen'} />
        </div>
      </DrawingToolbar>

      {/* Round 1 — soft warnings when document settings look unusual for
          the declared document kind (portrait certificate, A4 ID card, …).
          Dismissible, never blocking. */}
      <KindAdvisories doc={document} onMutate={handleMutate} />

      {/* P5 — page navigator (visible always; offers Enable-multi-page for
          single-page docs and a pill-bar for multi-page docs). */}
      <PageNavigator
        doc={document}
        activePageId={activePageId}
        onActivePageChange={setActivePageId}
        onMutate={handleMutate}
      />

      {/* ── Three-panel body ─────────────────────────────────────────────────── */}
      <div className="flex flex-1 min-h-0 overflow-hidden">

        {/* Left: Section list */}
        <aside className={[
          'flex-shrink-0 border-r border-gray-100 dark:border-slate-700 bg-white dark:bg-slate-900 transition-all duration-200 overflow-hidden',
          leftCollapsed || preview ? 'w-0' : 'w-60',
        ].join(' ')}>
          <div className="w-60 h-full flex flex-col">
          <div role="tablist" className="flex border-b border-gray-100 dark:border-slate-700">
            {([['add', 'Add'], ['layers', 'On this page']] as const).map(([k, t]) => (
              <button key={k} type="button" role="tab" aria-selected={leftTab === k} onClick={() => setLeftTab(k)}
                className={`flex-1 py-2 text-xs font-medium ${leftTab === k ? 'border-b-2 border-indigo-500 text-indigo-600 dark:text-indigo-300' : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'}`}>{t}</button>
            ))}
          </div>
          <div className="flex-1 min-h-0">
          {leftTab === 'add' ? <AddPanel doc={document} onStart={a => { setActiveTool('select'); setAdding(a); }} /> : (
          <SectionListPanel
            sections={
              // P5 — in multi-page mode the section list shows ONLY the
              // active page's sections; in single-page mode it shows the
              // top-level array (legacy behaviour).
              activePageId
                ? (document.pages?.find(p => p.id === activePageId)?.sections ?? [])
                : document.sections
            }
            shapes={[...((document.pages ?? []).findIndex(p => p.id === activePageId) > 0 ? [] : document.shapes ?? []), ...(document.pages?.find(p => p.id === activePageId)?.shapes ?? [])]}
            selectedId={selectedId}
            selectedShapeId={selectedShapeId}
            onSelect={setSelectedId}
            onSelectShape={setSelectedShapeId}
            onMutate={handleMutate}
          />
          )}
          </div>
          </div>
        </aside>

        {/* Toggle buttons */}
        <div className="flex flex-col gap-1 border-r border-gray-100 dark:border-slate-700 px-0.5 py-2 bg-gray-50 dark:bg-slate-800 flex-shrink-0">
          <button
            type="button"
            title={leftCollapsed ? `${t('drceProperties.show')} ${t('drce.sections')}` : `${t('drceProperties.hide')} ${t('drce.sections')}`}
            onClick={() => setLeftCollapsed(v => !v)}
            className="p-1 rounded text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
          >
            {leftCollapsed ? <Eye size={14} /> : <EyeOff size={14} />}
          </button>
        </div>

        {/* Centre: the page */}
        <main ref={scrollRef} className="flex-1 min-w-0 bg-gray-100 dark:bg-slate-950 overflow-auto">
          {preview ? (
            <div style={{ padding: 28, minWidth: 'max-content' }}>
              <div data-drce-preview style={{ zoom: previewScale, width: 'max-content', margin: '0 auto', background: document.pages?.length ? undefined : '#fff', boxShadow: '0 4px 32px rgba(0,0,0,0.14)' } as React.CSSProperties}>
                <DRCEDocumentRenderer document={document} dataCtx={previewDataCtx} renderCtx={previewRenderCtx} />
              </div>
            </div>
          ) : (
            <Stage
              document={document}
              onMutate={handleMutate}
              pageId={activePageId}
              dataCtx={previewDataCtx}
              renderCtx={previewRenderCtx}
              scale={previewScale}
              tool={activeTool}
              onToolDone={() => setActiveTool('select')}
              mode={moveMode}
              snap={snapOn}
              grid={gridOn}
              adding={adding}
              onAddingDone={() => setAdding(null)}
              onUploadImage={uploadPicture}
              onOpenLook={() => { setRightCollapsed(false); setPropTab('section'); }}
              scrollRef={scrollRef}
            />
          )}
        </main>

        {/* Toggle right */}
        <div className="flex flex-col gap-1 border-l border-gray-100 dark:border-slate-700 px-0.5 py-2 bg-gray-50 dark:bg-slate-800 flex-shrink-0">
          <button
            type="button"
            title={rightCollapsed ? `${t('drceProperties.show')} ${t('drceProperties.style')}` : `${t('drceProperties.hide')} ${t('drceProperties.style')}`}
            onClick={() => setRightCollapsed(v => !v)}
            className="p-1 rounded text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
          >
            {rightCollapsed ? <Eye size={14} /> : <EyeOff size={14} />}
          </button>
        </div>

        {/* Right: Properties */}
        <aside className={[
          'flex-shrink-0 border-l border-gray-100 dark:border-slate-700 bg-white dark:bg-slate-900 transition-all duration-200 overflow-hidden',
          rightCollapsed || preview ? 'w-0' : 'w-80',
        ].join(' ')}>
          {selectedShapeId ? (
            <ShapePropertiesPanel
              shape={findShape(document, selectedShapeId)}
              onUpdate={(u) => mutate({ type: 'UPDATE_SHAPE', id: selectedShapeId, updates: u })}
              onDelete={() => removeSelection(handleMutate)}
            />
          ) : (
            <PropertiesPanel
              doc={document}
              selectedSectionId={selectedId}
              onMutate={handleMutate}
              activeTab={propTab}
              onTabChange={setPropTab}
            />
          )}
        </aside>
      </div>
    </div>
  );
}

function TopToggle({ on, title, onClick, icon, label }: { on: boolean; title: string; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button type="button" aria-pressed={on} title={title} onClick={onClick}
      className={`flex items-center gap-1 whitespace-nowrap text-xs px-2 py-1 rounded-md border ${on ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-200 dark:border-indigo-700' : 'border-gray-200 dark:border-slate-600 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-700'}`}>
      {icon}<span className="hidden 2xl:inline">{label}</span>
    </button>
  );
}
