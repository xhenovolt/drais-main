'use client';
/** A picture that takes its turn on the page: an upload, or the learner photo / school logo. */
import React from 'react';
import type { DRCEPictureSection as Section, DRCEDataContext, DRCESection } from '@/lib/drce/schema';
import { resolveBinding } from '@/lib/drce/bindingResolver';
import { MediaImg } from '@/components/media/MediaImg';

export function PictureSection({ section, ctx, editor }: { section: Section; ctx: DRCEDataContext; editor?: boolean }) {
  if (!section.visible) return null;
  const st = section.style ?? {};
  const src = (section.binding ? resolveBinding(section.binding, ctx) : '') || section.src;
  const w = st.width ?? 120, h = st.height ?? 120;
  const radius = st.mask === 'circle' ? '50%' : st.mask === 'rounded' ? Math.min(w, h) * 0.14 : undefined;
  const border = st.borderWidth ? `${st.borderWidth}px solid ${st.borderColor ?? '#111827'}` : undefined;
  if (!src && !editor) return null;
  return (
    <div style={{ display: 'flex', justifyContent: st.align === 'left' ? 'flex-start' : st.align === 'right' ? 'flex-end' : 'center' }}>
      {src ? (
        <MediaImg src={src} alt={section.alt ?? ''}
          style={{ width: w, height: h, maxWidth: '100%', objectFit: st.fit === 'stretch' ? 'fill' : st.fit ?? 'contain', borderRadius: radius, border, display: 'block' }} />
      ) : (
        <div style={{ width: w, height: h, borderRadius: radius, border: border ?? '1.5px dashed #a5b4fc', background: 'rgba(99,102,241,0.07)', color: '#6366f1', fontSize: 11, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
          {section.binding === 'student.photoUrl' ? 'Learner photo' : section.binding === 'meta.logoUrl' ? 'School logo' : 'Picture'}
        </div>
      )}
    </div>
  );
}

export function defaultPicture(): Omit<DRCESection, 'id' | 'order'> {
  return { type: 'picture', visible: true, src: '', style: { width: 120, height: 120, fit: 'contain', align: 'center', mask: 'none' } } as Omit<DRCESection, 'id' | 'order'>;
}
