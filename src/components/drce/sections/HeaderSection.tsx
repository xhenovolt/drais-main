// src/components/drce/sections/HeaderSection.tsx
'use client';

import React from 'react';
import Image from 'next/image';
import { MediaImg } from '@/components/media/MediaImg';
import type { DRCEHeaderSection, DRCETheme, DRCEHeaderComponentStyle } from '@/lib/drce/schema';
import { resolveHeaderStyle } from '@/lib/drce/styleResolver';
import type { DRCERenderContext } from '../types';
import { partOf } from '@/lib/drce/parts';
import { Loose, looseMark, pieceMark, type Piece } from './Loose';

interface Props {
  section: DRCEHeaderSection;
  theme: DRCETheme;
  ctx: DRCERenderContext;
}

// Resolve component style with defaults
function resolveComponentStyle(
  componentStyle: DRCEHeaderComponentStyle | undefined,
  theme: DRCETheme,
): React.CSSProperties {
  if (!componentStyle) return {};

  return {
    padding: componentStyle.padding,
    margin: componentStyle.margin,
    background: componentStyle.background,
    fontSize: componentStyle.fontSize !== undefined ? componentStyle.fontSize : 'inherit',
    color: componentStyle.color ?? 'inherit',
    fontWeight: componentStyle.fontWeight,
    textAlign: componentStyle.align as any,
    ...(componentStyle.border?.enabled && {
      border: `${componentStyle.border.width}px ${componentStyle.border.style} ${componentStyle.border.color}`,
      borderRadius: componentStyle.border.radius,
    }),
  };
}

/** Leave out what is not set, so it cannot undo the look underneath. */
const setOnly = (css: React.CSSProperties) => Object.fromEntries(Object.entries(css).filter(([, v]) => v !== undefined && v !== 'inherit')) as React.CSSProperties;

function renderComponent(
  id: string,
  content: React.ReactNode,
  componentStyle: DRCEHeaderComponentStyle | undefined,
  theme: DRCETheme,
) {
  if (!content) return null;

  const style = resolveComponentStyle(componentStyle, theme);
  const position = componentStyle?.position ?? 'auto';

  return (
    <div key={id} style={{ ...style, gridArea: position !== 'auto' ? position : undefined }}>
      {content}
    </div>
  );
}

export function HeaderSection({ section, theme, ctx }: Props) {
  if (!section.visible) return null;

  const containerStyle = resolveHeaderStyle(section.style);
  const { school, language = 'en', isRTL = false } = ctx;
  const gap = section.style.gap ?? 12;

  // Determine what components should be visible
  const showLogo = section.style.showLogo !== false;
  const showName = section.style.showName !== false;
  const showArabicName = section.style.showArabicName !== false && school.arabic_name;
  const showAddress = section.style.showAddress !== false && school.address;
  const showContact = section.style.showContact !== false && school.contact;
  const showCentreNo = section.style.showCentreNo !== false && school.center_no;
  const showRegistrationNo = section.style.showRegistrationNo !== false && school.registration_no;

  // Each piece can be picked, changed, hidden and (in the designer) grabbed.
  const editor = ctx.editor === true;
  const piece = (key: string, text: string) => { const v = partOf(section, `school:${key}`, text, editor); return { ...v, attrs: { ...v.attrs, ...pieceMark(`school:${key}`, editor) } }; };
  const P = {
    logo: piece('logo', ''), name: piece('name', school.name ?? ''), arabic: piece('arabic', school.arabic_name ?? ''), address: piece('address', school.address ?? ''),
    contact: piece('contact', school.contact ?? ''), centre: piece('centre', `Centre: ${school.center_no ?? ''}`), reg: piece('reg', `Reg: ${school.registration_no ?? ''}`),
  };

  // Render logo component
  const logoImg = showLogo ? (
    school.logo_url ? (
      <MediaImg
        {...P.logo.attrs}
        src={school.logo_url}
        alt="School Logo"
        width={section.style.logoWidth ?? 64}
        height={section.style.logoHeight ?? 64}
        style={{
          maxHeight: section.style.logoHeight ?? 64,
          objectFit: 'contain',
          width: 'auto',
          ...P.logo.css,
        }}
      />
    ) : (
      <div
        {...P.logo.attrs}
        style={{
          width: section.style.logoWidth ?? 64,
          height: section.style.logoHeight ?? 64,
          borderRadius: 4,
          background: theme.primaryColor,
          opacity: 0.15,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 24,
          ...P.logo.css,
        }}
      >
        🏫
      </div>
    )
  ) : null;

  if (section.frame?.loose) {
    const st = section.style, b = theme.baseFontSize, big = st.layout === 'left-logo', grey: React.CSSProperties = { fontSize: b - 1, color: '#666' };
    const strong: React.CSSProperties = { fontSize: b + 1, fontWeight: 'bold', fontStyle: 'italic' };
    const middle = big || st.layout === 'flex-grid' || st.layout === 'custom' ? undefined : 'center' as const, end = big ? undefined : 'right' as const;
    // The mark for grabbing is on the placed box, so the words themselves only carry the mark for picking.
    const words = (v: { text: string; css: React.CSSProperties; attrs: Record<string, string> }, own: DRCEHeaderComponentStyle | undefined, css: React.CSSProperties) => {
      const { 'data-drce-piece': _p, ...attrs } = v.attrs;
      return <div {...attrs} style={{ ...css, ...setOnly(resolveComponentStyle(own, theme)), ...v.css }}>{v.text}</div>;
    };
    const pieces: Piece[] = [];
    if (logoImg) pieces.push({ key: 'school:logo', node: React.cloneElement(logoImg as React.ReactElement<Record<string, unknown>>, { 'data-drce-piece': undefined }) });
    if (showName && school.name) pieces.push({ key: 'school:name', node: words(P.name, st.nameStyle, { fontWeight: 'bold', fontSize: b + (big ? 10 : 2), color: theme.primaryColor, textAlign: middle }) });
    if (showArabicName) pieces.push({ key: 'school:arabic', node: words(P.arabic, st.arabicNameStyle, { fontSize: b, color: theme.primaryColor, direction: 'rtl', textAlign: middle }) });
    if (showAddress) pieces.push({ key: 'school:address', node: words(P.address, st.addressStyle, { ...(big ? strong : grey), textAlign: middle }) });
    if (showContact) pieces.push({ key: 'school:contact', node: words(P.contact, st.contactStyle, { ...(big ? strong : grey), textAlign: end }) });
    if (showCentreNo) pieces.push({ key: 'school:centre', node: words(P.centre, st.centreNoStyle, { ...grey, textAlign: end }) });
    if (showRegistrationNo) pieces.push({ key: 'school:reg', node: words(P.reg, st.registrationNoStyle, { ...grey, textAlign: end }) });
    return <Loose section={section} pieces={pieces} editor={editor} style={{ ...containerStyle, display: 'block' }} />;
  }

  // Handle traditional layouts (backward compatibility)
  if (
    section.style.layout === 'centered' ||
    section.style.layout === 'left-logo' ||
    section.style.layout === 'three-column'
  ) {
    if (section.style.layout === 'centered') {
      return (
        <div {...looseMark(editor)} style={{ ...containerStyle, direction: isRTL ? 'rtl' : 'ltr' }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%', gap: 4 }}>
            {logoImg && <div>{logoImg}</div>}
            <div style={{ textAlign: 'center' }}>
              {showName && language === 'en' && (
                <div {...P.name.attrs}
                  style={{
                    fontWeight: 'bold',
                    fontSize: theme.baseFontSize + 2,
                    color: theme.primaryColor,
                    ...resolveComponentStyle(section.style.nameStyle, theme), ...P.name.css }}
                >
                  {P.name.text}
                </div>
              )}
              {showArabicName && language === 'ar' && (
                <div {...P.arabic.attrs}
                  style={{
                    fontWeight: 'bold',
                    fontSize: theme.baseFontSize + 2,
                    color: theme.primaryColor,
                    direction: 'rtl',
                    fontFamily: 'Noto Naskh Arabic, serif',
                    ...resolveComponentStyle(section.style.arabicNameStyle, theme), ...P.arabic.css }}
                >
                  {P.arabic.text}
                </div>
              )}
              {/* Show both if we have both and template allows */}
              {showName && showArabicName && language === 'en' && school.arabic_name && (
                <div {...P.arabic.attrs}
                  style={{
                    fontSize: theme.baseFontSize,
                    color: theme.primaryColor,
                    direction: 'rtl',
                    fontFamily: 'Noto Naskh Arabic, serif',
                    ...resolveComponentStyle(section.style.arabicNameStyle, theme), ...P.arabic.css }}
                >
                  {P.arabic.text}
                </div>
              )}
              {showAddress && (
                <div {...P.address.attrs}
                  style={{
                    fontSize: theme.baseFontSize - 1,
                    color: '#666',
                    direction: isRTL ? 'rtl' : 'ltr',
                    ...resolveComponentStyle(section.style.addressStyle, theme), ...P.address.css }}
                >
                  {P.address.text}
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    if (section.style.layout === 'left-logo') {
      return (
        <div {...looseMark(editor)} style={containerStyle}>
          <div style={{ flex: '4', paddingRight: 12 }}>
            {showName && (
              <div {...P.name.attrs}
                style={{
                  fontWeight: 'bold',
                  fontSize: theme.baseFontSize + 10,
                  color: theme.primaryColor,
                  margin: 0,
                  ...resolveComponentStyle(section.style.nameStyle, theme), ...P.name.css }}
              >
                {P.name.text}
              </div>
            )}
            {showArabicName && (
              <div {...P.arabic.attrs}
                style={{
                  fontSize: theme.baseFontSize,
                  color: theme.primaryColor,
                  direction: 'rtl',
                  ...resolveComponentStyle(section.style.arabicNameStyle, theme), ...P.arabic.css }}
              >
                {P.arabic.text}
              </div>
            )}
            {showAddress && (
              <div {...P.address.attrs}
                style={{
                  fontSize: theme.baseFontSize + 1,
                  fontWeight: 'bold',
                  fontStyle: 'italic',
                  margin: '2px 0',
                  ...resolveComponentStyle(section.style.addressStyle, theme), ...P.address.css }}
              >
                {P.address.text}
              </div>
            )}
            {showContact && (
              <div {...P.contact.attrs}
                style={{
                  fontSize: theme.baseFontSize + 1,
                  fontWeight: 'bold',
                  fontStyle: 'italic',
                  margin: '2px 0',
                  ...resolveComponentStyle(section.style.contactStyle, theme), ...P.contact.css }}
              >
                {P.contact.text}
              </div>
            )}
          </div>
          <div style={{ flex: '0 0 auto', textAlign: 'right' }}>
            {logoImg}
          </div>
        </div>
      );
    }

    // three-column (default)
    return (
      <div {...looseMark(editor)} style={containerStyle}>
        <div style={{ flex: '0 0 auto' }}>
          {logoImg}
        </div>
        <div style={{ flex: 1, textAlign: 'center', padding: '0 12px' }}>
          {showName && (
            <div {...P.name.attrs}
              style={{
                fontWeight: 'bold',
                fontSize: theme.baseFontSize + 2,
                color: theme.primaryColor,
                ...resolveComponentStyle(section.style.nameStyle, theme), ...P.name.css }}
            >
              {P.name.text}
            </div>
          )}
          {showArabicName && (
            <div {...P.arabic.attrs}
              style={{
                fontSize: theme.baseFontSize,
                color: theme.primaryColor,
                direction: 'rtl',
                ...resolveComponentStyle(section.style.arabicNameStyle, theme), ...P.arabic.css }}
            >
              {P.arabic.text}
            </div>
          )}
          {showAddress && (
            <div {...P.address.attrs}
              style={{
                fontSize: theme.baseFontSize - 1,
                color: '#666',
                ...resolveComponentStyle(section.style.addressStyle, theme), ...P.address.css }}
            >
              {P.address.text}
            </div>
          )}
        </div>
        <div style={{ flex: '0 0 auto', textAlign: 'right', fontSize: theme.baseFontSize - 1, color: '#666' }}>
          {showContact && school.contact && <div {...P.contact.attrs} style={P.contact.css}>{P.contact.text}</div>}
          {showCentreNo && school.center_no && <div {...P.centre.attrs} style={P.centre.css}>{P.centre.text}</div>}
          {showRegistrationNo && school.registration_no && <div {...P.reg.attrs} style={P.reg.css}>{P.reg.text}</div>}
        </div>
      </div>
    );
  }

  // flex-grid layout: allows custom positioning of each component
  if (section.style.layout === 'flex-grid' || section.style.layout === 'custom') {
    return (
      <div
        {...looseMark(editor)}
        style={{
          ...containerStyle,
          display: 'flex',
          flexWrap: 'wrap',
          gap: `${gap}px`,
          alignItems: 'flex-start',
          ...(section.style.headerBorder?.enabled && {
            border: `${section.style.headerBorder.width}px ${section.style.headerBorder.style} ${section.style.headerBorder.color}`,
            borderRadius: section.style.headerBorder.radius,
            padding: '12px',
          }),
        }}
      >
        {/* Logo */}
        {logoImg && (
          <div
            style={{
              order: section.style.logoStyle?.position === 'right' ? 3 : 1,
              ...resolveComponentStyle(section.style.logoStyle, theme),
            }}
          >
            {logoImg}
          </div>
        )}

        {/* Name + Arabic + Address (center column) */}
        <div
          style={{
            flex: 1,
            minWidth: 200,
            order: section.style.nameStyle?.position === 'right' ? 3 : 2,
          }}
        >
          {showName && (
            <div {...P.name.attrs}
              style={{
                fontWeight: 'bold',
                fontSize: theme.baseFontSize + 2,
                color: theme.primaryColor,
                ...resolveComponentStyle(section.style.nameStyle, theme), ...P.name.css }}
            >
              {P.name.text}
            </div>
          )}
          {showArabicName && (
            <div {...P.arabic.attrs}
              style={{
                fontSize: theme.baseFontSize,
                color: theme.primaryColor,
                direction: 'rtl',
                marginTop: 4,
                ...resolveComponentStyle(section.style.arabicNameStyle, theme), ...P.arabic.css }}
            >
              {P.arabic.text}
            </div>
          )}
          {showAddress && (
            <div {...P.address.attrs}
              style={{
                fontSize: theme.baseFontSize - 1,
                color: '#666',
                marginTop: 4,
                ...resolveComponentStyle(section.style.addressStyle, theme), ...P.address.css }}
            >
              {P.address.text}
            </div>
          )}
        </div>

        {/* Contact info (right column) */}
        <div
          style={{
            order: 3,
            minWidth: 100,
            textAlign: 'right',
            fontSize: theme.baseFontSize - 1,
            color: '#666',
          }}
        >
          {showContact && school.contact && (
            <div {...P.contact.attrs} style={{ ...resolveComponentStyle(section.style.contactStyle, theme), ...P.contact.css }}>
              {P.contact.text}
            </div>
          )}
          {showCentreNo && school.center_no && (
            <div {...P.centre.attrs} style={{ ...resolveComponentStyle(section.style.centreNoStyle, theme), ...P.centre.css }}>
              {P.centre.text}
            </div>
          )}
          {showRegistrationNo && school.registration_no && (
            <div {...P.reg.attrs} style={{ ...resolveComponentStyle(section.style.registrationNoStyle, theme), ...P.reg.css }}>
              {P.reg.text}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Fallback to three-column
  return (
    <div {...looseMark(editor)} style={containerStyle}>
      <div style={{ flex: '0 0 auto' }}>{logoImg}</div>
      <div style={{ flex: 1, textAlign: 'center', padding: '0 12px' }}>
        {showName && (
          <div {...P.name.attrs} style={{ fontWeight: 'bold', fontSize: theme.baseFontSize + 2, color: theme.primaryColor, ...P.name.css }}>
            {P.name.text}
          </div>
        )}
      </div>
    </div>
  );
}
