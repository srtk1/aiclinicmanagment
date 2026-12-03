const IDENTITY_LOOKUP_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup';
const FIRESTORE_BASE = 'https://firestore.googleapis.com/v1/projects';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const SUPER_ADMIN_EMAIL = 'ayukerclinic@gmail.com';
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

const RED_FLAG_PATTERNS = [
  { pattern: /\b(chest pain|chest tightness|pressure in chest)\b/i, label: 'Possible acute cardiac symptom (chest pain/tightness)' },
  { pattern: /\b(shortness of breath|difficulty breathing|can't breathe|cannot breathe|breathless|wheezing severely)\b/i, label: 'Acute respiratory distress' },
  { pattern: /\b(unconscious|fainted|passed out|unresponsive|seizure|convulsion)\b/i, label: 'Altered consciousness or seizure' },
  { pattern: /\b(stroke|face droop|slurred speech|one side weak|paralysis)\b/i, label: 'Possible neurological emergency' },
  { pattern: /\b(severe bleeding|uncontrolled bleeding|vomiting blood|coughing blood)\b/i, label: 'Severe bleeding / hemorrhage' },
  { pattern: /\b(anaphylaxis|swollen tongue|throat swelling|severe allergic)\b/i, label: 'Possible severe allergic reaction' },
  { pattern: /\b(suicidal|self harm|overdose|poison)\b/i, label: 'Urgent crisis / toxicology risk' }
];

export async function onRequestOptions() {
  return new Response(null, { status: 204 });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim();
    if (!token) return json({ error: 'Authentication required.' }, 401);

    const firebaseApiKey = env.FIREBASE_API_KEY;
    const projectId = env.FIREBASE_PROJECT_ID || 'ayuclinic';
    if (!firebaseApiKey) {
      return json({ error: 'FIREBASE_API_KEY is not configured.' }, 503);
    }

    const account = await verifyFirebaseIdToken(token, firebaseApiKey);
    if (!account || account.disabled) {
      return json({ error: 'Invalid or disabled session.' }, 401);
    }

    const roleInfo = await resolveCallerRole(projectId, account, token);
    if (!roleInfo.isActive) {
      return json({ error: 'Account is deactivated.' }, 403);
    }

    const rawBody = await request.text();
    if (rawBody.length > 16384) {
      return json({ error: 'Request payload too large.' }, 413);
    }

    let payload;
    try {
      payload = JSON.parse(rawBody || '{}');
    } catch {
      return json({ error: 'Invalid JSON body.' }, 400);
    }

    const action = String(payload.action || '').trim();
    const geminiApiKey = env.GEMINI_API_KEY || '';
    const model = env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;

    if (action === 'triage') {
      const result = await handleTriage(payload, geminiApiKey, model);
      return json(result, 200);
    }

    if (action === 'visit_prep') {
      const result = await handleVisitPrep(payload, geminiApiKey, model);
      return json(result, 200);
    }

    if (action === 'record_summary') {
      const result = await handleRecordSummary(payload, geminiApiKey, model);
      return json(result, 200);
    }

    if (action === 'soap_draft') {
      if (!roleInfo.isAdmin && !roleInfo.isDoctor) {
        return json({ error: 'Only clinicians or admins can generate SOAP drafts.' }, 403);
      }
      const result = await handleSoapDraft(payload, geminiApiKey, model);
      return json(result, 200);
    }

    if (action === 'rx_safety_check') {
      if (!roleInfo.isAdmin && !roleInfo.isDoctor) {
        return json({ error: 'Only clinicians or admins can run prescription safety checks.' }, 403);
      }
      const result = await handleRxSafetyCheck(payload, geminiApiKey, model);
      return json(result, 200);
    }

    return json({ error: 'Unsupported clinical-ai action.' }, 400);
  } catch (err) {
    const status = err?.status || 500;
    console.error('clinical-ai error:', err?.message || err);
    return json({ error: status < 500 ? err.message : 'Clinical AI request failed.' }, status);
  }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    }
  });
}

function cleanText(value, maxLen = 500) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

async function verifyFirebaseIdToken(idToken, apiKey) {
  const res = await fetch(`${IDENTITY_LOOKUP_URL}?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ idToken })
  });
  if (!res.ok) return null;
  const data = await res.json();
  return Array.isArray(data?.users) && data.users.length > 0 ? data.users[0] : null;
}

async function resolveCallerRole(projectId, account, idToken) {
  const email = String(account.email || '').toLowerCase().trim();
  const isSuperAdmin = email === SUPER_ADMIN_EMAIL && account.emailVerified === true;
  if (isSuperAdmin) {
    return { isAdmin: true, isDoctor: false, isReceptionist: false, isActive: true, role: 'admin' };
  }

  const url = `${FIRESTORE_BASE}/${encodeURIComponent(projectId)}/databases/(default)/documents/users/${encodeURIComponent(account.localId)}`;
  const res = await fetch(url, { headers: { authorization: `Bearer ${idToken}` } });
  if (!res.ok) {
    return { isAdmin: false, isDoctor: false, isReceptionist: false, isActive: true, role: 'patient' };
  }
  const doc = await res.json();
  const fields = doc?.fields || {};
  const role = fields.role?.stringValue || 'patient';
  const roleVerified = fields.roleVerified?.booleanValue === true;
  const isActive = 'booleanValue' in (fields.isActive || {}) ? fields.isActive.booleanValue : true;

  return {
    role,
    isActive,
    isAdmin: role === 'admin' && isActive,
    isDoctor: role === 'doctor' && roleVerified && isActive,
    isReceptionist: role === 'receptionist' && roleVerified && isActive
  };
}

async function callGeminiJson(apiKey, model, prompt, schema) {
  if (!apiKey) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 11000);
  try {
    const res = await fetch(
      `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        signal: controller.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
            responseSchema: schema
          }
        })
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return null;
    return JSON.parse(rawText);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function detectDeterministicRedFlags(symptomsText) {
  return RED_FLAG_PATTERNS
    .filter(({ pattern }) => pattern.test(symptomsText))
    .map(({ label }) => label);
}

async function handleTriage(payload, apiKey, model) {
  const symptoms = cleanText(payload.symptoms, 600);
  const age = cleanText(payload.age, 16);
  const appointmentType = cleanText(payload.appointmentType, 32);

  // Deterministic safety guardrail ALWAYS runs first.
  const redFlags = detectDeterministicRedFlags(symptoms);
  let urgency = redFlags.length > 0 || appointmentType === 'emergency' ? 'urgent' : 'routine';
  if (urgency === 'routine' && /\b(high fever|persistent vomiting|severe pain|dizziness|infection|injury)\b/i.test(symptoms)) {
    urgency = 'priority';
  }

  let departmentHint = 'General Physician';
  if (/\b(skin|rash|itch|acne|eczema)\b/i.test(symptoms)) departmentHint = 'Dermatology';
  else if (/\b(child|infant|baby|pediatric)\b/i.test(symptoms)) departmentHint = 'Pediatrics';
  else if (/\b(chest|palpitation|bp|blood pressure|heart)\b/i.test(symptoms)) departmentHint = 'Cardiology / Urgent Evaluation';
  else if (/\b(eye|vision|blurry)\b/i.test(symptoms)) departmentHint = 'Ophthalmology';
  else if (/\b(tooth|dental|gum)\b/i.test(symptoms)) departmentHint = 'Dental';
  else if (/\b(bone|fracture|joint|knee|back pain)\b/i.test(symptoms)) departmentHint = 'Orthopedics';

  let summary = redFlags.length
    ? 'Potential red-flag symptoms detected. Prioritize immediate clinical evaluation or emergency care.'
    : urgency === 'priority'
      ? 'Moderate symptoms noted; consider earlier queue placement and vitals check.'
      : 'Standard outpatient triage based on reported concerns.';

  const ai = await callGeminiJson(
    apiKey,
    model,
    [
      'You are an outpatient clinical triage assistant. Never diagnose or prescribe.',
      'Given de-identified intake info, return urgency ("routine", "priority", or "urgent"), departmentHint, and a 1-2 sentence triage summary.',
      JSON.stringify({ age: age || 'unspecified', appointmentType: appointmentType || 'online', symptoms })
    ].join('\n'),
    {
      type: 'OBJECT',
      properties: {
        urgency: { type: 'STRING', enum: ['routine', 'priority', 'urgent'] },
        departmentHint: { type: 'STRING' },
        summary: { type: 'STRING' }
      },
      required: ['urgency', 'departmentHint', 'summary']
    }
  );

  // Never let LLM downgrade deterministic red-flag urgency.
  const finalUrgency = redFlags.length > 0
    ? 'urgent'
    : (['routine', 'priority', 'urgent'].includes(ai?.urgency) ? ai.urgency : urgency);

  return {
    urgency: finalUrgency,
    redFlags,
    departmentHint: cleanText(ai?.departmentHint || departmentHint, 80),
    summary: cleanText(ai?.summary || summary, 320),
    source: ai ? 'gemini' : 'local',
    disclaimer: 'Intake triage aid only — not a medical diagnosis. Seek emergency services for severe symptoms.'
  };
}

async function handleVisitPrep(payload, apiKey, model) {
  const symptoms = cleanText(payload.symptoms, 500);
  const department = cleanText(payload.department, 80);

  const fallback = {
    questionsToAsk: [
      'What are the most likely causes of these symptoms?',
      'Which warning signs mean I should return or seek urgent care?',
      'Are any tests or follow-up visits needed?'
    ],
    whatToBring: [
      'List of current medicines, doses, and supplements',
      'Known drug or food allergies',
      'Recent lab reports or previous prescriptions'
    ],
    redFlagNotice: 'Seek immediate medical attention if you develop chest pain, severe breathing trouble, fainting, or sudden worsening.',
    source: 'local'
  };

  const ai = await callGeminiJson(
    apiKey,
    model,
    [
      'You are a patient visit preparation assistant. Do NOT diagnose or recommend treatments.',
      'Given de-identified visit concerns and specialty, return 3 concise questionsToAsk, 3 whatToBring items, and 1 redFlagNotice.',
      JSON.stringify({ department: department || 'General', symptoms: symptoms || 'General checkup' })
    ].join('\n'),
    {
      type: 'OBJECT',
      properties: {
        questionsToAsk: { type: 'ARRAY', items: { type: 'STRING' } },
        whatToBring: { type: 'ARRAY', items: { type: 'STRING' } },
        redFlagNotice: { type: 'STRING' }
      },
      required: ['questionsToAsk', 'whatToBring', 'redFlagNotice']
    }
  );

  if (!ai) return fallback;
  return {
    questionsToAsk: (Array.isArray(ai.questionsToAsk) ? ai.questionsToAsk : fallback.questionsToAsk).slice(0, 4).map(x => cleanText(x, 180)).filter(Boolean),
    whatToBring: (Array.isArray(ai.whatToBring) ? ai.whatToBring : fallback.whatToBring).slice(0, 4).map(x => cleanText(x, 180)).filter(Boolean),
    redFlagNotice: cleanText(ai.redFlagNotice || fallback.redFlagNotice, 240),
    source: 'gemini'
  };
}

async function handleRecordSummary(payload, apiKey, model) {
  const records = Array.isArray(payload.records)
    ? payload.records.slice(0, 10).map(r => ({
        date: cleanText(r?.date, 20),
        diagnosis: cleanText(r?.diagnosis, 120),
        medicinesCount: Number(r?.medicinesCount) || 0,
        tests: cleanText(r?.tests, 120)
      }))
    : [];

  if (!records.length) {
    return {
      overview: 'No medical records available to summarize yet.',
      highlights: [],
      source: 'local',
      disclaimer: 'Timeline overview only — not a medical recommendation.'
    };
  }

  const fallback = {
    overview: `${records.length} recorded clinic visit(s), most recent on ${records[0]?.date || 'unspecified date'}.`,
    highlights: records.slice(0, 5).map(r => `${r.date || 'Past'}: ${r.diagnosis || 'Consultation'} (${r.medicinesCount} medicine${r.medicinesCount === 1 ? '' : 's'})`),
    source: 'local',
    disclaimer: 'Timeline overview only — consult your doctor for clinical advice.'
  };

  const ai = await callGeminiJson(
    apiKey,
    model,
    [
      'Summarize this de-identified chronological list of clinic visits for a patient portal.',
      'Be neutral and factual. Do not invent diagnoses or recommend changing medicines.',
      JSON.stringify({ records })
    ].join('\n'),
    {
      type: 'OBJECT',
      properties: {
        overview: { type: 'STRING' },
        highlights: { type: 'ARRAY', items: { type: 'STRING' } }
      },
      required: ['overview', 'highlights']
    }
  );

  if (!ai) return fallback;
  return {
    overview: cleanText(ai.overview || fallback.overview, 320),
    highlights: (Array.isArray(ai.highlights) ? ai.highlights : fallback.highlights).slice(0, 6).map(x => cleanText(x, 180)).filter(Boolean),
    source: 'gemini',
    disclaimer: 'AI timeline summary for convenience only — verify details with your clinician.'
  };
}

async function handleSoapDraft(payload, apiKey, model) {
  const age = cleanText(payload.age, 16);
  const gender = cleanText(payload.gender, 20);
  const allergies = cleanText(payload.allergies, 240);
  const symptoms = cleanText(payload.symptoms, 600);
  const notes = cleanText(payload.notes, 600);
  const vitals = payload.vitals && typeof payload.vitals === 'object' ? {
    bp: cleanText(payload.vitals.bp, 20),
    pulse: cleanText(payload.vitals.pulse, 20),
    temp: cleanText(payload.vitals.temp, 20),
    spo2: cleanText(payload.vitals.spo2, 20),
    weight: cleanText(payload.vitals.weight, 20)
  } : {};

  const vitalParts = [
    vitals.bp ? `BP ${vitals.bp}` : '',
    vitals.pulse ? `Pulse ${vitals.pulse} bpm` : '',
    vitals.temp ? `Temp ${vitals.temp}°F` : '',
    vitals.spo2 ? `SpO2 ${vitals.spo2}%` : '',
    vitals.weight ? `Weight ${vitals.weight} kg` : ''
  ].filter(Boolean);

  const fallback = {
    subjective: symptoms ? `Patient reports: ${symptoms}.` : 'Presenting for clinical evaluation.',
    objective: vitalParts.length ? `Vitals: ${vitalParts.join(', ')}.` : 'Vitals not recorded yet; physical exam pending.',
    assessmentDraft: 'Clinician assessment pending physical examination and review.',
    planDraft: allergies ? `Confirm allergy status (${allergies}) before finalizing therapy and follow-up instructions.` : 'Confirm diagnosis, prescribe appropriate regimen, and advise red-flag follow-up.',
    source: 'local',
    disclaimer: 'Draft clinical note only — clinician verification and sign-off required.'
  };

  const ai = await callGeminiJson(
    apiKey,
    model,
    [
      'You are a clinical documentation scribe assisting a licensed physician.',
      'Convert the de-identified encounter data into a concise SOAP note draft. Do NOT invent vital signs or exam findings not provided. Keep Assessment non-directive (e.g., "Evaluate for...").',
      JSON.stringify({ age, gender, allergies, symptoms, vitals, clinicianNotes: notes })
    ].join('\n'),
    {
      type: 'OBJECT',
      properties: {
        subjective: { type: 'STRING' },
        objective: { type: 'STRING' },
        assessmentDraft: { type: 'STRING' },
        planDraft: { type: 'STRING' }
      },
      required: ['subjective', 'objective', 'assessmentDraft', 'planDraft']
    }
  );

  if (!ai) return fallback;
  return {
    subjective: cleanText(ai.subjective || fallback.subjective, 400),
    objective: cleanText(ai.objective || fallback.objective, 350),
    assessmentDraft: cleanText(ai.assessmentDraft || fallback.assessmentDraft, 350),
    planDraft: cleanText(ai.planDraft || fallback.planDraft, 400),
    source: 'gemini',
    disclaimer: 'AI-generated SOAP draft — physician must review, edit, and sign off.'
  };
}

function runDeterministicRxChecks(allergiesText, diagnosis, medicines) {
  const alerts = [];
  const completenessWarnings = [];
  const allergiesLower = allergiesText.toLowerCase();

  if (!diagnosis) completenessWarnings.push('Diagnosis field is blank.');
  if (!medicines.length) completenessWarnings.push('No medicine entered; confirm if non-pharmacologic plan.');

  const seenNames = new Map();
  let nsaidCount = 0;
  const nsaidKeywords = ['ibuprofen', 'naproxen', 'diclofenac', 'aspirin'];
  const betaLactams = ['amoxicillin', 'ampicillin', 'cefixime', 'cefuroxime', 'cephalexin', 'penicillin'];

  medicines.forEach((med, index) => {
    const name = cleanText(med?.name, 120);
    const lower = name.toLowerCase();
    if (!name) return;

    const missing = ['strength', 'dosage', 'frequency', 'route', 'days'].filter(k => !cleanText(med?.[k], 60));
    if (missing.length) {
      completenessWarnings.push(`Medicine ${index + 1} (${name}): missing ${missing.join(', ')}.`);
    }

    if (seenNames.has(lower)) {
      alerts.push(`Duplicate medicine entry detected: ${name}.`);
    } else {
      seenNames.set(lower, true);
    }

    if (nsaidKeywords.some(k => lower.includes(k))) {
      nsaidCount++;
    }

    if (allergiesLower && !['none', 'nil', 'no known allergies', 'nka', 'na'].includes(allergiesLower.trim())) {
      if (allergiesLower.includes(lower) || lower.split(/\s+/).some(token => token.length > 3 && allergiesLower.includes(token))) {
        alerts.push(`ALLERGY CONFLICT: Patient allergy "${allergiesText}" matches "${name}".`);
      }
      if ((allergiesLower.includes('penicillin') || allergiesLower.includes('amoxicillin')) && betaLactams.some(b => lower.includes(b))) {
        alerts.push(`ALLERGY CAUTION: Recorded penicillin/beta-lactam sensitivity with "${name}".`);
      }
      if ((allergiesLower.includes('sulfa') || allergiesLower.includes('sulfonamide')) && lower.includes('co-trimoxazole')) {
        alerts.push(`ALLERGY CONFLICT: Sulfonamide sensitivity recorded with "${name}".`);
      }
      if (allergiesLower.includes('nsaid') && nsaidKeywords.some(k => lower.includes(k))) {
        alerts.push(`ALLERGY CONFLICT: NSAID sensitivity recorded with "${name}".`);
      }
    }
  });

  if (nsaidCount > 1) {
    alerts.push('Multiple NSAIDs prescribed together (increased GI/renal risk) — verify intention.');
  }

  return { alerts, completenessWarnings };
}

async function handleRxSafetyCheck(payload, apiKey, model) {
  const age = cleanText(payload.age, 16);
  const allergies = cleanText(payload.allergies, 240);
  const diagnosis = cleanText(payload.diagnosis, 160);
  const medicines = Array.isArray(payload.medicines) ? payload.medicines.slice(0, 15) : [];

  const det = runDeterministicRxChecks(allergies, diagnosis, medicines);
  const medSummary = medicines.map(m => ({
    name: cleanText(m?.name, 100),
    strength: cleanText(m?.strength, 40),
    dosage: cleanText(m?.dosage, 40),
    frequency: cleanText(m?.frequency, 40),
    days: cleanText(m?.days, 12)
  }));

  const ai = medSummary.length
    ? await callGeminiJson(
        apiKey,
        model,
        [
          'You are a clinical pharmacology safety reviewer assisting a prescribing physician.',
          'Check ONLY for major drug-drug interactions, allergy cross-reactivity, or obvious age/duplication concerns. Be concise and conservative; never recommend replacing the doctor.',
          JSON.stringify({ age: age || 'unspecified', allergies: allergies || 'none reported', diagnosis, medicines: medSummary })
        ].join('\n'),
        {
          type: 'OBJECT',
          properties: {
            riskLevel: { type: 'STRING', enum: ['low', 'moderate', 'high'] },
            alerts: { type: 'ARRAY', items: { type: 'STRING' } }
          },
          required: ['riskLevel', 'alerts']
        }
      )
    : null;

  const combinedAlerts = [...det.alerts];
  if (Array.isArray(ai?.alerts)) {
    ai.alerts.forEach(item => {
      const txt = cleanText(item, 220);
      if (txt && !combinedAlerts.some(existing => existing.toLowerCase() === txt.toLowerCase())) {
        combinedAlerts.push(txt);
      }
    });
  }

  let riskLevel = ai?.riskLevel || 'low';
  if (det.alerts.some(a => a.startsWith('ALLERGY CONFLICT'))) riskLevel = 'high';
  else if (det.alerts.length > 0 && riskLevel === 'low') riskLevel = 'moderate';

  return {
    riskLevel,
    alerts: combinedAlerts.slice(0, 8),
    completenessWarnings: det.completenessWarnings,
    source: ai ? 'gemini+rules' : 'rules',
    disclaimer: 'Clinical decision support only — prescribing physician retains full clinical responsibility.'
  };
}
