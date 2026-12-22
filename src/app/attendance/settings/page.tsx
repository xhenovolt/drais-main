"use client";

import React, { useState, useEffect } from 'react';
import { Settings, Clock, Save, CheckCircle, AlertTriangle, Loader2 } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import LivePopupSettings from '@/components/attendance/LivePopupSettings';
import AttendanceSmsPolicies from '@/components/attendance/AttendanceSmsPolicies';
import SmsQuietHoursSettings from '@/components/attendance/SmsQuietHoursSettings';
import LessonAttendanceSettings from '@/components/attendance/LessonAttendanceSettings';
import DeviceTimePolicySettings from '@/components/attendance/DeviceTimePolicySettings';
import BoardingPolicySettings from '@/components/attendance/BoardingPolicySettings';
import LogsDisplaySettings from '@/components/attendance/LogsDisplaySettings';
import PredictionSettings from '@/components/attendance/PredictionSettings';

interface AttendanceRule {
  id: number;
  rule_name: string;
  rule_description: string | null;
  arrival_start_time: string | null;
  arrival_end_time: string | null;
  late_threshold_minutes: number;
  absence_cutoff_time: string | null;
  closing_time: string | null;
  applies_to: 'students' | 'teachers' | 'all';
  applies_to_classes: string | null;
  ignore_duplicate_scans_within_minutes: number;
  weekday_mask: number | null;
  boarding_scope?: 'all' | 'boarding' | 'day';
  boarding_presence_mode?: 'daily' | 'continuous';
  boarding_presence_validity_days?: number | null;
}

type AppliesTo = 'students' | 'teachers' | 'all';
type BoardingScope = 'all' | 'boarding' | 'day';

interface FormState {
  rule_name: string;
  rule_description: string;
  arrival_start_time: string;
  arrival_end_time: string;
  late_threshold_minutes: number;
  absence_cutoff_time: string;
  closing_time: string;
  applies_to: AppliesTo;
  applies_to_classes: string;
  ignore_duplicate_scans_within_minutes: number;
  weekday_mask: number;
  boarding_scope: BoardingScope;
  boarding_presence_mode: 'daily' | 'continuous';
  boarding_presence_validity_days: string; // '' = indefinite
}

const defaultForm: FormState = {
  rule_name: 'Default',
  rule_description: '',
  arrival_start_time: '07:00',
  arrival_end_time: '08:30',
  late_threshold_minutes: 15,
  absence_cutoff_time: '10:00',
  closing_time: '17:00',
  applies_to: 'students' as AppliesTo,
  applies_to_classes: '',
  ignore_duplicate_scans_within_minutes: 2,
  weekday_mask: 31, // Mon–Fri
  boarding_scope: 'all',
  boarding_presence_mode: 'daily',
  boarding_presence_validity_days: '',
};

const BOARDING_SCOPE_LABEL: Record<BoardingScope, string> = {
  all: 'Everyone (day + boarding)',
  boarding: 'Boarding students only',
  day: 'Day scholars only',
};

function formatTimeForInput(t: string | null): string {
  if (!t) return '';
  // "HH:MM:SS" → "HH:MM"
  return t.substring(0, 5);
}

const SCOPE_LABEL: Record<AppliesTo, string> = {
  students: 'Learners',
  teachers: 'Staff',
  all: 'Everyone',
};

// Per-weekday overrides: weekday 0=Sunday … 6=Saturday (JS Date#getDay()).
// Blank fields inherit the base rule — only filled days become override rows.
interface DayOverrideDraft {
  arrival_end_time: string;        // '' = inherit
  late_threshold_minutes: string;  // '' = inherit
}
type DayOverrideMap = Record<number, DayOverrideDraft>;
const WEEKDAYS: Array<{ day: number; label: string }> = [
  { day: 1, label: 'Monday' }, { day: 2, label: 'Tuesday' }, { day: 3, label: 'Wednesday' },
  { day: 4, label: 'Thursday' }, { day: 5, label: 'Friday' }, { day: 6, label: 'Saturday' },
  { day: 0, label: 'Sunday' },
];
const emptyDayOverrides = (): DayOverrideMap => {
  const m: DayOverrideMap = {};
  for (const w of WEEKDAYS) m[w.day] = { arrival_end_time: '', late_threshold_minutes: '' };
  return m;
};
function dayOverridesFromApi(rows: any[] | undefined): DayOverrideMap {
  const m = emptyDayOverrides();
  for (const r of rows || []) {
    const d = Number(r.weekday);
    if (d >= 0 && d <= 6) {
      m[d] = {
        arrival_end_time: r.arrival_end_time ? String(r.arrival_end_time).substring(0, 5) : '',
        late_threshold_minutes: r.late_threshold_minutes != null ? String(r.late_threshold_minutes) : '',
      };
    }
  }
  return m;
}

/** Build a form state from a saved rule (or the defaults for a given scope). */
function formFromRule(rule: AttendanceRule | null, scope: AppliesTo, boardingScope: BoardingScope): FormState {
  if (!rule) {
    return {
      ...defaultForm,
      applies_to: scope,
      boarding_scope: boardingScope,
      rule_name: scope === 'students' ? 'Learners' : scope === 'teachers' ? 'Staff' : 'Everyone',
    };
  }
  return {
    rule_name: rule.rule_name || SCOPE_LABEL[scope],
    rule_description: rule.rule_description || '',
    arrival_start_time: formatTimeForInput(rule.arrival_start_time),
    arrival_end_time: formatTimeForInput(rule.arrival_end_time),
    late_threshold_minutes: rule.late_threshold_minutes ?? 15,
    absence_cutoff_time: formatTimeForInput(rule.absence_cutoff_time),
    closing_time: formatTimeForInput(rule.closing_time),
    applies_to: scope,
    applies_to_classes: rule.applies_to_classes || '',
    ignore_duplicate_scans_within_minutes: rule.ignore_duplicate_scans_within_minutes ?? 2,
    weekday_mask: rule.weekday_mask ?? 31,
    boarding_scope: rule.boarding_scope ?? boardingScope,
    boarding_presence_mode: rule.boarding_presence_mode ?? 'daily',
    boarding_presence_validity_days: rule.boarding_presence_validity_days != null ? String(rule.boarding_presence_validity_days) : '',
  };
}

const ruleKey = (scope: AppliesTo, boardingScope: BoardingScope) => `${scope}:${boardingScope}`;

type SettingsTab = 'schedule' | 'boarding' | 'sms' | 'devices' | 'lessons' | 'predictions' | 'display';
const SETTINGS_TABS: Array<{ key: SettingsTab; label: string }> = [
  { key: 'schedule', label: 'Schedules & late rules' },
  { key: 'boarding', label: 'Day & boarding' },
  { key: 'sms', label: 'SMS notifications' },
  { key: 'devices', label: 'Devices & clock' },
  { key: 'lessons', label: 'Lessons' },
  { key: 'predictions', label: 'Predictions' },
  { key: 'display', label: 'Logs display' },
];

export default function AttendanceSettingsPage() {
  const { t, rich, digits } = useI18n();
  const scopeL = (s: AppliesTo) => t(`attendancePages.settings.scope.${s}`);
  const boardL = (b: BoardingScope) => t(`attendancePages.settings.board.${b}`);
  const [scope, setScope] = useState<AppliesTo>('students');
  // Boarding population sub-selector — only meaningful (and shown) for the
  // 'students' scope. A day/boarding-scoped rule is a DIFFERENT rule row
  // from the 'all' one for the same role, not a variant of it, so it needs
  // its own keyed slot alongside rulesByScope rather than replacing it.
  const [boardingScope, setBoardingScope] = useState<BoardingScope>('all');
  const [rulesByScope, setRulesByScope] = useState<Partial<Record<AppliesTo, AttendanceRule>>>({});
  const [rulesByKey, setRulesByKey] = useState<Record<string, AttendanceRule>>({});
  const [form, setForm] = useState<FormState>(() => formFromRule(null, 'students', 'all'));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [existingId, setExistingId] = useState<number | null>(null);
  // Per-(scope,boardingScope), per-weekday override drafts (Saturday 10:00 etc.).
  const [dayOvByKey, setDayOvByKey] = useState<Record<string, DayOverrideMap>>({});
  const [dayOv, setDayOv] = useState<DayOverrideMap>(emptyDayOverrides());

  // Section tabs, deep-linkable via #boarding, #sms, … (all panels stay mounted; see the render).
  const [tab, setTab] = useState<SettingsTab>('schedule');
  useEffect(() => {
    const fromHash = () => {
      const h = window.location.hash.replace('#', '') as SettingsTab;
      if (SETTINGS_TABS.some((t) => t.key === h)) setTab(h);
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, []);
  const selectTab = (k: SettingsTab) => { setTab(k); window.history.replaceState(null, '', `#${k}`); };

  // Load existing settings (all scopes)
  useEffect(() => {
    fetch('/api/attendance/settings')
      .then((r) => r.json())
      .then((data) => {
        const rules: Partial<Record<AppliesTo, AttendanceRule>> = data.rules || {};
        const byKey: Record<string, AttendanceRule> = data.rules_by_key || {};
        setRulesByScope(rules);
        setRulesByKey(byKey);
        // Default to the first configured scope, else learners.
        const initial: AppliesTo = rules.students ? 'students' : rules.teachers ? 'teachers' : rules.all ? 'all' : 'students';
        setScope(initial);
        setBoardingScope('all');
        const initialKey = ruleKey(initial, 'all');
        setForm(formFromRule(byKey[initialKey] || rules[initial] || null, initial, 'all'));
        setExistingId((byKey[initialKey] || rules[initial])?.id ?? null);
        const ovByKey: Record<string, DayOverrideMap> = {};
        const dayOverridesByKey = data.day_overrides_by_key || {};
        for (const k of Object.keys(byKey)) {
          ovByKey[k] = dayOverridesFromApi(dayOverridesByKey[k]);
        }
        setDayOvByKey(ovByKey);
        setDayOv(ovByKey[initialKey] || emptyDayOverrides());
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  // Switch which person-group's window is being edited (role and/or
  // boarding population — both share this one handler).
  const switchScope = (nextScope: AppliesTo, nextBoarding: BoardingScope = nextScope === 'students' ? boardingScope : 'all') => {
    // Keep the current combination's override drafts before switching.
    setDayOvByKey((prev) => ({ ...prev, [ruleKey(scope, boardingScope)]: dayOv }));
    setScope(nextScope);
    setBoardingScope(nextBoarding);
    const key = ruleKey(nextScope, nextBoarding);
    const rule = rulesByKey[key] || (nextBoarding === 'all' ? rulesByScope[nextScope] : undefined) || null;
    setForm(formFromRule(rule, nextScope, nextBoarding));
    setExistingId(rule?.id ?? null);
    setDayOv(dayOvByKey[key] || emptyDayOverrides());
    setToast(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setToast(null);

    try {
      // Only send weekdays that actually override something.
      const day_overrides = WEEKDAYS
        .filter((w) => dayOv[w.day]?.arrival_end_time || dayOv[w.day]?.late_threshold_minutes !== '')
        .map((w) => ({
          weekday: w.day,
          arrival_end_time: dayOv[w.day].arrival_end_time || null,
          late_threshold_minutes: dayOv[w.day].late_threshold_minutes === ''
            ? null
            : parseInt(dayOv[w.day].late_threshold_minutes, 10),
        }))
        .filter((o) => o.arrival_end_time || o.late_threshold_minutes != null);

      const res = await fetch('/api/attendance/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          applies_to: scope,
          boarding_scope: boardingScope,
          boarding_presence_validity_days: form.boarding_presence_validity_days === '' ? null : parseInt(form.boarding_presence_validity_days, 10),
          day_overrides,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('attendancePages.settings.saveFailed'));
      setExistingId(data.rule_id);
      const savedKey = ruleKey(scope, boardingScope);
      setRulesByKey((prev) => ({
        ...prev,
        [savedKey]: { ...(prev[savedKey] || {}), id: data.rule_id, ...form, applies_to: scope, boarding_scope: boardingScope } as AttendanceRule,
      }));
      // Remember this scope as configured so the badge + switching reflect it
      // (back-compat map — only the generic 'all'-boarding-scope rule per
      // role counts as "the" scope's window for the tab badge).
      if (boardingScope === 'all') {
        setRulesByScope((prev) => ({
          ...prev,
          [scope]: { ...(prev[scope] || {}), id: data.rule_id, ...form, applies_to: scope } as AttendanceRule,
        }));
      }
      setDayOvByKey((prev) => ({ ...prev, [savedKey]: dayOv }));
      setToast({ type: 'success', msg: boardingScope !== 'all' ? t('attendancePages.settings.savedBoard', { scope: scopeL(scope), board: boardL(boardingScope) }) : t('attendancePages.settings.saved', { scope: scopeL(scope) }) });
    } catch (err: any) {
      setToast({ type: 'error', msg: err.message || t('attendancePages.settings.failedToSave') });
    } finally {
      setSaving(false);
    }
  };

  const set = (key: string, value: any) => setForm((prev) => ({ ...prev, [key]: value }));

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="p-2 rounded-lg bg-indigo-100 dark:bg-indigo-900/30">
          <Settings className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">{t('attendancePages.settings.title')}</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {t('attendancePages.settings.subtitle')}
          </p>
        </div>
      </div>

      {/* Toast */}
      {toast && (
        <div
          className={`flex items-center gap-2 p-3 rounded-lg text-sm font-medium ${
            toast.type === 'success'
              ? 'bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-400'
              : 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-400'
          }`}
        >
          {toast.type === 'success' ? <CheckCircle className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
          {toast.msg}
        </div>
      )}

      {/* Section tabs. Every panel stays MOUNTED (just hidden) so unsaved edits survive switching tabs. */}
      <nav className="flex gap-1 overflow-x-auto border-b border-gray-200 dark:border-gray-700" role="tablist" aria-label={t('attendancePages.settings.sections')}>
        {SETTINGS_TABS.map((tb) => (
          <button
            key={tb.key} role="tab" aria-selected={tab === tb.key} id={`tab-${tb.key}`} aria-controls={`panel-${tb.key}`}
            onClick={() => selectTab(tb.key)}
            className={`px-3 py-2 text-sm font-medium whitespace-nowrap border-b-2 -mb-px transition-colors ${
              tab === tb.key
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'
            }`}
          >
            {t(`attendancePages.settings.tab.${tb.key}`)}
          </button>
        ))}
      </nav>

      <div hidden={tab !== 'schedule'} role="tabpanel" id="panel-schedule" aria-labelledby="tab-schedule" className="space-y-6">
      {/* Scope selector — configure each person group separately */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5 space-y-3">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white">{t('attendancePages.settings.who')}</h2>
        <p className="text-xs text-gray-500">
          {rich('attendancePages.settings.whoHelp', { learners: <strong>{scopeL('students')}</strong>, staff: <strong>{scopeL('teachers')}</strong>, everyone: <strong>{scopeL('all')}</strong> })}
          
        </p>
        <div className="flex flex-wrap gap-3">
          {(['students', 'teachers', 'all'] as const).map((opt) => {
            const configured = !!rulesByScope[opt];
            const active = scope === opt;
            return (
              <button
                key={opt}
                onClick={() => switchScope(opt)}
                className={`px-4 py-2 rounded-lg text-sm font-medium border transition-colors flex items-center gap-2 ${
                  active
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:border-indigo-400'
                }`}
              >
                {scopeL(opt)}
                {configured && (
                  <CheckCircle className={`w-3.5 h-3.5 ${active ? 'text-white' : 'text-green-500'}`} />
                )}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-gray-500">
          {rulesByScope[scope]
            ? t('attendancePages.settings.editing', { scope: scopeL(scope) })
            : t('attendancePages.settings.noWindow', { scope: scopeL(scope) })}
        </p>
      </div>

      </div>

      <div hidden={tab !== 'boarding'} role="tabpanel" id="panel-boarding" aria-labelledby="tab-boarding" className="space-y-6">
      {/* School boarding attendance policy: Daily punch / Reported once (school-level, own save) */}
      <BoardingPolicySettings />

      {/* Boarding population sub-selector (Phase 3/4) — learners only. A
          day-only or boarding-only rule is a SEPARATE rule row from the
          Everyone default for the same role, not a variant of it. */}
      {scope === 'students' && (
        <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5 space-y-3">
          <h2 className="text-base font-semibold text-gray-900 dark:text-white">{t('attendancePages.settings.dayVsBoarding')}</h2>
          <p className="text-xs text-gray-500">
            {rich('attendancePages.settings.dayVsBoardingHelp', { everyone: <strong>{scopeL('all')}</strong>, list: <a href="/students/list" className="underline">{t('attendancePages.settings.studentList')}</a> })}
            
            
            
          </p>
          <div className="flex flex-wrap gap-3">
            {(['all', 'boarding', 'day'] as const).map((opt) => {
              const configured = !!rulesByKey[ruleKey('students', opt)];
              const active = boardingScope === opt;
              return (
                <button
                  key={opt}
                  onClick={() => switchScope('students', opt)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium border transition-colors flex items-center gap-2 ${
                    active
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:border-indigo-400'
                  }`}
                >
                  {boardL(opt)}
                  {configured && <CheckCircle className={`w-3.5 h-3.5 ${active ? 'text-white' : 'text-green-500'}`} />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Boarding continuous-presence policy (Phase 4) — only offered on the
          boarding-only rule; meaningless anywhere else. */}
      {scope === 'students' && boardingScope === 'boarding' && (
        <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5 space-y-4">
          <h2 className="text-base font-semibold text-gray-900 dark:text-white">{t('attendancePages.settings.presencePolicy')}</h2>
          <p className="text-xs text-gray-500">
            {rich('attendancePages.settings.presenceHelp', { daily: <strong>{t('attendancePages.settings.mode.daily')}</strong>, continuous: <strong>{t('attendancePages.settings.mode.continuous')}</strong> })}
            
            
            
            
          </p>
          <div className="flex flex-wrap gap-3">
            {(['daily', 'continuous'] as const).map((opt) => (
              <button
                key={opt}
                onClick={() => set('boarding_presence_mode', opt)}
                className={`px-4 py-2 rounded-lg text-sm font-medium border transition-colors capitalize ${
                  form.boarding_presence_mode === opt
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:border-indigo-400'
                }`}
              >
                {t(`attendancePages.settings.modeBtn.${opt}`)}
              </button>
            ))}
          </div>
          {form.boarding_presence_mode === 'continuous' && (
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                {t('attendancePages.settings.validity')}
              </label>
              <input
                type="number"
                min={1}
                placeholder={t('attendancePages.settings.validityPlaceholder')}
                value={form.boarding_presence_validity_days}
                onChange={(e) => set('boarding_presence_validity_days', e.target.value)}
                className="w-full sm:w-72 px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
              />
              <p className="text-xs text-gray-500 mt-1">
                {t('attendancePages.settings.validityHelp')}
                
              </p>
            </div>
          )}
        </div>
      )}

      {scope === 'students' && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-gray-500">{t('attendancePages.settings.savedWithRule')}</p>
          <button onClick={handleSave} disabled={saving} className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-medium disabled:opacity-50">
            {saving ? t('attendancePages.settings.saving') : t('attendancePages.settings.saveRule')}
          </button>
        </div>
      )}
      </div>

      <div hidden={tab !== 'schedule'} role="tabpanel" aria-labelledby="tab-schedule" className="space-y-6">
      {/* Time Settings */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5 space-y-5">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2">
          <Clock className="w-4 h-4 text-indigo-500" />
          {t('attendancePages.settings.timeConfig', { scope: scopeL(scope) })}
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('attendancePages.settings.arrivalStart')}
            </label>
            <input
              type="time"
              value={form.arrival_start_time}
              onChange={(e) => set('arrival_start_time', e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
            />
            <p className="text-xs text-gray-500 mt-1">{t('attendancePages.settings.arrivalStartHelp')}</p>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('attendancePages.settings.arrivalEnd')}
            </label>
            <input
              type="time"
              value={form.arrival_end_time}
              onChange={(e) => set('arrival_end_time', e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
            />
            <p className="text-xs text-gray-500 mt-1">{t('attendancePages.settings.arrivalEndHelp')}</p>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('attendancePages.settings.lateThreshold')}
            </label>
            <input
              type="number"
              min={0}
              max={120}
              value={form.late_threshold_minutes}
              onChange={(e) => set('late_threshold_minutes', parseInt(e.target.value) || 0)}
              className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
            />
            <p className="text-xs text-gray-500 mt-1">
              {t('attendancePages.settings.lateThresholdHelp')}
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('attendancePages.settings.absenceCutoff')}
            </label>
            <input
              type="time"
              value={form.absence_cutoff_time}
              onChange={(e) => set('absence_cutoff_time', e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
            />
            <p className="text-xs text-gray-500 mt-1">
              {t('attendancePages.settings.absenceCutoffHelp')}
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('attendancePages.settings.closing')}
            </label>
            <input
              type="time"
              value={form.closing_time}
              onChange={(e) => set('closing_time', e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
            />
            <p className="text-xs text-gray-500 mt-1">{t('attendancePages.settings.closingHelp')}</p>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('attendancePages.settings.duplicate')}
            </label>
            <input
              type="number"
              min={0}
              max={60}
              value={form.ignore_duplicate_scans_within_minutes}
              onChange={(e) => set('ignore_duplicate_scans_within_minutes', parseInt(e.target.value) || 0)}
              className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
            />
            <p className="text-xs text-gray-500 mt-1">{t('attendancePages.settings.duplicateHelp')}</p>
          </div>
        </div>
      </div>

      {/* School days */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5 space-y-3">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white">{t('attendancePages.settings.schoolDays')}</h2>
        <p className="text-xs text-gray-500">{t('attendancePages.settings.schoolDaysHelp')}</p>
        <div className="flex flex-wrap gap-2">
          {[
            { label: 'Mon', bit: 1 }, { label: 'Tue', bit: 2 }, { label: 'Wed', bit: 4 },
            { label: 'Thu', bit: 8 }, { label: 'Fri', bit: 16 }, { label: 'Sat', bit: 32 }, { label: 'Sun', bit: 64 },
          ].map((d) => {
            const on = (form.weekday_mask & d.bit) !== 0;
            return (
              <button
                key={d.bit}
                type="button"
                onClick={() => set('weekday_mask', on ? (form.weekday_mask & ~d.bit) : (form.weekday_mask | d.bit))}
                className={`px-3 py-2 rounded-lg text-sm font-medium border transition-colors ${
                  on
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:border-indigo-400'
                }`}
              >
                {t(`attendancePages.settings.dshort.${d.bit}`)}
              </button>
            );
          })}
        </div>
        {form.weekday_mask === 0 && <p className="text-xs text-red-600">{t('attendancePages.settings.oneDay')}</p>}
      </div>

      {/* Per-weekday arrival overrides */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5 space-y-3">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2">
          <Clock className="w-4 h-4 text-indigo-500" />
          {t('attendancePages.settings.daySpecific', { scope: scopeL(scope) })}
        </h2>
        <p className="text-xs text-gray-500">
          {t('attendancePages.settings.daySpecificHelp')}
          
          
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-start text-xs text-gray-500 dark:text-gray-400">
                <th className="py-1.5 pr-3 font-medium">{t('attendancePages.settings.col.day')}</th>
                <th className="py-1.5 pr-3 font-medium">{t('attendancePages.settings.col.arrivalEnd')}</th>
                <th className="py-1.5 pr-3 font-medium">{t('attendancePages.settings.col.grace')}</th>
                <th className="py-1.5 font-medium">{t('attendancePages.settings.col.effective')}</th>
              </tr>
            </thead>
            <tbody>
              {WEEKDAYS.map((w) => {
                const ov = dayOv[w.day] || { arrival_end_time: '', late_threshold_minutes: '' };
                const overridden = !!(ov.arrival_end_time || ov.late_threshold_minutes !== '');
                const effEnd = ov.arrival_end_time || form.arrival_end_time || '—';
                const effGrace = ov.late_threshold_minutes !== '' ? ov.late_threshold_minutes : String(form.late_threshold_minutes);
                return (
                  <tr key={w.day} className="border-t border-gray-100 dark:border-gray-700">
                    <td className="py-2 pr-3 font-medium text-gray-700 dark:text-gray-300 whitespace-nowrap">
                      {t(`attendancePages.settings.day.${w.day}`)}
                      {overridden && <span className="ms-2 text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300">{t('attendancePages.settings.override')}</span>}
                    </td>
                    <td className="py-2 pr-3">
                      <input
                        type="time"
                        value={ov.arrival_end_time}
                        onChange={(e) => setDayOv((prev) => ({ ...prev, [w.day]: { ...prev[w.day], arrival_end_time: e.target.value } }))}
                        className="w-32 px-2 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                      />
                    </td>
                    <td className="py-2 pr-3">
                      <input
                        type="number"
                        min={0}
                        max={600}
                        placeholder="—"
                        value={ov.late_threshold_minutes}
                        onChange={(e) => setDayOv((prev) => ({ ...prev, [w.day]: { ...prev[w.day], late_threshold_minutes: e.target.value } }))}
                        className="w-20 px-2 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                      />
                    </td>
                    <td className="py-2 text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                      {t('attendancePages.settings.lateAfter', { time: digits(effEnd), grace: effGrace !== '0' ? t('attendancePages.settings.graceMin', { n: effGrace }) : '' })}
                      {overridden && (
                        <button
                          type="button"
                          onClick={() => setDayOv((prev) => ({ ...prev, [w.day]: { arrival_end_time: '', late_threshold_minutes: '' } }))}
                          className="ms-2 text-red-500 hover:text-red-600 underline"
                        >
                          {t('attendancePages.settings.clear')}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-gray-400 dark:text-gray-500">{t('attendancePages.settings.savedTogether', { scope: scopeL(scope) })}</p>
      </div>

      {/* Rule label (this scope) */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5 space-y-4">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white">{t('attendancePages.settings.ruleDetails', { scope: scopeL(scope) })}</h2>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('attendancePages.settings.ruleName')}
          </label>
          <input
            type="text"
            value={form.rule_name}
            onChange={(e) => set('rule_name', e.target.value)}
            placeholder={t('attendancePages.settings.ruleNamePlaceholder')}
            className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('attendancePages.settings.description')}
          </label>
          <textarea
            value={form.rule_description}
            onChange={(e) => set('rule_description', e.target.value)}
            rows={2}
            placeholder={t('attendancePages.settings.descriptionPlaceholder')}
            className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent resize-none"
          />
        </div>
      </div>

      {/* Save (time + scope rules) */}
      <div className="flex justify-end">
        <button
          onClick={handleSave}
          disabled={saving}
          className="flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-medium text-sm disabled:opacity-50 transition-colors"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {saving ? t('attendancePages.settings.savingDots') : existingId ? t('attendancePages.settings.update', { scope: scopeL(scope) }) : t('attendancePages.settings.save', { scope: scopeL(scope) })}
        </button>
      </div>

      </div>

      <div hidden={tab !== 'sms'} role="tabpanel" id="panel-sms" aria-labelledby="tab-sms" className="space-y-6">
        {/* Attendance SMS / notification policies (own CRUD) */}
        <AttendanceSmsPolicies />

        {/* Quiet hours — punches in this window never text a parent (own save) */}
        <SmsQuietHoursSettings />
      </div>

      <div hidden={tab !== 'devices'} role="tabpanel" id="panel-devices" aria-labelledby="tab-devices" className="space-y-6">
        {/* Device time policy (own save) */}
        <DeviceTimePolicySettings />

        {/* Live popup configuration (own save) */}
        <LivePopupSettings />
      </div>

      <div hidden={tab !== 'lessons'} role="tabpanel" id="panel-lessons" aria-labelledby="tab-lessons" className="space-y-6">
        {/* Lesson (timetable) attendance policy + device scopes (own save) */}
        <LessonAttendanceSettings />
      </div>

      <div hidden={tab !== 'predictions'} role="tabpanel" id="panel-predictions" aria-labelledby="tab-predictions" className="space-y-6">
        {/* Limits used by the attendance predictions (own save) */}
        <PredictionSettings />
      </div>

      <div hidden={tab !== 'display'} role="tabpanel" id="panel-display" aria-labelledby="tab-display" className="space-y-6">
        {/* Attendance Logs table row density (own save) */}
        <LogsDisplaySettings />
      </div>
    </div>
  );
}
