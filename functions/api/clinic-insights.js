const IDENTITY_LOOKUP_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup';
const FIRESTORE_BASE = 'https://firestore.googleapis.com/v1/projects';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const SUPER_ADMIN_EMAIL = 'ayukerclinic@gmail.com';
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

export async function onRequestOptions() {
  return new Response(null, { status: 204 });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return json({ error: 'Authentication required.' }, 401);
    }

    const firebaseApiKey = env.FIREBASE_API_KEY;
    const geminiApiKey = env.GEMINI_API_KEY;
    const projectId = env.FIREBASE_PROJECT_ID || 'ayuclinic';

    if (!firebaseApiKey || !geminiApiKey) {
      return json({ error: 'AI insights environment variables are not configured.' }, 503);
    }

    const account = await verifyFirebaseIdToken(token, firebaseApiKey);
    if (!account || account.disabled) {
      return json({ error: 'Invalid or disabled user session.' }, 401);
    }

    const isSuperAdmin =
      String(account.email || '').toLowerCase().trim() === SUPER_ADMIN_EMAIL &&
      account.emailVerified === true;

    let isAdmin = isSuperAdmin;
    if (!isAdmin) {
      const userDoc = await fetchUserDoc(projectId, account.localId, token);
      isAdmin = Boolean(userDoc && userDoc.role === 'admin' && userDoc.isActive !== false);
    }

    if (!isAdmin) {
      return json({ error: 'Admin access required for clinic AI insights.' }, 403);
    }

    const rawBody = await request.text();
    if (rawBody.length > 4096) {
      return json({ error: 'Request payload too large.' }, 413);
    }

    let parsed;
    try {
      parsed = JSON.parse(rawBody || '{}');
    } catch {
      return json({ error: 'Invalid JSON payload.' }, 400);
    }

    // Strictly sanitize to aggregate numeric operational counts only (no patient PII/PHI).
    const metrics = sanitizeMetrics(parsed);
    const model = env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
    const insights = await generateGeminiInsights(geminiApiKey, model, metrics);

    return json(insights, 200);
  } catch (err) {
    const status = err?.status || 500;
    console.error('clinic-insights error:', err?.message || err);
    return json(
      { error: status < 500 ? err.message : 'Unable to generate AI insights right now.' },
      status
    );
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

function toSafeCount(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(Math.floor(num), 1000000);
}

function sanitizeMetrics(input) {
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const byWeekday = {};
  weekdays.forEach((day) => {
    byWeekday[day] = toSafeCount(input?.byWeekday?.[day]);
  });

  return {
    totalAppointments: toSafeCount(input?.totalAppointments),
    waiting: toSafeCount(input?.waiting),
    inProgress: toSafeCount(input?.inProgress),
    completed: toSafeCount(input?.completed),
    cancelled: toSafeCount(input?.cancelled),
    byWeekday,
    byTimeWindow: {
      morning: toSafeCount(input?.byTimeWindow?.morning),
      afternoon: toSafeCount(input?.byTimeWindow?.afternoon),
      evening: toSafeCount(input?.byTimeWindow?.evening)
    }
  };
}

async function verifyFirebaseIdToken(idToken, apiKey) {
  const res = await fetch(`${IDENTITY_LOOKUP_URL}?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ idToken })
  });

  if (!res.ok) {
    if (res.status === 400) return null;
    throw Object.assign(new Error('Firebase token verification failed.'), { status: 502 });
  }

  const data = await res.json();
  return Array.isArray(data?.users) && data.users.length > 0 ? data.users[0] : null;
}

async function fetchUserDoc(projectId, uid, idToken) {
  const url = `${FIRESTORE_BASE}/${encodeURIComponent(projectId)}/databases/(default)/documents/users/${encodeURIComponent(uid)}`;
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${idToken}` }
  });
  if (res.status === 404 || res.status === 403) return null;
  if (!res.ok) throw Object.assign(new Error('Failed to verify admin profile.'), { status: 502 });

  const doc = await res.json();
  const fields = doc?.fields || {};
  return {
    role: fields.role?.stringValue || '',
    isActive: 'booleanValue' in (fields.isActive || {}) ? fields.isActive.booleanValue : true
  };
}

async function generateGeminiInsights(apiKey, model, metrics) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  const prompt = [
    'You are a clinic operations analyst.',
    'Given ONLY these aggregate appointment counts (no patient data), write:',
    '1) A concise 2-sentence operational summary.',
    '2) 3 to 4 actionable staffing or scheduling recommendations.',
    'Metrics JSON:',
    JSON.stringify(metrics)
  ].join('\n');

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
            temperature: 0.3,
            responseMimeType: 'application/json',
            responseSchema: {
              type: 'OBJECT',
              properties: {
                summary: { type: 'STRING' },
                recommendations: {
                  type: 'ARRAY',
                  items: { type: 'STRING' }
                }
              },
              required: ['summary', 'recommendations']
            }
          }
        })
      }
    );

    if (!res.ok) {
      throw Object.assign(new Error(`Gemini API failed (${res.status}).`), { status: 502 });
    }

    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw Object.assign(new Error('Gemini returned an empty response.'), { status: 502 });
    }

    const parsed = JSON.parse(rawText);
    const summary = typeof parsed?.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim()
      : 'Operational metrics analyzed.';
    const recommendations = Array.isArray(parsed?.recommendations)
      ? parsed.recommendations.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 6)
      : [];

    return { summary, recommendations };
  } finally {
    clearTimeout(timeoutId);
  }
}
