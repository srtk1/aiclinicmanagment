import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const FIRESTORE_BASE = 'https://firestore.googleapis.com/v1/projects';
const EMAILJS_SEND_URL = 'https://api.emailjs.com/api/v1.0/email/send';

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405, cors);
    if (!originAllowed(request, env)) return json({ error: 'Origin is not allowed.' }, 403, cors);

    try {
      const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
      if (!token) return json({ error: 'Sign in to send a prescription.' }, 401, cors);
      const identity = decodeIdentity(token);
      const projectId = env.FIREBASE_PROJECT_ID || 'ayuclinic';
      if (identity.aud !== projectId || identity.iss !== `https://securetoken.google.com/${projectId}` || identity.exp * 1000 <= Date.now()) {
        return json({ error: 'The signed-in session is invalid or expired.' }, 401, cors);
      }

      const payload = await request.json();
      const recordId = typeof payload.recordId === 'string' ? payload.recordId.trim() : '';
      if (!recordId || recordId.length > 180 || recordId.includes('/')) {
        return json({ error: 'A valid prescription record ID is required.' }, 400, cors);
      }

      const user = await firestoreDocument(projectId, `users/${identity.uid}`, token);
      const role = user?.role;
      const admin = role === 'admin' || identity.email?.toLowerCase() === 'ayukerclinic@gmail.com';
      const doctor = role === 'doctor' && user.roleVerified === true && user.isActive !== false;
      const receptionist = role === 'receptionist' && user.roleVerified === true && user.isActive !== false;
      if (!admin && !doctor && !receptionist) return json({ error: 'This account cannot send prescriptions.' }, 403, cors);

      const record = await firestoreDocument(projectId, `medical_records/${recordId}`, token);
      if (!record) return json({ error: 'Prescription record was not found.' }, 404, cors);
      if (!admin && record.doctorId !== identity.uid) return json({ error: 'This prescription does not belong to your account.' }, 403, cors);
      if (!record.patientUid) return json({ error: 'This visit is not linked to a patient email address.' }, 422, cors);
      if (!record.appointmentId) return json({ error: 'This prescription is not linked to an appointment.' }, 422, cors);

      const appointment = await firestoreDocument(projectId, `appointments/${record.appointmentId}`, token);
      if (!appointment || appointment.patientUid !== record.patientUid || (!admin && appointment.doctorId !== identity.uid)) {
        return json({ error: 'Prescription appointment ownership could not be verified.' }, 403, cors);
      }

      const patient = await firestoreDocument(projectId, `users/${record.patientUid}`, token);
      const recipient = patient?.email || record.patientEmail;
      if (!recipient) return json({ error: 'The patient profile does not contain an email address.' }, 422, cors);
      if (!env.EMAILJS_SERVICE_ID || !env.EMAILJS_TEMPLATE_ID || !env.EMAILJS_PUBLIC_KEY || !env.EMAILJS_PRIVATE_KEY) {
        return json({ error: 'Cloudflare EmailJS settings are incomplete.' }, 503, cors);
      }

      const settings = await firestoreDocument(projectId, 'clinic_settings/main', token).catch(() => null);
      const clinicName = record.clinicName || settings?.clinicName || 'Ayuker Clinic';
      const doctorName = record.doctorName || user.name || 'Clinic Doctor';
      const patientName = patient.name || record.patientName || 'Patient';
      const email = buildPrescriptionEmail(record, clinicName, doctorName, patientName);
      const attachPdf = env.EMAILJS_ATTACH_PDF === 'true';
      const templateParams = {
        to_email: recipient,
        to_name: patient.name || record.patientName || 'Patient',
        subject: `${clinicName} | Your prescription from Dr. ${doctorName}`,
        clinic_name: clinicName,
        doctor_name: doctorName,
        patient_name: patient.name || record.patientName || 'Patient',
        diagnosis: record.diagnosis || 'Consultation',
        prescription_date: record.date || '',
        prescription_text: email.text,
        prescription_html: email.html
      };
      if (attachPdf) {
        const pdfBytes = await buildPrescriptionPdf(record, clinicName, doctorName, patientName);
        if (pdfBytes.length > 350 * 1024) {
          return json({ error: 'Generated prescription PDF exceeds the attachment size limit.' }, 413, cors);
        }
        templateParams.prescription_pdf = `data:application/pdf;base64,${toBase64(pdfBytes)}`;
        templateParams.prescription_filename = `Prescription-${safeFilename(patientName)}-${safeFilename(record.date || 'record')}.pdf`;
      }
      const sendResponse = await fetch(EMAILJS_SEND_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          service_id: env.EMAILJS_SERVICE_ID,
          template_id: env.EMAILJS_TEMPLATE_ID,
          user_id: env.EMAILJS_PUBLIC_KEY,
          accessToken: env.EMAILJS_PRIVATE_KEY,
          template_params: templateParams
        })
      });

      const sendBody = await sendResponse.text().catch(() => '');
      if (!sendResponse.ok) {
        console.error('EmailJS send failed:', sendResponse.status, sendBody.slice(0, 240));
        return json({ error: 'EmailJS could not accept this email. Check the service, template, quota and verified sender settings.' }, 502, cors);
      }

      return json({ accepted: true, provider: 'emailjs', recipient, attachmentIncluded: attachPdf }, 200, cors);
    } catch (error) {
      const status = error.status || 500;
      console.error('Prescription mail worker error:', error.message);
      return json({ error: status < 500 ? error.message : 'Prescription email could not be sent. Check the worker and Firestore configuration.' }, status, cors);
    }
  }
};

function originAllowed(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
  return allowed.includes(origin);
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
  return {
    'access-control-allow-origin': allowed.includes(origin) ? origin : 'null',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'Authorization, Content-Type',
    'access-control-max-age': '86400',
    'vary': 'Origin',
    'content-type': 'application/json; charset=utf-8'
  };
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), { status, headers });
}

function decodeIdentity(token) {
  const segment = token.split('.')[1];
  if (!segment) throw Object.assign(new Error('Invalid Firebase ID token.'), { status: 401 });
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Uint8Array.from(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')), char => char.charCodeAt(0));
  const claims = JSON.parse(new TextDecoder().decode(bytes));
  const uid = claims.user_id || claims.sub;
  if (!uid) throw Object.assign(new Error('Firebase token has no user ID.'), { status: 401 });
  return { ...claims, uid };
}

async function firestoreDocument(projectId, path, token) {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const response = await fetch(`${FIRESTORE_BASE}/${encodeURIComponent(projectId)}/databases/(default)/documents/${encodedPath}`, {
    headers: { authorization: `Bearer ${token}` }
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    const error = new Error(response.status === 403
      ? 'Firestore denied access. Publish firestore.rules and verify this user role.'
      : `Firestore read failed (${response.status}).`);
    error.status = response.status === 403 ? 403 : 502;
    throw error;
  }
  const document = await response.json();
  return Object.fromEntries(Object.entries(document.fields || {}).map(([key, value]) => [key, fromFirestoreValue(value)]));
}

function fromFirestoreValue(value) {
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('nullValue' in value) return null;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(fromFirestoreValue);
  if ('mapValue' in value) return Object.fromEntries(Object.entries(value.mapValue.fields || {}).map(([key, item]) => [key, fromFirestoreValue(item)]));
  return null;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function safePdfText(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[₹]/g, 'Rs.')
    .replace(/[•·]/g, '-')
    .replace(/[–—]/g, '-')
    .replace(/[^\x20-\x7E]/g, '?');
}

function safeFilename(value) {
  return String(value || 'patient').normalize('NFKD').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'patient';
}

function wrapPdfText(text, font, fontSize, maxWidth) {
  const words = safePdfText(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

async function buildPrescriptionPdf(record, clinicName, doctorName, patientName) {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pageSize = [595.28, 841.89];
  const margin = 46;
  const blue = rgb(0.047, 0.424, 0.949);
  const ink = rgb(0.09, 0.14, 0.23);
  const muted = rgb(0.36, 0.42, 0.51);
  const lineColor = rgb(0.87, 0.90, 0.94);
  let page = pdf.addPage(pageSize);
  let y = page.getHeight() - margin;

  const addPage = () => {
    page = pdf.addPage(pageSize);
    y = page.getHeight() - margin;
  };
  const ensureSpace = needed => {
    if (y - needed < margin) addPage();
  };
  const drawWrapped = (text, { font = regular, size = 10, color = ink, indent = 0, gap = 3 } = {}) => {
    const lines = wrapPdfText(text, font, size, page.getWidth() - (margin * 2) - indent);
    ensureSpace(lines.length * (size + gap));
    for (const line of lines) {
      page.drawText(line, { x: margin + indent, y, size, font, color });
      y -= size + gap;
    }
  };
  const section = title => {
    ensureSpace(28);
    y -= 8;
    page.drawText(safePdfText(title).toUpperCase(), { x: margin, y, size: 9, font: bold, color: blue });
    y -= 8;
    page.drawLine({ start: { x: margin, y }, end: { x: page.getWidth() - margin, y }, thickness: 0.7, color: lineColor });
    y -= 16;
  };

  page.drawRectangle({ x: 0, y: page.getHeight() - 116, width: page.getWidth(), height: 116, color: blue });
  page.drawText(safePdfText(clinicName), { x: margin, y: page.getHeight() - 54, size: 20, font: bold, color: rgb(1, 1, 1) });
  page.drawText('DIGITAL PRESCRIPTION', { x: margin, y: page.getHeight() - 78, size: 9, font: bold, color: rgb(0.88, 0.93, 1) });
  page.drawText(`Date: ${safePdfText(record.date || '')}`, { x: page.getWidth() - margin - 112, y: page.getHeight() - 78, size: 9, font: regular, color: rgb(1, 1, 1) });
  y = page.getHeight() - 145;

  section('Patient details');
  drawWrapped(`Patient: ${patientName}`, { font: bold, size: 11 });
  drawWrapped(`Prescribed by: Dr. ${doctorName}`, { color: muted });
  drawWrapped(`Diagnosis: ${record.diagnosis || 'Consultation'}`, { font: bold });

  section('Medication instructions');
  const medicines = Array.isArray(record.medicines) ? record.medicines : [];
  if (!medicines.length) drawWrapped('No medicines listed.', { color: muted });
  medicines.forEach((medicine, index) => {
    ensureSpace(64);
    drawWrapped(`${index + 1}. ${medicine.name || 'Medicine'}${medicine.strength ? ` - ${medicine.strength}` : ''}`, { font: bold, size: 11 });
    drawWrapped(`Dose: ${medicine.dosage || 'As directed'} | Frequency: ${medicine.frequency || 'As directed'} | Duration: ${medicine.days ? `${medicine.days} days` : 'As directed'}`, { indent: 12, color: muted });
    const details = [medicine.route, medicine.timing, medicine.quantity, medicine.instructions].filter(Boolean).join(' | ');
    if (details) drawWrapped(details, { indent: 12, color: muted, size: 9 });
    y -= 5;
  });

  if (record.tests) {
    section('Recommended tests');
    drawWrapped(record.tests);
  }
  if (record.notes) {
    section('Doctor instructions');
    drawWrapped(record.notes);
  }

  ensureSpace(60);
  y -= 12;
  page.drawLine({ start: { x: margin, y }, end: { x: page.getWidth() - margin, y }, thickness: 0.7, color: lineColor });
  y -= 16;
  drawWrapped('Please follow the instructions confirmed by your doctor. Contact the clinic if anything is unclear.', { color: muted, size: 8 });
  page.drawText(`Generated by ${safePdfText(clinicName)}`, { x: margin, y: 24, size: 8, font: regular, color: muted });

  return pdf.save();
}

function toBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function buildPrescriptionEmail(record, clinicName, doctorName, patientName) {
  const medicines = Array.isArray(record.medicines) ? record.medicines : [];
  const e = escapeHtml;
  const text = [
    clinicName,
    `Prescription for ${patientName}`,
    `Diagnosis: ${record.diagnosis || 'Consultation'}`,
    `Prescribed by: Dr. ${doctorName}`,
    `Date: ${record.date || ''}`,
    ...medicines.map(medicine => `${medicine.name || 'Medicine'}${medicine.strength ? ` ${medicine.strength}` : ''}: ${medicine.dosage || 'Dose as directed'}; ${medicine.frequency || 'Frequency as directed'}; ${medicine.days ? `${medicine.days} days` : 'Duration as directed'}${medicine.route ? `; ${medicine.route}` : ''}${medicine.timing ? `; ${medicine.timing}` : ''}${medicine.instructions ? `; ${medicine.instructions}` : ''}`),
    record.tests ? `Recommended tests: ${record.tests}` : '',
    record.notes ? `Doctor instructions: ${record.notes}` : '',
    `Contact ${clinicName} if you need clarification.`
  ].filter(Boolean).join('\n');

  const rows = medicines.map(medicine => `
    <tr>
      <td style="padding:10px;border-bottom:1px solid #e2e8f0"><strong>${e(medicine.name || 'Medicine')}</strong>${medicine.route ? `<br><span style="color:#64748b">${e(medicine.route)}</span>` : ''}</td>
      <td style="padding:10px;border-bottom:1px solid #e2e8f0">${e(medicine.strength || '—')}</td>
      <td style="padding:10px;border-bottom:1px solid #e2e8f0">${e(medicine.dosage || '—')}</td>
      <td style="padding:10px;border-bottom:1px solid #e2e8f0">${e([medicine.frequency, medicine.timing].filter(Boolean).join(' · ') || '—')}</td>
      <td style="padding:10px;border-bottom:1px solid #e2e8f0">${e(medicine.days ? `${medicine.days} days` : '—')}</td>
    </tr>
    ${medicine.quantity || medicine.instructions ? `<tr><td colspan="5" style="padding:8px 10px;color:#475569">${e([medicine.quantity, medicine.instructions].filter(Boolean).join(' · '))}</td></tr>` : ''}
  `).join('');

  const html = `<!doctype html><html><body style="margin:0;background:#f0f4f8;font-family:Arial,sans-serif;color:#0f172a">
    <div style="max-width:760px;margin:24px auto;background:#fff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden">
      <header style="padding:22px 26px;background:#0c6cf2;color:#fff"><div style="font-size:12px;opacity:.85">DIGITAL PRESCRIPTION</div><h1 style="margin:6px 0 0;font-size:22px">${e(clinicName)}</h1></header>
      <main style="padding:24px 26px"><p>Hello ${e(patientName)},</p><p>Your clinician has issued a prescription. Keep this email for your records.</p>
        <table style="width:100%;border-collapse:collapse;margin:18px 0"><tr><td style="padding:8px 0;color:#64748b">Diagnosis</td><td style="padding:8px 0"><strong>${e(record.diagnosis || 'Consultation')}</strong></td></tr><tr><td style="padding:8px 0;color:#64748b">Prescribed by</td><td style="padding:8px 0">Dr. ${e(doctorName)}</td></tr><tr><td style="padding:8px 0;color:#64748b">Date</td><td style="padding:8px 0">${e(record.date || '')}</td></tr></table>
        <h2 style="font-size:16px">Medication instructions</h2><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr style="text-align:left;background:#f1f5f9"><th style="padding:10px">Medicine</th><th style="padding:10px">Strength</th><th style="padding:10px">Dose</th><th style="padding:10px">Frequency</th><th style="padding:10px">Duration</th></tr></thead><tbody>${rows || '<tr><td colspan="5" style="padding:12px">No medicines listed.</td></tr>'}</tbody></table></div>
        ${record.tests ? `<p><strong>Recommended tests</strong><br>${e(record.tests)}</p>` : ''}${record.notes ? `<p><strong>Doctor instructions</strong><br>${e(record.notes).replace(/\n/g, '<br>')}</p>` : ''}
        <p style="margin-top:24px;color:#475569;font-size:12px">Follow the instructions confirmed by your doctor. Contact ${e(clinicName)} if you need clarification. This email is a copy of your digital record.</p>
      </main><footer style="padding:14px 26px;background:#f8fafc;border-top:1px solid #e2e8f0;color:#64748b;font-size:11px">${e(clinicName)}</footer>
    </div></body></html>`;
  return { text, html };
}
