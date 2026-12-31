'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  ChefHat, Eye, Check, Copy, Plus, Trash2,
  Sparkles, ArrowLeft, RefreshCw, Pencil, Loader2, Library,
} from 'lucide-react';
import type { DRCEDocument, DRCEDataContext } from '@/lib/drce/schema';
import { DRCEDocumentRenderer } from '@/components/drce/DRCEDocumentRenderer';
import { findKind, BUILT_IN_KINDS } from '@/lib/drce/kinds';
import type { DRCERenderContext } from '@/components/drce/types';
import { GenerateSnapshotButton } from '@/components/reports/GenerateSnapshotButton';
import { useI18n } from '@/components/i18n/I18nProvider';
import { uiIsArabic, isEnglishText } from '@/lib/toast';
import { kindLabel, kindDescription } from '@/lib/i18n/kinds';

// ============================================================================
// Sample data used for card mini-previews
// ============================================================================

const PREVIEW_DATA: DRCEDataContext = {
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
    { id: 1, name: 'Mathematics',    totalMarks: 100, subjectType: 'primary' },
    { id: 2, name: 'English',        totalMarks: 100, subjectType: 'primary' },
    { id: 3, name: 'Science',        totalMarks: 100, subjectType: 'primary' },
    { id: 4, name: 'Social Studies', totalMarks: 100, subjectType: 'primary' },
  ],
  results: [
    { subjectName: 'Mathematics',    midTermScore: 72, endTermScore: 85, total: 157, grade: 'D1', comment: 'Excellent', initials: 'JO', teacherName: 'J. Okello' },
    { subjectName: 'English',        midTermScore: 65, endTermScore: 78, total: 143, grade: 'D2', comment: 'Very good', initials: 'AM', teacherName: 'A. Mutesi' },
    { subjectName: 'Science',        midTermScore: 58, endTermScore: 69, total: 127, grade: 'C3', comment: 'Good',      initials: 'BK', teacherName: 'B. Kasozi' },
    { subjectName: 'Social Studies', midTermScore: 70, endTermScore: 82, total: 152, grade: 'D1', comment: 'Outstanding', initials: 'JO', teacherName: 'J. Okello' },
  ],
  assessment: { classPosition: 3, streamPosition: 2, aggregates: 8, division: 'I', totalStudents: 42 },
  comments: {
    classTeacher: 'Sarah is a diligent student who shows great promise.',
    dos:          'Keep up the excellent work.',
    headTeacher:  'Well done. Maintain the momentum.',
  },
  meta: {
    term: 'Term 1', year: '2026', reportTitle: 'END OF TERM I REPORT CARD 2026',
    schoolName: '', schoolAddress: '', schoolContact: '', schoolEmail: '', centerNo: '', registrationNo: '',
    arabicName: null, arabicAddress: null, logoUrl: null,
    // Phase B sample so card previews resolve {next_term_begins | date:"…"}
    // etc. (real renders read these from snapshot.config.calendar populated
    // at generation time).
    nextTermBegins: '2026-05-15',
    calendar: {
      next_term_starts_at: '2026-05-15',
      this_term_ends_at:   '2026-04-12',
      next_term_name:      'Term 2',
      prev_term_name:      null,
      year_rollover:       false,
    },
  },
};

// Static portion of the preview context. The `language` and `isRTL` fields
// are merged in at the call site so the live preview honours whatever
// language the user has selected (Topbar language toggle ⇄ Settings →
// Appearance card ⇄ MobileDrawer).
const PREVIEW_RENDER_BASE: Omit<DRCERenderContext, 'language' | 'isRTL'> = {
  school: {
    name:            'DRAIS Model School',
    arabic_name:     'مدرسة درايس النموذجية',
    address:         'Plot 1, School Road, Kampala',
    contact:         '+256 700 000 000',
    center_no:       'CEN-001',
    registration_no: 'REG-2020',
    logo_url:        '/uploads/logo.png',
  },
};

// ============================================================================
// Scaled-down live preview of a DRCE document
// ============================================================================
function DocMiniPreview({ doc }: { doc: DRCEDocument }) {
  const { lang } = useI18n();
  const CARD_W = 280;
  const DOC_W  = 794; // A4 portrait px baseline
  const scale  = CARD_W / DOC_W;

  // Inherit the user's active language so card previews flip whenever they
  // toggle the Topbar language switcher. Falls back to 'en' on first paint.
  const renderCtx: DRCERenderContext = {
    ...PREVIEW_RENDER_BASE,
    language: lang === 'ar' ? 'ar' : 'en',
    isRTL: lang === 'ar',
  };

  return (
    <div style={{ width: CARD_W, height: 200, overflow: 'hidden', position: 'relative', background: '#f5f5f5' }}>
      <div style={{
        transform:       `scale(${scale})`,
        transformOrigin: 'top left',
        width:           DOC_W,
        pointerEvents:   'none',
        userSelect:      'none',
      }}>
        <DRCEDocumentRenderer
          document={doc}
          dataCtx={PREVIEW_DATA}
          renderCtx={renderCtx}
        />
      </div>
    </div>
  );
}


// ============================================================================
// MAIN: Kitchen Page — manages dvcf_documents directly
// ============================================================================
export default function ReportsKitchen() {
  const { t, lang, rich, digits } = useI18n();
  const router = useRouter();
  const [documents, setDocuments] = useState<DRCEDocument[]>([]);
  const [activeDocId, setActiveDocId] = useState<number | null>(null);
  const [previewDoc, setPreviewDoc]   = useState<DRCEDocument | null>(null);
  const [loading, setLoading]         = useState(true);
  const [deletingId, setDeletingId]   = useState<number | null>(null);
  const [renamingId, setRenamingId]   = useState<number | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<number | null>(null);
  const [activatingId, setActivatingId]   = useState<number | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  // Phase 1 — rename modal (replaces the obsolete window.prompt).
  const [renameTarget, setRenameTarget] = useState<DRCEDocument | null>(null);
  const [renameValue, setRenameValue]   = useState('');
  // Canva-style kind filter — defaults to "all" so the existing kitchen
  // behaviour is unchanged for users who don't care about kinds.
  const [kindFilter, setKindFilter] = useState<string>('all');

  const showMsg = (type: 'success' | 'error', text: string) => {
    setMessage({ type, text });
    setTimeout(() => setMessage(null), 3500);
  };

  const docNumId = (doc: DRCEDocument) => parseInt(doc.meta.id, 10);

  // Phase 1 — a template is protected (can't be renamed/deleted) when it is a
  // built-in DRAIS template: a non-numeric string id (e.g. 'drce-emergency-…')
  // or a global row with no school_id. Mirrors the API's ownership guard so the
  // UI can explain *why* instead of surfacing an opaque "Cannot rename".
  const isBuiltIn = (doc: DRCEDocument) => {
    const m = doc.meta as { id: string; school_id?: number | null };
    return Number.isNaN(parseInt(m.id, 10)) || m.school_id == null;
  };
  const BUILTIN_PROTECTION = t('drce.kitchen.builtinProtection', "This is a built-in DRAIS template, so it can’t be renamed or deleted. Use “Duplicate” to make your own editable copy.");

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [docsRes, activeRes] = await Promise.all([
        fetch('/api/dvcf/documents'),
        fetch('/api/dvcf/active'),
      ]);
      const docsData   = await docsRes.json();
      const activeData = await activeRes.json();

      if (Array.isArray(docsData.documents)) setDocuments(docsData.documents as DRCEDocument[]);
      if (activeData.document?.meta?.id) {
        setActiveDocId(parseInt(activeData.document.meta.id, 10));
      }
    } catch {
      showMsg('error', t('drce.kitchen.loadFailed', "Failed to load templates"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  const handleActivate = async (doc: DRCEDocument) => {
    const id = docNumId(doc);
    setActivatingId(id);
    try {
      const res = await fetch('/api/dvcf/active', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ document_id: id }),
      });
      const data = await res.json();
      if (data.success) {
        setActiveDocId(id);
        showMsg('success', t('drce.kitchen.nowActive', { name: doc.meta.name }));
      } else {
        showMsg('error', (data.error && !(uiIsArabic() && isEnglishText(data.error)) ? data.error : t('drce.kitchen.activateFailed', "Failed to activate")));
      }
    } catch {
      showMsg('error', t('drce.kitchen.network', "Network error"));
    } finally {
      setActivatingId(null);
    }
  };

  const handleDuplicate = async (doc: DRCEDocument) => {
    const id = docNumId(doc);
    setDuplicatingId(id);
    try {
      const cloned = structuredClone(doc);
      cloned.meta.name = t('drce.kitchen.copySuffix', { name: doc.meta.name });
      cloned.meta.id   = '';
      cloned.meta.is_default  = false;
      cloned.meta.school_id   = doc.meta.school_id;
      cloned.meta.template_key = null;

      const res = await fetch('/api/dvcf/documents', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          name:          cloned.meta.name,
          description:   '',
          schema_json:   JSON.stringify(cloned),
          document_type: cloned.meta.report_type ?? 'report_card',
        }),
      });
      const data = await res.json();
      if (data.id) {
        showMsg('success', t('drce.kitchen.duplicated', { name: cloned.meta.name }));
        fetchData();
      } else {
        showMsg('error', (data.error && !(uiIsArabic() && isEnglishText(data.error)) ? data.error : t('drce.kitchen.duplicateFailed', "Failed to duplicate")));
      }
    } catch {
      showMsg('error', t('drce.kitchen.network', "Network error"));
    } finally {
      setDuplicatingId(null);
    }
  };

  // Open the rename modal (or explain why a built-in can't be renamed).
  const handleRename = (doc: DRCEDocument) => {
    if (isBuiltIn(doc)) { showMsg('error', BUILTIN_PROTECTION); return; }
    setRenameTarget(doc);
    setRenameValue(doc.meta.name ?? '');
  };

  // Commit the rename from the modal.
  const doRename = async () => {
    const doc = renameTarget;
    if (!doc) return;
    const name = renameValue.trim();
    const current = doc.meta.name ?? '';
    if (!name || name === current) { setRenameTarget(null); return; }
    const id = docNumId(doc);
    setRenamingId(id);
    try {
      const res = await fetch(`/api/dvcf/documents/${id}`, {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ name }),
      });
      const data = await res.json();
      if (data.success) {
        showMsg('success', t('drce.kitchen.renamed', { name }));
        if (previewDoc && docNumId(previewDoc) === id) {
          setPreviewDoc({ ...previewDoc, meta: { ...previewDoc.meta, name } });
        }
        setRenameTarget(null);
        fetchData();
      } else {
        showMsg('error', (data.error && !(uiIsArabic() && isEnglishText(data.error)) ? data.error : t('drce.kitchen.renameFailed', "Cannot rename this template")));
      }
    } catch {
      showMsg('error', t('drce.kitchen.network', "Network error"));
    } finally {
      setRenamingId(null);
    }
  };

  const handleDelete = async (doc: DRCEDocument) => {
    if (isBuiltIn(doc)) { showMsg('error', BUILTIN_PROTECTION); return; }
    if (!confirm(t('drce.kitchen.confirmDelete', { name: doc.meta.name }))) return;
    const id = docNumId(doc);
    setDeletingId(id);
    try {
      const res = await fetch(`/api/dvcf/documents/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        showMsg('success', t('drce.kitchen.deleted', "Template deleted"));
        if (previewDoc && docNumId(previewDoc) === id) setPreviewDoc(null);
        fetchData();
      } else {
        showMsg('error', (data.error && !(uiIsArabic() && isEnglishText(data.error)) ? data.error : t('drce.kitchen.deleteFailed', "Cannot delete this template")));
      }
    } catch {
      showMsg('error', t('drce.kitchen.network', "Network error"));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-slate-900">
      {/* Header */}
      <div className="bg-white dark:bg-slate-800 border-b sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              onClick={() => router.push('/academics/reports')}
              className="text-gray-500 hover:text-gray-800 dark:hover:text-white flex items-center gap-1 text-sm"
            >
              <ArrowLeft size={16} className="rtl-flip" /> {t('common.back')}
            </button>
            <div className="h-4 w-px bg-gray-300 dark:bg-slate-600" />
            <ChefHat size={22} className="text-amber-600" />
            <h1 className="text-lg font-bold text-gray-800 dark:text-white">{t('drce.templateKitchen')}</h1>
            <span className="text-xs bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full">{t('drce.kitchen.engine', "Template Engine")}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={fetchData}
              className="text-sm text-gray-500 hover:text-gray-800 flex items-center gap-1"
            >
              <RefreshCw size={14} /> {t('actions.refresh')}
            </button>
            <GenerateSnapshotButton
              defaultType="secular"
              label={t('snapshot.generate')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium bg-emerald-600 text-white hover:bg-emerald-700"
            />
            <button
              onClick={() => router.push('/admin/drce/blocks')}
              title={t('drce.kitchen.blocksTitle', "Reusable section subtrees referenced by templates via block_ref")}
              className="flex items-center gap-1.5 bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200 text-sm px-3 py-1.5 rounded hover:bg-slate-50 dark:hover:bg-slate-600"
            >
              <Library size={14} /> {t('drce.blockLibrary')}
            </button>
            <button
              onClick={() => router.push('/drce/new')}
              title={t('drce.kitchen.newTitle', "Pick a starter — report, certificate, ID card, transcript, letter, or blank")}
              className="flex items-center gap-1.5 bg-indigo-600 text-white text-sm px-3 py-1.5 rounded hover:bg-indigo-700"
            >
              <Plus size={14} /> {t('drce.newDocument')}
            </button>
            <button
              onClick={() => router.push('/reports/kitchen/drce/new')}
              title={t('drce.kitchen.blankTitle', "Start a blank template directly in the editor")}
              className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"
            >
              {t('drce.kitchen.blank', "blank")}
            </button>
          </div>
        </div>
      </div>

      {/* Toast */}
      {message && (
        <div className={`fixed top-16 end-4 z-50 px-4 py-2 rounded shadow-lg text-white text-sm ${
          message.type === 'success' ? 'bg-green-600' : 'bg-red-600'
        }`}>
          {message.text}
        </div>
      )}

      <div className="max-w-7xl mx-auto px-4 py-6">
        {/* Intro banner */}
        <div className="bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-900/20 dark:to-orange-900/20 border border-amber-200 dark:border-amber-800 rounded-lg p-4 mb-6">
          <div className="flex items-start gap-3">
            <Sparkles size={20} className="text-amber-600 mt-0.5 flex-shrink-0" />
            <div>
              <h2 className="font-semibold text-amber-800 dark:text-amber-300">{t('drce.templateKitchen')}</h2>
              <p className="text-sm text-amber-700 dark:text-amber-400 mt-0.5">
                {rich('drce.kitchen.intro', { edit: <strong>{t('drce.kitchen.edit', "Edit")}</strong>, use: <strong>{t('drce.kitchen.useThis', "Use This")}</strong> })}
              </p>
            </div>
          </div>
        </div>

        {/* Kind filter pills — Canva-style "What kind of document?" navigator.
            Counts every kind present in the current list, plus "All". */}
        {documents.length > 0 && (() => {
          const counts = new Map<string, number>();
          counts.set('all', documents.length);
          for (const d of documents) {
            const k = d.meta.document_kind ?? 'report';
            counts.set(k, (counts.get(k) ?? 0) + 1);
          }
          const visibleKinds = BUILT_IN_KINDS.filter(k => counts.has(k.code));
          // Surface any school-defined kinds the user actually uses, too.
          for (const c of counts.keys()) {
            if (c !== 'all' && !visibleKinds.some(k => k.code === c)) {
              visibleKinds.push(findKind(c));
            }
          }
          return (
            <div className="flex items-center gap-1.5 mb-4 overflow-x-auto pb-1">
              {([{ code: 'all', label: t('drce.kitchen.all', "All"), icon: '📚' } as { code: string; label: string; icon: string }, ...visibleKinds]).map(k => {
                const active = kindFilter === k.code;
                const n = counts.get(k.code) ?? 0;
                return (
                  <button
                    key={k.code}
                    onClick={() => setKindFilter(k.code)}
                    className={[
                      'inline-flex items-center text-[11px] px-2.5 py-1 rounded-full font-medium whitespace-nowrap',
                      active
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200',
                    ].join(' ')}
                  >
                    <span className="me-1">{k.icon}</span>{k.code === 'all' ? k.label : kindLabel(t, k)}
                    <span className="ms-1 opacity-70">{digits(n)}</span>
                  </button>
                );
              })}
            </div>
          );
        })()}

        {loading ? (
          <div className="flex items-center justify-center py-16 text-gray-400 gap-2">
            <Loader2 size={22} className="animate-spin" /> {t('drce.kitchen.loading', "Loading templates...")}
          </div>
        ) : documents.length === 0 ? (
          <div className="text-center py-16 text-gray-400">
            <ChefHat size={40} className="mx-auto mb-3 opacity-30" />
            <p className="font-medium">{t('drce.kitchen.none', "No templates yet")}</p>
            <button
              onClick={() => router.push('/reports/kitchen/drce/new')}
              className="mt-4 inline-flex items-center gap-1.5 bg-indigo-600 text-white text-sm px-4 py-2 rounded hover:bg-indigo-700"
            >
              <Plus size={14} /> {t('drce.kitchen.createFirst', "Create your first template")}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
            {documents
              .filter(d => kindFilter === 'all' || (d.meta.document_kind ?? 'report') === kindFilter)
              .map(doc => {
              const id       = docNumId(doc);
              const isActive = id === activeDocId;
              const isGlobal = doc.meta.school_id === null;
              const kind     = findKind(doc.meta.document_kind);

              return (
                <div
                  key={id}
                  className={`bg-white dark:bg-slate-800 rounded-xl border-2 overflow-hidden shadow-sm transition-all ${
                    isActive
                      ? 'border-green-500 shadow-green-100 dark:shadow-green-900/30'
                      : 'border-gray-200 dark:border-slate-700 hover:border-gray-300'
                  }`}
                >
                  {/* Live mini-preview */}
                  <div
                    className="relative overflow-hidden cursor-pointer border-b dark:border-slate-700"
                    onClick={() => setPreviewDoc(prev => prev && docNumId(prev) === id ? null : doc)}
                  >
                    <DocMiniPreview doc={doc} />
                    {isActive && (
                      <div className="absolute top-2 end-2 bg-green-500 text-white text-xs px-2 py-0.5 rounded-full flex items-center gap-1 shadow">
                        <Check size={10} /> {t('drce.kitchen.active', "Active")}
                      </div>
                    )}
                    <div className="absolute bottom-1 end-1 text-xs bg-black/50 text-white px-1.5 py-0.5 rounded opacity-0 hover:opacity-100 transition-opacity">
                      {t('drce.kitchen.fullPreview', "Full preview")}
                    </div>
                  </div>

                  {/* Card footer */}
                  <div className="p-3">
                    <div className="flex items-start justify-between mb-2">
                      <div className="min-w-0">
                        <h3 className="font-semibold text-sm text-gray-800 dark:text-white truncate">{doc.meta.name}</h3>
                        <p className="text-xs text-gray-400 mt-0.5 capitalize">{doc.meta.report_type ? t(`drce.kitchen.type.${doc.meta.report_type}`, doc.meta.report_type.replace('_', ' ')) : ''}</p>
                      </div>
                      <div className="flex items-center gap-1 flex-shrink-0 ms-2">
                        {/* Document kind chip — Canva-style "what is this?" */}
                        <span
                          className="text-xs bg-indigo-50 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300 px-1.5 py-0.5 rounded inline-flex items-center gap-0.5"
                          title={kindDescription(t, kind)}
                        >
                          <span>{kind.icon}</span>{kindLabel(t, kind)}
                        </span>
                        {isGlobal && <span className="text-xs bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-300 px-1.5 py-0.5 rounded">{t('drce.kitchen.builtIn', "Built-in")}</span>}
                        {!isGlobal && <span className="text-xs bg-purple-50 text-purple-600 dark:bg-purple-900/30 dark:text-purple-300 px-1.5 py-0.5 rounded">{t('drce.kitchen.custom', "Custom")}</span>}
                      </div>
                    </div>

                    {/* Theme color swatches */}
                    <div className="flex items-center gap-1.5 mb-3">
                      {[doc.theme.primaryColor, doc.theme.secondaryColor, doc.theme.accentColor, doc.theme.pageBackground].map((c, i) => (
                        <div key={i} title={c} style={{ width: 14, height: 14, borderRadius: 3, background: c, border: '1px solid rgba(0,0,0,0.12)' }} />
                      ))}
                      <span className="text-xs text-gray-300 dark:text-slate-500 ms-1">{t('drce.kitchen.palette', "palette")}</span>
                      <span className="text-xs text-gray-400 dark:text-slate-500 ms-auto">{doc.theme.pageSize?.toUpperCase() ?? 'A4'} {(doc.theme.orientation ?? 'portrait') === 'landscape' ? t('drce.kitchen.landscape', "landscape") : t('drce.kitchen.portrait', "portrait")}</span>
                    </div>

                    {/* Actions */}
                    <div className="flex gap-1.5 flex-wrap">
                      <button
                        onClick={() => router.push(`/reports/kitchen/drce/${id}`)}
                        className="flex items-center gap-1 text-xs bg-indigo-600 text-white rounded px-2 py-1 hover:bg-indigo-700"
                      >
                        <Pencil size={11} /> {t('drce.kitchen.edit', "Edit")}
                      </button>

                      <button
                        onClick={() => setPreviewDoc(prev => prev && docNumId(prev) === id ? null : doc)}
                        className="flex items-center gap-1 text-xs border dark:border-slate-600 rounded px-2 py-1 hover:bg-gray-50 dark:hover:bg-slate-700 dark:text-gray-300"
                      >
                        <Eye size={11} /> {previewDoc && docNumId(previewDoc) === id ? t('drce.kitchen.close', "Close") : t('drce.kitchen.preview', "Preview")}
                      </button>

                      <button
                        onClick={() => handleActivate(doc)}
                        disabled={isActive || activatingId === id}
                        className={`flex items-center gap-1 text-xs rounded px-2 py-1 ${
                          isActive
                            ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 cursor-default'
                            : 'bg-green-600 text-white hover:bg-green-700'
                        }`}
                      >
                        {activatingId === id ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />}
                        {isActive ? t('drce.kitchen.active', "Active") : t('drce.kitchen.useThis', "Use This")}
                      </button>

                      <button
                        onClick={() => handleDuplicate(doc)}
                        disabled={duplicatingId === id}
                        className="flex items-center gap-1 text-xs border dark:border-slate-600 rounded px-2 py-1 hover:bg-gray-50 dark:hover:bg-slate-700 dark:text-gray-300"
                      >
                        {duplicatingId === id ? <Loader2 size={11} className="animate-spin" /> : <Copy size={11} />}
                        {t('drce.kitchen.copy', "Copy")}
                      </button>

                      {!isGlobal && (
                        <button
                          onClick={() => handleRename(doc)}
                          disabled={renamingId === id}
                          title={t('drce.kitchen.renameTitle', "Rename this template")}
                          className="flex items-center gap-1 text-xs border dark:border-slate-600 rounded px-2 py-1 hover:bg-gray-50 dark:hover:bg-slate-700 dark:text-gray-300"
                        >
                          {renamingId === id ? <Loader2 size={11} className="animate-spin" /> : <Pencil size={11} />}
                          {t('drce.kitchen.rename', "Rename")}
                        </button>
                      )}

                      {/* Delete — only school-owned, non-active templates can be
                          removed. Built-in and active templates show a disabled
                          control with the reason so it's never a mystery. */}
                      {isGlobal ? (
                        <span
                          title={t('drce.kitchen.builtinNoDelete', "Built-in templates can't be deleted. Use Copy to make your own editable version.")}
                          className="flex items-center gap-1 text-xs border border-gray-200 dark:border-slate-700 text-gray-300 dark:text-slate-600 rounded px-2 py-1 ms-auto cursor-not-allowed"
                        >
                          <Trash2 size={11} />
                        </span>
                      ) : id === activeDocId ? (
                        <span
                          title={t('drce.kitchen.activeNoDelete', "This is the active template. Set another template as active before deleting it.")}
                          className="flex items-center gap-1 text-xs border border-gray-200 dark:border-slate-700 text-gray-300 dark:text-slate-600 rounded px-2 py-1 ms-auto cursor-not-allowed"
                        >
                          <Trash2 size={11} />
                        </span>
                      ) : (
                        <button
                          onClick={() => handleDelete(doc)}
                          disabled={deletingId === id}
                          title={t('drce.kitchen.deleteTitle', "Delete this template")}
                          aria-label={t('drce.kitchen.deleteTitle', "Delete this template")}
                          className="flex items-center gap-1 text-xs border border-red-200 text-red-500 rounded px-2 py-1 hover:bg-red-50 ms-auto"
                        >
                          {deletingId === id ? <Loader2 size={11} className="animate-spin" /> : <Trash2 size={11} />}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Full-size preview panel */}
        {previewDoc && (
          <div className="mt-8 bg-white dark:bg-slate-800 rounded-xl border dark:border-slate-700 shadow-sm overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b dark:border-slate-700 bg-gray-50 dark:bg-slate-900">
              <div className="flex items-center gap-2">
                <Eye size={16} className="text-blue-500" />
                <span className="font-semibold text-sm dark:text-white">
                  {rich('drce.kitchen.previewOf', { name: <span className="text-blue-600 dark:text-blue-400">{previewDoc.meta.name}</span> })}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {docNumId(previewDoc) !== activeDocId && (
                  <button
                    onClick={() => handleActivate(previewDoc)}
                    className="bg-green-600 text-white text-sm px-3 py-1 rounded hover:bg-green-700"
                  >
                    <Check size={13} className="inline me-1" />{t('drce.kitchen.useTemplate', "Use This Template")}
                  </button>
                )}
                {docNumId(previewDoc) === activeDocId && (
                  <span className="text-sm text-green-600 font-medium flex items-center gap-1">
                    <Check size={14} /> {t('drce.kitchen.currentlyActive', "Currently Active")}
                  </span>
                )}
                <button
                  onClick={() => router.push(`/reports/kitchen/drce/${docNumId(previewDoc)}`)}
                  className="flex items-center gap-1 bg-indigo-600 text-white text-sm px-3 py-1 rounded hover:bg-indigo-700"
                >
                  <Pencil size={13} /> {t('drce.kitchen.edit', "Edit")}
                </button>
                <button
                  onClick={() => setPreviewDoc(null)}
                  className="text-sm text-gray-500 hover:text-gray-800 border dark:border-slate-600 dark:text-gray-300 rounded px-2 py-1"
                >
                  {t('drce.kitchen.close', "Close")}
                </button>
              </div>
            </div>
            <div className="p-4 overflow-x-auto">
              <div style={{ maxWidth: 794, margin: '0 auto' }}>
                <DRCEDocumentRenderer
                  document={previewDoc}
                  dataCtx={PREVIEW_DATA}
                  renderCtx={{
                    ...PREVIEW_RENDER_BASE,
                    language: lang === 'ar' ? 'ar' : 'en',
                    isRTL: lang === 'ar',
                  }}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Phase 1 — rename modal (replaces window.prompt) */}
      {renameTarget && (
        <div className="modal-overlay fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4" onClick={() => setRenameTarget(null)}>
          <div className="modal-panel w-full max-w-sm rounded-xl bg-card border border-border shadow-2xl p-5" onClick={e => e.stopPropagation()}>
            <h3 className="text-sm font-semibold text-foreground mb-3">{t('drce.kitchen.renameHeading', "Rename template")}</h3>
            <input
              autoFocus
              value={renameValue}
              onChange={e => setRenameValue(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') doRename(); if (e.key === 'Escape') setRenameTarget(null); }}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              placeholder={t('drce.kitchen.namePh', "Template name")}
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-3 py-1.5 rounded-lg text-sm font-medium border border-border hover:bg-muted"
              >
                {t('drce.kitchen.cancel', "Cancel")}
              </button>
              <button
                type="button"
                onClick={doRename}
                disabled={!renameValue.trim() || renamingId === docNumId(renameTarget)}
                className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-primary text-white hover:opacity-90 disabled:opacity-50"
              >
                {renamingId === docNumId(renameTarget) ? t('drce.kitchen.saving', "Saving…") : t('drce.kitchen.rename', "Rename")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
