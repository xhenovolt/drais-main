/**
 * The report design a school has chosen, for readers who are not staff: a
 * parent in the portal and someone checking a printed QR code. They must see
 * the same report the school prints, so both use this and not a built-in design.
 */
import { query } from '@/lib/db';
import { resolveBuiltInDocument } from '@/lib/drce/builtin-resolver';
import { parseDRCERow, type DRCEDocument, type DVCFDocumentRow } from '@/lib/drce/schema';

const COLS = `d.id, d.school_id, d.document_type, d.name, d.description, d.schema_json,
  d.schema_version, d.is_default, d.template_key, d.created_at, d.updated_at`;

/** null when the school has not chosen one; the caller then uses its built-in design. */
export async function loadActiveReportDocument(schoolId: number): Promise<DRCEDocument | null> {
  try {
    const rows = (await query(
      `SELECT ${COLS} FROM dvcf_active_documents a
         JOIN dvcf_documents d ON d.id = a.document_id AND (d.school_id IS NULL OR d.school_id = ?)
        WHERE a.school_id = ? AND a.document_type = 'report_card' LIMIT 1`,
      [schoolId, schoolId],
    )) as DVCFDocumentRow[];
    return rows.length ? parseDRCERow(rows[0]) : null;
  } catch (e) {
    console.error('[reports] chosen design could not be read:', (e as Error)?.message);
    return null;
  }
}

/** The designs that the report's own profiles ask for, by design number. One that is gone is left out. */
export async function loadSetupDocuments(schoolId: number, snapshot: { setup?: unknown }): Promise<Record<string, DRCEDocument>> {
  const profiles = Object.values((snapshot.setup as { profiles?: Record<string, { templateId?: string | null }> } | undefined)?.profiles ?? {});
  const wanted = [...new Set(profiles.map(p => p.templateId).filter((t): t is string => !!t))];
  const out: Record<string, DRCEDocument> = {};
  for (const id of wanted) {
    try {
      if (/^\d+$/.test(id)) {
        const rows = (await query(`SELECT ${COLS} FROM dvcf_documents d WHERE d.id = ? AND (d.school_id IS NULL OR d.school_id = ?) LIMIT 1`, [id, schoolId])) as DVCFDocumentRow[];
        if (rows.length) out[id] = parseDRCERow(rows[0]);
      } else {
        const d = resolveBuiltInDocument(id);
        if (d) out[id] = d;
      }
    } catch (e) { console.error('[reports] design', id, 'could not be read:', (e as Error)?.message); }
  }
  return out;
}
