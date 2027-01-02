import { showToast } from '@/lib/toast';

/** Upload a picture and give back its address; says why when it cannot. */
export async function uploadPicture(file: File): Promise<string | null> {
  try {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('folder', 'drais/drce-images');
    const res = await fetch('/api/upload', { method: 'POST', body: fd });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.success && data.url) return data.url as string;
    showToast('error', data?.error ?? 'The picture was not uploaded. Try again.');
  } catch {
    showToast('error', 'The picture was not uploaded. Check the internet connection and try again.');
  }
  return null;
}
