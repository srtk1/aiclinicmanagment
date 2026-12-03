# Future Update: Prescription Email and PDF Attachment

**Status: ON HOLD. This feature is not active in the clinic application.**

The live doctor workflow saves prescriptions to Firestore and sends an in-app notification to the patient's portal. It does not send email and does not generate/store a PDF attachment. No Cloudflare Worker, EmailJS request, or Firebase `mail` collection is called by active application code.

The archived `cloudflare-worker/` folder contains a possible future implementation using EmailJS and on-demand PDF generation. It is reference code only: do not deploy it or configure EmailJS until the clinic explicitly resumes this feature and completes a privacy/security review.

Before reactivating, confirm all of the following:

- The EmailJS account/plan supports dynamic PDF attachments. The Free plan currently does not list attachment support.
- The email template's Variable Attachment parameter, filename, and PDF content type match the Worker payload (`prescription_pdf`, `prescription_filename`).
- The EmailJS sender is verified and the service/template identifiers are configured through Cloudflare, not exposed as private credentials in browser code.
- The Worker is deployed with an allowlist for the real application origins and is tested with clinic-controlled records and recipients.
- The clinic has reviewed its patient-data privacy, email-consent, retention, and delivery requirements.
- Existing prescription records and appointment ownership rules have been validated against the live Firebase project.

Archived files:

- `cloudflare-worker/src/index.js`: Worker authorization, Firestore reads, PDF generation, and EmailJS request.
- `cloudflare-worker/package.json`: `pdf-lib` and Wrangler dependencies.
- `cloudflare-worker/wrangler.toml`: non-secret Worker configuration placeholders.

Nothing in this folder is loaded by `index.html`, `login.html`, `admin.html`, `doctor.html`, or `patient.html`.
