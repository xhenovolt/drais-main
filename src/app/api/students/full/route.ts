import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/lib/db';
import { getNextAdmissionNumber, formatAdmissionNumber } from '@/lib/admissionNumber';
import { getSessionSchoolId } from '@/lib/auth';
import { storeImage } from '@/lib/media/upload';
import { getDbMode } from '@/lib/db/db-mode';

export const config = {
  api: {
    bodyParser: false,
  },
};

function safe(v:any) { return (v === undefined || v === '') ? null : v; }

/**
 * local-sqlite branch — Phase 7 sub-effort 32, GET only (search/typeahead).
 * Deliberately a lean subset: the real query joins geography (village →
 * parish → subcounty → county → district), device_user_mappings,
 * student_contacts, and a 30-day attendance-percentage subquery against
 * `student_attendance` (a table this branch does not attempt — out of
 * scope, named not silently dropped). Every caller of this endpoint this
 * sub-effort actually needed (the Enroll page's typeahead) only reads
 * id/first_name/last_name/admission_no/photo_url — that's what's real
 * here; the rest of those fields are simply absent from each row rather
 * than faked.
 */
async function offlineSearchStudents(schoolId: number, searchParams: URLSearchParams) {
  const { getSqliteDb } = await import('@/lib/repo/sqlite/singleton');
  const db = getSqliteDb();
  const query = searchParams.get('q') || '';
  const classId = searchParams.get('class_id');
  const streamId = searchParams.get('stream_id');
  const gender = searchParams.get('gender');
  const status = searchParams.get('status');

  let sql = `
    SELECT DISTINCT s.id, s.person_id, s.admission_no, s.status, s.admission_date, s.notes,
      p.first_name, p.last_name, p.other_name, p.gender, p.date_of_birth, p.phone, p.email, p.address, p.photo_url,
      c.name AS class_name, c.id AS class_id, st.name AS stream_name, st.id AS stream_id
    FROM students s
    JOIN people p ON s.person_id = p.id
    LEFT JOIN enrollments e ON s.id = e.student_id AND e.status = 'active'
    LEFT JOIN classes c ON e.class_id = c.id
    LEFT JOIN streams st ON e.stream_id = st.id
    WHERE s.deleted_at IS NULL AND s.school_id = ?
  `;
  const params: any[] = [schoolId];
  if (query.trim()) {
    const like = `%${query.trim().toLowerCase()}%`;
    sql += ` AND (LOWER(p.first_name) LIKE ? OR LOWER(p.last_name) LIKE ? OR LOWER(p.other_name) LIKE ? OR LOWER(s.admission_no) LIKE ? OR LOWER(p.first_name || ' ' || p.last_name) LIKE ?)`;
    params.push(like, like, like, like, like);
  }
  if (classId) { sql += ' AND c.id = ?'; params.push(classId); }
  if (streamId) { sql += ' AND st.id = ?'; params.push(streamId); }
  if (gender) { sql += ' AND p.gender = ?'; params.push(gender); }
  if (status) { sql += ' AND s.status = ?'; params.push(status); }
  sql += ` ORDER BY COALESCE(p.last_name, '') ASC, COALESCE(p.first_name, '') ASC`;

  const rows = db.prepare(sql).all(...params);
  return NextResponse.json({ success: true, data: rows, total: rows.length });
}

export async function GET(req: NextRequest) {
  let connection;
  try {
    // Derive school_id from authenticated session — never from query params
    const session = await getSessionSchoolId(req);
    if (!session) {
      return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
    }
    const schoolId = session.schoolId;

    const { searchParams } = new URL(req.url);
    if (getDbMode() === 'local-sqlite') {
      return offlineSearchStudents(schoolId, searchParams);
    }
    const query = searchParams.get('q') || '';
    const classId = searchParams.get('class_id');
    const streamId = searchParams.get('stream_id');
    const gender = searchParams.get('gender');
    const status = searchParams.get('status');

    connection = await getConnection();

    // Enhanced query to include person_id and photo_url from people table, device_user_id, and primary contact info
    let sql = `
      SELECT DISTINCT
        s.id,
        s.person_id,
        s.admission_no,
        s.status,
        s.admission_date,
        s.notes,
        p.first_name,
        p.last_name,
        p.other_name,
        p.gender,
        p.date_of_birth,
        p.phone,
        p.email,
        p.address,
        p.photo_url,
        c.name as class_name,
        c.id as class_id,
        st.name as stream_name,
        st.id as stream_id,
        d.name as district_name,
        v.name as village_name,
        dum.device_user_id,
        dum.id as device_mapping_id,
        bd.device_name,
        bd.id as device_id,
        -- Primary contact information
        cp.phone as contact_phone,
        CONCAT(cp.first_name, ' ', cp.last_name) as contact_name,
        sc.relationship as contact_relationship,
        ct.contact_type,
        -- Calculate attendance percentage
        COALESCE(
          (SELECT ROUND(
            (COUNT(CASE WHEN sa.status = 'present' THEN 1 END) * 100.0) /
            NULLIF(COUNT(*), 0), 2
          )
          FROM student_attendance sa
          WHERE sa.student_id = s.id
          AND sa.date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
          ), 0
        ) as attendance_percentage
      FROM students s
      JOIN people p ON s.person_id = p.id
      LEFT JOIN enrollments e ON s.id = e.student_id AND e.status = 'active'
      LEFT JOIN classes c ON e.class_id = c.id
      LEFT JOIN streams st ON e.stream_id = st.id
      LEFT JOIN villages v ON s.village_id = v.id
      LEFT JOIN parishes pa ON v.parish_id = pa.id
      LEFT JOIN subcounties scc ON pa.subcounty_id = scc.id
      LEFT JOIN counties co ON scc.county_id = co.id
      LEFT JOIN districts d ON co.district_id = d.id
      LEFT JOIN device_user_mappings dum ON s.id = dum.student_id AND dum.school_id = ?
      LEFT JOIN biometric_devices bd ON dum.device_id = bd.id
      LEFT JOIN student_contacts sc ON s.id = sc.student_id AND sc.is_primary = 1
      LEFT JOIN contacts ct ON sc.contact_id = ct.id
      LEFT JOIN people cp ON ct.person_id = cp.id
      WHERE s.deleted_at IS NULL AND s.school_id = ?
    `;

    const params: any[] = [schoolId, schoolId];

    // Add search filter with normalization
    if (query && query.trim()) {
      // Trim and normalize search query
      const normalizedQuery = query.trim().toLowerCase();
      const searchTerm = `%${normalizedQuery}%`;

      sql += ` AND (
        LOWER(p.first_name) LIKE LOWER(?) OR
        LOWER(p.last_name) LIKE LOWER(?) OR
        LOWER(p.other_name) LIKE LOWER(?) OR
        LOWER(s.admission_no) LIKE LOWER(?) OR
        LOWER(CONCAT(p.first_name, ' ', p.last_name)) LIKE LOWER(?)
      )`;
      params.push(searchTerm, searchTerm, searchTerm, searchTerm, searchTerm);
    }

    // Add class filter
    if (classId) {
      sql += ` AND c.id = ?`;
      params.push(classId);
    }

    // Add stream filter
    if (streamId) {
      sql += ` AND st.id = ?`;
      params.push(streamId);
    }

    // Add gender filter
    if (gender) {
      sql += ` AND p.gender = ?`;
      params.push(gender);
    }

    // Add status filter
    if (status) {
      sql += ` AND s.status = ?`;
      params.push(status);
    }

    sql += ` ORDER BY COALESCE(p.last_name, '') ASC, COALESCE(p.first_name, '') ASC`;

    const [rows] = await connection.execute(sql, params);

    return NextResponse.json({
      success: true,
      data: rows,
      total: Array.isArray(rows) ? rows.length : 0
    });

  } catch (error: any) {
    console.error('Error fetching students:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to fetch students',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    }, { status: 500 });
  } finally {
    if (connection) {
      try {
        await connection.end();
      } catch (closeError) {
        console.error('Error closing connection:', closeError);
      }
    }
  }
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const body: any = {};
    // Held until the session is verified below — it used to be uploaded before authentication.
    let pendingPhoto: File | null = null;
    for (const [key, value] of form.entries()) {
      if (key === 'photo' && value instanceof File) {
        pendingPhoto = value;
      } else if (key === 'contacts') {
        try { body.contacts = JSON.parse(value as string); } catch { body.contacts = []; }
      } else {
        body[key] = value;
      }
    }

    // Apply safe() to all fields EXCEPT school_id
    Object.keys(body).forEach(k => {
      if (k !== 'school_id' && k !== 'schoolId') {
        body[k] = safe(body[k]);
      }
    });

    // Derive school_id from authenticated session — never hardcode
    const session = await getSessionSchoolId(req);
    if (!session) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }
    // session.schoolId is the correct camelCase field returned by getSessionSchoolId()
    const schoolId = session.schoolId;
    body.schoolId = schoolId;
    body.school_id = schoolId;

    if (pendingPhoto && pendingPhoto.size > 0) {
      try {
        const stored = await storeImage({ schoolId: Number(schoolId), entityType: 'person', entityId: 0, data: Buffer.from(await pendingPhoto.arrayBuffer()), fileName: pendingPhoto.name, folder: 'drais/students' });
        body.photo_url = stored.url;
      } catch (uploadErr) {
        console.error('[students/full] photo upload failed:', uploadErr);
        body.photo_url = null;
      }
    }

    // Validate required fields
    if (!body.first_name || !body.last_name) {
      return NextResponse.json({ error: 'First name and last name are required.' }, { status: 400 });
    }
    // Map secular_class_id to class_id for enrollments
    body.class_id = body.secular_class_id;
    const connection = await getConnection();
    try {
      await connection.beginTransaction();

      // Insert person — let the DB assign id via AUTO_INCREMENT
      const [personResult]: any = await connection.execute(
        'INSERT INTO people (school_id, first_name, last_name, other_name, gender, date_of_birth, phone, email, address, photo_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [schoolId, safe(body.first_name), safe(body.last_name), safe(body.other_name), safe(body.gender), safe(body.date_of_birth), safe(body.phone), safe(body.email), safe(body.address), safe(body.photo_url)]
      );
      const newPersonId = personResult.insertId;

      // Generate sequential admission number if not provided. Reading
      // MAX(...)+1 then inserting is a classic TOCTOU race — two concurrent
      // admits can compute the same next_seq before either commits. This
      // produced 108 duplicate learners in a double-import (SP-1). The
      // database now enforces uk_student_school_admission (school_id,
      // admission_no, active rows only), so a collision is impossible to
      // silently corrupt into duplicate data — but it DOES throw ER_DUP_ENTRY,
      // so an auto-generated number retries with a freshly recomputed
      // sequence; an explicitly user-supplied admission_no is never retried
      // (a real duplicate there is a genuine input error, not a race).
      const autoGenerate = !body.admission_no;
      let admission_no = body.admission_no;
      let studentResult: any;
      const MAX_ADMISSION_NO_ATTEMPTS = 5;
      for (let attempt = 1; ; attempt++) {
        if (autoGenerate) {
          // Get the next sequence number using the same connection (in transaction)
          const [seqResult]: any = await connection.execute(
            `SELECT COALESCE(MAX(CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(admission_no, '/', -2), '/', 1) AS UNSIGNED)), 0) + 1 as next_seq
             FROM students
             WHERE school_id = ? AND admission_no IS NOT NULL AND admission_no LIKE 'XHN/%'`,
            [schoolId]
          );
          const nextSeq = seqResult[0]?.next_seq || 1;
          admission_no = formatAdmissionNumber(nextSeq, schoolId);
        }
        try {
          // Insert student — let the DB assign id via AUTO_INCREMENT
          [studentResult] = await connection.execute(
            'INSERT INTO students (school_id, person_id, admission_no, village_id, admission_date, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [schoolId, newPersonId, admission_no, safe(body.village_id), safe(body.admission_date), safe(body.status) || 'active', safe(body.notes)]
          );
          break;
        } catch (err: any) {
          const isAdmissionNoCollision = err?.code === 'ER_DUP_ENTRY' && String(err?.sqlMessage || '').includes('uk_student_school_admission');
          if (isAdmissionNoCollision && autoGenerate && attempt < MAX_ADMISSION_NO_ATTEMPTS) continue;
          throw err;
        }
      }
      const newStudentId = studentResult.insertId;

      // Insert enrollment
      await connection.execute(
        'INSERT INTO enrollments (student_id, class_id, theology_class_id, stream_id, academic_year_id, term_id, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [newStudentId, safe(body.class_id), safe(body.theology_class_id), safe(body.stream_id), safe(body.academic_year_id), safe(body.term_id), 'active']
      );
      // Seed fee items for learner from fee_structures if class & term provided
      if(body.class_id && body.term_id){
        const [structs]: any = await connection.execute('SELECT item, amount FROM fee_structures WHERE class_id=? AND term_id=?',[body.class_id, body.term_id]);
        if(structs.length){
          const values: any[] = [];
            // columns: student_id, term_id, item, amount, discount, paid
          for(const s of structs){
            values.push(newStudentId, body.term_id, s.item, s.amount, 0, 0);
          }
          const placeholders = structs.map(()=>'(?,?,?,?,?,?)').join(',');
          await connection.execute(`INSERT INTO student_fee_items (student_id, term_id, item, amount, discount, paid) VALUES ${placeholders}`, values);
        }
      }
      if (Array.isArray(body.contacts)) {
        for (const c of body.contacts) {
          Object.keys(c).forEach(k => { c[k] = safe(c[k]); });

          // Insert contact with AUTO_INCREMENT
          const [contactResult]: any = await connection.execute(
            'INSERT INTO contacts (school_id, person_id, contact_type, occupation, alive_status, date_of_death) VALUES (?, ?, ?, ?, ?, ?)',
            [schoolId, newPersonId, safe(c.contact_type), safe(c.occupation), safe(c.alive_status), safe(c.date_of_death)]
          );
          const newContactId = contactResult.insertId;

          // Insert student_contact with AUTO_INCREMENT
          await connection.execute(
            'INSERT INTO student_contacts (student_id, contact_id, relationship, is_primary) VALUES (?, ?, ?, ?)',
            [newStudentId, newContactId, safe(c.relationship), safe(c.is_primary)]
          );
        }
      }
      await connection.commit();

      // The learner is saved from here on, so nothing below may turn this into
      // a failure: the form would report an error and the learner would be
      // admitted a second time. The admission letter is made in the browser
      // (StudentWizard), never written under public/, where anyone could open it.
      try { await connection.end(); } catch (closeError) { console.error('Close error:', closeError); }

      return NextResponse.json({
        success: true,
        student_id: newStudentId,
        person_id: newPersonId,
        admission_no,
        message: 'Student admitted successfully'
      }, { status: 201 });

    } catch (e: any) {
      if (connection) {
        try {
          await connection.rollback();
        } catch (rollbackError) {
          console.error('Rollback error:', rollbackError);
        }
        try {
          await connection.end();
        } catch (closeError) {
          console.error('Close error:', closeError);
        }
      }
      return NextResponse.json({ error: e.message }, { status: 500 });
    }
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
