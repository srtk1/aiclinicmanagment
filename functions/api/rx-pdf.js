const IDENTITY_LOOKUP_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup';
const PUBLIC_FIREBASE_WEB_KEY = 'AIzaSyBN9d2rScICrhwG0wC0gR2TJSS7kJ9UDFA';
const MAX_PDF_BYTES = 2 * 1024 * 1024;
const PDF_TTL_SECONDS = 60 * 60 * 24 * 7;

export async function onRequestOptions() {
  return new Response(null, { status: 204 });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const kv = env.RX_PDF_STORE;
  if (!kv) {
    return new Response('PDF link storage is not enabled yet on Cloudflare Pages.', {
      status: 503,
      headers: { 'content-type': 'text/plain; charset=utf-8' }
    });
  }

  const url = new URL(request.url);
  const id = String(url.searchParams.get('id') || '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return new Response('Invalid prescription PDF link.', {
      status: 400,
      headers: { 'content-type': 'text/plain; charset=utf-8' }
    });
  }

  const result = await kv.getWithMetadata(id, { type: 'arrayBuffer' });
  if (!result || !result.value) {
    return new Response('This prescription PDF link has expired or does not exist.', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8' }
    });
  }

  const safeFilename = sanitizeFilename(result.metadata?.filename || 'Ayuker_Prescription.pdf');
  return new Response(result.value, {
    status: 200,
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `inline; filename="${safeFilename}"`,
      'cache-control': 'private, max-age=3600',
      'x-content-type-options': 'nosniff'
    }
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return json({ ok: false, error: 'Authentication required.' }, 401);
    }

    const firebaseApiKey = env.FIREBASE_API_KEY || PUBLIC_FIREBASE_WEB_KEY;
    const account = await verifyFirebaseIdToken(token, firebaseApiKey);
    if (!account || account.disabled) {
      return json({ ok: false, error: 'Invalid or disabled user session.' }, 401);
    }

    const kv = env.RX_PDF_STORE;
    if (!kv) {
      return json({ ok: false, configured: false, reason: 'KV_NOT_BOUND' }, 200);
    }

    const rawBody = await request.text();
    if (rawBody.length > 3 * 1024 * 1024) {
      return json({ ok: false, error: 'PDF payload too large (max 2 MB).' }, 413);
    }

    let parsed;
    try {
      parsed = JSON.parse(rawBody || '{}');
    } catch {
      return json({ ok: false, error: 'Invalid JSON payload.' }, 400);
    }

    const rawBase64 = String(parsed.pdfBase64 || '').replace(/^data:application\/pdf[^,]*,/, '').trim();
    if (!rawBase64) {
      return json({ ok: false, error: 'Missing PDF content.' }, 400);
    }

    const bytes = decodeBase64ToBytes(rawBase64);
    if (!bytes.length || bytes.length > MAX_PDF_BYTES) {
      return json({ ok: false, error: 'PDF file must be under 2 MB.' }, 413);
    }

    // Verify %PDF- header so only real PDF files can be hosted.
    if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d)) {
      return json({ ok: false, error: 'Invalid PDF signature.' }, 400);
    }

    const id = crypto.randomUUID();
    const safeFilename = sanitizeFilename(parsed.filename || 'Ayuker_Prescription.pdf');
    await kv.put(id, bytes.buffer, {
      expirationTtl: PDF_TTL_SECONDS,
      metadata: {
        filename: safeFilename,
        uid: account.localId || ''
      }
    });

    const origin = new URL(request.url).origin;
    return json({
      ok: true,
      configured: true,
      id,
      filename: safeFilename,
      url: `${origin}/api/rx-pdf?id=${id}`,
      expiresInDays: 7
    }, 200);
  } catch (err) {
    console.error('rx-pdf error:', err?.message || err);
    return json({ ok: false, error: err?.message || 'Could not upload PDF right now.' }, 500);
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

function sanitizeFilename(name) {
  const cleaned = String(name || 'Ayuker_Prescription.pdf')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 80);
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

function decodeBase64ToBytes(base64) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function verifyFirebaseIdToken(idToken, apiKey) {
  const res = await fetch(`${IDENTITY_LOOKUP_URL}?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ idToken })
  });

  if (!res.ok) {
    return null;
  }

  const data = await res.json();
  return data.users?.[0] || null;
}
