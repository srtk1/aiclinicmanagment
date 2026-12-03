// =============================================
// FIREBASE CONFIGURATION — COMPAT SDK
// Ayuker Clinic Management System
// =============================================

const firebaseConfig = {
  apiKey: "AIzaSyBN9d2rScICrhwG0wC0gR2TJSS7kJ9UDFA",
  authDomain: "ayuclinic.firebaseapp.com",
  projectId: "ayuclinic",
  storageBucket: "ayuclinic.firebasestorage.app",
  messagingSenderId: "182509298319",
  appId: "1:182509298319:web:a04bf65a89d2ab16ac86fa",
  measurementId: "G-7H4C807F04"
};

// Initialize Firebase (prevent double init)
if (!firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}

// Export services globally
const auth = firebase.auth();
window.authPersistenceReady = auth.setPersistence(firebase.auth.Auth.Persistence.SESSION);
window.authPersistenceReady.catch((error) => {
  console.error('Could not enable per-tab Firebase sessions:', error);
});
const db = firebase.firestore();

// Each browser tab uses per-tab SESSION auth; keep Firestore cache in-memory
// so multi-tab sessions (e.g. Doctor + Patient in one browser) receive instant
// real-time onSnapshot updates without cross-tab IndexedDB lock conflicts.

// Make globally available
window.firebaseConfig = firebaseConfig;
window.auth = auth;
window.db = db;

console.log("🔥 Firebase connected — Ayuker Clinic");