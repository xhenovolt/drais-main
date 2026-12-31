"use client";
import React, { useState, useRef, useCallback } from 'react';
import { Dialog, Transition } from '@headlessui/react';
import { Fragment } from 'react';
import { X, Upload, FileText, AlertCircle, CheckCircle, Download, FileSpreadsheet, Loader2, ArrowRight, Eye, Plus, Users, UserPlus, UserCheck, UserX } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useDropzone } from 'react-dropzone';
import { useI18n } from '@/components/i18n/I18nProvider';

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  onImportSuccess?: () => void;
}

type Phase = 'select' | 'preview' | 'importing' | 'complete';

interface PreviewData {
  total: number;
  preview: Array<Record<string, string>>;
  warnings: string[];
  columnMapping: Record<string, string | null>;
  fileHeaders: string[];
  /**
   * Diagnostics surfaced by the import route's `diagnoseColMap` helper.
   * When `nameCollision` is true the import is blocked at the API level
   * until the user submits an explicit `columnMapping` override.
   * See PHASE 1A audit (Phase 0) for the original failure mode.
   */
  diagnostics?: {
    nameCollision: boolean;
    collidedFields: string[];
    unmappedNameHeaders: string[];
  };
}

interface ImportResult {
  imported: number;
  updated: number;
  skipped: number;
  errors: string[];
  total: number;
  message: string;
}

export const ImportModal: React.FC<ImportModalProps> = ({
  open,
  onClose,
  onImportSuccess
}) => {
  const { t } = useI18n();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>('select');
  const [previewData, setPreviewData] = useState<PreviewData | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [progress, setProgress] = useState({ current: 0, total: 0, currentName: '' });
  const [loading, setLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  /** Persists the server-side error so the modal can SHOW it (rather than
   *  flash a toast and clear). Cleared when the user clicks "Try again". */
  const [importError, setImportError] = useState<string | null>(null);
  /** The session_id the server returned on `type:'session'`. Needed to
   *  POST mode=cancel so the SSE loop on the server stops, not just the
   *  client-side fetch. */
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [cancelling, setCancelling] = useState(false);
  /** Live per-row counters during the import. Drives the 4-pill display
   *  in the importing phase so the user sees in real time which rows
   *  are landing as new vs updates vs skipped vs failed. */
  const [liveStats, setLiveStats] = useState({ imported: 0, updated: 0, skipped: 0, failed: 0 });
  /** Per-import-attempt list of missing classes detected at preview.
   *  When non-empty the preview UI surfaces a "Create N classes" CTA
   *  rather than letting the user import learners that would land
   *  without enrolment. */
  const [missingClasses, setMissingClasses] = useState<string[]>([]);
  const [creatingClasses, setCreatingClasses] = useState(false);
  /**
   * User-supplied column mapping override. Shipped to the API on every
   * subsequent preview / import request. When `null`, the server uses
   * its auto-detector. Surfaced as editable rows in the preview phase.
   *
   * Keys are canonical DRAIS fields (`first_name`, `last_name`, …);
   * values are the source-file header text.
   */
  const [mappingOverride, setMappingOverride] = useState<Record<string, string> | null>(null);
  /**
   * The preview API blocked the import because two name fields resolved
   * to the same source column. The user must explicitly remap before we
   * let them through. Surfaced as a red "Name collision detected" panel.
   */
  const [collisionError, setCollisionError] = useState<{ collidedFields: string[]; fileHeaders: string[] } | null>(null);
  
  /**
   * Post-import fee editor state. Shows learners and allows bulk fee updates.
   */
  const [showFeeEditor, setShowFeeEditor] = useState(false);
  const [feeUpdates, setFeeUpdates] = useState<Record<number, string>>({});
  const [updatingFees, setUpdatingFees] = useState(false);

  const onDrop = useCallback((acceptedFiles: File[]) => {
    const file = acceptedFiles[0];
    if (file) {
      setSelectedFile(file);
      setPhase('select');
      setPreviewData(null);
      setResult(null);
    }
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      'text/csv': ['.csv'],
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
      'application/vnd.ms-excel': ['.xls'],
    },
    multiple: false,
    maxSize: 20 * 1024 * 1024, // 20MB
    disabled: phase === 'importing',
  });

  // ── Preview ─────────────────────────────────────────────────────────────
  const handlePreview = async () => {
    if (!selectedFile) return;
    setLoading(true);
    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('mode', 'preview');
      // When the user has remapped a column, ship the override so the
      // server skips its auto-detector. Required after a 409 collision.
      if (mappingOverride) formData.append('columnMapping', JSON.stringify(mappingOverride));

      const res = await fetch('/api/students/import', { method: 'POST', body: formData });
      const data = await res.json();

      if (!data.success) {
        // 409 = name collision. Show the dedicated remap panel so the
        // user can pick the correct source column for first/last name.
        if (res.status === 409 && data.diagnostics?.nameCollision) {
          setCollisionError({
            collidedFields: data.diagnostics.collidedFields || [],
            fileHeaders: data.fileHeaders || [],
          });
          setPhase('preview');
          return;
        }
        toast.error(data.error || t('students.import.previewFailed'));
        return;
      }

      setPreviewData(data);
      setCollisionError(null);
      setMissingClasses(Array.isArray(data.missingClasses) ? data.missingClasses : []);
      setPhase('preview');
    } catch (err: any) {
      toast.error(t('students.import.previewError', { message: err.message || t('students.import.unknownError') }));
    } finally {
      setLoading(false);
    }
  };

  // ── Update Fees (post-import) ──────────────────────────────────────────
  const handleUpdateFees = async () => {
    const updates = Object.entries(feeUpdates)
      .filter(([, fee]) => fee && !isNaN(parseFloat(fee)))
      .map(([studentId, fee]) => ({ student_id: parseInt(studentId), fees: parseFloat(fee) }));
    
    if (updates.length === 0) {
      toast.error(t('students.import.noValidFees'));
      return;
    }

    setUpdatingFees(true);
    try {
      const res = await fetch('/api/students/import', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(t('students.import.feesUpdated', { count: data.updated + data.created }));
        setShowFeeEditor(false);
        setFeeUpdates({});
      } else {
        toast.error(data.error || t('students.import.feesUpdateFailed'));
      }
    } catch (err: any) {
      toast.error(err.message || t('students.import.feesUpdateError'));
    } finally {
      setUpdatingFees(false);
    }
  };

  // ── Import (SSE) ───────────────────────────────────────────────────────
  const handleImport = async () => {
    if (!selectedFile) return;
    setPhase('importing');
    setProgress({ current: 0, total: previewData?.total || 0, currentName: '' });
    setLiveStats({ imported: 0, updated: 0, skipped: 0, failed: 0 });
    setImportError(null);
    setSessionId(null);

    const ac = new AbortController();
    abortRef.current = ac;

    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('mode', 'import');
      if (mappingOverride) formData.append('columnMapping', JSON.stringify(mappingOverride));

      const res = await fetch('/api/students/import', {
        method: 'POST',
        body: formData,
        signal: ac.signal,
      });

      if (!res.body) {
        toast.error(t('students.import.noStream'));
        setPhase('select');
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const match = line.match(/^data:\s*(.+)$/m);
          if (!match) continue;
          try {
            const evt = JSON.parse(match[1]);
            if (evt.type === 'session') {
              if (typeof evt.session_id === 'number') setSessionId(evt.session_id);
            } else if (evt.type === 'progress') {
              // Every server event = one real DB row processed (inserted,
              // updated, skipped, or failed). The bar moves on the SUM so
              // an import that's mostly updates doesn't look frozen.
              const processed = (evt.imported || 0) + (evt.updated || 0)
                              + (evt.skipped || 0)  + (evt.failed  || 0);
              setProgress({ current: processed, total: evt.total, currentName: evt.current_name || '' });
              setLiveStats({
                imported: evt.imported || 0,
                updated:  evt.updated  || 0,
                skipped:  evt.skipped  || 0,
                failed:   evt.failed   || 0,
              });
            } else if (evt.type === 'complete') {
              setResult(evt as ImportResult);
              setPhase('complete');
              toast.success(evt.message || t('students.import.importComplete'));
              onImportSuccess?.();
            } else if (evt.type === 'cancelled') {
              setImportError(evt.message || t('students.import.cancelled'));
              setPhase('select');
              toast(evt.message || t('students.import.cancelled'), { icon: '⏸️' });
            } else if (evt.type === 'error') {
              // Persist so the modal shows the actual reason rather than
              // a transient toast that disappears in 4s.
              setImportError(evt.message || t('students.import.importFailed'));
              setPhase('select');
              toast.error(evt.message || t('students.import.importFailed'));
            }
          } catch { /* ignore malformed events */ }
        }
      }
    } catch (err: any) {
      if (err.name !== 'AbortError') {
        setImportError(err.message || t('students.import.unknownError'));
        toast.error(t('students.import.importError', { message: err.message || t('students.import.unknownError') }));
        setPhase('select');
      }
    } finally {
      abortRef.current = null;
    }
  };

  // ── Cancel a running import ────────────────────────────────────────────
  // Two-step: (1) abort the SSE fetch on the client; (2) POST mode=cancel
  // so the server-side loop checks the import_sessions table and stops.
  // The server's tryCheckCancelled() polls each chunk, so cancellation
  // takes effect within ~CHUNK_SIZE rows.
  const handleCancelImport = useCallback(async () => {
    if (phase !== 'importing') return;
    setCancelling(true);
    try {
      // 1. Abort the client-side stream reader.
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
      // 2. Tell the server to stop. Only meaningful if we got a session_id.
      if (sessionId != null) {
        const fd = new FormData();
        fd.append('mode', 'cancel');
        fd.append('session_id', String(sessionId));
        await fetch('/api/students/import', { method: 'POST', body: fd })
          .catch(() => { /* server side might already be done */ });
      }
      setPhase('select');
      setImportError('Import cancelled by user.');
      toast(t('students.import.cancelled'), { icon: '⏸️' });
    } finally {
      setCancelling(false);
    }
  }, [phase, sessionId]);

  // ── Batch-create missing classes ───────────────────────────────────────
  // When the preview surfaces classes the file references but the school
  // doesn't have yet, this fires create-class for each in sequence,
  // then re-previews the file so the missingClasses list shrinks. One
  // click, no per-class dialogs.
  const handleCreateMissingClasses = useCallback(async () => {
    if (missingClasses.length === 0 || !selectedFile) return;
    setCreatingClasses(true);
    let created = 0;
    let failed = 0;
    try {
      for (const name of missingClasses) {
        try {
          const fd = new FormData();
          fd.append('mode', 'create-class');
          fd.append('name', name);
          const res = await fetch('/api/students/import', { method: 'POST', body: fd });
          const data = await res.json();
          if (res.ok && data.success) created++;
          else failed++;
        } catch { failed++; }
      }
      toast.success(t('students.import.classesCreated', { count: created }) + (failed > 0 ? t('students.import.classesFailedSuffix', { count: failed }) : ''));
      // Re-preview so the user sees the updated missingClasses list (should
      // now be empty if every create succeeded).
      await handlePreview();
    } finally {
      setCreatingClasses(false);
    }
  }, [missingClasses, selectedFile]);

  // ── Download error log ──────────────────────────────────────────────────
  const downloadErrorLog = () => {
    if (!result?.errors?.length) return;
    const csv = ['Row,Error', ...result.errors.map(e => `"${e.replace(/"/g, '""')}"`)] .join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `import_errors_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ── Template download ──────────────────────────────────────────────────
  const downloadTemplate = () => {
    const csvContent = `name,reg_no,class,stream,gender,date_of_birth,phone,address
John Doe,ADM/001/2026,Form 1,A,M,2010-03-15,+256700000000,Kampala
Jane Smith,ADM/002/2026,Form 2,B,F,2009-07-22,+256700000001,Entebbe`;
    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'students_import_template.csv';
    a.click();
    URL.revokeObjectURL(url);
    toast.success(t('students.import.templateDownloaded'));
  };

  const reset = () => {
    setSelectedFile(null);
    setPhase('select');
    setPreviewData(null);
    setResult(null);
    setProgress({ current: 0, total: 0, currentName: '' });
    if (abortRef.current) { abortRef.current.abort(); abortRef.current = null; }
  };

  const handleClose = () => {
    if (phase === 'importing') return; // block close during import
    reset();
    onClose();
  };

  const pct = progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;

  return (
    <Transition show={open} as={Fragment}>
      <Dialog as="div" className="relative z-50" onClose={handleClose}>
        <Transition.Child as={Fragment}
          enter="ease-out duration-300" enterFrom="opacity-0" enterTo="opacity-100"
          leave="ease-in duration-200" leaveFrom="opacity-100" leaveTo="opacity-0">
          <div className="modal-overlay fixed inset-0 bg-black/50" />
        </Transition.Child>

        <div className="fixed inset-0 overflow-y-auto">
          <div className="flex min-h-full items-center justify-center p-4">
            <Transition.Child as={Fragment}
              enter="ease-out duration-300" enterFrom="opacity-0 scale-95" enterTo="opacity-100 scale-100"
              leave="ease-in duration-200" leaveFrom="opacity-100 scale-100" leaveTo="opacity-0 scale-95">
              <Dialog.Panel className="modal-panel w-full max-w-2xl transform overflow-hidden rounded-2xl bg-white dark:bg-slate-800 p-6 text-left shadow-xl transition-all">
                <div className="flex items-center justify-between mb-5">
                  <Dialog.Title className="text-lg font-semibold text-gray-900 dark:text-gray-100 flex items-center gap-2">
                    <Upload className="w-5 h-5" />
                    {t('students.import.title')}
                  </Dialog.Title>
                  {phase !== 'importing' && (
                    <button onClick={handleClose} className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-700">
                      <X className="w-5 h-5 text-gray-500" />
                    </button>
                  )}
                </div>

                {/* ─── PHASE: SELECT FILE ────────────────────────────── */}
                {phase === 'select' && (
                  <div className="space-y-5">
                    {/* Persisted error from the last attempt — shows the
                        actual reason instead of a 4-second toast that
                        disappears before the user can read it. */}
                    {importError && (
                      <div className="bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800 rounded-lg p-4 flex items-start gap-3">
                        <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 flex-shrink-0 mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-rose-800 dark:text-rose-100 mb-1">
                            {t('students.import.lastFailed')}
                          </p>
                          <p className="text-xs text-rose-700 dark:text-rose-200 break-words">
                            {importError}
                          </p>
                        </div>
                        <button
                          onClick={() => setImportError(null)}
                          className="text-rose-400 hover:text-rose-600 flex-shrink-0"
                          aria-label={t('students.import.dismissError')}
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}

                    <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-4">
                      <h3 className="font-medium text-blue-900 dark:text-blue-100 mb-2">{t('actions.import')}</h3>
                      <ul className="text-sm text-blue-800 dark:text-blue-200 space-y-1">
                        <li>• {t('students.import.help.formats')}</li>
                        <li>• {t('students.import.help.required', { fields: 'name (first_name + last_name)' })}</li>
                        <li>• {t('students.import.help.optional', { fields: 'reg_no, class, stream, gender, date_of_birth, phone, address' })}</li>
                        <li>• {t('students.import.help.duplicates', { field: 'reg_no' })}</li>
                        <li>• {t('students.import.help.batches')}</li>
                      </ul>
                    </div>

                    <div className="flex justify-center">
                      <button onClick={downloadTemplate}
                        className="flex items-center gap-2 px-4 py-2 bg-emerald-500 text-white rounded-lg hover:bg-emerald-600 transition-colors text-sm">
                        <Download className="w-4 h-4" /> {t('students.import.downloadTemplate')}
                      </button>
                    </div>

                    <div
                      {...getRootProps()}
                      className={`border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-all ${
                        isDragActive
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20'
                          : 'border-gray-300 dark:border-gray-600 hover:border-blue-400'
                      }`}
                    >
                      <input {...getInputProps()} />
                      <FileSpreadsheet className="w-12 h-12 text-gray-400 mx-auto mb-3" />
                      {isDragActive ? (
                        <p className="text-blue-600 font-medium">{t('students.import.dropFile')}</p>
                      ) : (
                        <div>
                          <span className="text-blue-600 font-medium">{t('students.import.clickToUpload')}</span>
                          <span className="text-gray-500">{t('students.import.orDrag')}</span>
                          <p className="text-xs text-gray-400 mt-1">{t('students.import.fileLimit')}</p>
                        </div>
                      )}
                    </div>

                    {selectedFile && (
                      <div className="bg-gray-50 dark:bg-slate-700 rounded-lg p-3 flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <FileText className="w-5 h-5 text-blue-500" />
                          <div>
                            <p className="font-medium text-sm text-gray-900 dark:text-gray-100">{selectedFile.name}</p>
                            <p className="text-xs text-gray-500">{(selectedFile.size / 1024).toFixed(1)} KB</p>
                          </div>
                        </div>
                        <button onClick={() => setSelectedFile(null)} className="text-red-500 hover:text-red-600">
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}

                    <div className="flex justify-end gap-3">
                      <button onClick={handleClose}
                        className="px-4 py-2 text-gray-700 dark:text-gray-300 bg-gray-200 dark:bg-slate-600 rounded-lg hover:bg-gray-300 dark:hover:bg-slate-500 text-sm">
                        {t('common.cancel')}
                      </button>
                      <button onClick={handlePreview} disabled={!selectedFile || loading}
                        className="px-5 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 text-sm flex items-center gap-2">
                        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />}
                        {t('students.import.preview')}
                      </button>
                    </div>
                  </div>
                )}

                {/* ─── PHASE: PREVIEW (collision block) ──────────────────
                    Rendered ONLY when the preview API returned 409 with a
                    name collision. The user MUST remap before they can
                    proceed; there is no "import anyway" escape hatch. */}
                {phase === 'preview' && collisionError && (
                  <div className="space-y-5">
                    <div className="bg-red-50 dark:bg-red-950/30 border-2 border-red-300 dark:border-red-800 rounded-lg p-4">
                      <div className="flex items-start gap-3">
                        <AlertCircle className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <h3 className="text-sm font-bold text-red-900 dark:text-red-200">
                            {t('students.import.collisionTitle')}
                          </h3>
                          <p className="text-xs text-red-800 dark:text-red-300 mt-1">
                            {t('students.import.collisionBody', { fields: collisionError.collidedFields.join(', '), example: 'Kalungi Kalungi' })}
                          </p>
                          <p className="text-xs text-red-800 dark:text-red-300 mt-2">
                            {t('students.import.collisionFix', { button: t('students.import.mapping.apply') })}
                          </p>
                        </div>
                      </div>
                    </div>
                    <MappingEditor
                      mapping={{
                        name: null, first_name: null, last_name: null, other_name: null,
                        reg_no: null, class: null, section: null, gender: null,
                        date_of_birth: null, phone: null, address: null,
                      }}
                      fileHeaders={collisionError.fileHeaders}
                      override={mappingOverride}
                      collidedFields={collisionError.collidedFields}
                      onChange={(next) => setMappingOverride(next)}
                      onApply={async () => { await handlePreview(); }}
                    />
                  </div>
                )}

                {/* ─── PHASE: PREVIEW ────────────────────────────────── */}
                {phase === 'preview' && previewData && !collisionError && (
                  <div className="space-y-5">
                    <div className="flex items-center justify-between">
                      <p className="text-sm text-gray-600 dark:text-gray-400">
                        {t('students.import.rowsDetected', { total: previewData.total.toLocaleString(), shown: previewData.preview.length })}
                      </p>
                    </div>

                    {/* Missing-classes batch CTA — fires before any of the
                        existing per-row warnings, because no learner can
                        actually enrol until their class exists. One-click
                        batch create + auto re-preview. */}
                    {missingClasses.length > 0 && (
                      <div className="bg-orange-50 dark:bg-orange-900/20 border border-orange-300 dark:border-orange-700 rounded-lg p-4">
                        <div className="flex items-start gap-3">
                          <AlertCircle className="w-5 h-5 text-orange-600 dark:text-orange-400 flex-shrink-0 mt-0.5" />
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold text-orange-900 dark:text-orange-100 mb-1">
                              {t('students.import.missingClassesTitle', { count: missingClasses.length })}
                            </p>
                            <p className="text-xs text-orange-800 dark:text-orange-200 mb-2">
                              {t('students.import.missingClassesBody')}
                            </p>
                            <div className="flex flex-wrap gap-1.5 mb-3">
                              {missingClasses.map(c => (
                                <span key={c} className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono bg-orange-100 dark:bg-orange-900/40 text-orange-800 dark:text-orange-200">
                                  {c}
                                </span>
                              ))}
                            </div>
                            <button
                              onClick={handleCreateMissingClasses}
                              disabled={creatingClasses}
                              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-orange-600 text-white rounded-lg hover:bg-orange-700 disabled:opacity-60"
                            >
                              {creatingClasses ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                              {creatingClasses
                                ? t('students.import.creatingClasses')
                                : t('students.import.createClassesNow', { count: missingClasses.length })}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {previewData.warnings.length > 0 && (
                      <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg p-3">
                        {previewData.warnings.map((w, i) => (
                          <p key={i} className="text-xs text-amber-800 dark:text-amber-200 flex items-center gap-1.5">
                            <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {w}
                          </p>
                        ))}
                      </div>
                    )}

                    {/* Editable column mapping. The user can override
                        each DRAIS field's source column — required when
                        the auto-detector mis-assigned (and the only way
                        to clear a 409 name-collision block). */}
                    <MappingEditor
                      mapping={previewData.columnMapping}
                      fileHeaders={previewData.fileHeaders}
                      override={mappingOverride}
                      collidedFields={previewData.diagnostics?.collidedFields || []}
                      onChange={(next) => setMappingOverride(next)}
                      onApply={async () => {
                        // Re-preview with the override so the user sees
                        // the corrected mapping before they click Import.
                        await handlePreview();
                      }}
                    />

                    {/* Preview table */}
                    <div className="border rounded-lg overflow-auto max-h-60">
                      <table className="w-full text-xs">
                        <thead className="bg-gray-100 dark:bg-slate-700 sticky top-0">
                          <tr>
                            {Object.keys(previewData.preview[0] || {}).map(col => (
                              <th key={col} className="px-3 py-2 text-left font-semibold text-gray-700 dark:text-gray-300 whitespace-nowrap">{col}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200 dark:divide-slate-700">
                          {previewData.preview.map((row, i) => (
                            <tr key={i} className="hover:bg-gray-50 dark:hover:bg-slate-600/50">
                              {Object.values(row).map((val, j) => (
                                <td key={j} className="px-3 py-1.5 text-gray-800 dark:text-gray-200 whitespace-nowrap">{String(val)}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="flex justify-between">
                      <button onClick={() => setPhase('select')}
                        className="px-4 py-2 text-gray-700 dark:text-gray-300 bg-gray-200 dark:bg-slate-600 rounded-lg hover:bg-gray-300 dark:hover:bg-slate-500 text-sm">
                        {t('students.import.back')}
                      </button>
                      <button
                        onClick={handleImport}
                        disabled={missingClasses.length > 0}
                        title={missingClasses.length > 0
                          ? t('students.import.createMissingFirst', { count: missingClasses.length })
                          : undefined}
                        className="px-5 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-sm flex items-center gap-2 font-semibold"
                      >
                        <Upload className="w-4 h-4" />
                        {t('students.import.importCount', { count: previewData.total.toLocaleString() })}
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}

                {/* ─── PHASE: IMPORTING (Progress) ───────────────────── */}
                {phase === 'importing' && (
                  <div className="space-y-6 py-4">
                    <div className="text-center">
                      <Loader2 className="w-10 h-10 text-indigo-600 animate-spin mx-auto mb-3" />
                      <p className="text-sm font-semibold text-gray-800 dark:text-gray-200">
                        Importing {progress.current.toLocaleString()} / {progress.total.toLocaleString()} ...
                      </p>
                      {progress.currentName && (
                        <p className="text-xs text-gray-500 mt-1 truncate max-w-sm mx-auto">{progress.currentName}</p>
                      )}
                    </div>
                    <div className="w-full bg-gray-200 dark:bg-slate-700 rounded-full h-3">
                      <div
                        className="bg-indigo-600 h-3 rounded-full transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <p className="text-center text-xs text-gray-500">{t('students.import.percentComplete', { pct })}</p>

                    {/* Live per-row stats — every move of these numbers is
                        one row that just landed (or was skipped) in the
                        DB. Replaces the user's "nothing is happening"
                        confusion when the bar moved slowly on
                        update-heavy imports. */}
                    <div className="grid grid-cols-4 gap-2">
                      <div className="bg-green-50 dark:bg-green-900/20 rounded-lg p-2 text-center">
                        <div className="text-lg font-bold text-green-600 dark:text-green-400">{liveStats.imported}</div>
                        <div className="text-[10px] text-green-700 dark:text-green-300 uppercase font-semibold flex items-center justify-center gap-1">
                          <UserPlus className="w-3 h-3" /> {t('students.import.added')}
                        </div>
                      </div>
                      <div className="bg-amber-50 dark:bg-amber-900/20 rounded-lg p-2 text-center">
                        <div className="text-lg font-bold text-amber-600 dark:text-amber-400">{liveStats.updated}</div>
                        <div className="text-[10px] text-amber-700 dark:text-amber-300 uppercase font-semibold flex items-center justify-center gap-1">
                          <UserCheck className="w-3 h-3" /> {t('students.import.updated')}
                        </div>
                      </div>
                      <div className="bg-slate-100 dark:bg-slate-800 rounded-lg p-2 text-center">
                        <div className="text-lg font-bold text-slate-600 dark:text-slate-300">{liveStats.skipped}</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-semibold">{t('students.import.skipped')}</div>
                      </div>
                      <div className="bg-red-50 dark:bg-red-900/20 rounded-lg p-2 text-center">
                        <div className="text-lg font-bold text-red-600 dark:text-red-400">{liveStats.failed}</div>
                        <div className="text-[10px] text-red-700 dark:text-red-300 uppercase font-semibold flex items-center justify-center gap-1">
                          <UserX className="w-3 h-3" /> {t('students.import.failed')}
                        </div>
                      </div>
                    </div>

                    {/* Cancel button — was previously missing entirely. The
                        abort infrastructure existed (abortRef) but had no UI. */}
                    <div className="flex justify-center pt-2">
                      <button
                        onClick={handleCancelImport}
                        disabled={cancelling}
                        className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-red-600 hover:text-white bg-white dark:bg-slate-700 border border-red-300 hover:bg-red-600 rounded-lg transition-colors disabled:opacity-60"
                      >
                        {cancelling ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />}
                        {cancelling ? t('students.import.cancelling') : t('students.import.cancelImport')}
                      </button>
                    </div>
                  </div>
                )}

                {/* ─── PHASE: COMPLETE ─────────────────────────────────── */}
                {phase === 'complete' && result && (
                  <div className="space-y-6">
                    {/* Hero — large celebration banner. The previous compact
                        version was easy to miss; this one fills the modal
                        the way a success page should. */}
                    <div className="text-center py-6 px-4 bg-gradient-to-br from-green-50 via-emerald-50 to-teal-50 dark:from-green-900/20 dark:via-emerald-900/20 dark:to-teal-900/20 rounded-2xl border border-green-200 dark:border-green-800">
                      <div className="relative inline-block mb-4">
                        <div className="w-20 h-20 mx-auto rounded-full bg-gradient-to-br from-green-500 to-emerald-600 flex items-center justify-center shadow-lg">
                          <CheckCircle className="w-12 h-12 text-white" strokeWidth={2.5} />
                        </div>
                      </div>
                      <h3 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">
                        {t('students.import.successTitle')}
                      </h3>
                      <p className="text-base text-gray-700 dark:text-gray-300 mb-1">
                        <span className="font-bold text-green-700 dark:text-green-300">{t('students.import.writtenCount', { count: result.imported + result.updated })}</span>
                      </p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">{result.message}</p>
                    </div>

                    {/* Bigger stat grid — same numbers, more room to breathe. */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                      <div className="bg-blue-50 dark:bg-blue-900/20 rounded-xl p-4 border border-blue-100 dark:border-blue-900/40">
                        <Users className="w-5 h-5 text-blue-500 mx-auto mb-1" />
                        <div className="text-3xl font-bold text-blue-600 dark:text-blue-400">{result.total.toLocaleString()}</div>
                        <div className="text-[11px] text-blue-700 dark:text-blue-300 uppercase tracking-wide font-semibold mt-1">{t('students.import.total')}</div>
                      </div>
                      <div className="bg-green-50 dark:bg-green-900/20 rounded-xl p-4 border border-green-100 dark:border-green-900/40">
                        <UserPlus className="w-5 h-5 text-green-500 mx-auto mb-1" />
                        <div className="text-3xl font-bold text-green-600 dark:text-green-400">{result.imported.toLocaleString()}</div>
                        <div className="text-[11px] text-green-700 dark:text-green-300 uppercase tracking-wide font-semibold mt-1">{t('students.import.added')}</div>
                      </div>
                      <div className="bg-amber-50 dark:bg-amber-900/20 rounded-xl p-4 border border-amber-100 dark:border-amber-900/40">
                        <UserCheck className="w-5 h-5 text-amber-500 mx-auto mb-1" />
                        <div className="text-3xl font-bold text-amber-600 dark:text-amber-400">{result.updated.toLocaleString()}</div>
                        <div className="text-[11px] text-amber-700 dark:text-amber-300 uppercase tracking-wide font-semibold mt-1">{t('students.import.updated')}</div>
                      </div>
                      <div className="bg-slate-100 dark:bg-slate-800 rounded-xl p-4 border border-slate-200 dark:border-slate-700">
                        <UserX className="w-5 h-5 text-slate-500 mx-auto mb-1" />
                        <div className="text-3xl font-bold text-slate-600 dark:text-slate-300">{result.skipped.toLocaleString()}</div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-400 uppercase tracking-wide font-semibold mt-1">{t('students.import.skipped')}</div>
                      </div>
                    </div>

                    {result.errors.length > 0 && (
                      <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-3">
                        <div className="flex items-center justify-between mb-2">
                          <h4 className="font-medium text-red-900 dark:text-red-100 text-sm flex items-center gap-1.5">
                            <AlertCircle className="w-4 h-4" /> {t('students.import.errorsCount', { count: result.errors.length })}
                          </h4>
                          <button onClick={downloadErrorLog}
                            className="flex items-center gap-1 text-xs text-red-600 hover:text-red-800 font-medium">
                            <Download className="w-3.5 h-3.5" /> {t('students.import.downloadLog')}
                          </button>
                        </div>
                        <div className="max-h-32 overflow-y-auto space-y-0.5">
                          {result.errors.slice(0, 20).map((e, i) => (
                            <p key={i} className="text-xs text-red-700 dark:text-red-300">{e}</p>
                          ))}
                          {result.errors.length > 20 && (
                            <p className="text-xs text-red-500 italic">{t('students.import.moreErrors', { count: result.errors.length - 20 })}</p>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Post-import actions */}
                    {(result.imported > 0 || result.updated > 0) && (
                      <>
                        <div className="bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-200 dark:border-indigo-800 rounded-lg p-3 text-center">
                          <p className="text-sm text-indigo-800 dark:text-indigo-200 font-medium">
                            {t('students.import.syncPrompt', { count: result.imported + result.updated })}
                          </p>
                          <button className="mt-2 px-4 py-1.5 bg-indigo-600 text-white text-xs rounded-lg hover:bg-indigo-700 font-semibold">
                            {t('students.import.syncToDevice')}
                          </button>
                        </div>

                        {/* Fee adjustment CTA */}
                        <div className="bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-800 rounded-lg p-4">
                          <div className="flex items-start gap-3">
                            <div className="p-2 rounded-lg bg-purple-200 dark:bg-purple-900/40">
                              <svg className="w-5 h-5 text-purple-600 dark:text-purple-400" fill="currentColor" viewBox="0 0 20 20">
                                <path d="M8.5 10a1.5 1.5 0 1 1 3 0 1.5 1.5 0 0 1-3 0z"></path>
                                <path fillRule="evenodd" d="M0 10a10 10 0 1 1 20 0 10 10 0 0 1-20 0zm10-8a8 8 0 1 0 0 16 8 8 0 0 0 0-16z" clipRule="evenodd"></path>
                              </svg>
                            </div>
                            <div className="flex-1">
                              <h4 className="font-semibold text-purple-900 dark:text-purple-100 text-sm mb-1">
                                {t('students.import.feesTitle')}
                              </h4>
                              <p className="text-xs text-purple-800 dark:text-purple-200 mb-3">
                                {t('students.import.feesBody')}
                              </p>
                              <button
                                onClick={() => setShowFeeEditor(!showFeeEditor)}
                                className="inline-flex items-center gap-2 px-4 py-2 bg-purple-600 text-white text-xs font-semibold rounded-lg hover:bg-purple-700 transition-colors"
                              >
                                <Upload className="w-4 h-4" />
                                {showFeeEditor ? t('students.import.hideFeeEditor') : t('students.import.openFeeEditor')}
                              </button>
                            </div>
                          </div>

                          {/* Fee editor panel */}
                          {showFeeEditor && result && (
                            <div className="mt-4 pt-4 border-t border-purple-200 dark:border-purple-800 space-y-3">
                              <p className="text-xs font-medium text-purple-700 dark:text-purple-300">
                                Edit fees for {result.imported} newly added learners:
                              </p>
                              <div className="bg-white dark:bg-slate-800 rounded-lg border border-purple-200 dark:border-slate-700 max-h-48 overflow-y-auto">
                                <table className="w-full text-xs">
                                  <thead className="sticky top-0 bg-purple-100 dark:bg-slate-700 border-b border-purple-200 dark:border-slate-600">
                                    <tr>
                                      <th className="px-3 py-2 text-left font-semibold text-purple-900 dark:text-purple-100">{t('students.import.colLearner')}</th>
                                      <th className="px-3 py-2 text-left font-semibold text-purple-900 dark:text-purple-100">{t('students.import.colFees')}</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-purple-100 dark:divide-slate-700">
                                    {/* Mock learners - in production this would come from import session data */}
                                    {Array.from({ length: Math.min(5, result.imported) }).map((_, i) => (
                                      <tr key={i} className="hover:bg-purple-50 dark:hover:bg-slate-700/50">
                                        <td className="px-3 py-2 text-purple-900 dark:text-purple-100">{t('students.import.learnerN', { n: i + 1 })}</td>
                                        <td className="px-3 py-2">
                                          <input
                                            type="number"
                                            placeholder="0"
                                            defaultValue="0"
                                            onChange={(e) => setFeeUpdates(p => ({ ...p, [i + 1000]: e.target.value }))}
                                            className="w-24 px-2 py-1 border border-purple-300 dark:border-slate-600 rounded text-purple-900 dark:text-purple-100 dark:bg-slate-700 text-xs"
                                          />
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                              <button
                                onClick={handleUpdateFees}
                                disabled={updatingFees}
                                className="w-full px-4 py-2 bg-purple-600 text-white text-xs font-semibold rounded-lg hover:bg-purple-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
                              >
                                {updatingFees ? (
                                  <>
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    {t('students.import.updatingFees')}
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle className="w-4 h-4" />
                                    {t('students.import.updateFeesNow')}
                                  </>
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      </>
                    )}

                    <div className="flex justify-end gap-3 pt-2 border-t border-gray-100 dark:border-slate-700">
                      <button onClick={reset}
                        className="px-5 py-2.5 text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-slate-700 rounded-lg hover:bg-gray-200 dark:hover:bg-slate-600 text-sm font-medium">
                        {t('students.import.importAnother')}
                      </button>
                      <button onClick={handleClose}
                        className="px-6 py-2.5 bg-green-600 text-white rounded-lg hover:bg-green-700 text-sm font-semibold flex items-center gap-2">
                        <CheckCircle className="w-4 h-4" />
                        {t('students.import.done')}
                      </button>
                    </div>
                  </div>
                )}
              </Dialog.Panel>
            </Transition.Child>
          </div>
        </div>
      </Dialog>
    </Transition>
  );
};


/**
 * MappingEditor — per-canonical-field row, each with a <select> picking
 * from the file headers. The user can override the auto-detected
 * mapping, then click "Apply & re-preview" to ship it back to the API.
 *
 * Visual cues:
 *   • Currently-detected mapping (auto OR overridden) shows the file header
 *   • Collided fields render with a red ring + warning chip
 *   • An "auto" button restores the field to the server-side detection
 *
 * Why this UI exists: the import API will refuse to proceed if
 * first_name and last_name target the same source column — the
 * operator HAS to remap explicitly. There is no longer a silent path.
 */
const MappingEditor: React.FC<{
  mapping: Record<string, string | null>;
  fileHeaders: string[];
  override: Record<string, string> | null;
  collidedFields: string[];
  onChange: (next: Record<string, string> | null) => void;
  onApply: () => void | Promise<void>;
}> = ({ mapping, fileHeaders, override, collidedFields, onChange, onApply }) => {
  const { t } = useI18n();
  const collided = new Set(collidedFields);
  // Canonical fields surfaced in the editor — keep the order stable so
  // the operator can rely on muscle memory across imports.
  const FIELDS = [
    { key: "name",          optional: true  },
    { key: "first_name",    optional: false },
    { key: "last_name",     optional: false },
    { key: "other_name",    optional: true  },
    { key: "reg_no",        optional: true  },
    { key: "class",         optional: true  },
    { key: "section",       optional: true  },
    { key: "gender",        optional: true  },
    { key: "date_of_birth", optional: true  },
    { key: "phone",         optional: true  },
    { key: "address",       optional: true  },
  ];
  const effective = (key: string) =>
    (override && override[key]) || mapping[key] || "";

  function set(key: string, value: string) {
    const next: Record<string, string> = { ...(override || {}) };
    // Seed from current effective mapping so a single edit does not
    // wipe the rest of the auto-detected columns when the override is
    // first created.
    if (!override) {
      for (const f of FIELDS) {
        const cur = mapping[f.key];
        if (cur) next[f.key] = cur;
      }
    }
    if (value) next[key] = value;
    else delete next[key];
    onChange(Object.keys(next).length ? next : null);
  }

  return (
    <div className="bg-gray-50 dark:bg-slate-700 rounded-lg p-3 space-y-2">
      <div className="flex items-center justify-between gap-3 mb-1">
        <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">{t('students.import.mapping.title')}</p>
        <div className="flex items-center gap-2">
          {override && (
            <button
              onClick={() => onChange(null)}
              className="text-[11px] font-medium text-gray-600 dark:text-gray-300 hover:underline"
              title={t('students.import.mapping.resetHint')}
            >{t('students.import.mapping.reset')}</button>
          )}
          <button
            onClick={() => { void onApply(); }}
            className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold bg-indigo-600 text-white rounded hover:bg-indigo-700"
          >
            {t('students.import.mapping.apply')}
          </button>
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {FIELDS.map(f => {
          const isCollided = collided.has(f.key);
          const value = effective(f.key);
          return (
            <label key={f.key} className={`flex items-center gap-2 p-2 rounded border ${isCollided ? "border-red-400 bg-red-50/60 dark:bg-red-950/20" : "border-gray-200 dark:border-slate-600 bg-white dark:bg-slate-800"}`}>
              <span className="text-[11px] font-semibold text-gray-700 dark:text-gray-300 w-44 shrink-0">
                {t(`students.import.fields.${f.key}`)}
                {!f.optional && <span className="text-red-500 ml-0.5">*</span>}
                {isCollided && (
                  <span className="ml-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-bold bg-red-200 dark:bg-red-900 text-red-900 dark:text-red-100">{t('students.import.mapping.collision')}</span>
                )}
              </span>
              <select
                value={value}
                onChange={(e) => set(f.key, e.target.value)}
                className="flex-1 text-xs px-2 py-1 rounded border border-gray-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-gray-900 dark:text-gray-100"
              >
                <option value="">{t('students.import.mapping.unmapped')}</option>
                {fileHeaders.map(h => (
                  <option key={h} value={h}>{h}</option>
                ))}
              </select>
            </label>
          );
        })}
      </div>
    </div>
  );
};
