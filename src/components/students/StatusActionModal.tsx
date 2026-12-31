import React from 'react';
import { Dialog, Transition } from '@headlessui/react';
import { X, Download, Printer, Mail, MessageCircle } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { statusLetterHtml, statusLetterText, statusLetterTitle, type StatusLetter } from '@/lib/letters/status-letter';

interface StudentBrief {
  id: number;
  first_name?: string;
  last_name?: string;
  admission_no?: string;
  class_name?: string;
  photo_url?: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  student: StudentBrief | null;
  action: 'suspend' | 'expel' | null;
  onCompleted?: (res: any) => void;
}

const API_BASE = '/api';

const formatDate = (d?: string) => (d ? new Date(d).toLocaleDateString('en-GB') : '');

const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local

const FIELD = 'mt-1 block w-full rounded-lg border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-sm';
const BUTTON = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50';
const PRIMARY = `${BUTTON} bg-indigo-600 text-white hover:bg-indigo-700`;
const DANGER = `${BUTTON} bg-red-600 text-white hover:bg-red-700`;
const SECONDARY = `${BUTTON} border border-gray-300 dark:border-slate-600 hover:bg-gray-50 dark:hover:bg-slate-700`;

export function StatusActionModal({ open, onClose, student, action, onCompleted }: Props) {
   const { t } = useI18n();
   const [suspendFrom, setSuspendFrom] = React.useState<string>('');
   const [returnDate, setReturnDate] = React.useState<string>('');
   const [suspendReason, setSuspendReason] = React.useState<string>('');
   const [effectiveDate, setEffectiveDate] = React.useState<string>('');
   const [expelReason, setExpelReason] = React.useState<string>('');
   const [permanent, setPermanent] = React.useState<boolean>(false);
   const [previewHtml, setPreviewHtml] = React.useState<string>('');
   const [loading, setLoading] = React.useState(false);
   const [saved, setSaved] = React.useState(false);
   const [error, setError] = React.useState('');
   const [schoolConfig, setSchoolConfig] = React.useState<any>({
     name: '',
     address: '',
     logo: '/uploads/logo.png',
     principal: 'Principal / Headteacher'
   });
 
   // Fetch school configuration on mount
   React.useEffect(() => {
     const fetchSchoolConfig = async () => {
       try {
         const response = await fetch('/api/school-config');
         if (response.ok) {
           const data = await response.json();
           const school = data.school || data.data;
           if (school) {
             setSchoolConfig({
               name: school.name || school.school_name || '',
               address: [school.address, (school.contact?.phone || school.phone) && `Phone: ${school.contact?.phone || school.phone}`].filter(Boolean).join(' • '),
               logo: school.branding?.logo || '/uploads/logo.png',
               principal: school.principal?.name || school.principal?.title || 'Principal / Headteacher'
             });
           }
         }
       } catch (err) {
         console.warn('Could not fetch school config:', err);
       }
     };
     
     if (open) {
       fetchSchoolConfig();
     }
   }, [open]);
 
   React.useEffect(() => {
     // reset when opening
     if (open) {
       setSuspendFrom(today());
       setReturnDate('');
       setSuspendReason('');
       setEffectiveDate(today());
       setExpelReason('');
       setPermanent(false);
       setPreviewHtml('');
       setSaved(false);
       setError('');
     }
   }, [open, action, student]);
 
   if (!open || !student || !action) return null;
 
   const letter = (): StatusLetter => ({
     action,
     studentName: `${student.first_name ?? ''} ${student.last_name ?? ''}`.trim(),
     admissionNo: student.admission_no,
     className: student.class_name,
     date: formatDate(new Date().toISOString()),
     from: formatDate(action === 'suspend' ? suspendFrom : effectiveDate),
     returnDate: formatDate(returnDate),
     reason: action === 'suspend' ? suspendReason : expelReason,
     permanent,
     school: {
       name: schoolConfig.name,
       address: schoolConfig.address,
       // Absolute, so the logo still shows in a downloaded letter.
       logoUrl: schoolConfig.logo ? new URL(schoolConfig.logo, window.location.origin).href : undefined,
       signatory: schoolConfig.principal,
     },
   });
 
   const buildPreview = () => setPreviewHtml(statusLetterHtml(letter()));
 
   const submitAction = async () => {
     setLoading(true);
     setError('');
     try {
       const payload: any = {
         student_id: student.id,
         action: action === 'suspend' ? 'suspended' : 'expelled',
         details: {}
       };
       if (action === 'suspend') {
         payload.details = {
           start_date: suspendFrom || null,
           return_date: returnDate || null,
           reason: suspendReason || null,
           permanent: false
         };
       } else {
         payload.details = {
           effective_date: effectiveDate || null,
           reason: expelReason || null,
           permanent: permanent ? 1 : 0
         };
       }
 
       const res = await fetch(`${API_BASE}/students/status-action`, {
         method: 'POST',
         headers: { 'Content-Type': 'application/json' },
         body: JSON.stringify(payload)
       });
       const data = await res.json();
       if (res.ok && data.success) {
         setSaved(true);
         if (onCompleted) onCompleted({ success: true, data });
       } else {
         setError(data.error || t('students.statusAction.failed'));
         if (onCompleted) onCompleted({ success: false, error: data.error || 'Failed' });
       }
     } catch (err: any) {
       setError(t('students.statusAction.failed'));
       if (onCompleted) onCompleted({ success: false, error: err.message });
     } finally {
       setLoading(false);
     }
   };
 
   const openPreviewWindow = () => {
     const w = window.open('', '_blank');
     if (!w) return;
     w.document.open();
     w.document.write(statusLetterHtml(letter()));
     w.document.close();
     w.focus();
     setTimeout(() => w.print(), 400);
   };
 
   const downloadLetter = () => {
     const url = URL.createObjectURL(new Blob([statusLetterHtml(letter())], { type: 'text/html' }));
     const a = document.createElement('a');
     a.href = url;
     a.download = `letter_${student.id}.html`;
     document.body.appendChild(a);
     a.click();
     a.remove();
     setTimeout(() => URL.revokeObjectURL(url), 1000);
   };
 
   // The letter's words are sent, not a link: it is not stored anywhere to link to.
   const sendWhatsApp = () => {
     window.open(`https://wa.me/?text=${encodeURIComponent(statusLetterText(letter()))}`, '_blank');
   };
 
   const sendEmail = () => {
     const l = letter();
     window.location.href = `mailto:?subject=${encodeURIComponent(`${statusLetterTitle(l)} - ${l.studentName}`)}&body=${encodeURIComponent(statusLetterText(l))}`;
   };
 
   return (
     <Transition show={open} as={React.Fragment}>
       <Dialog as="div" className="relative z-50" onClose={onClose}>
         <div className="modal-overlay fixed inset-0 bg-black/40" aria-hidden />
         <div className="fixed inset-0 overflow-y-auto p-4">
           <div className="mx-auto max-w-3xl">
             <Dialog.Panel className="modal-panel bg-white dark:bg-slate-800 rounded-2xl shadow-xl p-6 max-h-[90vh] overflow-auto">
               <div className="flex items-start justify-between">
                 <h3 className="text-lg font-semibold">
                   {t(action === 'suspend' ? 'students.statusAction.suspend' : 'students.statusAction.expel')}
                 </h3>
                 <button onClick={onClose} className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-slate-700">
                   <X className="w-5 h-5" />
                 </button>
               </div>
 
               <div className="mt-4 space-y-4">
                 <div className="text-sm text-gray-700 dark:text-gray-200">
                   <strong>{student.first_name} {student.last_name}</strong> — {student.admission_no || '—'} • {student.class_name || '—'}
                 </div>
 
                 {action === 'suspend' && (
                   <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                     <div>
                       <label className="text-xs text-gray-500">{t('students.statusAction.start')}</label>
                       <input type="date" className={FIELD} value={suspendFrom} onChange={e => setSuspendFrom(e.target.value)} />
                     </div>
                     <div>
                       <label className="text-xs text-gray-500">{t('students.statusAction.return')}</label>
                       <input type="date" className={FIELD} value={returnDate} onChange={e => setReturnDate(e.target.value)} />
                     </div>
                     <div>
                       <label className="text-xs text-gray-500">{t('students.statusAction.reason')}</label>
                       <input className={FIELD} value={suspendReason} onChange={e => setSuspendReason(e.target.value)} />
                     </div>
                   </div>
                 )}
 
                 {action === 'expel' && (
                   <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                     <div>
                       <label className="text-xs text-gray-500">{t('students.statusAction.effective')}</label>
                       <input type="date" className={FIELD} value={effectiveDate} onChange={e => setEffectiveDate(e.target.value)} />
                     </div>
                     <div>
                       <label className="text-xs text-gray-500">{t('students.statusAction.permanent')}</label>
                       <div className="mt-1">
                         <label className="inline-flex items-center gap-2">
                           <input type="checkbox" checked={permanent} onChange={(e) => setPermanent(e.target.checked)} />
                           <span className="text-sm">{t('students.statusAction.barred')}</span>
                         </label>
                       </div>
                     </div>
                     <div>
                       <label className="text-xs text-gray-500">{t('students.statusAction.reason')}</label>
                       <input className={FIELD} value={expelReason} onChange={e => setExpelReason(e.target.value)} />
                     </div>
                   </div>
                 )}
 
                 <div className="flex flex-wrap items-center gap-3">
                   <button onClick={() => { buildPreview(); }} className={SECONDARY}>{t('students.statusAction.preview')}</button>
                   <button
                     onClick={async () => {
                       buildPreview();
                       await submitAction();
                     }}
                     className={action === 'expel' ? DANGER : PRIMARY}
                     disabled={loading || saved}
                   >
                     {loading ? t('students.statusAction.saving') : saved ? t('students.statusAction.saved') : t(action === 'suspend' ? 'students.statusAction.suspend' : 'students.statusAction.expel')}
                   </button>
                   <>
                     <button onClick={openPreviewWindow} className={SECONDARY}><Printer className="w-4 h-4" /> {t('students.statusAction.print')}</button>
                     <button onClick={downloadLetter} className={SECONDARY}><Download className="w-4 h-4" /> {t('students.statusAction.download')}</button>
                     <button onClick={sendWhatsApp} className={SECONDARY}><MessageCircle className="w-4 h-4" /> {t('students.statusAction.whatsapp')}</button>
                     <button onClick={sendEmail} className={SECONDARY}><Mail className="w-4 h-4" /> {t('students.statusAction.email')}</button>
                   </>
                 </div>
 
                 {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
                 {saved && <p role="status" className="text-sm text-green-700 dark:text-green-400">{t('students.statusAction.savedHint')}</p>}
 
                 <div className="mt-4">
                   <h4 className="text-sm font-semibold mb-2">{t('students.statusAction.letterPreview')}</h4>
                   {previewHtml
                     ? <iframe title={t('students.statusAction.letterPreview')} sandbox="" srcDoc={previewHtml} className="w-full h-96 border rounded bg-white" />
                     : <p className="text-sm italic text-gray-500">{t('students.statusAction.noPreview')}</p>}
                 </div>
               </div>
             </Dialog.Panel>
           </div>
         </div>
       </Dialog>
     </Transition>
   );
 }
 
 // keep default export for compatibility with other imports
 export default StatusActionModal;
