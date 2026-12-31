'use client';

import { useEffect, useState, useCallback, useRef, useMemo, useOptimistic, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import {
  Search,
  Plus,
  Download,
  Eye,
  Pencil,
  CheckCircle2,
  Activity,
  MessageSquare,
  Trash2,
  AlertCircle,
  CheckSquare,
  Square,
  X,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Users,
  MoreVertical,
  Zap,
  Move,
  Camera,
  Loader,
  UserPlus,
  UserX,
  Ban,
  GraduationCap,
  FileDown,
  Check,
  MoreHorizontal,
  Upload,
  Fingerprint,
  ScanFace,
  Wifi,
  Globe,
  Radio,
  DollarSign,
  FolderOpen,
  Home,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import ReassignClassModal from '../_client/ReassignClassModal';
import QuickEditDrawer, { type QuickEditLearner } from '@/components/students/QuickEditDrawer';
import { StatusActionModal } from '@/components/students/StatusActionModal';
import LearnerSnapshotModal from '@/components/students/LearnerSnapshotModal';
import BulkSmsModal from '@/components/students/BulkSmsModal';
import LearnerOverview from '@/components/students/LearnerOverview';
import { BulkPhotoUploadModal } from '@/components/students/BulkPhotoUploadModal';
import { FolderPhotoUploadModal } from '@/components/students/FolderPhotoUploadModal';
import { ImportModal } from '@/components/students/ImportModal';
// Phase 7 — LiveIdentityPopup mounted globally in app/layout.tsx; removed here.
import { useExport } from '@/hooks/useExport';
import { showToast, confirmAction } from '@/lib/toast';
import { toast } from 'react-hot-toast';
import { apiFetch } from '@/lib/apiClient';
import DeviceSelector, { getPreferredDevice } from '@/components/modals/DeviceSelector';
import { fingerprintLevel, describeFingersT } from '@/lib/biometric/fingers';
import SyncDeviceModal from '@/components/device/SyncDeviceModal';
import { StudentsListLivePopup } from '@/components/students/StudentsListLivePopup';
import {
  safeArray,
  safeString,
  safeMultiFieldFilter,
  scopedLogger,
  standardizeResponse,
  assertArray,
} from '@/lib/safety';
import { useI18n } from '@/components/i18n/I18nProvider';
import { MediaImg } from '@/components/media/MediaImg';

// Scoped logger for this module
const logger = scopedLogger('StudentsList');

// Interfaces
interface Student {
  id: number;
  person_id: number;
  admission_no: string;
  first_name: string;
  last_name: string;
  other_name?: string;
  // Localization (Batch 3) — populated by the API; display_name is the
  // language-appropriate name (Arabic with English fallback).
  display_name?: string;
  first_name_ar?: string | null;
  last_name_ar?: string | null;
  other_name_ar?: string | null;
  full_name_ar?: string | null;
  arabic_name_missing?: boolean;
  gender: string;
  photo_url?: string;
  admission_date?: string;
  // Stable per-student day/boarding classification (students.residency_status,
  // migration 048) — separate from study_mode_id, which is per-enrollment.
  residency_status?: 'day' | 'boarding' | null;
  /** The learner's own status: `status` on the admitted list, `student_status` on the enrolled one. */
  status?: string;
  student_status?: string;
}

/** 'suspended' or 'expelled' when the learner is out of school, else null. */
const outOfSchool = (s: Student): string | null => {
  const own = s.status ?? s.student_status;
  return own === 'suspended' || own === 'expelled' ? own : null;
};

interface EnrolledStudent extends Student {
  enrollment_id: number;
  class_id: number;
  class_name: string;
  class_name_display?: string;
  stream_id?: number;
  stream_name?: string;
  stream_name_display?: string;
  academic_year_id: number;
  academic_year_name: string;
  term_id?: number;
  term_name?: string;
  study_mode_id?: number;
  study_mode_name?: string;
  programs?: Array<{ id: number; name: string }>;
  program_id?: number;
  program_name?: string;
  // All active enrollments for this student (multi-program)
  allEnrollments?: EnrolledStudent[];
  enrollment_status: string;
  enrollment_date: string;
  enrollment_type?: string;
  // Finance fields (populated when showFees toggle is on)
  balance?: number;
  total_charged?: number;
  total_paid?: number;
}

interface EnrollmentFormData {
  student_id: number;
  class_id: number;
  stream_id?: number;
  program_ids: number[];
  study_mode_id: number;
  academic_year_id: number;
  term_id: number;
}

interface SelectOption {
  id: number;
  name: string;
  program_id?: number | null;
  program_name?: string | null;
}

export default function StudentsListPage() {
  const { exportAsCSV, exportAsExcel, exporting } = useExport();
  const { t, lang, formatNumber, digits } = useI18n();
  
  // State Management
  const [activeTab, setActiveTab] = useState<'enrolled' | 'admitted'>('enrolled');
  const [enrolledStudents, setEnrolledStudents] = useState<EnrolledStudent[]>([]);
  const [admittedStudents, setAdmittedStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterClassId, setFilterClassId] = useState<number>(0);
  const [filterYearId, setFilterYearId]   = useState<number>(0);
  const [filterGender, setFilterGender] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [showExportMenu, setShowExportMenu] = useState(false);

  // Pagination
  const PAGE_SIZE = 50;
  const [page, setPage] = useState(1);

  // Inline editing — per-field state (matches ClassResultsManager pattern)
  const [editingCell, setEditingCell] = useState<{ studentId: number; field: 'first_name' | 'last_name' | 'gender' } | null>(null);
  const [editValue, setEditValue] = useState<string>('');
  const [quickEdit, setQuickEdit] = useState<QuickEditLearner | null>(null);
  const [showBulkStatusMenu, setShowBulkStatusMenu] = useState(false);
  const [bulkStatusBusy, setBulkStatusBusy] = useState(false);
  const [showBulkResidencyMenu, setShowBulkResidencyMenu] = useState(false);
  const [bulkResidencyBusy, setBulkResidencyBusy] = useState(false);
  const [statusTarget, setStatusTarget] = useState<{ student: Student; action: 'suspend' | 'expel' } | null>(null);
  const [snapshot, setSnapshot] = useState<{ id: number; name: string } | null>(null);
  const [showBulkSms, setShowBulkSms] = useState(false);
  const [showBulkMessage, setShowBulkMessage] = useState(false);
  const [bulkMessage, setBulkMessage] = useState('');
  const [bulkMsgBusy, setBulkMsgBusy] = useState(false);
  const [isPendingName, startNameTransition] = useTransition();

  // Bulk Action State
  const [showReassignModal, setShowReassignModal] = useState(false);
  const [showPhotoUploadModal, setShowPhotoUploadModal] = useState(false);
  const [showFolderUploadModal, setShowFolderUploadModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [isReassigning, setIsReassigning] = useState(false);
  const [showBulkEnrollModal, setShowBulkEnrollModal] = useState(false);
  const [isBulkEnrolling, setIsBulkEnrolling] = useState(false);

  // Sync from Device
  const [showSyncModal, setShowSyncModal] = useState(false);

  // Capture mode: 'adms' (cloud / device_commands table) | 'local' (direct TCP) | 'relay' (relay bridge)
  const [captureMode, setCaptureMode] = useState<'adms' | 'local' | 'relay'>(() => {
    if (typeof window === 'undefined') return 'relay';
    return (localStorage.getItem('drais_capture_mode') as 'adms' | 'local' | 'relay') ?? 'relay';
  });
  const [localDeviceIp, setLocalDeviceIp] = useState<string>(() => {
    if (typeof window === 'undefined') return '192.168.1.197';
    return localStorage.getItem('drais_local_device_ip') ?? '192.168.1.197';
  });
  const [relayDeviceSn, setRelayDeviceSn] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return localStorage.getItem('drais_relay_device_sn') ?? '';
  });
  const [showModeSettings, setShowModeSettings] = useState(false);
  const modeSettingsRef = useRef<HTMLDivElement>(null);

  // Fingerprint Quick-Capture State
  const [fingerprintEnrolledIds, setFingerprintEnrolledIds] = useState<Set<number>>(new Set());
  const [fingerprintStatuses, setFingerprintStatuses] = useState<Record<number, {
    label?: string; capture_status?: string; pin?: number; device_name?: string; device_sn?: string;
    finger_count?: number; finger_indices?: number[]; face_captured?: boolean; face_requested?: boolean;
  }>>({});
  const [faceBusyIds, setFaceBusyIds] = useState<Set<number>>(new Set());
  const [showDeviceSelector, setShowDeviceSelector] = useState(false);
  const [captureStudentId, setCaptureStudentId] = useState<number | null>(null);
  const [captureAction, setCaptureAction] = useState<'fingerprint' | 'face'>('fingerprint');
  // Enrollment lifecycle: studentId → { step, commandId, deviceName }
  type EnrollStep = 'waking' | 'sent' | 'waiting' | 'success' | 'failed';
  const [enrollProgress, setEnrollProgress] = useState<Map<number, { step: EnrollStep; commandId?: number; deviceName?: string; message?: string }>>(new Map());
  const pollTimers = useRef<Map<number, ReturnType<typeof setInterval>>>(new Map());
  // Synchronous in-flight guard — prevents double-click race before React re-renders
  const enrollInFlight = useRef<Set<number>>(new Set());
  // Last Enrolled confirmation panel
  const [lastEnrolled, setLastEnrolled] = useState<{ name: string; studentId: number; uid?: number; device: string; ts: Date } | null>(null);
  // Bulk Assign Program Modal (enrolled students only)
  const [showAssignProgramModal, setShowAssignProgramModal] = useState(false);
  const [isAssigningProgram, setIsAssigningProgram] = useState(false);
  const [suggestedProgramId, setSuggestedProgramId] = useState<number>(0);

  // Enrollment Modal State
  const [showEnrollModal, setShowEnrollModal] = useState(false);
  const [enrollingStudent, setEnrollingStudent] = useState<Student | null>(null);
  const [enrollForm, setEnrollForm] = useState<EnrollmentFormData>({
    student_id: 0,
    class_id: 0,
    program_ids: [],
    study_mode_id: 0,
    academic_year_id: 0,
    term_id: 0,
  });
  const [enrollLoading, setEnrollLoading] = useState(false);
  const [enrollError, setEnrollError] = useState<string>('');
  const [enrollmentValidation, setEnrollmentValidation] = useState<Record<string, boolean>>({
    class_id: false,
    program_ids: false,
    study_mode_id: false,
    academic_year_id: false,
    term_id: false,
  });
  
  // Options for Dropdowns
  const [classes, setClasses] = useState<SelectOption[]>([]);
  const [streams, setStreams] = useState<SelectOption[]>([]);
  const [programs, setPrograms] = useState<SelectOption[]>([]);
  const [studyModes, setStudyModes] = useState<SelectOption[]>([]);
  const [academicYears, setAcademicYears] = useState<SelectOption[]>([]);
  const [terms, setTerms] = useState<SelectOption[]>([]);

  // Fees column toggle — fetches balances for visible students on demand
  const [showFees, setShowFees] = useState(true);
  const [feesLoading, setFeesLoading] = useState(false);
  const [studentBalances, setStudentBalances] = useState<Map<number, { balance: number; total_charged: number; total_paid: number }>>(new Map());

  // Persist capture mode settings
  useEffect(() => {
    localStorage.setItem('drais_capture_mode', captureMode);
    localStorage.setItem('drais_local_device_ip', localDeviceIp);
    localStorage.setItem('drais_relay_device_sn', relayDeviceSn);
  }, [captureMode, localDeviceIp, relayDeviceSn]);  // Close mode settings dropdown on outside click
  useEffect(() => {
    if (!showModeSettings) return;
    const handler = (e: MouseEvent) => {
      if (modeSettingsRef.current && !modeSettingsRef.current.contains(e.target as Node)) {
        setShowModeSettings(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showModeSettings]);

  // Load options
  useEffect(() => {
    loadOptions();
    fetchFingerprintStatus();
  }, []);

  const loadOptions = async () => {
    logger.log('Loading dropdown options...');
    try {
      const [classData, streamData, progData, modeData, yearData, termData] = await Promise.all([
        apiFetch('/api/classes', { silent: true }),
        apiFetch('/api/streams', { silent: true }),
        apiFetch('/api/programs', { silent: true }),
        apiFetch('/api/study-modes', { silent: true }),
        apiFetch('/api/academic_years', { silent: true }),
        apiFetch('/api/terms', { silent: true }),
      ]);

      const normalizedClasses = standardizeResponse<SelectOption>(classData);
      setClasses(normalizedClasses.data);
      logger.debug('[Classes]', normalizedClasses.data);

      const normalizedStreams = standardizeResponse<SelectOption>(streamData);
      setStreams(normalizedStreams.data);
      logger.debug('[Streams]', normalizedStreams.data);

      const normalizedPrograms = standardizeResponse<SelectOption>(progData);
      setPrograms(normalizedPrograms.data);
      logger.debug('[Programs]', normalizedPrograms.data);

      const normalizedModes = standardizeResponse<SelectOption>(modeData);
      setStudyModes(normalizedModes.data);
      logger.debug('[StudyModes]', normalizedModes.data);

      const normalizedYears = standardizeResponse<SelectOption>(yearData);
      setAcademicYears(normalizedYears.data);
      logger.debug('[AcademicYears]', normalizedYears.data);

      const normalizedTerms = standardizeResponse<SelectOption>(termData);
      setTerms(normalizedTerms.data);
      logger.debug('[Terms]', normalizedTerms.data);

      logger.log('✅ All dropdown options loaded');
    } catch (error) {
      logger.error('Failed to load options:', error);
      setClasses([]);
      setStreams([]);
      setPrograms([]);
      setStudyModes([]);
      setAcademicYears([]);
      setTerms([]);
      showToast('error', t('students.list.enroll.formOptionsFailed'));
    }
  };

  // Fingerprint status fetch — Phase 2K: the API now also returns a
  // rich per-student lifecycle map (label, capture_status, pin, device)
  // alongside the legacy boolean id list.
  const fetchFingerprintStatus = async () => {
    try {
      const data = await apiFetch('/api/students/fingerprint-status', { silent: true });
      const ids: number[] = data?.data || [];
      setFingerprintEnrolledIds(new Set(ids));
      setFingerprintStatuses(data?.statuses || {});
    } catch {
      // Non-critical, leave empty
    }
  };

  // ── Local Direct Enrollment ────────────────────────────────────────────────
  const sendLocalEnrollCommand = async (studentId: number) => {
    const label = `Direct (${localDeviceIp})`;
    setStudentEnrollStep(studentId, { step: 'waking', deviceName: label, message: t('students.list.enroll.connectingTo', { ip: localDeviceIp }) });
    try {
      const res = await apiFetch('/api/device/local-enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ student_id: studentId, device_ip: localDeviceIp }),
        silent: true,
      });
      if (res?.success) {
        // Phase 2L — do NOT declare success yet: the device is merely
        // ready. Poll the truth-based status endpoint until the
        // fingerprint template actually reaches DRAIS (or timeout).
        setStudentEnrollStep(studentId, {
          step: 'waiting',
          deviceName: label,
          message: t('students.list.enroll.scanNow'),
        });
        setLastEnrolled({ name: res.student_name || t('students.list.enroll.defaultStudentName'), studentId, uid: res.uid, device: label, ts: new Date() });

        const enrollmentId = res.enrollment_id;
        const startedAt = Date.now();
        const poll = async () => {
          if (Date.now() - startedAt > 90_000) {
            enrollInFlight.current.delete(studentId);
            setStudentEnrollStep(studentId, {
              step: 'failed',
              deviceName: label,
              message: t('students.list.enroll.capturedUnconfirmed'),
            });
            setTimeout(() => clearStudentEnroll(studentId), 10000);
            return;
          }
          try {
            const st = enrollmentId
              ? await apiFetch(`/api/device/local-enroll/status?enrollment_id=${enrollmentId}`, { silent: true })
              : null;
            if (st?.captured) {
              enrollInFlight.current.delete(studentId);
              setStudentEnrollStep(studentId, {
                step: 'success',
                deviceName: label,
                message: t('students.list.enroll.capturedConfirmed', { status: st.label || t('students.list.enroll.statusActive') }),
              });
              setFingerprintEnrolledIds(prev => new Set(prev).add(studentId));
              fetchFingerprintStatus();
              setTimeout(() => clearStudentEnroll(studentId), 8000);
              return;
            }
            if (st?.capture_status === 'failed') {
              enrollInFlight.current.delete(studentId);
              setStudentEnrollStep(studentId, {
                step: 'failed',
                deviceName: label,
                message: st.note || t('students.list.enroll.failedOnDevice'),
              });
              setTimeout(() => clearStudentEnroll(studentId), 8000);
              return;
            }
          } catch { /* transient — keep polling */ }
          setTimeout(poll, 3000);
        };
        setTimeout(poll, 3000);
      } else {
        throw new Error(res?.error || t('students.list.enroll.localFailed'));
      }
    } catch (err: any) {
      enrollInFlight.current.delete(studentId);
      setStudentEnrollStep(studentId, {
        step: 'failed',
        deviceName: label,
        message: err?.message || t('students.list.enroll.directFailed'),
      });
      setTimeout(() => clearStudentEnroll(studentId), 5000);
    }
  };

  // ── Relay Bridge Enrollment ───────────────────────────────────────────────
  const sendRelayEnrollCommand = async (studentId: number) => {
    const sn = relayDeviceSn || getPreferredDevice()?.sn || '';
    if (!sn) {
      setCaptureStudentId(studentId);
      setShowDeviceSelector(true);
      return;
    }
    const label = `Relay (${sn})`;
    setStudentEnrollStep(studentId, { step: 'waking', deviceName: label, message: t('students.list.enroll.queuingRelay') });
    try {
      const res = await apiFetch('/api/device/relay-enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ student_id: studentId, device_sn: sn }),
        silent: true,
      });
      if (!res?.success) throw new Error(res?.error || t('students.list.enroll.relayFailed'));
      const studentName = res.student_name || t('students.list.enroll.defaultStudentName');

      // Local warm-up succeeded — server reached device directly, no polling needed
      if (res.local_warmup) {
        setStudentEnrollStep(studentId, {
          step: 'success',
          deviceName: label,
          message: res.message || t('students.list.enroll.identitySynced'),
        });
        setFingerprintEnrolledIds(prev => new Set(prev).add(studentId));
        setLastEnrolled({ name: studentName, studentId, uid: res.uid, device: label, ts: new Date() });
        showToast('success', `Identity Synchronized for ${studentName}`);
        setTimeout(() => clearStudentEnroll(studentId), 30000);
        return;
      }

      const commandId = res.command_id;
      const hint = res.relay_online ? '' : t('students.list.enroll.relayOfflineHint');
      setStudentEnrollStep(studentId, {
        step: 'waking',
        commandId,
        deviceName: label,
        message: t('students.list.enroll.sentToRelay', { hint }),
      });
      startRelayPolling(studentId, commandId, label, sn, studentName);
      showToast('info', t('students.list.enroll.relayQueuedFor', { name: studentName, hint }));
    } catch (err: any) {
      setStudentEnrollStep(studentId, { step: 'failed', deviceName: label, message: err?.message || t('students.list.enroll.relayFailed') });
      showToast('error', err?.message || t('students.list.enroll.relayFailed'));
      setTimeout(() => clearStudentEnroll(studentId), 5000);
    }
  };

  const startRelayPolling = (studentId: number, commandId: number, deviceName: string, deviceSn: string, studentName?: string) => {
    const existing = pollTimers.current.get(studentId);
    if (existing) clearInterval(existing);

    let pendingSeconds = 0;

    const timer = setInterval(async () => {
      try {
        const data = await apiFetch(
          `/api/device/relay-enroll/status?command_id=${commandId}`,
          { silent: true },
        );
        const status = data?.data?.status;
        const agentOnline = data?.data?.relay_online;

        if (status === 'sent') {
          pendingSeconds = 0;
          setStudentEnrollStep(studentId, { step: 'sent', commandId, deviceName, message: t('students.list.enroll.relayExecuting') });
        } else if (status === 'completed') {
          setStudentEnrollStep(studentId, { step: 'success', commandId, deviceName, message: t('students.list.enroll.identitySyncedScan') });
          if (studentName) setLastEnrolled({ name: studentName, studentId, device: deviceName, ts: new Date() });
          clearInterval(timer);
          pollTimers.current.delete(studentId);
          setTimeout(() => clearStudentEnroll(studentId), 30000);
        } else if (status === 'failed') {
          setStudentEnrollStep(studentId, {
            step: 'failed', commandId, deviceName,
            message: data?.data?.error_message || t('students.list.enroll.relayCommandFailed'),
          });
          clearInterval(timer);
          pollTimers.current.delete(studentId);
          setTimeout(() => clearStudentEnroll(studentId), 5000);
        } else {
          // still pending
          pendingSeconds += 2;
          const hint = !agentOnline && pendingSeconds >= 10
            ? t('students.list.enroll.relayOfflineQuestion')
            : `… (${pendingSeconds}s)`;
          setStudentEnrollStep(studentId, {
            step: 'waking', commandId, deviceName,
            message: t('students.list.enroll.waitingRelay', { hint }),
          });
        }
      } catch {
        // keep polling
      }
    }, 2000);

    pollTimers.current.set(studentId, timer);
  };

  // Quick-Capture fingerprint flow
  const handleQuickCapture = (studentId: number) => {
    // Synchronous ref guard — blocks double-click race before React re-renders enrollProgress state
    if (enrollInFlight.current.has(studentId)) return;
    if (enrollProgress.has(studentId)) return;
    enrollInFlight.current.add(studentId);
    if (captureMode === 'local') {
      sendLocalEnrollCommand(studentId);
      return;
    }
    if (captureMode === 'relay') {
      sendRelayEnrollCommand(studentId);
      return;
    }
    // ADMS cloud path
    const preferred = getPreferredDevice();
    if (preferred) {
      sendEnrollCommand(studentId, preferred.sn, preferred.name);
    } else {
      setCaptureStudentId(studentId);
      setCaptureAction('fingerprint');
      setShowDeviceSelector(true);
    }
  };

  // Face enrolment: always via ADMS (queues an identity push + a face-capture request on the device;
  // there is no local/relay TCP path for face, unlike fingerprints).
  const sendFaceEnrollCommand = async (studentId: number, deviceSn: string) => {
    setFaceBusyIds(prev => new Set(prev).add(studentId));
    try {
      const res = await apiFetch('/api/students/enroll-face', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ student_id: studentId, device_sn: deviceSn }),
        silent: true,
      });
      if (!res?.success) throw new Error(res?.error || t('students.list.enroll.faceFailed'));
      showToast('success', res.message || t('students.list.enroll.faceRequested'));
      fetchFingerprintStatus();
    } catch (err: any) {
      showToast('error', err?.message || t('students.list.enroll.faceFailed'));
    } finally {
      setFaceBusyIds(prev => { const s = new Set(prev); s.delete(studentId); return s; });
    }
  };

  const handleFaceCapture = (studentId: number) => {
    if (faceBusyIds.has(studentId)) return;
    const preferred = getPreferredDevice();
    if (preferred) {
      sendFaceEnrollCommand(studentId, preferred.sn);
    } else {
      setCaptureStudentId(studentId);
      setCaptureAction('face');
      setShowDeviceSelector(true);
    }
  };

  const handleDeviceSelected = (deviceSn: string, deviceName: string) => {
    if (captureStudentId) {
      if (captureAction === 'face') sendFaceEnrollCommand(captureStudentId, deviceSn);
      else sendEnrollCommand(captureStudentId, deviceSn, deviceName);
    }
    setShowDeviceSelector(false);
    setCaptureStudentId(null);
    setCaptureAction('fingerprint');
  };

  const setStudentEnrollStep = (studentId: number, data: { step: EnrollStep; commandId?: number; deviceName?: string; message?: string }) => {
    setEnrollProgress(prev => {
      const m = new Map(prev);
      m.set(studentId, data);
      return m;
    });
  };

  const clearStudentEnroll = (studentId: number) => {
    // Stop any active poll timer
    const timer = pollTimers.current.get(studentId);
    if (timer) { clearInterval(timer); pollTimers.current.delete(studentId); }
    setEnrollProgress(prev => { const m = new Map(prev); m.delete(studentId); return m; });
  };

  const startPolling = (studentId: number, commandId: number, deviceName: string) => {
    // Clear existing timer if any
    const existing = pollTimers.current.get(studentId);
    if (existing) clearInterval(existing);

    const timer = setInterval(async () => {
      try {
        const data = await apiFetch(`/api/students/enroll-fingerprint/status?command_id=${commandId}`, { silent: true });
        const status = data?.data?.status;

        if (status === 'sent') {
          setStudentEnrollStep(studentId, { step: 'sent', commandId, deviceName, message: t('students.list.enroll.syncingToDevice') });
        } else if (status === 'acknowledged') {
          setStudentEnrollStep(studentId, { step: 'success', commandId, deviceName, message: t('students.list.enroll.syncedEnrollNow') });
          // Add to enrolled set
          setFingerprintEnrolledIds(prev => new Set(prev).add(studentId));
          // Stop polling & auto-clear after 4s
          clearInterval(timer);
          pollTimers.current.delete(studentId);
          setTimeout(() => clearStudentEnroll(studentId), 4000);
        } else if (status === 'expired' || status === 'failed') {
          setStudentEnrollStep(studentId, { step: 'failed', commandId, deviceName, message: data?.data?.error_message || t('students.list.enroll.commandExpired') });
          clearInterval(timer);
          pollTimers.current.delete(studentId);
          setTimeout(() => clearStudentEnroll(studentId), 5000);
        }
        // If still 'pending', keep polling
      } catch {
        // Poll failed — keep trying
      }
    }, 2000);

    pollTimers.current.set(studentId, timer);
  };

  // Clean up poll timers on unmount
  useEffect(() => {
    return () => {
      pollTimers.current.forEach(timer => clearInterval(timer));
    };
  }, []);

  const sendEnrollCommand = async (studentId: number, deviceSn: string, deviceName: string) => {
    setStudentEnrollStep(studentId, { step: 'waking', deviceName, message: t('students.list.enroll.syncingIdentity') });
    try {
      const result = await apiFetch('/api/students/enroll-fingerprint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ student_id: studentId, device_sn: deviceSn }),
        silent: true,
      });
      const studentName = result?.student_name || t('students.list.enroll.defaultStudentName');
      const commandId = result?.command_id;

      if (commandId) {
        // If the server says command was already sent (existing pending/sent)
        if (result?.status === 'sent') {
          setStudentEnrollStep(studentId, { step: 'sent', commandId, deviceName, message: `Syncing ${studentName} to device…` });
        } else {
          setStudentEnrollStep(studentId, { step: 'waking', commandId, deviceName, message: `Sending ${studentName} to device…` });
        }
        startPolling(studentId, commandId, deviceName);
        showToast('info', t('students.list.enroll.syncingNamed', { name: studentName, device: deviceName }));
      } else {
        clearStudentEnroll(studentId);
        showToast('success', result?.message || t('students.list.enroll.commandSent'));
      }
    } catch (err: any) {
      setStudentEnrollStep(studentId, { step: 'failed', deviceName, message: err?.message || t('students.list.enroll.sendCommandFailed') });
      showToast('error', err?.message || t('students.list.enroll.sendEnrollFailed'));
      setTimeout(() => clearStudentEnroll(studentId), 4000);
    }
  };

  // Main data fetching
  useEffect(() => {
    fetchStudents();
  }, [search, filterClassId, filterYearId, lang]);

  const fetchStudents = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ search });
      params.set('lang', lang);
      if (filterClassId)  params.set('class_id',          String(filterClassId));
      if (filterYearId)  {
        params.set('academic_year_id', String(filterYearId));
        params.set('historical',       'true');
      }
      logger.log('Fetching students — search:', search, 'class:', filterClassId, 'year:', filterYearId);
      
      const [enrolledData, admittedData] = await Promise.all([
        apiFetch(`/api/students/enrolled?${params}`, { silent: true }),
        apiFetch(`/api/students/admitted?${params}`, { silent: true }),
      ]);

      const normalizedEnrolled = standardizeResponse<EnrolledStudent>(enrolledData);
      const rawEnrolled = assertArray(normalizedEnrolled.data, 'Enrolled students', logger)
        ? normalizedEnrolled.data
        : [];
      // Group multiple enrollment rows (one per program) into one record per student
      const studentMap = new Map<number, EnrolledStudent>();
      for (const row of rawEnrolled) {
        const existing = studentMap.get(row.id);
        if (existing) {
          existing.allEnrollments = [...(existing.allEnrollments ?? [existing]), row];
        } else {
          studentMap.set(row.id, { ...row, allEnrollments: [row] });
        }
      }
      const safeEnrolled = Array.from(studentMap.values());
      setEnrolledStudents(safeEnrolled);
      logger.debug('[Enrolled Students]', safeEnrolled.length, 'students,', rawEnrolled.length, 'enrollment rows');

      // Fee balance now arrives WITH the roster (the enrolled API attaches
      // it), so build the balances map straight from the rows — no second
      // request. This powers both the Fees column and the live-scan popup
      // card from already-loaded data.
      const balMap = new Map<number, { balance: number; total_charged: number; total_paid: number }>();
      for (const s of safeEnrolled) {
        if (typeof s.balance === 'number') {
          balMap.set(s.id, {
            balance: s.balance,
            total_charged: s.total_charged ?? 0,
            total_paid: s.total_paid ?? 0,
          });
        }
      }
      setStudentBalances(balMap);

      const normalizedAdmitted = standardizeResponse<Student>(admittedData);
      const safeAdmitted = assertArray(normalizedAdmitted.data, 'Admitted students', logger)
        ? normalizedAdmitted.data
        : [];
      setAdmittedStudents(safeAdmitted);
      logger.debug('[Admitted Students]', safeAdmitted.length, 'records');
    } catch (error) {
      logger.error('Failed to fetch students:', error);
      setEnrolledStudents([]);
      setAdmittedStudents([]);
    } finally {
      setLoading(false);
    }
  };

  // ── Fees column toggle ────────────────────────────────────────────────────
  const fetchFeesForVisible = async (students: EnrolledStudent[]) => {
    if (students.length === 0) return;
    setFeesLoading(true);
    try {
      const ids = students.map(s => s.id);
      const data = await apiFetch('/api/finance/balances-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ student_ids: ids }),
        silent: true,
      });
      const raw: Record<string, { balance: number; total_charged: number; total_paid: number }> = data?.balances ?? {};
      const map = new Map<number, { balance: number; total_charged: number; total_paid: number }>();
      for (const [key, val] of Object.entries(raw)) {
        map.set(Number(key), val);
      }
      setStudentBalances(map);
    } catch {
      showToast('error', t('students.list.toast.feeBalancesFailed'));
    } finally {
      setFeesLoading(false);
    }
  };

  const handleToggleFees = () => {
    // Balances are loaded with the roster, so the toggle just shows/hides
    // the column. On turning on we refresh in the background to pick up any
    // payments made since the page loaded.
    if (!showFees) fetchFeesForVisible(enrolledStudents);
    setShowFees(v => !v);
  };

  // ── Per-field inline editing (names + gender) ──
  const updateStudentField = (student: Student, field: 'first_name' | 'last_name' | 'gender', value: string) => {
    const original = String(student[field as keyof Student] ?? '');
    if (value === original) return;

    const savingToast = toast.loading(t('common.saving'), { duration: Infinity });
    // Optimistic update
    setEnrolledStudents(prev => prev.map(s => s.id === student.id ? { ...s, [field]: value } : s));
    setAdmittedStudents(prev => prev.map(s => s.id === student.id ? { ...s, [field]: value } : s));

    startNameTransition(async () => {
      try {
        const result = await apiFetch('/api/students/edit', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: student.id, [field]: value }),
          silent: true,
        });
        toast.dismiss(savingToast);
        if (result?.success) {
          const updated = result.data ?? { [field]: value };
          setEnrolledStudents(prev => prev.map(s => s.id === student.id ? { ...s, ...updated } : s));
          setAdmittedStudents(prev => prev.map(s => s.id === student.id ? { ...s, ...updated } : s));
          toast.success(`${field.replace('_', ' ')} updated`);
        } else {
          // Revert
          setEnrolledStudents(prev => prev.map(s => s.id === student.id ? { ...s, [field]: original } : s));
          setAdmittedStudents(prev => prev.map(s => s.id === student.id ? { ...s, [field]: original } : s));
          toast.error(result?.message || t('students.list.toast.saveFailed'));
        }
      } catch (err) {
        toast.dismiss(savingToast);
        setEnrolledStudents(prev => prev.map(s => s.id === student.id ? { ...s, [field]: original } : s));
        setAdmittedStudents(prev => prev.map(s => s.id === student.id ? { ...s, [field]: original } : s));
          toast.error(t('students.list.toast.saveFailed'));
      }
    });
  };

  // ── Residency (day/boarding) inline editing — separate endpoint from
  // updateStudentField above: residency_status lives on `students`, set via
  // PATCH /api/students/:id/residency (audited, permission-gated), not the
  // generic /api/students/edit (people-table fields).
  const updateStudentResidency = (student: Student, value: 'day' | 'boarding') => {
    const original = student.residency_status ?? 'day';
    if (value === original) return;

    const savingToast = toast.loading(t('common.saving'), { duration: Infinity });
    setEnrolledStudents(prev => prev.map(s => s.id === student.id ? { ...s, residency_status: value } : s));
    setAdmittedStudents(prev => prev.map(s => s.id === student.id ? { ...s, residency_status: value } : s));

    startNameTransition(async () => {
      try {
        const result = await apiFetch(`/api/students/${student.id}/residency`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ residency_status: value }),
          silent: true,
        });
        toast.dismiss(savingToast);
        if (result?.success) {
          toast.success(t('students.list.toast.residencyUpdated', { value: t(`students.list.residency.${value === 'boarding' ? 'boarding' : 'day'}`) }));
        } else {
          setEnrolledStudents(prev => prev.map(s => s.id === student.id ? { ...s, residency_status: original } : s));
          setAdmittedStudents(prev => prev.map(s => s.id === student.id ? { ...s, residency_status: original } : s));
          toast.error(result?.error || t('students.list.toast.residencyFailed'));
        }
      } catch (err) {
        toast.dismiss(savingToast);
        setEnrolledStudents(prev => prev.map(s => s.id === student.id ? { ...s, residency_status: original } : s));
        setAdmittedStudents(prev => prev.map(s => s.id === student.id ? { ...s, residency_status: original } : s));
        toast.error(t('students.list.toast.saveFailed'));
      }
    });
  };

  // Enrollment Modal Handlers
  const openEnrollModal = (student: Student) => {
    setEnrollingStudent(student);
    setEnrollForm({
      student_id: student.id,
      class_id: 0,
      program_ids: [],
      study_mode_id: 0,
      academic_year_id: 0,
      term_id: 0,
    });
    setEnrollError('');
    setEnrollmentValidation({
      class_id: false,
      program_ids: false,
      study_mode_id: false,
      academic_year_id: false,
      term_id: false,
    });
    setShowEnrollModal(true);
  };

  // Real-time form validation
  const validateEnrollForm = (form: EnrollmentFormData) => {
    const validation = {
      class_id: form.class_id !== 0,
      program_ids: form.program_ids.length > 0,
      study_mode_id: form.study_mode_id !== 0,
      academic_year_id: form.academic_year_id !== 0,
      term_id: form.term_id !== 0,
    };
    setEnrollmentValidation(validation);
    return Object.values(validation).every(v => v);
  };

  // Check if student is already enrolled in the same program+academic year
  const checkDuplicateEnrollment = (studentId: number, academicYearId: number, programId?: number): boolean => {
    const student = enrolledStudents.find(s => s.id === studentId);
    if (!student) return false;
    const allE = student.allEnrollments ?? [student];
    if (programId) {
      return allE.some(e => e.academic_year_id === academicYearId && e.program_id === programId);
    }
    // No program specified — let DB constraint handle true duplicates
    return false;
  };

  const handleEnroll = async () => {
    if (!validateEnrollForm(enrollForm)) {
      showToast('error', t('students.list.toast.requiredFields'));
      setEnrollError(t('students.list.form.allRequired'));
      return;
    }

    if (checkDuplicateEnrollment(enrollForm.student_id, enrollForm.academic_year_id, enrollForm.program_ids[0])) {
      setEnrollError(t('students.list.toast.alreadyEnrolled'));
      showToast('error', t('students.list.toast.alreadyEnrolled'));
      return;
    }

    setEnrollLoading(true);
    setEnrollError('');
    try {
      await apiFetch('/api/enrollments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(enrollForm),
        successMessage: t('students.list.toast.enrolled'),
      });
      setShowEnrollModal(false);
      setSelectedIds(prev => { const next = new Set(prev); next.delete(enrollForm.student_id); return next; });
      fetchStudents();
    } catch (error: any) {
      const errorMsg = error.message || t('students.list.toast.enrollFailed');
      setEnrollError(errorMsg);
    } finally {
      setEnrollLoading(false);
    }
  };

  // Toggle program selection
  const toggleProgram = (programId: number) => {
    setEnrollForm(prev => ({
      ...prev,
      program_ids: prev.program_ids.includes(programId)
        ? prev.program_ids.filter(id => id !== programId)
        : [...prev.program_ids, programId]
    }));
  };

  // Delete ALL learners for this school (destructive)
  const handleDeleteAllLearners = async () => {
    const total = enrolledStudents.length + admittedStudents.length;
    const confirmed = await confirmAction(
      t('students.list.confirm.removeAllTitle'),
      t('students.list.confirm.removeAllBody', { total }),
      t('students.list.confirm.removeAllButton'),
    );
    if (!confirmed) return;

    // Second confirmation — type-check style via a second SweetAlert prompt
    const { value: typed } = await (await import('sweetalert2')).default.fire({
      title: t('students.list.confirm.typeDelete'),
      input: 'text',
      inputPlaceholder: 'DELETE',
      showCancelButton: true,
      confirmButtonColor: '#dc2626',
      confirmButtonText: t('students.list.confirm.confirm'),
      inputValidator: (v) => v !== 'DELETE' ? t('students.list.confirm.mustTypeDelete') : null,
    });
    if (typed !== 'DELETE') return;

    try {
      const res = await apiFetch('/api/students/bulk/delete-all', {
        method: 'DELETE',
        successMessage: t('students.list.toast.allRemovedOk'),
      });
      showToast('success', res?.message || t('students.list.toast.allRemoved'));
      setSelectedIds(new Set());
      fetchStudents();
    } catch (error) {
      logger.error('Delete-all error:', error);
    }
  };

  // Soft-delete student handler
  const handleDeleteStudent = async (studentId: number) => {
    const student = [...enrolledStudents, ...admittedStudents].find(s => s.id === studentId);
    if (!student) return;

    const confirmed = await confirmAction(
      t('students.list.confirm.deleteTitle'),
      t('students.list.confirm.deleteBody', { name: `${safeString(student.first_name)} ${safeString(student.last_name)}` }),
      t('students.list.confirm.deleteButton')
    );
    if (!confirmed) return;

    try {
      await apiFetch('/api/students/delete', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: studentId }),
        successMessage: t('students.list.toast.removed'),
      });
      fetchStudents();
    } catch (error) {
      logger.error('Delete error:', error);
    }
  };

  // Hard (permanent) delete — only for already-soft-deleted students
  const handlePermanentDelete = async (studentId: number, name: string) => {
    const confirmed = await confirmAction(
      t('students.list.confirm.permanentTitle'),
      t('students.list.confirm.permanentBody', { name }),
      t('students.list.confirm.permanentButton'),
    );
    if (!confirmed) return;
    try {
      await apiFetch('/api/students/delete-permanent', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: studentId }),
        successMessage: t('students.list.toast.permanentlyDeleted'),
      });
      fetchStudents();
    } catch (error) {
      logger.error('Permanent delete error:', error);
    }
  };

  // Remove photo from student
  const handleRemovePhoto = async (studentId: number) => {
    const student = [...enrolledStudents, ...admittedStudents].find(s => s.id === studentId);
    if (!student || !student.photo_url) return;

    const confirmed = await confirmAction(
      t('students.list.confirm.removePhotoTitle'),
      t('students.list.confirm.removePhotoBody', { name: `${safeString(student.first_name)} ${safeString(student.last_name)}` }),
      t('students.list.confirm.removePhotoButton')
    );
    if (!confirmed) return;

    try {
      // Optimistic update
      const updateStudentPhoto = (s: Student) => s.id === studentId ? { ...s, photo_url: undefined } : s;
      setEnrolledStudents(prev => prev.map(updateStudentPhoto));
      setAdmittedStudents(prev => prev.map(updateStudentPhoto));

      await apiFetch('/api/students/photo', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ student_id: studentId }),
        successMessage: t('students.list.toast.photoRemoved'),
      });
    } catch (error: any) {
      // Revert optimistic update on error
      const revertPhoto = (s: Student) => s.id === studentId ? { ...s, photo_url: student.photo_url } : s;
      setEnrolledStudents(prev => prev.map(revertPhoto));
      setAdmittedStudents(prev => prev.map(revertPhoto));
      logger.error('Remove photo error:', error);
    }
  };

  // Selection handlers
  const handleSelectAll = () => {
    const currentList = activeTab === 'enrolled' ? enrolledStudents : admittedStudents;
    if (selectedIds.size === currentList.length) {
      setSelectedIds(new Set());
    } else {
      const ids = currentList.map(s => s.id);
      setSelectedIds(new Set(ids));
    }
  };

  const handleSelectStudent = (studentId: number) => {
    const newSelected = new Set(selectedIds);
    if (newSelected.has(studentId)) {
      newSelected.delete(studentId);
    } else {
      newSelected.add(studentId);
    }
    setSelectedIds(newSelected);
  };

  // Export handlers
  const handleExportCSV = (sourceData: any[]) => {
    const dataToExport = sourceData.map(s => ({
      'Admission No': s.admission_no,
      'First Name': s.first_name,
      'Last Name': s.last_name,
      'Residency': s.residency_status === 'boarding' ? 'Boarding' : 'Day',
      ...(activeTab === 'enrolled' && {
        'Class': s.class_name || '-',
        'Programs': s.programs?.map((p: any) => p.name).join('; ') || '-',
        'Study Mode': s.study_mode_name || '-',
      }),
    }));
    exportAsCSV(dataToExport, `students_${activeTab}`, []);
    setShowExportMenu(false);
  };

  const handleExportExcel = (sourceData: any[]) => {
    const dataToExport = sourceData.map(s => ({
      'Admission No': s.admission_no,
      'First Name': s.first_name,
      'Last Name': s.last_name,
      'Residency': s.residency_status === 'boarding' ? 'Boarding' : 'Day',
      ...(activeTab === 'enrolled' && {
        'Class': s.class_name || '-',
        'Programs': s.programs?.map((p: any) => p.name).join('; ') || '-',
        'Study Mode': s.study_mode_name || '-',
      }),
    }));
    exportAsExcel(dataToExport, `students_${activeTab}`, [], 'Student List');
    setShowExportMenu(false);
  };

  const setLearnerStatus = (id: number, status: string) => {
    setEnrolledStudents(prev => prev.map(s => (s.id === id ? { ...s, status } : s)));
    setAdmittedStudents(prev => prev.map(s => (s.id === id ? { ...s, status } : s)));
  };

  // Back at school after a suspension, or after an expulsion made by mistake.
  const handleReturnToSchool = async (student: Student) => {
    const name = `${safeString(student.first_name)} ${safeString(student.last_name)}`;
    if (!(await confirmAction(t('students.list.row.returnToSchool'), t('students.statusAction.returnBody', { name }), t('students.list.row.returnToSchool')))) return;
    try {
      await apiFetch('/api/students/status-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ student_id: student.id, action: 'active' }),
        successMessage: t('students.statusAction.returned', { name }),
      });
      setLearnerStatus(student.id, 'active');
    } catch (error) {
      logger.error('Return to school error:', error);
    }
  };

  /** Row menu: suspend and expel, or return to school when the learner is out. */
  const statusItems = (student: Student) => {
    const out = outOfSchool(student);
    return [
      ...(out ? [{ label: t('students.list.row.returnToSchool'), icon: <UserPlus className="w-3.5 h-3.5 text-emerald-500" />, onClick: () => handleReturnToSchool(student) }] : []),
      ...(!out ? [{ label: t('students.list.row.suspend'), icon: <Ban className="w-3.5 h-3.5 text-amber-500" />, onClick: () => setStatusTarget({ student, action: 'suspend' }) }] : []),
      ...(out !== 'expelled' ? [{ label: t('students.list.row.expel'), icon: <UserX className="w-3.5 h-3.5 text-rose-500" />, onClick: () => setStatusTarget({ student, action: 'expel' }), danger: true }] : []),
    ];
  };

  // Bulk status change — uses the existing /api/students/bulk/status endpoint.
  const handleBulkStatus = async (status: string) => {
    if (selectedIds.size === 0) { showToast('error', t('students.list.toast.selectLearnersFirst')); return; }
    setShowBulkStatusMenu(false);
    let reason: string | null = null;
    if (status === 'left' || status === 'suspended') {
      reason = window.prompt(`Reason for marking ${selectedIds.size} learner(s) as "${status}"?`) || null;
      if (status === 'left' && !reason) { showToast('error', t('students.list.toast.reasonRequired')); return; }
    }
    setBulkStatusBusy(true);
    const ids = Array.from(selectedIds);
    try {
      const data = await apiFetch<any>('/api/students/bulk/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ student_ids: ids, status, reason }),
        successMessage: `${ids.length} learner(s) set to ${status}`,
      });
      if (data?.success !== false) {
        setEnrolledStudents(prev => prev.map(s => selectedIds.has(s.id) ? { ...s, status } as typeof s : s));
        setAdmittedStudents(prev => prev.map(s => selectedIds.has(s.id) ? { ...s, status } as typeof s : s));
        setSelectedIds(new Set());
      }
    } catch {
      showToast('error', t('students.list.toast.bulkStatusFailed'));
    } finally {
      setBulkStatusBusy(false);
    }
  };

  // Bulk day/boarding reclassification — separate audited endpoint from
  // handleBulkStatus above (students.residency_status, not students.status).
  const handleBulkResidency = async (residency_status: 'day' | 'boarding') => {
    if (selectedIds.size === 0) { showToast('error', t('students.list.toast.selectLearnersFirst')); return; }
    setShowBulkResidencyMenu(false);
    setBulkResidencyBusy(true);
    const ids = Array.from(selectedIds);
    try {
      const data = await apiFetch<any>('/api/students/bulk/residency', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ student_ids: ids, residency_status }),
        successMessage: `${ids.length} learner(s) reclassified as ${residency_status}`,
      });
      if (data?.success !== false) {
        setEnrolledStudents(prev => prev.map(s => selectedIds.has(s.id) ? { ...s, residency_status } : s));
        setAdmittedStudents(prev => prev.map(s => selectedIds.has(s.id) ? { ...s, residency_status } : s));
        setSelectedIds(new Set());
      }
    } catch {
      showToast('error', t('students.list.toast.bulkResidencyFailed'));
    } finally {
      setBulkResidencyBusy(false);
    }
  };

  // Bulk SMS to the guardians of the selected learners.
  const handleBulkMessage = async () => {
    const msg = bulkMessage.trim();
    if (!msg) { showToast('error', t('students.list.toast.typeMessageFirst')); return; }
    if (selectedIds.size === 0) { showToast('error', t('students.list.toast.selectLearnersFirst')); return; }
    setBulkMsgBusy(true);
    try {
      const data = await apiFetch<any>('/api/admin/comm/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: msg,
          audience: { type: 'learner_parents', studentIds: Array.from(selectedIds) },
        }),
      });
      const sent = data?.sentCount ?? data?.recipientCount ?? 0;
      showToast('success', `Message queued to ${sent} guardian(s)`);
      setShowBulkMessage(false);
      setBulkMessage('');
      setSelectedIds(new Set());
    } catch {
      showToast('error', t('students.list.toast.sendMessagesFailed'));
    } finally {
      setBulkMsgBusy(false);
    }
  };

  // Bulk class reassignment with optimistic UI update
  const handleReassignClass = async (newClassId: number, reason: string) => {
    if (selectedIds.size === 0) {
      showToast('error', t('students.list.toast.selectStudentsFirst'));
      return;
    }
    setIsReassigning(true);
    try {
      const data = await apiFetch<any>('/api/students/reassign-class', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          student_ids: Array.from(selectedIds),
          new_class_id: newClassId,
          reason: reason || null,
        }),
        successMessage: `${selectedIds.size} student(s) reassigned successfully`,
      });

      const newClass = classes.find(c => c.id === newClassId);
      setEnrolledStudents(prev =>
        prev.map(s =>
          selectedIds.has(s.id)
            ? { ...s, class_id: newClassId, class_name: newClass?.name || '' }
            : s
        )
      );
      setSelectedIds(new Set());
      setShowReassignModal(false);
    } catch (error: any) {
      // apiFetch already toasts, but check for partial success in error data
    } finally {
      setIsReassigning(false);
    }
  };

  const currentData = activeTab === 'enrolled' ? enrolledStudents : admittedStudents;

  const filteredData = useMemo(() => {
    const base = safeMultiFieldFilter(
      currentData,
      search,
      ['first_name', 'last_name', 'admission_no']
    );
    if (filterGender === 'all') return base;
    return base.filter((s: Student) => String(s.gender || '').toLowerCase() === filterGender.toLowerCase());
  }, [currentData, search, filterGender]);

  // Client-side pagination
  const totalPages = Math.max(1, Math.ceil(filteredData.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageData = filteredData.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const showFrom = filteredData.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const showTo   = Math.min(safePage * PAGE_SIZE, filteredData.length);

  // Reset page when tab/search/filter changes
  const resetPage = () => setPage(1);

  // Select all on current page
  const allPageSelected = pageData.length > 0 && pageData.every(s => selectedIds.has(s.id));
  const handleSelectPage = () => {
    if (allPageSelected) {
      setSelectedIds(prev => { const n = new Set(prev); pageData.forEach(s => n.delete(s.id)); return n; });
    } else {
      setSelectedIds(prev => { const n = new Set(prev); pageData.forEach(s => n.add(s.id)); return n; });
    }
  };

  // ── Avatar helper ────────────────────────────────────────────────────────
  // Photo removal lives ON the avatar: a small X overlays the photo on hover,
  // keeping the row action column compact.
  const AvatarCell = ({ student }: { student: Student }) => {
    const initials = `${student.first_name?.[0] ?? ''}${student.last_name?.[0] ?? ''}`.toUpperCase();
    const colors = ['bg-indigo-500', 'bg-violet-500', 'bg-emerald-500', 'bg-amber-500', 'bg-rose-500', 'bg-cyan-500'];
    const color = colors[(student.id ?? 0) % colors.length];
    if (student.photo_url) {
      return (
        <div className="relative group/avatar w-7 h-7 flex-shrink-0">
          <MediaImg src={student.photo_url} alt={initials} className="w-7 h-7 rounded-full object-cover ring-1 ring-white dark:ring-slate-700" />
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); handleRemovePhoto(student.id); }}
            title={t('fields.removePhoto')}
            className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-rose-500 hover:bg-rose-600 text-white items-center justify-center shadow ring-2 ring-white dark:ring-slate-900 opacity-0 group-hover/avatar:opacity-100 hover:opacity-100 transition-opacity hidden group-hover/avatar:flex"
            aria-label={t('fields.removePhoto')}
          >
            <X className="w-2 h-2" strokeWidth={3} />
          </button>
        </div>
      );
    }
    return <div className={`w-7 h-7 rounded-full ${color} flex items-center justify-center text-white text-[10px] font-bold flex-shrink-0`}>{initials || '?'}</div>;
  };

  // ── Inline editable name cell (ClassResultsManager pattern) ────────────
  const NameCell = ({ student }: { student: Student }) => {
    const isEditingFirst = editingCell?.studentId === student.id && editingCell.field === 'first_name';
    const isEditingLast  = editingCell?.studentId === student.id && editingCell.field === 'last_name';
    const isUpdating = isPendingName && (isEditingFirst || isEditingLast);

    const saveCell = (field: 'first_name' | 'last_name') => {
      if (editingCell?.studentId === student.id && editingCell.field === field) {
        updateStudentField(student, field, editValue);
        setEditingCell(null);
        setEditValue('');
      }
    };

    const openCell = (field: 'first_name' | 'last_name') => {
      if (isUpdating) return;
      setEditingCell({ studentId: student.id, field });
      setEditValue(field === 'first_name' ? student.first_name : student.last_name);
    };

    const cancelCell = () => {
      setEditingCell(null);
      setEditValue('');
    };

    const renderField = (field: 'first_name' | 'last_name', isEditing: boolean, widthClass: string) => {
      if (isEditing) {
        return (
          <input
            autoFocus
            value={editValue}
            onChange={e => setEditValue(e.target.value)}
            onBlur={() => saveCell(field)}
            onKeyDown={e => {
              if (e.key === 'Enter') saveCell(field);
              if (e.key === 'Escape') cancelCell();
            }}
            className={`bg-transparent border-0 border-b border-indigo-500 text-sm font-semibold text-slate-800 dark:text-white ${widthClass} focus:outline-none focus:ring-0 truncate px-0 py-0.5`}
            spellCheck={false}
            disabled={isUpdating}
          />
        );
      }
      return (
        <span
          className={`text-sm font-semibold text-slate-800 dark:text-white ${widthClass} truncate border-b border-transparent hover:border-slate-300 cursor-text py-0.5 transition-colors`}
          onClick={() => openCell(field)}
          title={t('students.list.row.clickToEdit')}
        >
          {student[field]}
        </span>
      );
    };

    // Arabic mode: show the Arabic name as the primary label (read-only — the
    // English inline-edit cells stay the canonical editor and appear as a small
    // subtitle). A badge flags learners with no Arabic name yet so they're easy
    // to find and fix. English mode keeps the original editable cells verbatim.
    const enr = student as EnrolledStudent;
    const className = enr.class_name_display || enr.class_name;
    if (lang === 'ar') {
      const arabicName = student.display_name
        || [student.first_name, student.last_name].filter(Boolean).join(' ');
      return (
        <div className="flex items-center gap-2 min-w-0">
          <AvatarCell student={student} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-semibold text-slate-800 dark:text-white truncate">{arabicName}</span>
              {student.arabic_name_missing && (
                <span
                  title={t('students.arabicNameMissing', 'Arabic name missing')}
                  className="inline-flex items-center text-[9px] px-1 py-0.5 rounded bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300 flex-shrink-0"
                >
                  {t('students.arabicNameMissingShort', 'AR?')}
                </span>
              )}
              {isUpdating && <Loader className="w-3 h-3 text-indigo-400 animate-spin flex-shrink-0" />}
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {[student.first_name, student.last_name].filter(Boolean).join(' ')}
              {className ? ` · ${className}` : ''}
            </p>
          </div>
        </div>
      );
    }

    return (
      <div className="flex items-center gap-2 min-w-0">
        <AvatarCell student={student} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            {renderField('first_name', isEditingFirst, 'w-[90px]')}
            {renderField('last_name', isEditingLast, 'flex-1 min-w-0')}
            {isUpdating && <Loader className="w-3 h-3 text-indigo-400 animate-spin flex-shrink-0" />}
          </div>
          {className && (
            <p className="text-[11px] text-slate-400 truncate">{className}</p>
          )}
        </div>
      </div>
    );
  };

  const GenderCell = ({ student }: { student: Student }) => {
    const isEditing = editingCell?.studentId === student.id && editingCell.field === 'gender';
    const currentGender = String(student.gender || '').toLowerCase();

    if (isEditing) {
      return (
        <select
          autoFocus
          value={editValue}
          onChange={e => setEditValue(e.target.value)}
          onBlur={() => {
            updateStudentField(student, 'gender', editValue);
            setEditingCell(null);
            setEditValue('');
          }}
          className="h-7 px-2 rounded-md border border-indigo-400 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          <option value="male">{t('fields.male')}</option>
          <option value="female">{t('fields.female')}</option>
        </select>
      );
    }

    const label = currentGender === 'male' ? t('students.list.gender.male') : currentGender === 'female' ? t('students.list.gender.female') : '—';
    return (
      <button
        type="button"
        onClick={() => {
          setEditingCell({ studentId: student.id, field: 'gender' });
          setEditValue(currentGender === 'female' ? 'female' : 'male');
        }}
        className="text-xs text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 border-b border-transparent hover:border-slate-300 transition-colors capitalize"
        title={t('students.list.gender.clickToEdit')}
      >
        {label}
      </button>
    );
  };

  // Day scholar / boarding classification — stable per-student attribute
  // (students.residency_status), not inferred from biometric activity.
  // Feeds attendance_rules.boarding_scope once a school configures a
  // day-only or boarding-only attendance rule.
  const ResidencyCell = ({ student }: { student: Student }) => {
    const current = student.residency_status === 'boarding' ? 'boarding' : 'day';
    return (
      <select
        value={current}
        onChange={e => updateStudentResidency(student, e.target.value as 'day' | 'boarding')}
        className="h-7 px-1.5 rounded-md border border-transparent hover:border-slate-300 dark:hover:border-slate-600 bg-transparent text-xs text-slate-600 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-400 capitalize cursor-pointer"
        title={t('students.list.residency.hint')}
      >
        <option value="day">{t('students.list.residency.day')}</option>
        <option value="boarding">{t('students.list.residency.boarding')}</option>
      </select>
    );
  };

  // ── Skeleton row ─────────────────────────────────────────────────────────
  const SkeletonRow = () => (
    <tr className="animate-pulse border-b border-slate-100 dark:border-slate-800">
      <td className="px-3 py-2.5 w-8"><div className="w-4 h-4 rounded bg-slate-200 dark:bg-slate-700" /></td>
      <td className="px-3 py-2.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-full bg-slate-200 dark:bg-slate-700 flex-shrink-0" />
          <div className="space-y-1 flex-1"><div className="h-3 w-28 rounded bg-slate-200 dark:bg-slate-700" /><div className="h-2.5 w-16 rounded bg-slate-100 dark:bg-slate-800" /></div>
        </div>
      </td>
      <td className="px-3 py-2.5"><div className="h-3 w-20 rounded bg-slate-100 dark:bg-slate-800" /></td>
      <td className="px-3 py-2.5"><div className="h-3 w-16 rounded bg-slate-100 dark:bg-slate-800" /></td>
      <td className="px-3 py-2.5"><div className="h-5 w-14 rounded-full bg-slate-100 dark:bg-slate-800" /></td>
      <td className="px-3 py-2.5"><div className="h-5 w-12 rounded-full bg-slate-100 dark:bg-slate-800" /></td>
      <td className="px-3 py-2.5 w-8" />
    </tr>
  );

  const enrolledCount = enrolledStudents.length;
  const admittedCount = admittedStudents.length;

  return (
    <div className="flex flex-col h-screen bg-slate-50 dark:bg-slate-950 overflow-hidden">

      {/* Fast live-scan popup: renders from the already-loaded roster (no
          per-scan server lookup). Active only when mount_scope='students'. */}
      <StudentsListLivePopup
        students={[
          ...enrolledStudents.map((s) => ({
            id: s.id, first_name: s.first_name, last_name: s.last_name,
            admission_no: s.admission_no, photo_url: s.photo_url,
            class_name: s.class_name, stream_name: s.stream_name,
            program_name: s.program_name, gender: s.gender,
            balance: studentBalances.get(s.id)?.balance ?? s.balance,
          })),
          ...admittedStudents.map((s) => ({
            id: s.id, first_name: s.first_name, last_name: s.last_name,
            admission_no: s.admission_no, photo_url: s.photo_url, gender: s.gender,
          })),
        ]}
      />

      {/* ── HEADER BAND (Row 1) ─────────────────────────────────────────── */}
      {/* Page identity + primary navigation (tabs) + primary CTA. */}
      <div className="flex-shrink-0 sticky top-0 z-50 h-14 flex items-center gap-3 px-4 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-baseline gap-2 min-w-0">
          <h1 className="text-base font-bold text-slate-800 dark:text-white truncate">{t('people.students')}</h1>
          <span className="text-[11px] text-slate-400 tabular-nums">
            {formatNumber(activeTab === 'enrolled' ? enrolledCount : admittedCount)}
          </span>
        </div>

        {/* Tab toggle moved up here from the sticky toolbar */}
        <div className="ml-2 flex items-center gap-0.5 h-8 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
          <button
            onClick={() => { setActiveTab('enrolled'); setSelectedIds(new Set()); resetPage(); }}
            className={`flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-semibold transition-all ${
              activeTab === 'enrolled'
                ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-400 shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
            }`}
          >
            <GraduationCap className="w-3.5 h-3.5" />
            {t('students.list.tabs.enrolled')}
            <span className={`tabular-nums text-[10px] px-1.5 py-0.5 rounded-full font-bold ${activeTab === 'enrolled' ? 'bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300' : 'bg-slate-200 dark:bg-slate-700 text-slate-500'}`}>
              {formatNumber(enrolledCount)}
            </span>
          </button>
          <button
            onClick={() => { setActiveTab('admitted'); setSelectedIds(new Set()); resetPage(); }}
            className={`flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-semibold transition-all ${
              activeTab === 'admitted'
                ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-400 shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            {t('students.list.tabs.admitted')}
            <span className={`tabular-nums text-[10px] px-1.5 py-0.5 rounded-full font-bold ${activeTab === 'admitted' ? 'bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300' : 'bg-slate-200 dark:bg-slate-700 text-slate-500'}`}>
              {formatNumber(admittedCount)}
            </span>
          </button>
        </div>

        <div className="flex-1" />

        {/* Primary CTA */}
        <Link href="/students/admit"
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm transition-colors">
          <Plus className="w-3.5 h-3.5" /> {t('studentsList.addStudent', 'Add student')}
        </Link>
      </div>

      {/* ── TOOLBAR (Row 2: search + filters + secondary actions) ────────── */}
      <div className="flex-shrink-0 sticky top-14 z-40 h-12 flex items-center gap-2 px-3 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 shadow-sm">

        {/* Search */}
        <div className="relative flex items-center group">
          <Search className="absolute left-2.5 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
          <input
            type="text"
            placeholder={t('studentsList.searchPlaceholder', 'Search by name or reg no…')}
            value={search}
            onChange={e => { setSearch(e.target.value); resetPage(); }}
            className="h-8 pl-8 pr-14 w-48 sm:w-56 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all focus:w-72"
          />
          <kbd className="absolute right-2 text-[10px] font-mono text-slate-400 border border-slate-200 dark:border-slate-700 rounded px-1 py-0.5 bg-slate-50 dark:bg-slate-800 pointer-events-none select-none">⌘K</kbd>
        </div>

        {/* Inline filters (enrolled only) */}
        {activeTab === 'enrolled' && (
          <>
            <div className="relative hidden sm:flex items-center">
              <select
                value={filterClassId}
                onChange={e => { setFilterClassId(Number(e.target.value)); resetPage(); }}
                className="h-8 pl-2.5 pr-6 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 appearance-none cursor-pointer"
              >
                <option value={0}>{`${t('common.all')} — ${t('orgUnits.classes')}`}</option>
                {(() => {
                  const grouped = (Array.isArray(classes) ? classes : []).reduce((acc: Record<string, SelectOption[]>, c) => {
                    const key = c.program_name || t('students.list.generalProgram');
                    (acc[key] = acc[key] || []).push(c);
                    return acc;
                  }, {});
                  const entries = Object.entries(grouped);
                  if (entries.length <= 1 && entries[0]?.[0] === 'General') {
                    return (Array.isArray(classes) ? classes : []).map(c => <option key={c.id} value={c.id}>{c.name}</option>);
                  }
                  return entries.map(([prog, list]) => (
                    <optgroup key={prog} label={prog}>{list.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
                  ));
                })()}
              </select>
              <ChevronDown className="absolute right-1.5 w-3 h-3 text-slate-400 pointer-events-none" />
            </div>

            <div className="relative hidden sm:flex items-center">
              <select
                value={filterYearId}
                onChange={e => { setFilterYearId(Number(e.target.value)); resetPage(); }}
                className="h-8 pl-2.5 pr-6 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 appearance-none cursor-pointer"
              >
                <option value={0}>{t('academicTime.currentTerm')}</option>
                {academicYears.map(y => <option key={y.id} value={y.id}>{digits(y.name)}</option>)}
              </select>
              <ChevronDown className="absolute right-1.5 w-3 h-3 text-slate-400 pointer-events-none" />
            </div>

            {(filterClassId !== 0 || filterYearId !== 0 || filterGender !== 'all') && (
              <button onClick={() => { setFilterClassId(0); setFilterYearId(0); setFilterGender('all'); resetPage(); }}
                className="flex items-center gap-0.5 h-8 px-2 rounded-lg text-[10px] text-slate-500 hover:text-red-500 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 transition-colors">
                <X className="w-3 h-3" />
              </button>
            )}
          </>
        )}

        {/* Gender filter (all tabs) */}
        <div className="relative hidden sm:flex items-center">
          <select
            value={filterGender}
            onChange={e => { setFilterGender(e.target.value); resetPage(); }}
            className="h-8 pl-2.5 pr-6 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 appearance-none cursor-pointer"
          >
            <option value="all">{`${t('common.all')} — ${t('fields.gender')}`}</option>
            <option value="male">{t('fields.male')}</option>
            <option value="female">{t('fields.female')}</option>
          </select>
          <ChevronDown className="absolute right-1.5 w-3 h-3 text-slate-400 pointer-events-none" />
        </div>
        {activeTab !== 'enrolled' && filterGender !== 'all' && (
          <button
            onClick={() => { setFilterGender('all'); resetPage(); }}
            className="hidden sm:flex items-center gap-0.5 h-8 px-2 rounded-lg text-[10px] text-slate-500 hover:text-red-500 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 transition-colors"
          >
            <X className="w-3 h-3" />
          </button>
        )}

        {/* Spacer */}
        <div className="flex-1" />

        <div className="flex-1" />

        {/* Right: action buttons */}
        <div className="flex items-center gap-1">

          {/* ── Last Enrolled Confirmation ──────────────────────────────── */}
          {lastEnrolled && (
            <div className="hidden sm:flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 text-xs font-medium max-w-[220px] truncate">
              <Check className="w-3.5 h-3.5 flex-shrink-0 text-emerald-500" />
              <span className="truncate" title={`${lastEnrolled.name}${lastEnrolled.uid ? ` · UID ${lastEnrolled.uid}` : ''} · ${lastEnrolled.device} · ${lastEnrolled.ts.toLocaleTimeString()}`}>
                {lastEnrolled.name}
                {lastEnrolled.uid ? <span className="opacity-60 ml-1">UID {lastEnrolled.uid}</span> : null}
                <span className="opacity-50 ml-1">{lastEnrolled.ts.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              </span>
              <button onClick={() => setLastEnrolled(null)} className="flex-shrink-0 ml-0.5 opacity-50 hover:opacity-100">
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* ── Capture Mode Toggle ─────────────────────────────────────────── */}
          <div className="relative" ref={modeSettingsRef}>
            <button
              onClick={() => setShowModeSettings(v => !v)}
              title={captureMode === 'local' ? t('students.list.capture.modeLocalTitle', { ip: localDeviceIp }) : captureMode === 'relay' ? t('students.list.capture.modeRelayTitle', { device: relayDeviceSn || t('students.list.capture.noDevice') }) : t('students.list.capture.modeCloudTitle')}
              className={`hidden sm:flex items-center justify-center w-8 h-8 rounded-lg border text-xs font-semibold transition-colors ${
                captureMode === 'local'
                  ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400'
                  : captureMode === 'relay'
                  ? 'border-purple-300 dark:border-purple-700 bg-purple-50 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              {captureMode === 'local' ? <Wifi className="w-3.5 h-3.5" /> : captureMode === 'relay' ? <Radio className="w-3.5 h-3.5" /> : <Globe className="w-3.5 h-3.5" />}
            </button>

            {showModeSettings && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowModeSettings(false)} />
                <div className="absolute right-0 top-9 z-50 w-72 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-3 text-xs">
                  <p className="font-semibold text-slate-700 dark:text-slate-200 mb-2">{t('students.list.capture.title')}</p>

                  <button
                    onClick={() => setCaptureMode('adms')}
                    className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg mb-1 transition-colors ${captureMode === 'adms' ? 'bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 font-semibold' : 'hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'}`}
                  >
                    <Globe className="w-3.5 h-3.5 flex-shrink-0" />
                    <div className="text-left">
                      <div>{t('students.list.capture.cloud')}</div>
                      <div className="text-[10px] opacity-60 font-normal">{t('students.list.capture.cloudHint')}</div>
                    </div>
                  </button>

                  <button
                    onClick={() => setCaptureMode('relay')}
                    className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg mb-1 transition-colors ${captureMode === 'relay' ? 'bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 font-semibold' : 'hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'}`}
                  >
                    <Radio className="w-3.5 h-3.5 flex-shrink-0" />
                    <div className="text-left">
                      <div>{t('students.list.capture.relay')}</div>
                      <div className="text-[10px] opacity-60 font-normal">{t('students.list.capture.relayHint')}</div>
                    </div>
                  </button>

                  <button
                    onClick={() => setCaptureMode('local')}
                    className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg mb-2 transition-colors ${captureMode === 'local' ? 'bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 font-semibold' : 'hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'}`}
                  >
                    <Wifi className="w-3.5 h-3.5 flex-shrink-0" />
                    <div className="text-left">
                      <div>{t('students.list.capture.local')}</div>
                      <div className="text-[10px] opacity-60 font-normal">{t('students.list.capture.localHint')}</div>
                    </div>
                  </button>

                  {captureMode === 'relay' && (
                    <div className="border-t border-slate-100 dark:border-slate-700 pt-2">
                      <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-1 uppercase tracking-wide">
                        {t('students.list.capture.deviceSerial')}
                      </label>
                      <input
                        type="text"
                        value={relayDeviceSn}
                        onChange={e => setRelayDeviceSn(e.target.value.trim())}
                        placeholder={t('students.list.capture.serialPlaceholder')}
                        className="w-full h-7 px-2 rounded-md border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-purple-400"
                      />
                      <p className="mt-1 text-[10px] text-slate-400 dark:text-slate-500">
                        {t('students.list.capture.relayMustRun')}
                      </p>
                    </div>
                  )}
                  {captureMode === 'local' && (
                    <div className="border-t border-slate-100 dark:border-slate-700 pt-2">
                      <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-1 uppercase tracking-wide">
                        {t('students.list.capture.deviceIp')}
                      </label>
                      <input
                        type="text"
                        value={localDeviceIp}
                        onChange={e => setLocalDeviceIp(e.target.value.trim())}
                        placeholder="192.168.1.197"
                        className="w-full h-7 px-2 rounded-md border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-indigo-400"
                      />
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Export dropdown */}
          <div className="relative">
            <button
              onClick={() => setShowExportMenu(v => !v)}
              title={t('actions.export')}
              className="group flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 transition-colors"
            >
              <FileDown className="w-4 h-4" />
            </button>
            {showExportMenu && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowExportMenu(false)} />
                <div className="absolute right-0 top-9 z-50 w-40 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl py-1 text-xs">
                  <button onClick={() => handleExportCSV(filteredData)} disabled={exporting} className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-50 flex items-center gap-2">
                    <FileDown className="w-3.5 h-3.5 text-slate-400" /> CSV
                  </button>
                  <button onClick={() => handleExportExcel(filteredData)} disabled={exporting} className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-50 flex items-center gap-2 border-t border-slate-100 dark:border-slate-700">
                    <FileDown className="w-3.5 h-3.5 text-slate-400" /> Excel
                  </button>
                </div>
              </>
            )}
          </div>

          <Link href="/promotions" title={t('academic.promotion')}
            className="hidden sm:flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-500 hover:text-amber-600 dark:text-slate-400 dark:hover:text-amber-400 transition-colors">
            <Zap className="w-4 h-4" />
          </Link>

          <Link href="/students/trash" title={t('students.list.toolbar.trash')}
            className="hidden sm:flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 transition-colors">
            <Trash2 className="w-4 h-4" />
          </Link>

          {/* Show Fees toggle — enrolled only */}
          {activeTab === 'enrolled' && (
            <button
              onClick={handleToggleFees}
              disabled={feesLoading}
              title={showFees ? t('students.list.toolbar.hideFees') : t('students.list.toolbar.showFees')}
              className={`hidden sm:flex items-center justify-center w-8 h-8 rounded-lg border text-xs font-semibold transition-colors ${
                showFees
                  ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              {feesLoading
                ? <Loader className="w-3.5 h-3.5 animate-spin" />
                : <DollarSign className="w-3.5 h-3.5" />}
            </button>
          )}

          {/* Points at the redesigned importer (/students/import-v2) so this
              is the default experience from here on. The legacy
              ImportModal below is left fully intact for future use — still
              reachable directly at /students/import, just no longer this
              button's destination. */}
          <Link href="/students/import-v2" title={t('actions.import')}
            className="hidden sm:flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 text-slate-600 hover:text-emerald-700 dark:text-slate-400 dark:hover:text-emerald-400 transition-colors">
            <Upload className="w-3.5 h-3.5" />
          </Link>

          <button
            title={t('students.list.toolbar.folderPhotos')}
            onClick={() => setShowFolderUploadModal(true)}
            className="hidden sm:flex items-center justify-center w-8 h-8 rounded-lg border border-violet-200 dark:border-violet-800 bg-white dark:bg-slate-800 hover:bg-violet-50 dark:hover:bg-violet-900/20 text-violet-500 hover:text-violet-700 dark:text-violet-400 dark:hover:text-violet-300 transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>

          <button title={t('students.list.toolbar.syncFromDevice')} onClick={() => setShowSyncModal(true)}
            className="hidden sm:flex items-center justify-center w-8 h-8 rounded-lg border border-blue-200 dark:border-blue-700 bg-white dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-900/20 text-blue-500 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 transition-colors">
            <Wifi className="w-3.5 h-3.5" />
          </button>

          <button title={t('students.list.toolbar.removeAll')} onClick={handleDeleteAllLearners}
            className="hidden sm:flex items-center justify-center w-8 h-8 rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-slate-800 hover:bg-red-50 dark:hover:bg-red-900/20 text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 transition-colors">
            <Trash2 className="w-3.5 h-3.5" />
          </button>

        </div>
      </div>

      {/* ── TABLE AREA ──────────────────────────────────────────────────── */}
      <div className="flex-1 overflow-hidden flex flex-col min-h-0">
        <div className="flex-1 overflow-auto">
          <table className="w-full min-w-[640px] border-separate border-spacing-0">
            {/* Sticky thead */}
            <thead className="sticky top-0 z-30">
              <tr className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                <th className="w-9 px-3 py-2.5 text-left">
                  <button onClick={handleSelectPage} className="flex items-center justify-center w-4 h-4 text-slate-400 hover:text-indigo-600 transition-colors">
                    {allPageSelected ? <CheckSquare className="w-4 h-4 text-indigo-600" /> : <Square className="w-4 h-4" />}
                  </button>
                </th>
                <th className="w-[52px] px-1 py-2.5 text-center" title={t('students.list.enroll.biometricColumn')}>
                  <div className="flex items-center justify-center gap-1">
                    <Fingerprint className="w-3.5 h-3.5 text-slate-400" />
                    <ScanFace className="w-3.5 h-3.5 text-slate-400" />
                  </div>
                </th>
                <th className="px-3 py-2.5 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">{t('studentsList.colStudent', 'Student')}</th>
                <th className="px-3 py-2.5 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">{t('studentsList.colRegNo', 'Reg No')}</th>
                {activeTab === 'enrolled' && (
                  <>
                    <th className="px-3 py-2.5 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide hidden sm:table-cell">{t('studentsList.colClass', 'Class')}</th>
                    <th className="px-3 py-2.5 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide hidden md:table-cell">{t('studentsList.colStream', 'Stream')}</th>
                    <th className="px-3 py-2.5 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide hidden md:table-cell">{t('studentsList.colType', 'Type')}</th>
                  </>
                )}
                {activeTab === 'admitted' && (
                  <th className="px-3 py-2.5 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide hidden sm:table-cell">{t('studentsList.colAdmitted', 'Admitted')}</th>
                )}
                <th className="px-3 py-2.5 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">{t('studentsList.colStatus', 'Status')}</th>
                <th className="px-3 py-2.5 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide hidden lg:table-cell whitespace-nowrap">{t('studentsList.colGender', 'Gender')}</th>
                <th className="px-3 py-2.5 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide hidden lg:table-cell whitespace-nowrap">{t('studentsList.colResidency', 'Residency')}</th>
                {activeTab === 'enrolled' && showFees && (
                  <th className="px-3 py-2.5 text-right text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide hidden sm:table-cell whitespace-nowrap">{t('studentsList.colBalance', 'Balance')}</th>
                )}
                <th className="w-9 px-3 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {loading ? (
                Array.from({ length: 12 }).map((_, i) => <SkeletonRow key={i} />)
              ) : pageData.length === 0 ? (
                <tr>
                  <td colSpan={activeTab === 'enrolled' ? 11 : 8} className="px-4 py-20 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
                        <Users className="w-6 h-6 text-slate-400" />
                      </div>
                      <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                        {search ? t('students.list.empty.noResultsFor', { query: search }) : activeTab === 'enrolled' ? t('students.list.empty.noEnrolled') : t('students.list.empty.noAdmitted')}
                      </p>
                      {search && (
                        <button onClick={() => { setSearch(''); resetPage(); }} className="text-xs text-indigo-600 hover:underline">{t('students.list.empty.clearSearch')}</button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                pageData.map((student, rowIdx) => {
                  const enrolled = student as EnrolledStudent;
                  const selected = selectedIds.has(student.id);
                  const isEven = rowIdx % 2 === 0;

                  return (
                    <tr
                      key={`${activeTab}-${student.id}`}
                      className={`group transition-colors ${selected ? 'bg-indigo-50 dark:bg-indigo-950/40' : isEven ? 'bg-white dark:bg-slate-900' : 'bg-slate-50/50 dark:bg-slate-900/50'} hover:bg-indigo-50/60 dark:hover:bg-indigo-950/30`}
                    >
                      {/* Checkbox */}
                      <td className="px-3 py-2.5 w-9">
                        <button onClick={() => handleSelectStudent(student.id)} className="flex items-center justify-center w-4 h-4 text-slate-400 hover:text-indigo-600 transition-colors">
                          {selected ? <CheckSquare className="w-4 h-4 text-indigo-600" /> : <Square className="w-4 h-4" />}
                        </button>
                      </td>

                      {/* Fingerprint + Face Quick-Capture with Waiting Room */}
                      <td className="px-1 py-2.5 w-[52px] text-center">
                        <div className="flex items-center justify-center gap-1">
                        {(() => {
                          const progress = enrollProgress.get(student.id);
                          if (progress) {
                            // Waiting Room states
                            if (progress.step === 'waking') {
                              return (
                                <div className="flex items-center justify-center" title={progress.message}>
                                  <Loader className="w-4 h-4 text-amber-500 animate-spin mx-auto" />
                                </div>
                              );
                            }
                            if (progress.step === 'sent' || progress.step === 'waiting') {
                              return (
                                <div className="flex items-center justify-center" title={progress.message}>
                                  <Fingerprint className="w-4 h-4 text-blue-500 animate-pulse mx-auto" />
                                </div>
                              );
                            }
                            if (progress.step === 'success') {
                              return (
                                <div className="flex items-center justify-center" title={progress.message}>
                                  <Check className="w-4 h-4 text-emerald-500 mx-auto" />
                                </div>
                              );
                            }
                            if (progress.step === 'failed') {
                              return (
                                <div className="flex items-center justify-center" title={progress.message}>
                                  <AlertCircle className="w-4 h-4 text-red-500 mx-auto" />
                                </div>
                              );
                            }
                          }
                          // Default: idle fingerprint button, colored by how many fingers DRAIS can
                          // actually prove (fingerprintLevel — none/pending/problem/unknown/one/two/many),
                          // not a fake boolean. Clicking again adds the NEXT finger, it never overwrites.
                          const fpStatus = fingerprintStatuses[student.id];
                          const fpLabel = fpStatus?.label
                            ?? (fingerprintEnrolledIds.has(student.id) ? 'Active' : 'Not enrolled');
                          const fingerCount = fpStatus?.finger_count ?? (fingerprintEnrolledIds.has(student.id) ? 1 : 0);
                          const lvl = fingerprintLevel({ label: fpLabel, fingerCount, hasFace: fpStatus?.face_captured });
                          const fingerNote = fpStatus?.finger_indices?.length
                            ? ` · ${describeFingersT(fpStatus.finger_indices, t, t("common.listSeparator"))}`
                            : fingerCount > 0 ? ` · ${t('students.list.enroll.fingerCount', { count: fingerCount })}` : '';
                          const fpTitle = fpStatus
                            ? `${t(`biometric.level.${lvl.level}`)}${fingerNote}${fpStatus.pin ? ` · ${t('biometric.pin', { pin: fpStatus.pin })}` : ''}${fpStatus.device_name || fpStatus.device_sn ? ` · ${fpStatus.device_name || fpStatus.device_sn}` : ''} — ${t('students.list.enroll.clickAnother')}`
                            : t('students.list.enroll.enrollFingerprint');
                          return (
                            <button
                              onClick={() => handleQuickCapture(student.id)}
                              title={fpTitle}
                              className="flex items-center justify-center w-6 h-6 rounded-md transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
                              style={{ color: lvl.color }}
                            >
                              <Fingerprint className="w-4 h-4" />
                            </button>
                          );
                        })()}
                        {(() => {
                          const fpStatus = fingerprintStatuses[student.id];
                          const busy = faceBusyIds.has(student.id);
                          if (busy) {
                            return (
                              <div className="flex items-center justify-center w-6 h-6" title={t('students.list.enroll.requestingFace')}>
                                <Loader className="w-3.5 h-3.5 text-amber-500 animate-spin" />
                              </div>
                            );
                          }
                          const faceCaptured = !!fpStatus?.face_captured;
                          const faceRequested = !!fpStatus?.face_requested;
                          const faceColor = faceCaptured ? '#22c55e' : faceRequested ? '#f59e0b' : '#9ca3af';
                          const faceTitle = faceCaptured
                            ? t('students.list.enroll.faceEnrolled')
                            : faceRequested
                              ? t('students.list.enroll.faceWaiting')
                              : t('students.list.enroll.enrollFace');
                          return (
                            <button
                              onClick={() => handleFaceCapture(student.id)}
                              title={faceTitle}
                              className="flex items-center justify-center w-6 h-6 rounded-md transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
                              style={{ color: faceColor }}
                            >
                              <ScanFace className="w-4 h-4" />
                            </button>
                          );
                        })()}
                        </div>
                      </td>

                      {/* Student name (inline editable) */}
                      <td className="px-3 py-2.5 max-w-[220px]">
                        <NameCell student={student} />
                      </td>

                      {/* Reg No */}
                      <td className="px-3 py-2.5 text-xs font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {safeString(student.admission_no) || <span className="text-slate-400">—</span>}
                      </td>

                      {/* Class · Program tags · Stream · Type (enrolled) */}
                      {activeTab === 'enrolled' && (
                        <>
                          <td className="px-3 py-2.5 text-xs text-slate-600 dark:text-slate-300 hidden sm:table-cell">
                            <div className="flex flex-wrap gap-1">
                              {(enrolled.allEnrollments ?? [enrolled]).map(e => (
                                <span
                                  key={e.enrollment_id}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 whitespace-nowrap"
                                  title={e.program_name ? t('students.list.row.programTitle', { name: e.program_name }) : undefined}
                                >
                                  {e.program_name && (
                                    <span className="text-indigo-400 dark:text-indigo-500 mr-0.5">{e.program_name}:</span>
                                  )}
                                  {e.class_name || '—'}
                                </span>
                              ))}
                              {!enrolled.allEnrollments && !enrolled.class_name && (
                                <span className="text-slate-400">—</span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap hidden md:table-cell">
                            {enrolled.stream_name || <span className="text-slate-400">—</span>}
                          </td>
                          <td className="px-3 py-2.5 hidden md:table-cell">
                            {enrolled.enrollment_type ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 capitalize">
                                {enrolled.enrollment_type}
                              </span>
                            ) : null}
                          </td>
                        </>
                      )}

                      {/* Admitted date (admitted tab) */}
                      {activeTab === 'admitted' && (
                        <td className="px-3 py-2.5 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap hidden sm:table-cell">
                          {student.admission_date ? new Date(student.admission_date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : <span className="text-slate-400">—</span>}
                        </td>
                      )}

                      {/* Status badge */}
                      <td className="px-3 py-2.5">
                        <StatusBadge status={outOfSchool(student) ?? (student as any).status ?? (activeTab === 'enrolled' ? (enrolled.enrollment_status ?? 'active') : 'admitted')} />
                      </td>

                      {/* Gender (inline editable for quick correction) */}
                      <td className="px-3 py-2.5 hidden lg:table-cell whitespace-nowrap">
                        <GenderCell student={student} />
                      </td>

                      {/* Residency: day scholar / boarding (inline editable) */}
                      <td className="px-3 py-2.5 hidden lg:table-cell whitespace-nowrap">
                        <ResidencyCell student={student} />
                      </td>

                      {/* Balance (enrolled only, gated by the Fees toggle) */}
                      {activeTab === 'enrolled' && showFees && (
                      <td className="px-3 py-2.5 hidden sm:table-cell text-right whitespace-nowrap">
                        {(
                          feesLoading ? (
                            <span className="inline-block w-12 h-3 rounded bg-slate-200 dark:bg-slate-700 animate-pulse" />
                          ) : (() => {
                            const bal = studentBalances.get(student.id);
                            const balance = bal?.balance ?? 0;
                            const charged = bal?.total_charged ?? 0;
                            const paid    = bal?.total_paid ?? 0;
                            const owing = balance > 0;
                            return (
                              <Link
                                href={`/students/${student.id}/fees`}
                                title={t('students.list.row.feeTitle', { charged: charged.toFixed(2), paid: paid.toFixed(2) })}
                                className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-semibold transition-opacity hover:opacity-80 ${
                                  owing
                                    ? 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400'
                                    : charged > 0
                                    ? 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-400'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {formatNumber(balance, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
                              </Link>
                            );
                          })()
                        )}
                      </td>
                      )}

                      {/* Row actions — three primary; the rest live under "More" */}
                      <td className="px-3 py-2.5 w-20">
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          {activeTab === 'enrolled' ? (
                            <>
                              <Link href={`/students/${student.id}`} title={t('nav.profile')} className="flex items-center justify-center w-6 h-6 rounded-md hover:bg-indigo-100 dark:hover:bg-indigo-900/30 text-slate-400 hover:text-indigo-600 transition-colors">
                                <Eye className="w-3.5 h-3.5" />
                              </Link>
                              <button
                                onClick={() => setQuickEdit({
                                  id: student.id, first_name: student.first_name, last_name: student.last_name,
                                  other_name: (student as any).other_name, gender: student.gender,
                                  phone: (student as any).phone, email: (student as any).email,
                                  status: (student as any).status, class_id: (student as any).class_id, class_name: (student as any).class_name,
                                })}
                                title={t('operations.quickEdit')}
                                className="flex items-center justify-center w-6 h-6 rounded-md hover:bg-violet-100 dark:hover:bg-violet-900/30 text-slate-400 hover:text-violet-600 transition-colors"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => setSnapshot({ id: student.id, name: `${student.first_name} ${student.last_name}` })}
                                title={t('operations.quickSnapshot')}
                                className="flex items-center justify-center w-6 h-6 rounded-md hover:bg-sky-100 dark:hover:bg-sky-900/30 text-slate-400 hover:text-sky-600 transition-colors"
                              >
                                <Activity className="w-3.5 h-3.5" />
                              </button>
                              <RowMore
                                items={[
                                  { label: t('students.list.row.feesLedger'),  icon: <DollarSign className="w-3.5 h-3.5 text-emerald-500" />, href: `/students/${student.id}/fees` },
                                  ...statusItems(student),
                                  { label: t('students.list.row.softDelete'),  icon: <Trash2     className="w-3.5 h-3.5 text-rose-500" />,    onClick: () => handleDeleteStudent(student.id), danger: true },
                                ]}
                              />
                            </>
                          ) : (
                            <>
                              <button onClick={() => openEnrollModal(student)} title={t('students.list.row.enrollStudent')} className="flex items-center justify-center w-6 h-6 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white transition-colors">
                                <UserPlus className="w-3.5 h-3.5" />
                              </button>
                              <RowMore
                                items={[
                                  ...statusItems(student),
                                  { label: t('students.list.row.softDelete'),         icon: <Trash2 className="w-3.5 h-3.5 text-rose-500" />, onClick: () => handleDeleteStudent(student.id), danger: true },
                                  { label: t('students.list.row.permanentDelete'),  icon: <X      className="w-3.5 h-3.5 text-rose-600" />, onClick: () => handlePermanentDelete(student.id, `${student.first_name} ${student.last_name}`), danger: true },
                                ]}
                              />
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* ── PAGINATION FOOTER ────────────────────────────────────────── */}
        {!loading && filteredData.length > 0 && (
          <div className="flex-shrink-0 flex items-center justify-between px-4 h-10 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm text-xs text-slate-500 dark:text-slate-400">
            <span className="tabular-nums">
              {t('students.list.showingRange', { from: showFrom, to: showTo, total: filteredData.length })}
            </span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                className="flex items-center justify-center w-7 h-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5 rtl-flip" />
              </button>
              {/* Page pills */}
              {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                const mid = Math.min(Math.max(safePage, 3), totalPages - 2);
                const p = totalPages <= 5 ? i + 1 : mid - 2 + i;
                if (p < 1 || p > totalPages) return null;
                return (
                  <button key={p} onClick={() => setPage(p)}
                    className={`flex items-center justify-center w-7 h-7 rounded-lg text-xs font-semibold border transition-colors ${p === safePage ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'}`}
                  >
                    {digits(p)}
                  </button>
                );
              })}
              <button
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                className="flex items-center justify-center w-7 h-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
              >
                <ChevronRight className="w-3.5 h-3.5 rtl-flip" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Enrollment Modal */}
      {showEnrollModal && enrollingStudent && (
        <EnrollmentModal
          student={enrollingStudent}
          onClose={() => setShowEnrollModal(false)}
          onEnroll={handleEnroll}
          loading={enrollLoading}
          form={enrollForm}
          setForm={(form) => { setEnrollForm(form); validateEnrollForm(form); }}
          error={enrollError}
          validation={enrollmentValidation}
          classes={classes}
          streams={streams}
          programs={programs}
          studyModes={studyModes}
          academicYears={academicYears}
          terms={terms}
          toggleProgram={toggleProgram}
        />
      )}

      {/* FLOATING BULK ACTION BAR */}
      <AnimatePresence>
        {selectedIds.size > 0 && (
          <motion.div
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 400, damping: 32 }}
            className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 pointer-events-none"
          >
            <div className="pointer-events-auto flex items-center gap-2 px-4 py-2.5 bg-slate-900 dark:bg-slate-800 text-white rounded-2xl shadow-2xl border border-slate-700 ring-1 ring-white/10 backdrop-blur-xl">
              <span className="text-xs font-semibold text-slate-300 whitespace-nowrap tabular-nums">
                {t('students.list.bulk.selectedCount', { count: selectedIds.size })}
              </span>
              <div className="w-px h-4 bg-slate-700" />
              <button
                onClick={() => setShowReassignModal(true)}
                disabled={isReassigning}
                className="flex items-center gap-1.5 h-7 px-3 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-xs font-semibold disabled:opacity-50 transition-colors"
              >
                {isReassigning ? <Loader className="w-3.5 h-3.5 animate-spin" /> : <Move className="w-3.5 h-3.5" />}
                Move class
              </button>
              <button
                onClick={() => setShowBulkEnrollModal(true)}
                disabled={isBulkEnrolling}
                className="flex items-center gap-1.5 h-7 px-3 bg-blue-600 hover:bg-blue-500 rounded-lg text-xs font-semibold disabled:opacity-50 transition-colors"
              >
                {isBulkEnrolling ? <Loader className="w-3.5 h-3.5 animate-spin" /> : <GraduationCap className="w-3.5 h-3.5" />}
                Enroll
              </button>
              {activeTab === 'enrolled' && (
                <button
                  onClick={() => {
                    // Detect which program the selected students are missing
                    const selectedEnrolled = filteredData.filter(s => selectedIds.has(s.id)) as any[];
                    const programNames = new Set<string>();
                    selectedEnrolled.forEach(s => {
                      const enrollments = s.allEnrollments ?? [s];
                      enrollments.forEach((e: any) => {
                        if (e.program_name) programNames.add(e.program_name.toLowerCase());
                      });
                    });
                    // If everyone only has theology → suggest secular; only secular → suggest theology
                    const hasTheology = programNames.has('theology');
                    const hasSecular  = programNames.has('secular');
                    let guessedId = 0;
                    if (hasTheology && !hasSecular) {
                      guessedId = programs.find(p => p.name.toLowerCase() === 'secular')?.id ?? 0;
                    } else if (hasSecular && !hasTheology) {
                      guessedId = programs.find(p => p.name.toLowerCase() === 'theology')?.id ?? 0;
                    }
                    setSuggestedProgramId(guessedId);
                    setShowAssignProgramModal(true);
                  }}
                  disabled={isAssigningProgram}
                  className="flex items-center gap-1.5 h-7 px-3 bg-violet-600 hover:bg-violet-500 rounded-lg text-xs font-semibold disabled:opacity-50 transition-colors"
                >
                  {isAssigningProgram ? <Loader className="w-3.5 h-3.5 animate-spin" /> : <GraduationCap className="w-3.5 h-3.5" />}
                  Assign Program
                </button>
              )}
              <div className="relative">
                <button
                  onClick={() => setShowBulkStatusMenu(v => !v)}
                  disabled={bulkStatusBusy}
                  className="flex items-center gap-1.5 h-7 px-3 bg-amber-600 hover:bg-amber-500 rounded-lg text-xs font-semibold disabled:opacity-50 transition-colors"
                >
                  {bulkStatusBusy ? <Loader className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  Status
                </button>
                {showBulkStatusMenu && (
                  <div className="absolute bottom-full mb-2 left-0 w-36 bg-white dark:bg-slate-800 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden py-1">
                    {['active', 'suspended', 'graduated', 'left'].map(st => (
                      <button
                        key={st}
                        onClick={() => handleBulkStatus(st)}
                        className="w-full text-left px-3 py-1.5 text-xs capitalize text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="relative">
                <button
                  onClick={() => setShowBulkResidencyMenu(v => !v)}
                  disabled={bulkResidencyBusy}
                  className="flex items-center gap-1.5 h-7 px-3 bg-cyan-600 hover:bg-cyan-500 rounded-lg text-xs font-semibold disabled:opacity-50 transition-colors"
                >
                  {bulkResidencyBusy ? <Loader className="w-3.5 h-3.5 animate-spin" /> : <Home className="w-3.5 h-3.5" />}
                  Residency
                </button>
                {showBulkResidencyMenu && (
                  <div className="absolute bottom-full mb-2 left-0 w-36 bg-white dark:bg-slate-800 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden py-1">
                    {(['day', 'boarding'] as const).map(rs => (
                      <button
                        key={rs}
                        onClick={() => handleBulkResidency(rs)}
                        className="w-full text-left px-3 py-1.5 text-xs capitalize text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                      >
                        {rs}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                onClick={() => setShowBulkMessage(true)}
                className="flex items-center gap-1.5 h-7 px-3 bg-teal-600 hover:bg-teal-500 rounded-lg text-xs font-semibold transition-colors"
              >
                <MessageSquare className="w-3.5 h-3.5" /> {t('students.list.toolbar.message')}
              </button>
              <button
                onClick={() => setShowBulkSms(true)}
                className="flex items-center gap-1.5 h-7 px-3 bg-sky-600 hover:bg-sky-500 rounded-lg text-xs font-semibold transition-colors"
              >
                <MessageSquare className="w-3.5 h-3.5" /> {t('students.list.toolbar.message')}
              </button>
              <button
                onClick={() => setShowPhotoUploadModal(true)}
                className="flex items-center gap-1.5 h-7 px-3 bg-emerald-600 hover:bg-emerald-500 rounded-lg text-xs font-semibold transition-colors"
              >
                <Camera className="w-3.5 h-3.5" /> {t('students.list.toolbar.photos')}
              </button>
              <button
                onClick={() => setSelectedIds(new Set())}
                className="flex items-center justify-center w-7 h-7 rounded-lg hover:bg-slate-700 transition-colors"
                title={t('common.clear')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* REASSIGN CLASS MODAL */}
      {showReassignModal && (
        <ReassignClassModal
          isOpen={showReassignModal}
          onClose={() => setShowReassignModal(false)}
          onSubmit={handleReassignClass}
          isLoading={isReassigning}
          selectedStudentCount={selectedIds.size}
        />
      )}

      {/* ASSIGN PROGRAM MODAL */}
      {showAssignProgramModal && (
        <BulkAssignProgramModal
          open={showAssignProgramModal}
          onClose={() => setShowAssignProgramModal(false)}
          selectedCount={selectedIds.size}
          programs={programs}
          classes={classes}
          streams={streams}
          academicYears={academicYears}
          terms={terms}
          studyModes={studyModes}
          defaultProgramId={suggestedProgramId}
          isLoading={isAssigningProgram}
          onSubmit={async (formData) => {
            setIsAssigningProgram(true);
            try {
              const data = await apiFetch('/api/enrollments/bulk-assign', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  student_ids: Array.from(selectedIds),
                  program_id: formData.programId,
                  class_id: formData.classId,
                  term_id: formData.termId,
                  academic_year_id: formData.academicYearId,
                  study_mode_id: formData.studyModeId || undefined,
                  stream_id: formData.streamId || undefined,
                }),
                successMessage: t('students.list.toast.programAssigned'),
              });
              showToast('success', data?.message || `Assigned program to ${selectedIds.size} students`);
              setShowAssignProgramModal(false);
              setSelectedIds(new Set());
              fetchStudents();
            } catch {
              // Error toast handled by apiFetch
            } finally {
              setIsAssigningProgram(false);
            }
          }}
        />
      )}

      {/* BULK ENROLL MODAL */}
      {showBulkEnrollModal && (
        <BulkEnrollModal
          open={showBulkEnrollModal}
          onClose={() => setShowBulkEnrollModal(false)}
          selectedCount={selectedIds.size}
          classes={classes}
          streams={streams}
          programs={programs}
          studyModes={studyModes}
          academicYears={academicYears}
          terms={terms}
          isLoading={isBulkEnrolling}
          onSubmit={async (formData) => {
            setIsBulkEnrolling(true);
            try {
              const data = await apiFetch('/api/students/bulk/enroll', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  student_ids: Array.from(selectedIds),
                  class_id: formData.classId || undefined,
                  stream_id: formData.streamId || undefined,
                  academic_year_id: formData.academicYearId || undefined,
                  term_id: formData.termId || undefined,
                  study_mode_id: formData.studyModeId || undefined,
                  program_ids: formData.programIds?.length ? formData.programIds : undefined,
                }),
                successMessage: t('students.list.toast.bulkEnrollDone'),
              });
              showToast('success', data.message || `Enrolled ${data.enrolled} students`);
              setShowBulkEnrollModal(false);
              setSelectedIds(new Set());
              fetchStudents();
            } catch (err: any) {
              // Error toast handled by apiFetch
            } finally {
              setIsBulkEnrolling(false);
            }
          }}
        />
      )}

      <StatusActionModal
        open={!!statusTarget}
        student={statusTarget?.student ?? null}
        action={statusTarget?.action ?? null}
        onClose={() => setStatusTarget(null)}
        onCompleted={(res) => {
          if (res.success && statusTarget) setLearnerStatus(statusTarget.student.id, statusTarget.action === 'suspend' ? 'suspended' : 'expelled');
        }}
      />

      {/* BULK PHOTO UPLOAD MODAL */}
      <BulkPhotoUploadModal
        open={showPhotoUploadModal}
        onClose={() => setShowPhotoUploadModal(false)}
        students={(activeTab === 'enrolled' ? enrolledStudents : admittedStudents)
          .filter(s => selectedIds.has(s.id))
          .map(s => ({
            id: s.id,
            person_id: s.person_id,
            first_name: s.first_name,
            last_name: s.last_name,
            admission_no: s.admission_no,
            photo_url: s.photo_url,
          }))}
        onUploadComplete={() => {
          setShowPhotoUploadModal(false);
          showToast('success', t('students.list.toast.photosUploaded'));
          fetchStudents();
        }}
      />

      {/* FOLDER PHOTO UPLOAD MODAL */}
      <FolderPhotoUploadModal
        open={showFolderUploadModal}
        onClose={() => setShowFolderUploadModal(false)}
        students={(activeTab === 'enrolled' ? enrolledStudents : admittedStudents).map(s => ({
          id: s.id,
          person_id: s.person_id,
          first_name: s.first_name,
          last_name: s.last_name,
          admission_no: s.admission_no,
          photo_url: s.photo_url,
          class_name: (s as { class_name?: string }).class_name,
        }))}
        onUploadComplete={(updated) => {
          setEnrolledStudents(prev =>
            prev.map(s => updated[s.id] ? { ...s, photo_url: updated[s.id] } : s)
          );
          setAdmittedStudents(prev =>
            prev.map(s => updated[s.id] ? { ...s, photo_url: updated[s.id] } : s)
          );
          setShowFolderUploadModal(false);
          showToast('success', t('students.list.toast.photosUploadedFor', { count: Object.keys(updated).length }));
          fetchStudents();
        }}
      />

      {/* BULK IMPORT MODAL */}
      <ImportModal
        open={showImportModal}
        onClose={() => setShowImportModal(false)}
        onImportSuccess={() => {
          fetchStudents();
        }}
      />

      {/* Phase 7 — live identity popup now mounted globally in
          src/app/layout.tsx. The per-page mount was removed so the
          popup is no longer scoped to /students/list. */}

      {/* DEVICE SELECTOR MODAL — Quick-Capture fingerprint enrollment */}
      <DeviceSelector
        isOpen={showDeviceSelector}
        onClose={() => { setShowDeviceSelector(false); setCaptureStudentId(null); }}
        onDeviceSelected={handleDeviceSelected}
      />

      {/* SYNC FROM DEVICE MODAL */}
      <SyncDeviceModal
        open={showSyncModal}
        onClose={() => setShowSyncModal(false)}
        defaultDeviceIp={localDeviceIp}
        defaultDeviceSn={relayDeviceSn}
      />

      {/* Bulk message — SMS the guardians of selected learners */}
      {showBulkMessage && (
        <div className="modal-overlay fixed inset-0 z-[90] flex items-center justify-center bg-black/40 backdrop-blur-sm px-4" onMouseDown={() => !bulkMsgBusy && setShowBulkMessage(false)}>
          <div className="modal-panel w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-5" onMouseDown={e => e.stopPropagation()}>
            <div className="flex items-center gap-2 mb-1">
              <MessageSquare className="w-4 h-4 text-teal-500" />
              <h3 className="text-sm font-bold text-slate-800 dark:text-white">{`${t('operations.messages')} — ${t('people.guardians')}`}</h3>
            </div>
            <p className="text-xs text-slate-400 mb-3">{t('students.list.bulkMessageHint', { count: selectedIds.size })}</p>
            <textarea
              value={bulkMessage}
              onChange={e => setBulkMessage(e.target.value)}
              rows={4}
              maxLength={1600}
              placeholder={t('operations.messages')}
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm outline-none focus:ring-2 focus:ring-teal-500 resize-none"
            />
            <div className="flex items-center justify-between mt-1">
              <span className="text-[10px] text-slate-400">{bulkMessage.length}/1600</span>
            </div>
            <div className="flex gap-2 mt-3">
              <button onClick={() => setShowBulkMessage(false)} disabled={bulkMsgBusy} className="flex-1 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50">{t('common.cancel')}</button>
              <button onClick={handleBulkMessage} disabled={bulkMsgBusy || !bulkMessage.trim()} className="flex-1 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50">
                {bulkMsgBusy ? <Loader className="w-4 h-4 animate-spin" /> : <MessageSquare className="w-4 h-4" />} Send
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick snapshot — academic/fee/attendance without leaving the list */}
      <LearnerSnapshotModal
        studentId={snapshot?.id ?? null}
        name={snapshot?.name}
        open={!!snapshot}
        onClose={() => setSnapshot(null)}
      />

      {/* Bulk SMS to guardians of selected learners */}
      <BulkSmsModal
        studentIds={Array.from(selectedIds)}
        open={showBulkSms}
        onClose={() => setShowBulkSms(false)}
        onSent={(count) => { showToast('success', `Message sent to ${count} recipient(s)`); setSelectedIds(new Set()); }}
      />

      {/* Quick-edit drawer — edit common fields without leaving the list */}
      <QuickEditDrawer
        learner={quickEdit}
        classes={classes.map(c => ({ value: c.id, label: c.name }))}
        open={!!quickEdit}
        onClose={() => setQuickEdit(null)}
        onSaved={(updated) => {
          if (!quickEdit) return;
          setEnrolledStudents(prev => prev.map(s => s.id === quickEdit.id ? { ...s, ...updated } as typeof s : s));
          setAdmittedStudents(prev => prev.map(s => s.id === quickEdit.id ? { ...s, ...updated } as typeof s : s));
          showToast('success', t('students.list.toast.learnerUpdated'));
        }}
      />
    </div>
  );
}

// ─── ROW "MORE" MENU ────────────────────────────────────────────────────────
// Compact secondary-actions popover. Keeps the row-action area to a handful
// of primary verbs; secondary verbs (fees ledger, soft-delete, permanent
// delete, future row actions) live inside this menu.
interface RowMoreItem {
  label:    string;
  icon?:    ReactNode;
  onClick?: () => void;
  href?:    string;
  danger?:  boolean;
}
function RowMore({ items }: { items: RowMoreItem[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest?.('[data-row-more]')) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);
  return (
    <div className="relative" data-row-more>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setOpen(v => !v); }}
        title={t('common.more')}
        className="flex items-center justify-center w-6 h-6 rounded-md hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
        aria-label={t('common.more')}
      >
        <MoreHorizontal className="w-3.5 h-3.5" />
      </button>
      {open && (
        <div className="absolute right-0 top-7 z-30 w-44 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl py-1 text-xs">
          {items.map((it, i) => {
            const cls = `w-full text-left px-3 py-2 flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-700 ${it.danger ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-200'}`;
            return it.href ? (
              <Link key={i} href={it.href} onClick={() => setOpen(false)} className={cls}>
                {it.icon}<span className="flex-1">{it.label}</span>
              </Link>
            ) : (
              <button key={i} type="button" onClick={() => { setOpen(false); it.onClick?.(); }} className={cls}>
                {it.icon}<span className="flex-1">{it.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── STATUS BADGE ──────────────────────────────────────────────────────────
function StatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  const map: Record<string, { dot: string; label: string; bg: string; text: string }> = {
    active:      { dot: 'bg-emerald-500', label: 'active',     bg: 'bg-emerald-50  dark:bg-emerald-900/20', text: 'text-emerald-700 dark:text-emerald-400' },
    admitted:    { dot: 'bg-sky-500',     label: 'admitted',   bg: 'bg-sky-50      dark:bg-sky-900/20',     text: 'text-sky-700    dark:text-sky-400' },
    suspended:   { dot: 'bg-amber-500',   label: 'suspended',  bg: 'bg-amber-50    dark:bg-amber-900/20',   text: 'text-amber-700  dark:text-amber-400' },
    inactive:    { dot: 'bg-slate-400',   label: 'inactive',   bg: 'bg-slate-100   dark:bg-slate-800',      text: 'text-slate-500  dark:text-slate-400' },
    dropped_out: { dot: 'bg-red-500',     label: 'dropped_out',    bg: 'bg-red-50      dark:bg-red-900/20',     text: 'text-red-600    dark:text-red-400' },
    expelled:    { dot: 'bg-red-700',     label: 'expelled',   bg: 'bg-red-50      dark:bg-red-900/20',     text: 'text-red-700    dark:text-red-400' },
    on_leave:    { dot: 'bg-violet-500',  label: 'on_leave',   bg: 'bg-violet-50   dark:bg-violet-900/20',  text: 'text-violet-700 dark:text-violet-400' },
  };
  const cfg = map[status] ?? map['inactive'];
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap ${cfg.bg} ${cfg.text}`}>
      <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${cfg.dot}`} />
      {t(`students.list.status.${cfg.label}`)}
    </span>
  );
}

// ─── ENROLLMENT MODAL ──────────────────────────────────────
interface EnrollmentModalProps {
  student: Student;
  onClose: () => void;
  onEnroll: () => Promise<void>;
  loading: boolean;
  form: EnrollmentFormData;
  setForm: (form: EnrollmentFormData) => void;
  error: string;
  validation: Record<string, boolean>;
  classes: SelectOption[];
  streams: SelectOption[];
  programs: SelectOption[];
  studyModes: SelectOption[];
  academicYears: SelectOption[];
  terms: SelectOption[];
  toggleProgram: (id: number) => void;
}

function EnrollmentModal({
  student,
  onClose,
  onEnroll,
  loading,
  form,
  setForm,
  error,
  validation,
  classes,
  streams,
  programs,
  studyModes,
  academicYears,
  terms,
  toggleProgram,
}: EnrollmentModalProps) {
  const { t } = useI18n();
  const modalLogger = scopedLogger('EnrollmentModal');
  
  // Defensive array checks
  const safeClasses = Array.isArray(classes) ? classes : [];
  const safeStreams = Array.isArray(streams) ? streams : [];
  const safePrograms = Array.isArray(programs) ? programs : [];
  const safeStudyModes = Array.isArray(studyModes) ? studyModes : [];
  const safeAcademicYears = Array.isArray(academicYears) ? academicYears : [];
  const safeTerms = Array.isArray(terms) ? terms : [];

  // Determine if all required fields are valid
  const allFieldsValid = Object.values(validation).every(v => v);

  // Filtered terms based on selected academic year
  const filteredTerms = safeTerms.filter(_term => {
    // If no academic year selected, show all
    if (form.academic_year_id === 0) return true;
    // Otherwise, you might want to filter by academic_year_id if available
    return true;
  });

  return (
    <div className="modal-overlay fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="modal-panel bg-white dark:bg-slate-900 rounded-2xl max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col shadow-2xl">
        {/* Sticky Header */}
        <div className="sticky top-0 z-20 bg-gradient-to-r from-white/95 to-white/90 dark:from-slate-900/95 dark:to-slate-900/90 backdrop-blur-xl border-b border-slate-200 dark:border-slate-700 px-6 py-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">{t('nav.students.add')}</h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                {student.first_name} {student.last_name} · Admission # {student.admission_no}
              </p>
            </div>
            <button
              onClick={onClose}
              disabled={loading}
              className="p-2 hover:bg-slate-200/50 dark:hover:bg-white/10 rounded-lg transition-colors disabled:opacity-50"
              aria-label={t('common.close')}
            >
              <X size={24} className="text-slate-600 dark:text-slate-400" />
            </button>
          </div>

          {/* Error Message */}
          {error && (
            <div className="mt-3 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg flex items-start gap-3">
              <AlertCircle size={18} className="text-red-600 dark:text-red-400 flex-shrink-0 mt-0.5" />
              <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
            </div>
          )}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-6">
          <div className="space-y-6">
            {/* Row 1: Class, Stream, Academic Year */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Class Selection */}
              <div className={`space-y-2 p-4 rounded-lg border-2 transition-all ${
                validation.class_id
                  ? 'border-emerald-300 dark:border-emerald-600 bg-emerald-50/30 dark:bg-emerald-900/10'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50/30 dark:bg-slate-800/20'
              }`}>
                <label className="block text-xs font-bold uppercase tracking-widest text-slate-600 dark:text-slate-400">
                  {t('students.list.form.class')} <span className="text-red-600">*</span>
                </label>
                <select
                  value={form.class_id}
                  onChange={(e) => setForm({ ...form, class_id: parseInt(e.target.value) })}
                  className="w-full px-3 py-2 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 text-sm font-medium focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:focus:border-indigo-400 dark:focus:ring-indigo-400 transition-all"
                  disabled={safeClasses.length === 0}
                >
                  <option value={0}>
                    {safeClasses.length === 0 ? t('students.list.form.noClasses') : t('students.list.form.selectClass')}
                  </option>
                  {(() => {
                    const grouped = safeClasses.reduce((acc: Record<string, SelectOption[]>, c) => {
                      const key = c.program_name || t('students.list.generalProgram');
                      (acc[key] = acc[key] || []).push(c);
                      return acc;
                    }, {});
                    const entries = Object.entries(grouped);
                    if (entries.length <= 1 && entries[0]?.[0] === 'General') {
                      return safeClasses.map(c => <option key={c.id} value={c.id}>{safeString(c.name)}</option>);
                    }
                    return entries.map(([prog, list]) => (
                      <optgroup key={prog} label={prog}>
                        {list.map(c => <option key={c.id} value={c.id}>{safeString(c.name)}</option>)}
                      </optgroup>
                    ));
                  })()}
                </select>
                {safeClasses.length === 0 && (
                  <p className="text-xs text-amber-600 dark:text-amber-400">{t('students.list.form.contactAdminClasses')}</p>
                )}
              </div>

              {/* Stream Selection */}
              <div className="space-y-2 p-4 rounded-lg border-2 border-slate-200 dark:border-slate-700 bg-slate-50/30 dark:bg-slate-800/20">
                <label className="block text-xs font-bold uppercase tracking-widest text-slate-600 dark:text-slate-400">{t('students.list.form.streamOptional')}</label>
                <select
                  value={form.stream_id || 0}
                  onChange={(e) => setForm({ ...form, stream_id: e.target.value ? parseInt(e.target.value) : undefined })}
                  className="w-full px-3 py-2 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 text-sm font-medium focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:focus:border-indigo-400 dark:focus:ring-indigo-400 transition-all"
                >
                  <option value={0}>{`${t('common.no')} ${t('orgUnits.stream')}`}</option>
                  {safeStreams.map(s => (
                    <option key={s.id} value={s.id}>{safeString(s.name)}</option>
                  ))}
                </select>
              </div>

              {/* Academic Year Selection */}
              <div className={`space-y-2 p-4 rounded-lg border-2 transition-all ${
                validation.academic_year_id
                  ? 'border-emerald-300 dark:border-emerald-600 bg-emerald-50/30 dark:bg-emerald-900/10'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50/30 dark:bg-slate-800/20'
              }`}>
                <label className="block text-xs font-bold uppercase tracking-widest text-slate-600 dark:text-slate-400">
                  {t('students.list.form.academicYear')} <span className="text-red-600">*</span>
                </label>
                <select
                  value={form.academic_year_id}
                  onChange={(e) => setForm({ ...form, academic_year_id: parseInt(e.target.value) })}
                  className="w-full px-3 py-2 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 text-sm font-medium focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:focus:border-indigo-400 dark:focus:ring-indigo-400 transition-all"
                  disabled={safeAcademicYears.length === 0}
                >
                  <option value={0}>
                    {safeAcademicYears.length === 0 ? t('students.list.form.noYears') : t('students.list.form.selectYear')}
                  </option>
                  {safeAcademicYears.map(y => (
                    <option key={y.id} value={y.id}>{safeString(y.name)}</option>
                  ))}
                </select>
                {safeAcademicYears.length === 0 && (
                  <p className="text-xs text-amber-600 dark:text-amber-400">{t('students.list.form.noAcademicYears')}</p>
                )}
              </div>
            </div>

            {/* Row 2: Study Mode, Term, Programs */}
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Study Mode Selection */}
                <div className={`space-y-2 p-4 rounded-lg border-2 transition-all ${
                  validation.study_mode_id
                    ? 'border-emerald-300 dark:border-emerald-600 bg-emerald-50/30 dark:bg-emerald-900/10'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50/30 dark:bg-slate-800/20'
                }`}>
                  <label className="block text-xs font-bold uppercase tracking-widest text-slate-600 dark:text-slate-400">
                    {t('students.list.form.studyMode')} <span className="text-red-600">*</span>
                  </label>
                  {safeStudyModes.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {safeStudyModes.map(m => (
                        <button
                          key={m.id}
                          onClick={() => setForm({ ...form, study_mode_id: m.id })}
                          className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                            form.study_mode_id === m.id
                              ? 'bg-indigo-600 text-white ring-2 ring-indigo-400 dark:ring-indigo-500'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-600 hover:border-indigo-300 dark:hover:border-indigo-600'
                          }`}
                        >
                          {safeString(m.name)}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-amber-600 dark:text-amber-400">{t('students.list.form.noStudyModes')}</p>
                  )}
                </div>

                {/* Term Selection */}
                <div className={`space-y-2 p-4 rounded-lg border-2 transition-all ${
                  validation.term_id
                    ? 'border-emerald-300 dark:border-emerald-600 bg-emerald-50/30 dark:bg-emerald-900/10'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50/30 dark:bg-slate-800/20'
                }`}>
                  <label className="block text-xs font-bold uppercase tracking-widest text-slate-600 dark:text-slate-400">
                    {t('students.list.form.term')} <span className="text-red-600">*</span>
                  </label>
                  <select
                    value={form.term_id}
                    onChange={(e) => setForm({ ...form, term_id: parseInt(e.target.value) })}
                    className="w-full px-3 py-2 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 text-sm font-medium focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:focus:border-indigo-400 dark:focus:ring-indigo-400 transition-all"
                    disabled={filteredTerms.length === 0}
                  >
                    <option value={0}>
                      {filteredTerms.length === 0 ? t('students.list.form.noTerms') : t('students.list.form.selectTerm')}
                    </option>
                    {filteredTerms.map(t => (
                      <option key={t.id} value={t.id}>{safeString(t.name)}</option>
                    ))}
                  </select>
                  {filteredTerms.length === 0 && (
                    <p className="text-xs text-amber-600 dark:text-amber-400">{t('students.list.form.noTermsForYear')}</p>
                  )}
                </div>
              </div>

              {/* Programs Selection (Full Width) */}
              <div className={`space-y-3 p-4 rounded-lg border-2 transition-all ${
                validation.program_ids
                  ? 'border-emerald-300 dark:border-emerald-600 bg-emerald-50/30 dark:bg-emerald-900/10'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50/30 dark:bg-slate-800/20'
              }`}>
                <label className="block text-xs font-bold uppercase tracking-widest text-slate-600 dark:text-slate-400">
                  {t('students.list.form.programs')} <span className="text-red-600">*</span> — {t('students.list.form.selectAtLeastOne')}
                </label>
                {safePrograms.length > 0 ? (
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-2 max-h-48 overflow-y-auto">
                    {safePrograms.map((p, idx) => (
                      <label key={p.id} className={`flex items-center gap-3 p-2 rounded-md cursor-pointer transition-all ${
                        form.program_ids.includes(p.id)
                          ? 'bg-indigo-100 dark:bg-indigo-900/30 border border-indigo-300 dark:border-indigo-600'
                          : `border border-slate-200 dark:border-slate-600 hover:border-indigo-300 dark:hover:border-indigo-600 ${idx % 2 === 0 ? 'bg-white dark:bg-slate-800/50' : 'bg-slate-50/50 dark:bg-slate-800/30'}`
                      }`}>
                        <input
                          type="checkbox"
                          checked={form.program_ids.includes(p.id)}
                          onChange={() => toggleProgram(p.id)}
                          className="w-4 h-4 rounded text-indigo-600 dark:text-indigo-500 cursor-pointer"
                        />
                        <span className="text-sm font-medium text-slate-900 dark:text-white">{safeString(p.name)}</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-amber-600 dark:text-amber-400">{t('students.list.form.noPrograms')}</p>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="sticky bottom-0 bg-gradient-to-r from-white/95 to-white/90 dark:from-slate-900/95 dark:to-slate-900/90 backdrop-blur-xl border-t border-slate-200 dark:border-slate-700 px-6 py-4 flex gap-3 justify-end">
          <button
            onClick={onClose}
            disabled={loading}
            className="px-6 py-2.5 rounded-lg text-sm font-semibold border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={onEnroll}
            disabled={loading || !allFieldsValid}
            className="flex items-center gap-2 px-6 py-2.5 rounded-lg text-sm font-semibold bg-gradient-to-r from-indigo-600 via-fuchsia-600 to-pink-600 text-white hover:shadow-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:shadow-none"
          >
            {loading && <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>}
            {loading ? t('students.list.form.enrolling') : t('students.list.form.enrollStudent')}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Bulk Enroll Modal ─────────────────────────────────────────────────── */

function BulkEnrollModal({
  open, onClose, selectedCount, classes, streams, programs, studyModes, academicYears, terms, isLoading, onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  selectedCount: number;
  classes: SelectOption[];
  streams: SelectOption[];
  programs: SelectOption[];
  studyModes: SelectOption[];
  academicYears: SelectOption[];
  terms: SelectOption[];
  isLoading: boolean;
  onSubmit: (data: { classId: number | null; streamId: number | null; academicYearId: number | null; termId: number | null; studyModeId: number | null; programIds: number[] }) => void;
}) {
  const { t, digits } = useI18n();
  const [classId, setClassId] = useState<number | null>(null);
  const [streamId, setStreamId] = useState<number | null>(null);
  const [academicYearId, setAcademicYearId] = useState<number | null>(null);
  const [termId, setTermId] = useState<number | null>(null);
  const [studyModeId, setStudyModeId] = useState<number | null>(null);
  const [selectedProgramIds, setSelectedProgramIds] = useState<number[]>([]);

  const toggleProgram = (id: number) => {
    setSelectedProgramIds(prev => prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id]);
  };

  if (!open) return null;

  return (
    <div className="modal-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div className="modal-panel bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-5" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-800 dark:text-white flex items-center gap-2">
            <GraduationCap className="w-5 h-5 text-blue-500" />
            {`${t('nav.students.add')} — ${selectedCount} ${t('people.students')}`}
          </h2>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
            <X className="w-4 h-4 text-slate-400" />
          </button>
        </div>

        <p className="text-sm text-slate-500 dark:text-slate-400">
          Enroll selected students. Fields left empty will use each student&apos;s current values.
        </p>

        <div className="space-y-4">
          {/* Row 1: Class + Stream */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">{`${t('orgUnits.class')} (${t('common.optional')})`}</label>
              <select
                value={classId ?? ''}
                onChange={e => setClassId(e.target.value ? Number(e.target.value) : null)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-400"
              >
                <option value="">{t('academicTime.currentTerm')}</option>
                {(() => {
                  const grouped = (Array.isArray(classes) ? classes : []).reduce((acc: Record<string, SelectOption[]>, c) => {
                    const key = c.program_name || t('students.list.generalProgram');
                    (acc[key] = acc[key] || []).push(c);
                    return acc;
                  }, {});
                  const entries = Object.entries(grouped);
                  if (entries.length <= 1 && entries[0]?.[0] === 'General') {
                    return (Array.isArray(classes) ? classes : []).map(c => <option key={c.id} value={c.id}>{c.name}</option>);
                  }
                  return entries.map(([prog, list]) => (
                    <optgroup key={prog} label={prog}>{list.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
                  ));
                })()}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">{`${t('orgUnits.stream')} (${t('common.optional')})`}</label>
              <select
                value={streamId ?? ''}
                onChange={e => setStreamId(e.target.value ? Number(e.target.value) : null)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-400"
              >
                <option value="">{t('orgUnits.stream')}</option>
                {streams.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
          </div>

          {/* Row 2: Academic Year + Term */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">{`${t('academicTime.academicYear')} (${t('common.optional')})`}</label>
              <select
                value={academicYearId ?? ''}
                onChange={e => setAcademicYearId(e.target.value ? Number(e.target.value) : null)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-400"
              >
                <option value="">{t('academicTime.currentAcademicYear')}</option>
                {academicYears.map(y => <option key={y.id} value={y.id}>{digits(y.name)}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">{t('students.list.form.termOptional')}</label>
              <select
                value={termId ?? ''}
                onChange={e => setTermId(e.target.value ? Number(e.target.value) : null)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-400"
              >
                <option value="">{t('academicTime.currentTerm')}</option>
                {terms.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
          </div>

          {/* Row 3: Study Mode */}
          {studyModes.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">{t('students.list.form.studyModeOptional')}</label>
              <div className="flex flex-wrap gap-2">
                {studyModes.map(m => (
                  <button
                    key={m.id}
                    onClick={() => setStudyModeId(studyModeId === m.id ? null : m.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                      studyModeId === m.id
                        ? 'bg-indigo-600 text-white ring-2 ring-indigo-400'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-600 hover:border-indigo-300'
                    }`}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Row 4: Programs */}
          {programs.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">{t('students.list.form.programsOptional')}</label>
              <div className="grid grid-cols-2 gap-1.5 max-h-36 overflow-y-auto">
                {programs.map(p => (
                  <label key={p.id} className={`flex items-center gap-2 p-2 rounded-md cursor-pointer transition-all text-sm ${
                    selectedProgramIds.includes(p.id)
                      ? 'bg-indigo-100 dark:bg-indigo-900/30 border border-indigo-300 dark:border-indigo-600'
                      : 'border border-slate-200 dark:border-slate-600 hover:border-indigo-300'
                  }`}>
                    <input
                      type="checkbox"
                      checked={selectedProgramIds.includes(p.id)}
                      onChange={() => toggleProgram(p.id)}
                      className="w-3.5 h-3.5 rounded text-indigo-600"
                    />
                    <span className="text-slate-700 dark:text-slate-300">{p.name}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex gap-3 justify-end pt-2">
          <button
            onClick={onClose}
            disabled={isLoading}
            className="px-4 py-2 text-sm font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={() => onSubmit({ classId, streamId, academicYearId, termId, studyModeId, programIds: selectedProgramIds })}
            disabled={isLoading}
            className="flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50 transition-colors"
          >
            {isLoading ? <Loader className="w-4 h-4 animate-spin" /> : <GraduationCap className="w-4 h-4" />}
            Enroll {selectedCount}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── BULK ASSIGN PROGRAM MODAL ──────────────────────────────────────────────
// Assigns a NEW program enrollment to already-enrolled students without
// touching their existing enrollments (multi-program stacking).

function BulkAssignProgramModal({
  open, onClose, selectedCount, programs, classes, streams, studyModes, academicYears, terms, defaultProgramId, isLoading, onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  selectedCount: number;
  programs: SelectOption[];
  classes: SelectOption[];
  streams: SelectOption[];
  studyModes: SelectOption[];
  academicYears: SelectOption[];
  terms: SelectOption[];
  defaultProgramId?: number;
  isLoading: boolean;
  onSubmit: (data: {
    programId: number;
    classId: number;
    termId: number;
    academicYearId: number;
    studyModeId: number | null;
    streamId: number | null;
  }) => void;
}) {
  const { t, digits } = useI18n();
  const [programId, setProgramId] = useState<number>(defaultProgramId ?? 0);
  const [classId, setClassId] = useState<number>(0);
  const [streamId, setStreamId] = useState<number | null>(null);
  const [academicYearId, setAcademicYearId] = useState<number>(0);
  const [termId, setTermId] = useState<number>(0);
  const [studyModeId, setStudyModeId] = useState<number | null>(null);

  // Auto-select the suggested program when modal opens
  useEffect(() => { if (defaultProgramId) setProgramId(defaultProgramId); }, [defaultProgramId]);

  const canSubmit = programId > 0 && classId > 0 && termId > 0 && academicYearId > 0;

  if (!open) return null;

  return (
    <div className="modal-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div
        className="modal-panel bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-lg p-6 space-y-5"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-white flex items-center gap-2">
              <GraduationCap className="w-5 h-5 text-violet-500" />
              {`${t('common.add')} — ${selectedCount} ${t('people.students')}`}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t('students.list.form.addsSecondProgram')}
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4 text-slate-400" />
          </button>
        </div>

        {/* Info banner */}
        <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700">
          <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
          <p className="text-xs text-amber-700 dark:text-amber-300">
            {t('students.list.form.multipleTagsHint')}
          </p>
        </div>

        <div className="space-y-4">
          {/* Program */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5 uppercase tracking-wide">
              {`${t('common.category')} *`}
            </label>
            <select
              value={programId}
              onChange={e => setProgramId(Number(e.target.value))}
              className={`w-full px-3 py-2 text-sm rounded-lg border ${programId ? 'border-violet-400 ring-1 ring-violet-300' : 'border-slate-200 dark:border-slate-700'} bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none`}
            >
              <option value={0}>{t('common.select')}</option>
              {programs.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>

          {/* Class */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5 uppercase tracking-wide">
              {`${t('orgUnits.class')} *`}
            </label>
            <select
              value={classId}
              onChange={e => setClassId(Number(e.target.value))}
              className={`w-full px-3 py-2 text-sm rounded-lg border ${classId ? 'border-violet-400 ring-1 ring-violet-300' : 'border-slate-200 dark:border-slate-700'} bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none`}
            >
              <option value={0}>{`${t('common.select')} — ${t('orgUnits.class')}`}</option>
              {(() => {
                const programClasses = programId
                  ? (Array.isArray(classes) ? classes : []).filter(c => c.program_id === programId)
                  : (Array.isArray(classes) ? classes : []);
                if (programId && programClasses.length === 0) {
                  return <option disabled value={-1}>{t('students.list.form.noClassesForProgram')}</option>;
                }
                return programClasses.map(c => <option key={c.id} value={c.id}>{c.name}</option>);
              })()}
            </select>
          </div>

          {/* Academic Year + Term */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5 uppercase tracking-wide">
                {t('students.list.form.academicYear')} <span className="text-red-500">*</span>
              </label>
              <select
                value={academicYearId}
                onChange={e => setAcademicYearId(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none"
              >
                <option value={0}>{`${t('common.select')} — ${t('academicTime.academicYear')}`}</option>
                {academicYears.map(y => <option key={y.id} value={y.id}>{digits(y.name)}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5 uppercase tracking-wide">
                {t('students.list.form.term')} <span className="text-red-500">*</span>
              </label>
              <select
                value={termId}
                onChange={e => setTermId(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none"
              >
                <option value={0}>{`${t('common.select')} — ${t('academicTime.term')}`}</option>
                {terms.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
          </div>

          {/* Stream + Study Mode (optional) */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">{`${t('orgUnits.stream')} (${t('common.optional')})`}</label>
              <select
                value={streamId ?? ''}
                onChange={e => setStreamId(e.target.value ? Number(e.target.value) : null)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none"
              >
                <option value="">{t('students.list.form.noStream')}</option>
                {streams.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            {studyModes.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">{t('students.list.form.studyModeOptional')}</label>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {studyModes.map(m => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setStudyModeId(studyModeId === m.id ? null : m.id)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all ${
                        studyModeId === m.id
                          ? 'bg-violet-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {m.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex gap-3 justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            disabled={isLoading}
            className="px-4 py-2 text-sm font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={() => onSubmit({ programId, classId, termId, academicYearId, studyModeId, streamId })}
            disabled={isLoading || !canSubmit}
            className="flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {isLoading ? <Loader className="w-4 h-4 animate-spin" /> : <GraduationCap className="w-4 h-4" />}
            Assign to {selectedCount}
          </button>
        </div>
      </div>
    </div>
  );
}
