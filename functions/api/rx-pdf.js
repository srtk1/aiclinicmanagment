const IDENTITY_LOOKUP_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup';
const PUBLIC_FIREBASE_WEB_KEY = 'AIzaSyBN9d2rScICrhwG0wC0gR2TJSS7kJ9UDFA';
const MAX_PDF_BYTES = 2 * 1024 * 1024;
const PDF_TTL_SECONDS = 60 * 60 * 24 * 7;

export async function onRequestOptions() {
  return new Response(null, { status: 204 });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  if (url.searchParams.get('status') === '1') {
    const hasTwilio = Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN);
    const hasMeta = Boolean(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID);
    return json({
      ok: true,
      kvReady: Boolean(env.RX_PDF_STORE),
      whatsappCloudReady: hasTwilio || hasMeta,
      twilioTemplateReady: Boolean(env.TWILIO_CONTENT_SID),
      provider: hasTwilio ? 'twilio' : hasMeta ? 'meta' : 'none'
    }, 200);
  }

  const kv = env.RX_PDF_STORE;
  if (!kv) {
    return new Response('PDF link storage is not enabled yet on Cloudflare Pages.', {
      status: 503,
      headers: { 'content-type': 'text/plain; charset=utf-8' }
    });
  }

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
    const pdfUrl = `${origin}/api/rx-pdf?id=${id}&file=${encodeURIComponent(safeFilename)}`;

    let whatsappSent = false;
    let whatsappError = '';
    let provider = 'none';
    const recipientPhone = String(parsed.autoSendPhone || '').replace(/\D/g, '');
    const caption = String(parsed.caption || 'Ayuker Clinic Digital Prescription').slice(0, 900);
    const fullText = String(parsed.fullMessage || caption).slice(0, 1400);

    // Provider 1: Twilio WhatsApp Sandbox / Live API (Try MediaUrl -> fallback Body-only -> optional ContentSid)
    if (recipientPhone.length >= 10 && env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN) {
      provider = 'twilio';
      const sid = String(env.TWILIO_ACCOUNT_SID).trim();
      const authTok = String(env.TWILIO_AUTH_TOKEN).trim();
      const fromDigits = String(env.TWILIO_WHATSAPP_FROM || '14155238886').replace(/\D/g, '') || '14155238886';
      const fromWhatsApp = `whatsapp:+${fromDigits}`;
      const toWhatsApp = `whatsapp:+${recipientPhone}`;
      const twEndpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`;
      const twHeaders = {
        'authorization': `Basic ${btoa(`${sid}:${authTok}`)}`,
        'content-type': 'application/x-www-form-urlencoded; charset=UTF-8'
      };

      const sendTwilioForm = async (paramsObj) => {
        const form = new URLSearchParams(paramsObj);
        const resp = await fetch(twEndpoint, {
          method: 'POST',
          headers: twHeaders,
          body: form.toString()
        });
        const data = await resp.json().catch(() => null);
        return { ok: resp.ok, status: resp.status, data };
      };

      try {
        // Attempt 1: Full MediaUrl PDF attachment + Full Rx Text
        let res = await sendTwilioForm({
          To: toWhatsApp,
          From: fromWhatsApp,
          Body: `${fullText}\n\n📄 Download Official Rx PDF:\n${pdfUrl}`,
          MediaUrl: pdfUrl
        });

        // Attempt 2: Trial accounts sometimes disallow MediaUrl — retry with Full Rx Text + PDF link only
        if (!res.ok && /parameter|media|trial/i.test(String(res.data?.message || ''))) {
          res = await sendTwilioForm({
            To: toWhatsApp,
            From: fromWhatsApp,
            Body: `${fullText}\n\n📄 Download Official Rx PDF (7 days):\n${pdfUrl}`
          });
        }

        // Attempt 3: If Twilio Content Template SID is configured, send pre-approved template with summary & PDF link
        if (!res.ok && env.TWILIO_CONTENT_SID) {
          res = await sendTwilioForm({
            To: toWhatsApp,
            From: fromWhatsApp,
            ContentSid: String(env.TWILIO_CONTENT_SID).trim(),
            ContentVariables: JSON.stringify({
              1: String(parsed.patientName || 'Patient'),
              2: `${caption} — PDF: ${pdfUrl}`
            })
          });
        }

        if (res.ok) {
          whatsappSent = true;
        } else {
          const code = res.data?.code ? `Twilio #${res.data.code}: ` : '';
          whatsappError = `${code}${res.data?.message || `Twilio HTTP ${res.status}`}`;
        }
      } catch (twErr) {
        whatsappError = twErr?.message || 'Twilio WhatsApp request failed.';
      }
    } else if (recipientPhone.length >= 10 && env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID) {
      // Provider 2: Meta WhatsApp Cloud API fallback
      provider = 'meta';
      try {
        const waResp = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID)}/messages`,
          {
            method: 'POST',
            headers: {
              'authorization': `Bearer ${env.WHATSAPP_TOKEN}`,
              'content-type': 'application/json'
            },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              to: recipientPhone,
              type: 'document',
              document: {
                link: pdfUrl,
                filename: safeFilename,
                caption
              }
            })
          }
        );
        if (waResp.ok) {
          whatsappSent = true;
        } else {
          const errJson = await waResp.json().catch(() => null);
          whatsappError = errJson?.error?.message || `Meta API HTTP ${waResp.status}`;
        }
      } catch (waErr) {
        whatsappError = waErr?.message || 'Meta WhatsApp request failed.';
      }
    } else if ((env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN) || (env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID)) {
      whatsappError = 'Missing patient registered phone number.';
    }

    return json({
      ok: true,
      configured: true,
      id,
      filename: safeFilename,
      url: pdfUrl,
      whatsappSent,
      whatsappError,
      provider,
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
