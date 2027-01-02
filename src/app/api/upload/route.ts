import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { storeImage } from '@/lib/media/upload';
import { fileKind, schoolFolder, svgIsPlain } from '@/lib/security/uploads';

/**
 * POST /api/upload
 * Generic Cloudinary image upload. Accepts multipart form data with a single "file" field.
 * Optional form field: folder. Only its last word counts, inside the school's own folder.
 * Returns: { success, url, public_id }
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getSessionSchoolId(req);
    if (!session) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    // Validate file size (max 5MB)
    const maxSize = 5 * 1024 * 1024;
    if (file.size > maxSize) {
      return NextResponse.json({ error: 'File too large. Maximum 5MB allowed.' }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // The content decides, not the name or the type the browser states.
    const kind = fileKind(buffer);
    if (!kind || kind === 'pdf') {
      return NextResponse.json({ error: 'Invalid file type. Allowed: JPEG, PNG, WebP, GIF, SVG' }, { status: 400 });
    }
    if (kind === 'svg' && !svgIsPlain(buffer)) {
      return NextResponse.json({ error: 'This SVG contains scripts or links to other addresses. Save it as a plain SVG or as PNG and try again.' }, { status: 400 });
    }
    // Always a new picture in the school's own folder, so it never replaces one, its own or another school's.
    const folder = schoolFolder(Number(session.schoolId), formData.get('folder'));

    const stored = await storeImage({ schoolId: Number(session.schoolId), entityType: 'school_logo', entityId: Number(session.schoolId), data: buffer, fileName: `image.${kind}`, folder });

    return NextResponse.json({
      success: true,
      url: stored.url,
      public_id: stored.publicId ?? null,
      bytes: buffer.length,
      provider: stored.provider,
    });
  } catch (error: any) {
    console.error('[upload POST]', error);
    return NextResponse.json(
      { error: 'Upload failed', details: error.message },
      { status: 500 }
    );
  }
}
