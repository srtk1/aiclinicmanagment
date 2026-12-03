# Clinic deployment setup

## Publish Firestore rules

Publish the repository's `firestore.rules` to the same Firebase project configured in `js/firestore.js` (`ayuclinic`). Use Firebase Console > Firestore Database > Rules, or from a trusted Firebase CLI environment run:

```sh
firebase deploy --only firestore:rules
```

The client cannot publish security rules. After publishing, sign out and back in to refresh each tab's auth state. The rules expect role and approval fields on user profiles (`role`, `roleVerified`, `isActive`).

## Prescription email

**On hold.** Active prescription workflow saves to Firestore and notifies the patient inside the portal; it does not send email or attach a PDF. Reference implementation and future reactivation checklist are archived in [future-updates/email-prescription/README.md](future-updates/email-prescription/README.md).

## Tab sessions

Firebase Auth uses `SESSION` persistence: each browser tab has an independent identity so signing into the doctor portal in one tab does not replace another tab's patient/admin identity. An explicit logout broadcasts to sibling tabs in the same browser origin.
