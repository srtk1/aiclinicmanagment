// =============================================
// AUTH.JS — COMPLETE AUTHENTICATION SYSTEM
// Ayuker Clinic — AI-Driven Management
// 
// Handles: Signup, Login, Google Sign-In,
// Route Protection, Session Management,
// Activity Logging, Idle Timeout,
// Online Status, Account Monitoring
// =============================================

// ------------------------------------------
// CONFIGURATION
// ------------------------------------------
// 🔧 Replace with your Render backend URL before deployment
const BACKEND_URL = ""; // e.g., "https://ayuker-backend.onrender.com"

const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION   = 15 * 60 * 1000; // 15 minutes
const IDLE_TIMEOUT       = 30 * 60 * 1000; // 30 minutes

// ------------------------------------------
// ADMIN ROLE MATCHER
// ------------------------------------------
function isSuperAdminEmail(email) {
  if (!email) return false;
  const e = email.toLowerCase().trim();
  return (
    e === "ayukerclinic@gmail.com"
  );
}
window.isSuperAdminEmail = isSuperAdminEmail;

function getCurrentPage() {
  const lastSegment = window.location.pathname.split('/').filter(Boolean).pop() || 'index';
  return lastSegment.endsWith('.html') ? lastSegment : `${lastSegment}.html`;
}
window.getCurrentPage = getCurrentPage;

function getEffectiveRole(data, user) {
  if (isSuperAdminEmail(user?.email) && user?.emailVerified === true) return 'admin';
  if (data?.role === 'admin' && data?.isActive !== false) return 'admin';
  if (['doctor', 'receptionist'].includes(data?.role) && data.roleVerified !== true) return 'patient';
  return ['doctor', 'receptionist', 'patient'].includes(data?.role) ? data.role : 'patient';
}

// ------------------------------------------
// LOADER
// ------------------------------------------
function showLoader(text = "Loading...") {
  const loader = document.getElementById("globalLoader");
  if (loader) {
    const loaderText = loader.querySelector(".loader-text");
    if (loaderText) loaderText.textContent = text;
    loader.classList.add("active");
  }
}

function hideLoader() {
  const loader = document.getElementById("globalLoader");
  if (loader) loader.classList.remove("active");
}

// ------------------------------------------
// TOAST NOTIFICATIONS
// ------------------------------------------
function showToast(title, message = "", type = "info") {
  const container = document.getElementById("toastContainer");
  if (!container) return;

  const icons = {
    success: "✅",
    error: "❌",
    warning: "⚠️",
    info: "ℹ️"
  };

  const toast = document.createElement("div");
  toast.className = `toast ${type}`;

  const iconEl = document.createElement("span");
  iconEl.className = "toast-icon";
  iconEl.textContent = icons[type] || icons.info;

  const contentEl = document.createElement("div");
  contentEl.className = "toast-content";

  const titleEl = document.createElement("div");
  titleEl.className = "toast-title";
  titleEl.textContent = String(title || "");
  contentEl.appendChild(titleEl);

  if (message) {
    const msgEl = document.createElement("div");
    msgEl.className = "toast-message";
    msgEl.textContent = String(message);
    contentEl.appendChild(msgEl);
  }

  const closeBtn = document.createElement("button");
  closeBtn.className = "toast-close";
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close notification");
  closeBtn.textContent = "✕";
  closeBtn.addEventListener("click", () => toast.remove());

  toast.append(iconEl, contentEl, closeBtn);
  container.appendChild(toast);

  // Auto remove after 5 seconds
  setTimeout(() => {
    toast.classList.add("removing");
    setTimeout(() => toast.remove(), 300);
  }, 5000);
}

// ------------------------------------------
// ACTIVITY LOGGER — Direct Firestore write
// ------------------------------------------
function logActivity(uid, action, role = "") {
  if (!uid) return;
  db.collection("activity_logs").add({
    userId: uid,
    userRole: role || sessionStorage.getItem("userRole") || "",
    action: action,
    targetId: "",
    timestamp: firebase.firestore.FieldValue.serverTimestamp()
  }).catch(err => console.error("Activity Log Error:", err));
}

// ------------------------------------------
// FAILED LOGIN COOLDOWN (localStorage)
// ------------------------------------------
function getLoginAttempts(email) {
  const data = localStorage.getItem(`attempts_${email}`);
  return data ? JSON.parse(data) : { count: 0, lockedUntil: null };
}

function recordFailedAttempt(email) {
  const attempts = getLoginAttempts(email);
  attempts.count += 1;
  if (attempts.count >= MAX_LOGIN_ATTEMPTS) {
    attempts.lockedUntil = Date.now() + LOCKOUT_DURATION;
  }
  localStorage.setItem(`attempts_${email}`, JSON.stringify(attempts));
}

function clearLoginAttempts(email) {
  localStorage.removeItem(`attempts_${email}`);
}

function isAccountLocked(email) {
  const attempts = getLoginAttempts(email);
  if (attempts.lockedUntil && Date.now() < attempts.lockedUntil) {
    return Math.ceil((attempts.lockedUntil - Date.now()) / 60000);
  }
  if (attempts.lockedUntil && Date.now() >= attempts.lockedUntil) {
    clearLoginAttempts(email);
  }
  return false;
}

// ------------------------------------------
// IDLE TIMEOUT (30 min)
// ------------------------------------------
let idleTimer;
let idleEventsBound = false;
let lastActivityWrite = 0;
const IDLE_ACTIVITY_PREFIX = "ayuker_last_activity_";

function clearIdleActivity(uid) {
  if (uid) localStorage.removeItem(`${IDLE_ACTIVITY_PREFIX}${uid}`);
}

let idleAuthUid = sessionStorage.getItem("userUid");
auth.onAuthStateChanged(user => {
  if (user) {
    idleAuthUid = user.uid;
  } else if (idleAuthUid) {
    clearIdleActivity(idleAuthUid);
    idleAuthUid = null;
  }
});

const LOGOUT_SIGNAL_KEY = "ayuker_logout_signal";
const logoutChannel = typeof BroadcastChannel !== "undefined"
  ? new BroadcastChannel("ayuker_auth")
  : null;
let handlingRemoteLogout = false;

async function applyRemoteLogout() {
  if (handlingRemoteLogout) return;
  handlingRemoteLogout = true;
  try {
    await window.authPersistenceReady;
    const currentUser = auth.currentUser || await new Promise(resolve => {
      let unsubscribe = () => {};
      const timeout = window.setTimeout(() => {
        unsubscribe();
        resolve(auth.currentUser);
      }, 3000);
      unsubscribe = auth.onAuthStateChanged(user => {
        window.clearTimeout(timeout);
        unsubscribe();
        resolve(user);
      });
    });
    if (currentUser) await auth.signOut();
  } finally {
    sessionStorage.clear();
    if (["admin.html", "doctor.html", "patient.html"].includes(getCurrentPage())) {
      window.location.replace("login.html?reason=remote-logout");
    }
  }
}

if (logoutChannel) logoutChannel.addEventListener("message", event => {
  if (event.data?.type === "logout") applyRemoteLogout();
});

window.addEventListener("storage", event => {
  if (event.key === LOGOUT_SIGNAL_KEY && event.newValue) applyRemoteLogout();
});

function broadcastLogout() {
  const signal = { type: "logout", at: Date.now(), nonce: Math.random().toString(36).slice(2) };
  if (logoutChannel) logoutChannel.postMessage(signal);
  localStorage.setItem(LOGOUT_SIGNAL_KEY, JSON.stringify(signal));
}

function resetIdleTimer() {
  clearTimeout(idleTimer);
  const uid = auth.currentUser?.uid || sessionStorage.getItem("userUid");
  if (!uid) return;

  const activityKey = `${IDLE_ACTIVITY_PREFIX}${uid}`;
  const storedActivity = Number(localStorage.getItem(activityKey)) || Date.now();
  const remaining = Math.max(0, IDLE_TIMEOUT - (Date.now() - storedActivity));
  idleTimer = setTimeout(async () => {
    const latestActivity = Number(localStorage.getItem(activityKey)) || storedActivity;
    if (Date.now() - latestActivity < IDLE_TIMEOUT) {
      resetIdleTimer();
      return;
    }
    showToast("Session Expired", "You've been logged out due to inactivity.", "warning");
    await auth.signOut().catch(error => console.error("Idle sign-out error:", error));
    sessionStorage.clear();
    setTimeout(() => {
      window.location.replace("login.html?reason=timeout");
    }, 1500);
  }, remaining);
}

function startIdleTracking() {
  const uid = auth.currentUser?.uid || sessionStorage.getItem("userUid");
  if (!uid) return;

  const activityKey = `${IDLE_ACTIVITY_PREFIX}${uid}`;
  // A persisted Firebase login may outlive the browser process. Start a fresh
  // inactivity window when its protected page is opened again.
  localStorage.setItem(activityKey, String(Date.now()));
  lastActivityWrite = Date.now();

  if (!idleEventsBound) {
    const recordActivity = () => {
      const now = Date.now();
      if (now - lastActivityWrite >= 5000) {
        localStorage.setItem(activityKey, String(now));
        lastActivityWrite = now;
      }
      resetIdleTimer();
    };
    ["click", "keydown", "mousemove", "touchstart", "scroll"].forEach(eventName =>
      document.addEventListener(eventName, recordActivity, { passive: true })
    );
    window.addEventListener("focus", recordActivity);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") recordActivity();
    });
    window.addEventListener("storage", event => {
      if (event.key === activityKey) resetIdleTimer();
    });
    idleEventsBound = true;
  }

  resetIdleTimer();
}

// ------------------------------------------
// ONLINE STATUS — Direct Firestore update
// ------------------------------------------
async function updateOnlineStatus(uid) {
  try {
    await db.collection("users").doc(uid).update({
      isOnline: true,
      lastActivity: firebase.firestore.FieldValue.serverTimestamp()
    });
  } catch (error) {
    console.error("Online status update error:", error);
  }
}

// ------------------------------------------
// LIVE ACCOUNT MONITOR (isActive + role changes)
// Real-time Firestore snapshot listener
// ------------------------------------------
let accountListener = null;

function startAccountListener(uid) {
  if (accountListener) return;

  const userRef = db.collection("users").doc(uid);
  const currentPage = getCurrentPage();
  let lastSeenClaimsUpdate = null;

  accountListener = userRef.onSnapshot(async (snap) => {
    if (!snap.exists) return;
    const data = snap.data();

    // Check if account was explicitly deactivated
    if (data.isActive === false) {
      logActivity(uid, "FORCE_LOGOUT_DEACTIVATED");
      await auth.signOut();
      sessionStorage.clear();
      window.location.replace("login.html?reason=deactivated");
      return;
    }

    // Track role changes via claimsUpdatedAt
    const claimsTS = data.claimsUpdatedAt ? data.claimsUpdatedAt.toMillis() : null;
    const isFirstSnapshot = lastSeenClaimsUpdate === null;
    const claimsJustChanged = claimsTS && claimsTS !== lastSeenClaimsUpdate;
    lastSeenClaimsUpdate = claimsTS;

    const user = auth.currentUser;
    if (user && claimsJustChanged && !isFirstSnapshot) {
      showToast("Role Changed", "Your role has been updated. Please log in again.", "warning");
      setTimeout(async () => {
        await auth.signOut();
        sessionStorage.clear();
        window.location.replace("login.html");
      }, 2000);
      return;
    }

    // Check if user is on the correct page for their role using Firestore doc data
    if (user && data.role) {
      const emailLower = (user.email || "").toLowerCase().trim();
      const isSuperAdmin = isSuperAdminEmail(emailLower);
      const currentRole = isSuperAdmin && user.emailVerified ? "admin" : getEffectiveRole(data, user);

      const pageRoles = {
        "admin.html": ["admin"],
        "doctor.html": ["admin", "doctor", "receptionist"],
        "patient.html": ["admin", "patient"]
      };
      const allowed = pageRoles[currentPage] || [];
      if (allowed.length > 0 && !allowed.includes(currentRole)) {
        redirectByRole(currentRole, data.name, data.profilePhoto);
      }
    }
  });
}

function stopAccountListener() {
  if (accountListener) {
    accountListener();
    accountListener = null;
  }
}

// ------------------------------------------
// BACKEND HELPER (for register/login/google-login)
// Sends Firebase ID token to Render backend
// ------------------------------------------
async function callBackend(endpoint, idToken, body = null) {
  if (!BACKEND_URL) {
    console.warn("BACKEND_URL not set — skipping backend call to", endpoint);
    return null;
  }

  const res = await fetch(`${BACKEND_URL}${endpoint}`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${idToken}`,
      "Content-Type": "application/json"
    },
    body: body ? JSON.stringify(body) : undefined
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Request failed: ${res.status}`);
  return data;
}

// ------------------------------------------
// GET CURRENT USER DATA
// ------------------------------------------
async function getCurrentUser() {
  await window.authPersistenceReady;
  return new Promise((resolve) => {
    auth.onAuthStateChanged(async (user) => {
      if (!user) {
        resolve(null);
        return;
      }
      try {
        const doc = await db.collection("users").doc(user.uid).get();
        if (doc.exists) {
          resolve({ uid: user.uid, ...doc.data(), firebaseUser: user });
        } else {
          resolve(null);
        }
      } catch (err) {
        console.error("getCurrentUser error:", err);
        resolve(null);
      }
    });
  });
}

// Make globally available
window.getCurrentUser = getCurrentUser;

// ------------------------------------------
// ------------------------------------------
// REDIRECT BY ROLE
// ------------------------------------------
function redirectByRole(role, name, profilePhoto) {
  sessionStorage.setItem("userName", name || "");
  sessionStorage.setItem("userPhoto", profilePhoto || "");
  sessionStorage.setItem("userRole", role || "");
  if (auth.currentUser) {
    sessionStorage.setItem("userUid", auth.currentUser.uid);
    sessionStorage.setItem("userEmail", auth.currentUser.email || "");
  }

  switch (role) {
    case "admin":
      window.location.replace("admin.html");
      break;
    case "doctor":
    case "receptionist":
      window.location.replace("doctor.html");
      break;
    case "patient":
      window.location.replace("patient.html");
      break;
    default:
      showToast("Error", "Invalid role. Contact admin.", "error");
      auth.signOut();
  }
}

// ------------------------------------------
// SIGNUP (creates user in Firebase Auth + Firestore)
// ------------------------------------------
const signupForm = document.getElementById("signupForm");
if (signupForm) {
  const signupBtn = signupForm.querySelector("button[type='submit']");

  signupForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const name         = document.getElementById("regName").value.trim();
    const phone        = document.getElementById("regPhone").value.trim();
    const email        = document.getElementById("regEmail").value.trim().toLowerCase();
    const password     = document.getElementById("regPassword").value;

    if (!name || !phone || !email || !password) {
      showToast("Validation Error", "Please fill all fields.", "warning");
      return;
    }

    if (password.length < 6) {
      showToast("Weak Password", "Password must be at least 6 characters.", "warning");
      return;
    }

    if (signupBtn) signupBtn.disabled = true;
    showLoader("Creating your account...");

    let userCredential;
    try {
      await window.authPersistenceReady;
      // Create Firebase Auth user
      userCredential = await auth.createUserWithEmailAndPassword(email, password);
      const uid = userCredential.user.uid;
      const idToken = await userCredential.user.getIdToken();

      const roleToSet = "patient";

      await db.collection("users").doc(uid).set({
        uid,
        name,
        phone,
        email,
        role: roleToSet,
        isActive: true,
        profilePhoto: "",
        isOnline: true,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        lastLogin: firebase.firestore.FieldValue.serverTimestamp(),
        lastActivity: firebase.firestore.FieldValue.serverTimestamp()
      }, { merge: true });

      if (isSuperAdminEmail(email)) {
        await userCredential.user.sendEmailVerification();
        await auth.signOut();
        showToast("Verify Admin Email", "Check the clinic admin inbox to verify this address before signing in.", "info");
        return;
      }

      // Store in sessionStorage immediately
      sessionStorage.setItem("userName", name);
      sessionStorage.setItem("userRole", roleToSet);
      sessionStorage.setItem("userEmail", email);
      sessionStorage.setItem("userUid", uid);

      // Force token refresh to pick up custom claims
      await userCredential.user.getIdToken(true).catch(() => {});

      logActivity(uid, "SIGNUP", roleToSet);
      showToast("Welcome!", `${name} registered successfully.`, "success");

      setTimeout(() => {
        redirectByRole(roleToSet, name, "");
      }, 800);

    } catch (error) {
      console.error("Signup error:", error);
      // Cleanup: delete Auth user only if it was newly created and Firestore failed
      if (userCredential && error.code !== "auth/email-already-in-use") {
        await userCredential.user.delete().catch(() => {});
      }

      if (error.code === "auth/email-already-in-use") {
        // Auto-switch to Login tab smoothly
        showToast(
          "Email Already Registered",
          `${email} is already registered! Switched to Login tab. Please enter password and login.`,
          "info"
        );
        if (typeof window.switchAuthTab === "function") {
          window.switchAuthTab("login");
        }
        const loginEmailInput = document.getElementById("loginEmail");
        const loginPasswordInput = document.getElementById("loginPassword");
        if (loginEmailInput) {
          loginEmailInput.value = email;
          loginEmailInput.classList.add("input-highlight");
          setTimeout(() => loginEmailInput.classList.remove("input-highlight"), 1500);
        }
        if (loginPasswordInput) {
          if (password) loginPasswordInput.value = password;
          loginPasswordInput.focus();
        }
        return;
      }

      let msg = "Signup failed. Please try again.";
      if (error.code === "auth/weak-password") msg = "Password is too weak (min 6 chars).";
      else if (error.code === "auth/invalid-email") msg = "Invalid email address.";

      showToast("Signup Failed", msg, "error");
    } finally {
      hideLoader();
      if (signupBtn) signupBtn.disabled = false;
    }
  });
}

// ------------------------------------------
// LOGIN (email + password)
// ------------------------------------------
const loginForm = document.getElementById("loginForm");
if (loginForm) {
  const loginBtn = loginForm.querySelector("button[type='submit']");

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const email    = document.getElementById("loginEmail").value.trim().toLowerCase();
    const password = document.getElementById("loginPassword").value;

    if (!email || !password) {
      showToast("Validation Error", "Please enter email and password.", "warning");
      return;
    }

    // Check lockout
    const lockRemaining = isAccountLocked(email);
    if (lockRemaining) {
      showToast("Account Locked", `Too many failed attempts. Try again in ${lockRemaining} minute(s).`, "error");
      return;
    }

    if (loginBtn) loginBtn.disabled = true;
    showLoader("Verifying credentials...");

    try {
      await window.authPersistenceReady;
      const userCredential = await auth.signInWithEmailAndPassword(email, password);
      if (isSuperAdminEmail(email) && !userCredential.user.emailVerified) {
        await userCredential.user.sendEmailVerification().catch(() => {});
        await auth.signOut();
        showToast("Verify Admin Email", "Verify the clinic admin email before accessing administration controls.", "error");
        return;
      }
      const uid = userCredential.user.uid;
      const idToken = await userCredential.user.getIdToken();

      // Try backend login (syncs custom claims)
      let backendResult = null;
      try {
        backendResult = await callBackend("/login", idToken);
      } catch (backendErr) {
        console.warn("Backend login failed, reading role from Firestore:", backendErr);
      }

      // Read user document, or initialize if created via Firebase Console
      let role, name, profilePhoto;
      const isMasterAdmin = isSuperAdminEmail(email);

      if (isMasterAdmin) {
        role = "admin";
        const { data } = await resolveUserRole(uid, userCredential.user);
        name = data?.name || "Clinic Administrator";
        profilePhoto = data?.profilePhoto || "";
      } else {
        const { data } = await resolveUserRole(uid, userCredential.user);
        if (data.isActive === false) {
          showToast("Account Deactivated", "Your account has been deactivated. Please contact administrator.", "error");
          await auth.signOut();
          return;
        }
        role = getEffectiveRole(data, userCredential.user);
        name = data.name || (userCredential.user.email ? userCredential.user.email.split("@")[0] : "User");
        profilePhoto = data.profilePhoto || "";
      }

      // Force token refresh
      await userCredential.user.getIdToken(true).catch(() => {});
      clearLoginAttempts(email);
      logActivity(uid, "LOGIN", role);

      // Save credentials in session storage immediately
      sessionStorage.setItem("userName", name);
      sessionStorage.setItem("userRole", role);
      sessionStorage.setItem("userEmail", email);
      sessionStorage.setItem("userUid", uid);
      sessionStorage.setItem("userPhoto", profilePhoto);

      // Update online status
      await db.collection("users").doc(uid).update({
        lastLogin: firebase.firestore.FieldValue.serverTimestamp(),
        isOnline: true,
        lastActivity: firebase.firestore.FieldValue.serverTimestamp()
      }).catch(() => {});

      showToast("Welcome Back!", `Logged in as ${name || email}`, "success");

      setTimeout(() => {
        redirectByRole(role, name, profilePhoto);
      }, 600);

    } catch (error) {
      console.error("Login Error:", error);
      recordFailedAttempt(email);
      const attempts  = getLoginAttempts(email);
      const remaining = MAX_LOGIN_ATTEMPTS - attempts.count;

      if (remaining <= 0) {
        showToast("Account Locked", "Too many failed attempts. Try again in 15 minutes.", "error");
      } else if (error.code === "auth/user-not-found") {
        showToast("Login Failed", "No account found with this email.", "error");
      } else if (error.code === "auth/wrong-password" || error.code === "auth/invalid-credential") {
        showToast("Login Failed", `Invalid password. ${remaining} attempt(s) remaining.`, "error");
      } else if (error.code === "permission-denied" || error.message?.includes("Missing or insufficient permissions")) {
        showToast("Permission Notice", "Missing or insufficient permissions. Update firestore.rules in Firebase Console.", "error");
      } else {
        showToast("Login Failed", error.message || "Invalid credentials. Please try again.", "error");
      }
    } finally {
      hideLoader();
      if (loginBtn) loginBtn.disabled = false;
    }
  });
}

// ------------------------------------------
// RESOLVE USER ROLE (Firebase Console friendly)
// ------------------------------------------
async function resolveUserRole(uid, firebaseUser) {
  const emailLower = (firebaseUser?.email || "").toLowerCase().trim();
  const isSuperAdmin = isSuperAdminEmail(emailLower) && firebaseUser?.emailVerified === true;

  let doc = await db.collection("users").doc(uid).get().catch(() => null);
  if (doc && doc.exists) {
    let data = doc.data() || {};

    // CRITICAL: If this is ayukerclinic@gmail.com, FORCE role to "admin"
    // and update Firestore immediately so the database document is permanently healed!
    if (isSuperAdmin && data.role !== "admin") {
      data.role = "admin";
      try {
        await db.collection("users").doc(uid).set({
          role: "admin",
          email: emailLower,
          name: data.name || "Clinic Administrator",
          isActive: true,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
        console.log("Successfully upgraded", emailLower, "to admin in Firestore!");
      } catch (err) {
        console.error("Failed to upgrade admin role in Firestore:", err);
      }
    }

    return { doc, data };
  }

  // Missing profiles never gain privileges based on being the first account.
  const assignedRole = isSuperAdmin ? "admin" : "patient";
  const name = firebaseUser?.displayName || (emailLower ? emailLower.split("@")[0] : (assignedRole === "admin" ? "Clinic Administrator" : "User"));

  const initialData = {
    uid: uid,
    name: name,
    email: emailLower,
    phone: firebaseUser?.phoneNumber || "",
    role: assignedRole,
    isActive: true,
    isOnline: true,
    profilePhoto: firebaseUser?.photoURL || "",
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    lastLogin: firebase.firestore.FieldValue.serverTimestamp(),
    lastActivity: firebase.firestore.FieldValue.serverTimestamp()
  };

  await db.collection("users").doc(uid).set(initialData, { merge: true }).catch(err => {
    console.error("Failed to write initial user doc:", err);
  });

  return { doc: { exists: true, data: () => initialData }, data: initialData };
}

// ------------------------------------------
// GOOGLE LOGIN & REDIRECT FALLBACK
// ------------------------------------------
const googleLoginBtn = document.getElementById("googleLoginBtn");

async function handleGoogleLoginResult(userCredential) {
  const uid = userCredential.user.uid;
  const idToken = await userCredential.user.getIdToken();
  const emailLower = (userCredential.user?.email || "").toLowerCase().trim();
  const isSuperAdmin = isSuperAdminEmail(emailLower) && userCredential.user?.emailVerified === true;

  let backendResult = null;
  try {
    backendResult = await callBackend("/google-login", idToken);
  } catch (backendErr) {
    console.warn("Backend google-login failed, handling locally:", backendErr);
  }

  let role = "patient", name = userCredential.user?.displayName || "User", profilePhoto = userCredential.user?.photoURL || "";

  if (isSuperAdmin) {
    role = "admin";
    const { data } = await resolveUserRole(uid, userCredential.user);
    name = data?.name || name || "Clinic Administrator";
    profilePhoto = data?.profilePhoto || profilePhoto;
  } else {
    try {
      const { data } = await resolveUserRole(uid, userCredential.user);
      if (data.isActive === false) {
        showToast("Account Deactivated", "Your account has been deactivated.", "error");
        await auth.signOut();
        hideLoader();
        return;
      }
      role = getEffectiveRole(data, userCredential.user);
      name = data.name || userCredential.user?.displayName || "User";
      profilePhoto = data.profilePhoto || userCredential.user?.photoURL || "";
    } catch (firestoreErr) {
      console.warn("Firestore user lookup fallback to default patient profile:", firestoreErr);
    }
  }

  await userCredential.user.getIdToken(true).catch(() => {});
  logActivity(uid, "LOGIN_GOOGLE", role);

  await db.collection("users").doc(uid).update({
    lastLogin: firebase.firestore.FieldValue.serverTimestamp(),
    isOnline: true,
    lastActivity: firebase.firestore.FieldValue.serverTimestamp()
  }).catch(() => {});

  showToast("Welcome!", `Signed in as ${name || "User"}`, "success");

  setTimeout(() => {
    redirectByRole(role, name, profilePhoto);
  }, 600);
}

// Handle Google Redirect sign-in result on page load
if (auth && typeof auth.getRedirectResult === "function") {
  window.authPersistenceReady.then(() => auth.getRedirectResult()).then(async (result) => {
    if (result && result.user) {
      showLoader("Processing Google Sign-In...");
      await handleGoogleLoginResult(result);
    }
  }).catch((error) => {
    console.error("Google redirect login error:", error);
    hideLoader();
  });
}

if (googleLoginBtn) {
  googleLoginBtn.addEventListener("click", async () => {
    showLoader("Signing in with Google...");
    try {
      await window.authPersistenceReady;
      const provider = new firebase.auth.GoogleAuthProvider();
      provider.addScope('email');
      provider.addScope('profile');

      try {
        const userCredential = await auth.signInWithPopup(provider);
        await handleGoogleLoginResult(userCredential);
      } catch (popupErr) {
        if (popupErr.code === "auth/popup-blocked") {
          console.warn("Popup blocked, falling back to redirect...");
          await auth.signInWithRedirect(provider);
        } else {
          throw popupErr;
        }
      }
    } catch (error) {
      console.error("Google login error:", error);
      hideLoader();

      if (error.code === "auth/operation-not-allowed") {
        showToast(
          "Google Auth Disabled in Firebase",
          "Go to Firebase Console -> Authentication -> Sign-in method and enable Google provider.",
          "error"
        );
      } else if (error.code === "auth/unauthorized-domain") {
        showToast(
          "Domain Not Authorized",
          `Add '${window.location.hostname}' under Firebase Console -> Authentication -> Settings -> Authorized domains.`,
          "error"
        );
      } else if (error.code !== "auth/popup-closed-by-user") {
        showToast("Google Sign-In Error", error.message || "Please try again.", "error");
      }
    }
  });
}

// ------------------------------------------
// ROUTE PROTECTION — Token-based role check
// ------------------------------------------
let authListenerAttached = false;

async function protectRoute() {
  const page = getCurrentPage();
  const protectedPages = ["admin.html", "doctor.html", "patient.html"];
  if (!protectedPages.includes(page)) return;
  if (authListenerAttached) return;
  authListenerAttached = true;

  try {
    await window.authPersistenceReady;
  } catch (error) {
    console.error('Auth persistence setup failed:', error);
    window.location.replace('login.html?reason=auth');
    return;
  }

  auth.onAuthStateChanged(async (user) => {
    if (!user) {
      window.location.replace("login.html");
      return;
    }

    try {
      const emailLower = (user.email || "").toLowerCase().trim();
      if (isSuperAdminEmail(emailLower) && !user.emailVerified) {
        await auth.signOut();
        sessionStorage.clear();
        window.location.replace("login.html");
        return;
      }
      const isSuperAdmin = isSuperAdminEmail(emailLower) && user.emailVerified;

      // Get role from Firestore (source of truth) with auto-resolve for console-created users
      const { data } = await resolveUserRole(user.uid, user);

      if (data && data.isActive === false && !isSuperAdmin) {
        await auth.signOut();
        sessionStorage.clear();
        window.location.replace("login.html?reason=deactivated");
        return;
      }

      const role = getEffectiveRole(data, user);
      const name = data.name || (isSuperAdmin ? "Clinic Administrator" : (emailLower ? emailLower.split("@")[0] : "User"));

      // Store user info in sessionStorage
      sessionStorage.setItem("userName", name);
      sessionStorage.setItem("userPhoto", data.profilePhoto || "");
      sessionStorage.setItem("userRole", role);
      sessionStorage.setItem("userUid", user.uid);
      sessionStorage.setItem("userEmail", emailLower);

      // Check page access
      const pageRoles = {
        "admin.html": ["admin"],
        "doctor.html": ["admin", "doctor", "receptionist"],
        "patient.html": ["admin", "patient"]
      };

      const allowedRoles = pageRoles[page] || [];

      if (role === "admin" || allowedRoles.includes(role)) {
        // Correct page — initialize dashboard
        startAccountListener(user.uid);
        startIdleTracking();
        updateOnlineStatus(user.uid);
        logActivity(user.uid, `PAGE_ACCESS: ${page}`, role);

        // Trigger dashboard initialization (if dashboard.js loaded)
        if (typeof initDashboard === "function") {
          initDashboard(role, data);
        }
      } else {
        // Wrong page — redirect to correct dashboard
        redirectByRole(role, name, data.profilePhoto);
      }

    } catch (error) {
      console.error("Route protection error:", error);
      window.location.replace("login.html");
    }
  });
}

// Auto-run route protection
protectRoute();

// ------------------------------------------
// CHECK ROLE ACCESS (hide/show UI elements)
// ------------------------------------------
function checkRoleAccess() {
  const role = sessionStorage.getItem("userRole") || "";

  // Hide elements not for this role
  document.querySelectorAll("[data-role]").forEach(el => {
    const allowedRoles = el.dataset.role.split(",").map(r => r.trim());
    if (allowedRoles.includes(role) || allowedRoles.includes("all")) {
      el.style.display = "";
    } else {
      el.style.display = "none";
    }
  });
}

window.checkRoleAccess = checkRoleAccess;

// ------------------------------------------
// LOGOUT
// ------------------------------------------
window.handleLogout = async function () {
  try {
    broadcastLogout();
    const user = auth.currentUser;
    if (user) {
      logActivity(user.uid, "LOGOUT");
      await db.collection("users").doc(user.uid).update({
        isOnline: false,
        lastActivity: firebase.firestore.FieldValue.serverTimestamp()
      }).catch(() => {});
    }
    stopAccountListener();
    await auth.signOut();
    sessionStorage.clear();
    window.location.replace("login.html");
  } catch (error) {
    console.error("Logout Error:", error);
    // Force redirect even on error
    sessionStorage.clear();
    window.location.replace("login.html");
  }
};

// ------------------------------------------
// TAB CLOSE TRACKING
// ------------------------------------------
window.addEventListener("beforeunload", () => {
  const user = auth.currentUser;
  if (user) {
    // Use sendBeacon for reliable tab-close detection
    db.collection("users").doc(user.uid).update({
      isOnline: false,
      lastActivity: firebase.firestore.FieldValue.serverTimestamp()
    }).catch(() => {});
  }
});

// ------------------------------------------
// LOGIN PAGE: Check for redirect reasons
// ------------------------------------------
(async function checkRedirectReason() {
  const page = getCurrentPage();
  if (page !== "login.html") return;

  try {
    await window.authPersistenceReady;
  } catch (error) {
    console.error('Auth persistence setup failed:', error);
    return;
  }

  const params = new URLSearchParams(window.location.search);
  const reason = params.get("reason");

  if (reason === "timeout") {
    setTimeout(() => showToast("Session Expired", "You were logged out due to inactivity.", "warning"), 500);
  } else if (reason === "deactivated") {
    setTimeout(() => showToast("Account Deactivated", "Your account has been deactivated. Contact admin.", "error"), 500);
  }

  // If user is already logged in, redirect to dashboard
  auth.onAuthStateChanged(async (user) => {
    if (user && page === "login.html") {
      try {
        const emailLower = (user.email || "").toLowerCase().trim();
        if (isSuperAdminEmail(emailLower) && !user.emailVerified) return;
        const isSuperAdmin = isSuperAdminEmail(emailLower);
        const { data } = await resolveUserRole(user.uid, user);
        const role = getEffectiveRole(data, user);
        const name = data?.name || (isSuperAdmin ? "Clinic Administrator" : "User");

        if (data && data.isActive !== false) {
          redirectByRole(role, name, data?.profilePhoto);
        }
      } catch (err) {
        console.error("Auto-redirect check error:", err);
      }
    }
  });
})();

// ------------------------------------------
// AUTH TAB SWITCHING (fallback if page script did not define it)
// ------------------------------------------
if (typeof window.switchAuthTab !== "function") {
  window.switchAuthTab = function(tab) {
    document.querySelectorAll(".auth-tab").forEach(t => t.classList.remove("active"));
    document.querySelectorAll(".auth-form-panel").forEach(p => {
      p.classList.remove("active", "is-on");
      p.style.display = "none";
    });

    document.querySelector(`[data-auth-tab="${tab}"]`)?.classList.add("active");
    const target = document.getElementById(`${tab}Panel`);
    if (target) {
      target.style.display = "block";
      target.classList.add("active", "is-on");
    }
  };
}

// ------------------------------------------
// TOGGLE PASSWORD VISIBILITY
// ------------------------------------------
window.togglePassword = function(inputId) {
  const input = document.getElementById(inputId);
  if (!input) return;
  input.type = input.type === "password" ? "text" : "password";
};

// ------------------------------------------
// Expose globally for dashboard.js
window.showLoader = showLoader;
window.hideLoader = hideLoader;
window.showToast = showToast;
window.logActivity = logActivity;
window.updateOnlineStatus = updateOnlineStatus;
window.isSuperAdminEmail = isSuperAdminEmail;
window.resolveUserRole = resolveUserRole;
window.redirectByRole = redirectByRole;