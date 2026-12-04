// =============================================
// DASHBOARD.JS — AYUKER CLINIC MANAGEMENT SYSTEM
// Production-Ready Unified Dashboard Controller
// Role-Based UI, Realtime Firestore Streams & Account Management
// =============================================

// State Variables
let currentRole = null;
let currentAccountRole = null;
let currentUserData = null;
let currentPatientContextData = null;
let currentPatientContextUid = null;
let adminPatientRoster = [];
let cachedAppointments = [];
let cachedUsers = [];
let cachedDoctors = [];
let cachedRecords = [];
let cachedLogs = [];
let cachedNotifications = [];
let cachedInvoices = [];
let clinicSettingsCache = null;
let cachedIndianTablets = [];
let indianTabletsByName = new Map();
let indianTabletsByGeneric = new Map();

let unsubscribeAppointments = null;
let unsubscribeUsers = null;
let unsubscribeDoctors = null;
let unsubscribeLogs = null;
let unsubscribeRecords = null;
let unsubscribeInvoices = null;
let unsubscribeNotifications = [];
let unsubscribePatientProfile = null;
let unsubscribeAdminPatientRoster = null;

let chartsInstances = {};
let currentSortColumn = 'date';
let currentSortAsc = false;
let aiInsightsRequestKey = '';
let aiInsightsRevision = 0;
let activePrescriptionSymptoms = '';
let isSavingPrescription = false;

function getLocalDateString(dateObj = new Date()) {
    const year = dateObj.getFullYear();
    const month = String(dateObj.getMonth() + 1).padStart(2, '0');
    const day = String(dateObj.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function isUserRecentlyOnline(user) {
    if (!user || !user.isOnline) return false;
    const lastMs = user.lastActivity?.toMillis?.();
    if (!lastMs) return true;
    return (Date.now() - lastMs) < (35 * 60 * 1000);
}

function normalizeStatusForFilter(status) {
    const normalized = String(status || '').trim().toLowerCase();
    if (normalized === 'in-progress') return 'in-consultation';
    return normalized;
}

function getRecordSortMillis(rec) {
    if (!rec) return 0;
    const ts = rec.timestamp?.toMillis?.();
    if (ts) return ts;
    if (rec.date) {
        const parsed = Date.parse(rec.date);
        if (!Number.isNaN(parsed)) return parsed;
    }
    return 0;
}

function sortRecordsNewestFirst(records) {
    return [...(records || [])].sort((a, b) => getRecordSortMillis(b) - getRecordSortMillis(a));
}

window.reportFirestoreError = function (collectionName, error) {
    console.error(`${collectionName} Firestore error:`, error);
    const denied = error?.code === 'permission-denied';
    const missingIndex = error?.code === 'failed-precondition' && /index/i.test(error?.message || '');
    const message = denied
        ? `Access to ${collectionName} was denied. Check this tab's signed-in account, Firestore role/approval fields, and whether the latest firestore.rules are published.`
        : missingIndex
            ? `The ${collectionName} query needs a Firestore index. Open the index link in the browser console and retry after it finishes building.`
            : `${collectionName} could not load (${error?.code || 'network error'}). Check the connection and retry.`;
    if (typeof window.showToast === 'function') {
        window.showToast(denied ? 'Firestore Access Denied' : missingIndex ? 'Firestore Index Required' : 'Firestore Load Failed', message, denied || missingIndex ? 'error' : 'warning');
    }
    return message;
};

// =============================================
// 1. UI HELPERS & NAVIGATION
// =============================================

window.switchTab = function (tabId) {
    if (window.innerWidth <= 1024) {
        document.getElementById('sidebar')?.classList.remove('active');
        document.getElementById('sidebarBackdrop')?.remove();
    }

    // Hide all tab content panes
    document.querySelectorAll('.tab-content').forEach(tab => {
        tab.classList.remove('active');
    });

    // Show target tab
    const targetTab = document.getElementById(`tab-${tabId}`);
    if (targetTab) {
        targetTab.classList.add('active');
    }

    // Highlight sidebar items
    document.querySelectorAll('.sidebar-item').forEach(item => {
        item.classList.remove('active');
        const onclickAttr = item.getAttribute('onclick') || '';
        if (onclickAttr.includes(`'${tabId}'`)) {
            item.classList.add('active');
        }
    });

    // Update Header Title
    const pageTitle = document.getElementById('pageTitle');
    if (pageTitle) {
        const isDoctorPage = (window.getCurrentPage?.() || window.location.pathname).toLowerCase().includes('doctor.html');
        const titles = {
            overview: isDoctorPage ? 'Overview & Prescription' : 'Dashboard Overview',
            appointments: 'Appointments Management',
            myAppointments: 'My Appointments',
            allAppointments: 'All Clinic Appointments',
            liveQueue: 'Live Queue & Consultations',
            patients: 'Patient Directory',
            users: 'User Management',
            doctors: 'Doctor Directory',
            walkIn: 'Walk-in Registration',
            billing: 'Billing & Invoices',
            myBills: 'Bills & Receipts',
            prescriptions: 'Prescriptions & Records',
            myRecords: 'My Health Records',
            profile: 'My Profile',
            analytics: 'Clinic Analytics',
            aiInsights: 'AI Clinical Insights',
            activityLogs: 'System Activity Logs',
            settings: 'Clinic Settings',
            bookAppointment: 'Book New Appointment'
        };
        pageTitle.textContent = titles[tabId] || 'Dashboard';
    }

    // Refresh charts if opening analytics
    if (tabId === 'analytics' && typeof renderAnalyticsCharts === 'function') {
        setTimeout(() => renderAnalyticsCharts(cachedAppointments), 100);
    }

    if (tabId === 'myRecords') {
        const recBadge = document.getElementById('recordsBadge');
        if (recBadge) recBadge.style.display = 'none';
        const banner = document.getElementById('liveRxBanner');
        if (banner) banner.hidden = true;
    }
};

window.openModal = function (modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.add('active');
};

window.closeModal = function (modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.remove('active');
};

window.toggleSidebar = function () {
    const sidebar = document.getElementById('sidebar');
    if (!sidebar) return;

    const isOpen = sidebar.classList.toggle('active');
    let backdrop = document.getElementById('sidebarBackdrop');
    if (isOpen && !backdrop) {
        backdrop = document.createElement('button');
        backdrop.id = 'sidebarBackdrop';
        backdrop.className = 'sidebar-backdrop';
        backdrop.type = 'button';
        backdrop.setAttribute('aria-label', 'Close navigation menu');
        backdrop.addEventListener('click', window.toggleSidebar);
        document.body.appendChild(backdrop);
    } else if (!isOpen && backdrop) {
        backdrop.remove();
    }
};

window.toggleDarkMode = function () {
    document.body.classList.toggle('dark-theme');
    const isDark = document.body.classList.contains('dark-theme');
    localStorage.setItem('ayuker_dark_theme', isDark ? 'enabled' : 'disabled');
};

if (localStorage.getItem('ayuker_dark_theme') === 'enabled') {
    document.body.classList.add('dark-theme');
}

// =============================================
// 1.1 NOTIFICATIONS SYSTEM (Collection: notifications)
// =============================================

function formatRelativeTime(timestamp) {
    if (!timestamp) return 'Just now';
    try {
        const date = timestamp.toDate ? timestamp.toDate() : (timestamp instanceof Date ? timestamp : new Date(timestamp));
        if (isNaN(date.getTime())) return 'Recently';
        const now = new Date();
        const diffSec = Math.floor((now - date) / 1000);
        if (diffSec < 60) return 'Just now';
        if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
        if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
        return date.toLocaleDateString('en-IN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (e) {
        return 'Recently';
    }
}

window.toggleNotifications = function () {
    const panel = document.getElementById('notifPanel');
    if (panel) panel.classList.toggle('active');
};

window.subscribeNotifications = function (role, userUid) {
    if (!window.db) return;
    unsubscribeNotifications.forEach(unsubscribe => unsubscribe());
    unsubscribeNotifications = [];

    const notifDot = document.getElementById('notifDot');
    const notifList = document.getElementById('notifList');
    const collection = window.db.collection('notifications');
    let queries = [];
    if (role === 'admin' || role === 'receptionist') {
        queries = [collection.orderBy('createdAt', 'desc').limit(30)];
    } else if (userUid && role === 'doctor') {
        queries = [
            collection.where('userId', '==', userUid),
            collection.where('doctorId', '==', userUid),
            collection.where('targetRole', 'in', ['doctor', 'all'])
        ];
    } else if (userUid && role === 'patient') {
        queries = [
            collection.where('userId', '==', userUid),
            collection.where('patientUid', '==', userUid),
            collection.where('targetRole', 'in', ['patient', 'all'])
        ];
    }

    const results = new Map();
    const render = () => {
        const relevant = [...new Map([...results.values()].flat().map(item => [item.id, item])).values()]
            .sort((a, b) => {
                const timeA = a.createdAt?.toMillis?.() || 0;
                const timeB = b.createdAt?.toMillis?.() || 0;
                return timeB - timeA;
            }).slice(0, 30);
        cachedNotifications = relevant;

        const unreadCount = relevant.filter(item => !item.read).length;
        if (notifDot) {
            notifDot.style.display = unreadCount ? 'inline-block' : 'none';
            notifDot.textContent = unreadCount > 9 ? '9+' : unreadCount;
        }
        if (!notifList) return;
        if (relevant.length === 0) {
            notifList.innerHTML = '<div class="empty-state" style="padding:40px;"><span class="empty-state-icon">🔔</span><span class="empty-state-text">No notifications right now</span></div>';
            return;
        }
        notifList.innerHTML = relevant.map(item => `
            <div class="notif-item ${item.read ? '' : 'unread'}" onclick="markNotificationRead('${item.id}')" title="Click to mark as read">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;">
                    <div class="notif-title">${escapeHtml(item.title || 'Notification')}</div>
                    ${item.read ? '' : '<span style="width:8px;height:8px;background:var(--primary);border-radius:50%;display:inline-block;margin-top:4px;"></span>'}
                </div>
                <div class="notif-message">${escapeHtml(item.message || '')}</div>
                <div class="notif-time">${formatRelativeTime(item.createdAt)}</div>
            </div>
        `).join('');
    };

    unsubscribeNotifications = queries.map((query, index) => query.onSnapshot(snapshot => {
        results.set(index, snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
        render();
    }, err => console.warn('Notifications listener error:', err)));
};

window.markNotificationRead = async function (id) {
    if (!window.db || !id) return;
    try {
        await window.db.collection('notifications').doc(id).update({ read: true });
    } catch (e) {
        console.warn("Could not mark notification read:", e);
    }
};

window.markAllNotificationsAsRead = async function () {
    if (!window.db || !cachedNotifications || cachedNotifications.length === 0) return;
    try {
        const unread = cachedNotifications.filter(n => !n.read);
        if (unread.length === 0) {
            if (typeof showToast === 'function') showToast("Notifications", "No unread notifications", "info");
            return;
        }
        const batch = window.db.batch();
        unread.forEach(n => {
            batch.update(window.db.collection('notifications').doc(n.id), { read: true });
        });
        await batch.commit();
        if (typeof showToast === 'function') showToast("Notifications", "All marked as read", "success");
    } catch (e) {
        console.error("Mark all read error:", e);
    }
};

window.createNotification = async function ({
    userId = "all",
    patientUid = "",
    doctorId = "",
    targetRole = "all",
    title = "Notification",
    message = "",
    type = "info"
}) {
    if (!window.db) return;
    try {
        await window.db.collection('notifications').add({
            userId,
            patientUid,
            doctorId,
            targetRole,
            title,
            message,
            type,
            read: false,
            createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });
    } catch (err) {
        console.warn("Could not create notification:", err);
    }
};

// =============================================
// 1.2 CLINIC SETTINGS INITIALIZER
// =============================================

window.ensureCoreCollectionsExist = async function () {
    if (!window.db) return false;
    try {
        const settingsRef = window.db.collection('clinic_settings').doc('main');
        const settings = await settingsRef.get();
        if (!settings.exists) {
            await settingsRef.set({
                clinicName: 'Ayuker Clinic',
                tagline: 'AI-Driven Healthcare Management',
                openTime: '09:00',
                closeTime: '21:00',
                consultationFee: 500,
                slotDuration: 30,
                status: 'active',
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            });
        }
        return true;
    } catch (err) {
        console.error('Clinic setup error:', err);
        if (typeof window.showToast === 'function') {
            window.showToast('Clinic Setup Failed', 'Check the published Firestore rules and clinic settings permissions.', 'error');
        }
        return false;
    }
};

window.triggerRepairCollections = async function() {
    showLoader('Initializing clinic settings...');
    const success = await window.ensureCoreCollectionsExist();
    hideLoader();
    if (success) {
        showToast('Clinic Settings Ready', 'Clinic settings are available in Firestore.', 'success');
    } else {
        showToast('Clinic Setup Failed', 'Check that the Firestore rules are published and clinic settings access is available.', 'warning');
    }
};

// =============================================
// 2. MAIN INITIALIZATION (Called by auth.js)
// =============================================

window.initDashboard = function (role, userData) {
    currentAccountRole = role;
    const requestedPage = (window.getCurrentPage?.() || window.location.pathname).toLowerCase();
    const isAdminPortalView = role === 'admin' && (requestedPage.endsWith('doctor.html') || requestedPage.endsWith('patient.html'));
    currentRole = isAdminPortalView ? (requestedPage.endsWith('doctor.html') ? 'doctor' : 'patient') : role;
    currentUserData = userData;
    if (typeof window.checkRoleAccess === 'function') window.checkRoleAccess();

    const adminViewBanner = document.getElementById('adminViewBanner');
    if (adminViewBanner && isAdminPortalView) adminViewBanner.hidden = false;

    // Update User Profile Displays
    const nameStr = userData.name || userData.email || 'User';
    const initial = nameStr.charAt(0).toUpperCase();

    const elName = document.getElementById('sidebarName');
    const elAvatar = document.getElementById('sidebarAvatar');
    const elWelcome = document.getElementById('welcomeName');
    const elRole = document.getElementById('sidebarRole');
    const elRoleBadge = document.getElementById('roleBadge');

    if (elName) elName.textContent = nameStr;
    if (elAvatar) elAvatar.textContent = initial;
    if (elWelcome) elWelcome.textContent = nameStr;
    if (elRole) elRole.textContent = isAdminPortalView ? 'ADMIN VIEW' : (role ? role.toUpperCase() : 'USER');
    if (elRoleBadge) elRoleBadge.textContent = isAdminPortalView ? 'Admin view' : (role ? (role.charAt(0).toUpperCase() + role.slice(1)) : 'User');

    const userUid = userData?.uid || sessionStorage.getItem('userUid');

    // Subscribe to notifications stream for all roles
    window.subscribeNotifications(role, userUid);

    // Load clinic settings & Indian tablets reference dataset across portals
    window.db.collection('clinic_settings').doc('main').get().then(doc => {
        if (doc.exists) clinicSettingsCache = doc.data();
    }).catch(() => {});
    loadIndianTabletsDataset();

    // Initialize clinic settings without seeding operational records.
    if (role === 'admin') {
        window.ensureCoreCollectionsExist(userUid, userData?.email || sessionStorage.getItem('userEmail'));
    }

    // Route based on current page
    const path = (window.getCurrentPage?.() || window.location.pathname.split('/').filter(Boolean).pop() || 'index.html').toLowerCase();
    if (path.includes('admin.html')) {
        initAdminDashboard();
    } else if (path.includes('doctor.html')) {
        initDoctorDashboard();
    } else if (path.includes('patient.html')) {
        initPatientDashboard();
    }
};

// =============================================
// 3. ADMIN DASHBOARD LOGIC
// =============================================

function initAdminDashboard() {
    if (!window.db) return;

    const handleSnapshotErr = (colName, err) => {
        console.error(`${colName} snapshot error:`, err);
        const permissionDenied = err?.code === 'permission-denied' || err?.message?.includes('insufficient permissions');
        const missingIndex = err?.code === 'failed-precondition' && /index/i.test(err?.message || '');
        const message = permissionDenied
            ? 'Firestore denied this read. Confirm this tab is signed into the correct account, its Firestore role/profile is valid, and the latest firestore.rules have been published.'
            : missingIndex
                ? 'This query needs a Firestore composite index. Open the index link in the browser console, create it, and retry after it finishes building.'
                : `Could not load ${colName} from Firestore (${err?.code || 'network error'}). Check the connection and retry.`;
        const targets = {
            appointments: ['recentAppointmentsBody', 'allAppointmentsBody'],
            users: ['usersBody'],
            doctors_info: ['doctorsGrid'],
            activity_logs: ['logsBody', 'activityLogsBody']
        }[colName] || [];

        targets.forEach(id => {
            const target = document.getElementById(id);
            if (!target) return;
            if (id.endsWith('Body')) {
                const colspan = id === 'recentAppointmentsBody' ? 6 : id === 'allAppointmentsBody' ? 7 : id === 'usersBody' ? 6 : 4;
                target.innerHTML = `<tr><td colspan="${colspan}" class="empty-state" style="padding:30px;"><span class="empty-state-text">${escapeHtml(message)} <button class="btn btn-outline btn-xs" onclick="window.location.reload()">Retry</button></span></td></tr>`;
            } else {
                target.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:40px;"><span class="empty-state-icon">⚠️</span><span class="empty-state-text">${escapeHtml(message)}</span><button class="btn btn-outline btn-sm" onclick="window.location.reload()">Retry</button></div>`;
            }
        });

        if (typeof window.showToast === 'function') {
            window.showToast(permissionDenied ? 'Firestore Access Denied' : 'Firestore Load Failed', message, 'error');
        }
    };

    // 1. Appointments Stream
    unsubscribeAppointments = window.db.collection('appointments').onSnapshot(snapshot => {
        const appts = [];
        snapshot.forEach(doc => appts.push({ id: doc.id, ...doc.data() }));
        cachedAppointments = appts;
        renderAdminAppointments(appts);
        updateAdminStats();
        renderAnalyticsCharts(appts);
        renderAiInsights(appts);
    }, err => handleSnapshotErr("appointments", err));

    // 2. Users Stream
    unsubscribeUsers = window.db.collection('users').onSnapshot(snapshot => {
        const users = [];
        snapshot.forEach(doc => users.push({ id: doc.id, ...doc.data() }));
        cachedUsers = users;
        renderAdminUsers(users);
        renderAdminPatients(users, cachedAppointments);
        renderAdminDoctors(cachedDoctors);
        populateDoctorSelects(cachedDoctors);
        updateAdminStats();
    }, err => handleSnapshotErr("users", err));

    // 3. Doctors Stream
    unsubscribeDoctors = window.db.collection('doctors_info').onSnapshot(snapshot => {
        const doctors = [];
        snapshot.forEach(doc => doctors.push({ id: doc.id, ...doc.data() }));
        cachedDoctors = doctors;
        renderAdminDoctors(doctors);
        populateDoctorSelects(doctors);
        updateAdminStats();
    }, err => handleSnapshotErr("doctors_info", err));

    // 4. Activity Logs Stream
    unsubscribeLogs = window.db.collection('activity_logs').orderBy('timestamp', 'desc').limit(50).onSnapshot(snapshot => {
        const logs = [];
        snapshot.forEach(doc => logs.push({ id: doc.id, ...doc.data() }));
        cachedLogs = logs;
        renderActivityLogs(logs);
    }, err => handleSnapshotErr("activity_logs", err));

    // 4b. Invoices Stream
    unsubscribeInvoices = window.db.collection('invoices').onSnapshot(snapshot => {
        const invoices = [];
        snapshot.forEach(doc => invoices.push({ id: doc.id, ...doc.data() }));
        cachedInvoices = invoices;
        renderBillingInvoices(invoices);
        updateBillingStats(invoices);
    }, err => console.warn("Invoices snapshot warning:", err));

    // 5. Settings Load
    window.db.collection('clinic_settings').doc('main').get().then(doc => {
        if (doc.exists) {
            const s = doc.data();
            clinicSettingsCache = s;
            if (document.getElementById('setClinicName')) document.getElementById('setClinicName').value = s.clinicName || 'Ayuker Clinic';
            if (document.getElementById('setClinicTagline')) document.getElementById('setClinicTagline').value = s.tagline || 'AI-Driven Healthcare Management';
            if (document.getElementById('setOpenTime')) document.getElementById('setOpenTime').value = s.openTime || '09:00';
            if (document.getElementById('setCloseTime')) document.getElementById('setCloseTime').value = s.closeTime || '21:00';
            if (document.getElementById('setEmergencyNum')) document.getElementById('setEmergencyNum').value = s.emergencyPhone || '';
            if (document.getElementById('setClinicEmail')) document.getElementById('setClinicEmail').value = s.clinicEmail || '';
            if (document.getElementById('setAddress')) document.getElementById('setAddress').value = s.address || '';
            if (document.getElementById('setConsultationFee')) document.getElementById('setConsultationFee').value = s.consultationFee || 500;
            if (document.getElementById('setSlotDuration')) document.getElementById('setSlotDuration').value = s.slotDuration || 30;
        }
    }).catch(err => console.warn("Clinic settings read warning:", err));

    attachAdminForms();
}

function updateAdminStats() {
    const appts = cachedAppointments;
    const users = cachedUsers;
    const doctors = cachedDoctors;
    const today = getLocalDateString();

    const todayAppts = appts.filter(a => a.date === today || (a.createdAt && a.createdAt.toDate && getLocalDateString(a.createdAt.toDate()) === today));
    const waiting = appts.filter(a => a.status === 'waiting' || a.status === 'pending').length;
    const completedToday = todayAppts.filter(a => a.status === 'completed').length;
    const patientCount = users.filter(u => u.role === 'patient').length;
    const onlineCount = users.filter(u => isUserRecentlyOnline(u)).length;

    if (document.getElementById('statTodayAppts')) document.getElementById('statTodayAppts').textContent = todayAppts.length;
    if (document.getElementById('statWaiting')) document.getElementById('statWaiting').textContent = waiting;
    if (document.getElementById('statCompleted')) document.getElementById('statCompleted').textContent = completedToday;
    if (document.getElementById('statTotalPatients')) document.getElementById('statTotalPatients').textContent = patientCount;
    if (document.getElementById('statOnline')) document.getElementById('statOnline').textContent = onlineCount;
    if (document.getElementById('statDoctors')) {
        document.getElementById('statDoctors').textContent = doctors.filter(doctor => {
            const profile = users.find(user => user.id === doctor.id);
            return doctor.status !== 'inactive' && doctor.roleVerified === true &&
                profile?.role === 'doctor' && profile.roleVerified === true && profile.isActive !== false;
        }).length;
    }
}

function renderAdminAppointments(appts) {
    const recentBody = document.getElementById('recentAppointmentsBody');
    const allBody = document.getElementById('allAppointmentsBody');

    if (!appts || appts.length === 0) {
        if (recentBody) recentBody.innerHTML = `<tr><td colspan="6" class="empty-state" style="padding:30px;"><span class="empty-state-text">No appointments recorded.</span></td></tr>`;
        if (allBody) allBody.innerHTML = `<tr><td colspan="7" class="empty-state" style="padding:30px;"><span class="empty-state-text">No appointments recorded.</span></td></tr>`;
        return;
    }

    // Sort
    const sorted = [...appts].sort((a, b) => {
        let valA = a[currentSortColumn] || a.createdAt || '';
        let valB = b[currentSortColumn] || b.createdAt || '';
        if (typeof valA === 'string') valA = valA.toLowerCase();
        if (typeof valB === 'string') valB = valB.toLowerCase();
        if (valA < valB) return currentSortAsc ? -1 : 1;
        if (valA > valB) return currentSortAsc ? 1 : -1;
        return 0;
    });

    // Recent 5
    if (recentBody) {
        recentBody.innerHTML = sorted.slice(0, 5).map(a => `
            <tr>
                <td><strong>${escapeHtml(a.patientName || a.name || 'Patient')}</strong></td>
                <td>${escapeHtml(a.doctorName || a.doctor || 'General Physician')}</td>
                <td>${escapeHtml(a.date || 'Today')}</td>
                <td>${escapeHtml(a.time || '—')}</td>
                <td><span class="badge ${a.type === 'walk-in' ? 'badge-amber' : 'badge-blue'}">${escapeHtml(a.type || 'Online')}</span></td>
                <td><span class="badge ${getStatusBadgeClass(a.status)}">${escapeHtml(a.status || 'Pending')}</span></td>
            </tr>
        `).join('');
    }

    // All Appointments
    if (allBody) {
        allBody.innerHTML = sorted.map(a => `
            <tr data-status="${escapeHtml((a.status || 'pending').toLowerCase())}" data-type="${escapeHtml((a.type || 'online').toLowerCase())}" data-date="${escapeHtml(a.date || '')}">
                <td>
                    <strong>${escapeHtml(a.patientName || a.name || 'Patient')}</strong>
                    ${a.phone ? `<br><small style="color:var(--text-muted);">${escapeHtml(a.phone)}</small>` : ''}
                </td>
                <td>${escapeHtml(a.doctorName || a.doctor || 'General Physician')}</td>
                <td>${escapeHtml(a.date || '—')}</td>
                <td>${escapeHtml(a.time || '—')}</td>
                <td><span class="badge ${a.type === 'walk-in' ? 'badge-amber' : 'badge-blue'}">${escapeHtml(a.type || 'Online')}</span></td>
                <td><span class="badge ${getStatusBadgeClass(a.status)}">${escapeHtml(a.status || 'Pending')}</span></td>
                <td>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        ${a.status !== 'completed' ? `<button class="btn btn-success btn-xs" onclick="updateAppointmentStatus('${a.id}', 'completed')">✓ Done</button>` : ''}
                        ${a.status !== 'completed' && a.status !== 'cancelled' ? `<button class="btn btn-outline btn-xs" onclick="openRescheduleModal('${a.id}')">📅 Resched</button>` : ''}
                        ${a.status !== 'cancelled' ? `<button class="btn btn-danger btn-xs" onclick="updateAppointmentStatus('${a.id}', 'cancelled')">✕ Cancel</button>` : ''}
                    </div>
                </td>
            </tr>
        `).join('');
    }
}

function renderAdminUsers(users) {
    const body = document.getElementById('usersBody');
    if (!body) return;

    if (!users || users.length === 0) {
        body.innerHTML = `<tr><td colspan="6" class="empty-state" style="padding:40px;"><span class="empty-state-text">No registered users found.</span></td></tr>`;
        return;
    }

    body.innerHTML = users.map(u => {
        const online = isUserRecentlyOnline(u);
        return `
        <tr data-role="${escapeHtml((u.role || 'patient').toLowerCase())}">
            <td>
                <div style="display:flex;align-items:center;gap:10px;">
                    <div style="width:34px;height:34px;background:var(--primary-light);color:white;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;flex-shrink:0;">
                        ${(u.name || u.email || 'U').charAt(0).toUpperCase()}
                    </div>
                    <div>
                        <strong>${escapeHtml(u.name || 'User')}</strong>
                        ${u.phone ? `<br><small style="color:var(--text-muted);">${escapeHtml(u.phone)}</small>` : ''}
                    </div>
                </div>
            </td>
            <td>${escapeHtml(u.email || '—')}</td>
            <td><span class="badge ${getRoleBadgeClass(u.role)}">${escapeHtml(u.role || 'patient').toUpperCase()}${['doctor', 'receptionist'].includes(u.role) && u.roleVerified !== true ? ' · PENDING' : ''}</span></td>
            <td>
                <span class="badge ${u.isActive !== false ? 'badge-green' : 'badge-red'}">
                    ${u.isActive !== false ? 'Active' : 'Disabled'}
                </span>
            </td>
            <td>
                <span style="display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:600;color:${online ? 'var(--success)' : 'var(--text-muted)'};">
                    <span style="width:8px;height:8px;border-radius:50%;background:${online ? 'var(--success)' : 'var(--text-muted)'};"></span>
                    ${online ? 'Online' : 'Offline'}
                </span>
            </td>
            <td>
                <div style="display:flex;gap:6px;align-items:center;">
                    <button class="btn btn-outline btn-xs" onclick="openRoleModal('${u.id}', '${escapeHtml(u.name || u.email || '')}', '${u.role || 'patient'}')">${['doctor', 'receptionist'].includes(u.role) && u.roleVerified !== true ? 'Approve' : 'Role'}</button>
                    <button class="btn ${u.isActive !== false ? 'btn-ghost' : 'btn-success'} btn-xs" onclick="toggleUserActive('${u.id}', ${u.isActive !== false})">
                        ${u.isActive !== false ? 'Disable' : 'Enable'}
                    </button>
                    <button class="btn btn-danger btn-xs" onclick="deleteUserRecord('${u.id}', '${escapeHtml(u.name || u.email || '')}')">🗑️</button>
                </div>
            </td>
        </tr>
    `;
    }).join('');
}

function renderAdminPatients(users, appts) {
    const body = document.getElementById('patientsBody');
    if (!body) return;

    const patients = users.filter(u => u.role === 'patient');

    if (patients.length === 0) {
        body.innerHTML = `<tr><td colspan="6" class="empty-state" style="padding:40px;"><span class="empty-state-text">No patients registered yet.</span></td></tr>`;
        return;
    }

    body.innerHTML = patients.map(p => {
        let joinedDate = '—';
        if (p.createdAt) {
            if (p.createdAt.toDate) joinedDate = p.createdAt.toDate().toLocaleDateString();
            else if (typeof p.createdAt === 'string') joinedDate = p.createdAt.split('T')[0];
        }

        return `
            <tr>
                <td>
                    <div style="display:flex;align-items:center;gap:10px;">
                        <div style="width:32px;height:32px;background:linear-gradient(135deg,#10b981,#06b6d4);color:white;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;flex-shrink:0;">
                            ${(p.name || 'P').charAt(0).toUpperCase()}
                        </div>
                        <div>
                            <strong>${escapeHtml(p.name || 'Patient')}</strong>
                            ${p.age ? `<br><small style="color:var(--text-muted);">${escapeHtml(p.age)} yrs, ${escapeHtml(p.gender || '')}</small>` : ''}
                        </div>
                    </div>
                </td>
                <td>${escapeHtml(p.email || '—')}</td>
                <td>${escapeHtml(p.phone || '—')}</td>
                <td><span class="badge ${p.isActive !== false ? 'badge-green' : 'badge-red'}">${p.isActive !== false ? 'Active' : 'Deactivated'}</span></td>
                <td>${joinedDate}</td>
                <td>
                    <button class="btn btn-primary btn-xs" onclick="viewPatientHistory('${p.id}', '${escapeHtml(p.name || 'Patient')}')">📋 View History</button>
                </td>
            </tr>
        `;
    }).join('');
}

function renderAdminDoctors(doctors) {
    const grid = document.getElementById('doctorsGrid');
    if (!grid) return;
    if (!doctors || doctors.length === 0) {
        grid.innerHTML = `<div class="empty-state" style="grid-column: 1/-1;padding:40px;"><span class="empty-state-text">No doctor directory records. Add a doctor account or approve a doctor in User Management.</span></div>`;
        return;
    }

    grid.innerHTML = doctors.map(d => {
        const profile = cachedUsers.find(user => user.id === d.id);
        const approved = d.roleVerified === true && profile?.role === 'doctor' &&
            profile.roleVerified === true && profile.isActive !== false && d.status !== 'inactive';
        const statusText = approved ? 'Approved and bookable' :
            profile?.isActive === false || d.status === 'inactive' ? 'Inactive' :
            profile ? 'Needs role approval' : 'Legacy record without a user account';
        return `
        <div class="card doc-card" style="padding:22px;border-radius:var(--radius-lg);box-shadow:var(--shadow-sm);position:relative;">
            <div style="display:flex;align-items:center;gap:14px;margin-bottom:14px;">
                <div style="width:52px;height:52px;background:linear-gradient(135deg,#164235,#0f2f26);color:#e4c27d;border:1px solid rgba(201,153,63,0.4);border-radius:14px;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:700;flex-shrink:0;">
                    🩺
                </div>
                <div>
                    <h3 style="font-size:17px;font-weight:700;margin:0;">${escapeHtml(d.name ? `Dr. ${String(d.name).replace(/^Dr\.\s*/i, '')}` : d.email || 'Doctor')}</h3>
                    <div style="font-size:13px;color:var(--primary);font-weight:600;margin-top:2px;">${escapeHtml(d.qualification || 'MBBS')} · ${escapeHtml(d.specialty || 'General Physician')}</div>
                    ${d.email ? `<small style="color:var(--text-muted);">${escapeHtml(d.email)}</small>` : ''}
                    <div style="margin-top:6px;"><span class="badge ${approved ? 'badge-green' : 'badge-amber'}">${statusText}</span></div>
                </div>
            </div>
            <div style="font-size:13px;color:var(--text-secondary);display:flex;flex-direction:column;gap:8px;margin-bottom:16px;background:var(--bg-input);padding:12px;border-radius:var(--radius-md);">
                <div>📍 <strong>Room:</strong> ${escapeHtml(d.room || 'Not listed')}</div>
                <div>⏰ <strong>Hours:</strong> ${escapeHtml(d.availability || 'Schedule not listed')}</div>
                <div>📞 <strong>Phone:</strong> ${escapeHtml(d.phone || 'Not listed')}</div>
                <div>💰 <strong>Fee:</strong> ${d.fee ? `₹${escapeHtml(d.fee)}` : 'Not listed'}</div>
                ${d.regNo ? `<div>🪪 <strong>Reg. No.:</strong> ${escapeHtml(d.regNo)}</div>` : ''}
            </div>
            ${d.bio ? `<div style="font-size:12px;color:var(--text-muted);margin-bottom:14px;">${escapeHtml(d.bio)}</div>` : ''}
            <div style="display:flex;gap:8px;border-top:1px solid var(--border);padding-top:14px;">
                <button class="btn btn-outline btn-xs" style="flex:1;" onclick="editDoctorInfo('${escapeHtml(d.id)}')">✏️ Edit</button>
                <button class="btn btn-danger btn-xs" style="flex:1;" onclick="deleteDoctor('${escapeHtml(d.id)}', '${escapeHtml(d.name || '')}')">🗑️ Remove</button>
            </div>
        </div>
    `;
    }).join('');
}

function renderActivityLogs(logs) {
    const body = document.getElementById('logsBody') || document.getElementById('activityLogsBody');
    if (!body) return;

    if (!logs || logs.length === 0) {
        body.innerHTML = `<tr><td colspan="4" class="empty-state" style="padding:40px;"><span class="empty-state-text">No activity recorded yet.</span></td></tr>`;
        return;
    }

    body.innerHTML = logs.map(l => {
        let timeStr = 'Just now';
        if (l.timestamp) {
            if (l.timestamp.toDate) timeStr = l.timestamp.toDate().toLocaleString();
            else if (typeof l.timestamp === 'string') timeStr = l.timestamp;
        }

        return `
            <tr>
                <td><strong>${escapeHtml(l.userId || l.userName || 'System')}</strong></td>
                <td><span class="badge ${getRoleBadgeClass(l.userRole || '')}">${escapeHtml(l.userRole || 'USER').toUpperCase()}</span></td>
                <td><code>${escapeHtml(l.action || 'LOG')}</code></td>
                <td style="color:var(--text-muted);font-size:13px;">${timeStr}</td>
            </tr>
        `;
    }).join('');
}

// ------------------------------------------
// ADMIN: Account Creation (Secondary Firebase Auth)
// ------------------------------------------

window.openAddDoctorModal = function () {
    const form = document.getElementById('addDoctorForm');
    if (form) form.reset();
    if (document.getElementById('docInfoUid')) document.getElementById('docInfoUid').value = '';
    const title = document.getElementById('doctorModalTitle');
    if (title) title.textContent = '🩺 Add Doctor Account';
    const credsRow = document.getElementById('doctorCredsRow');
    if (credsRow) credsRow.style.display = '';
    if (document.getElementById('docEmail')) document.getElementById('docEmail').required = true;
    if (document.getElementById('docPassword')) document.getElementById('docPassword').required = true;
    openModal('addDoctorModal');
};

window.editDoctorInfo = function (docUid) {
    const d = cachedDoctors.find(item => item.id === docUid);
    if (!d) return;
    if (document.getElementById('docInfoUid')) document.getElementById('docInfoUid').value = d.id;
    const title = document.getElementById('doctorModalTitle');
    if (title) title.textContent = `✏️ Edit Dr. ${String(d.name || '').replace(/^Dr\.\s*/i, '')}`;
    const credsRow = document.getElementById('doctorCredsRow');
    if (credsRow) credsRow.style.display = 'none';
    if (document.getElementById('docEmail')) {
        document.getElementById('docEmail').value = d.email || '';
        document.getElementById('docEmail').required = false;
    }
    if (document.getElementById('docPassword')) {
        document.getElementById('docPassword').value = '';
        document.getElementById('docPassword').required = false;
    }
    if (document.getElementById('docName')) document.getElementById('docName').value = String(d.name || '').replace(/^Dr\.\s*/i, '');
    if (document.getElementById('docSpec')) document.getElementById('docSpec').value = d.specialty || '';
    if (document.getElementById('docPhone')) document.getElementById('docPhone').value = d.phone || '';
    if (document.getElementById('docFee')) document.getElementById('docFee').value = d.fee || '';
    if (document.getElementById('docAvail')) document.getElementById('docAvail').value = d.availability || '';
    if (document.getElementById('docRoom')) document.getElementById('docRoom').value = d.room || '';
    if (document.getElementById('docQualification')) document.getElementById('docQualification').value = d.qualification || '';
    if (document.getElementById('docRegNo')) document.getElementById('docRegNo').value = d.regNo || '';
    if (document.getElementById('docBio')) document.getElementById('docBio').value = d.bio || '';
    openModal('addDoctorModal');
};

window.saveDoctorInfo = async function () {
    const existingUid = document.getElementById('docInfoUid')?.value.trim();
    const name = document.getElementById('docName')?.value.trim().replace(/^Dr\.\s*/i, '');
    const specialty = document.getElementById('docSpec')?.value.trim() || 'General Physician';
    const email = document.getElementById('docEmail')?.value.trim().toLowerCase();
    const password = document.getElementById('docPassword')?.value;
    const phone = document.getElementById('docPhone')?.value.trim();
    const fee = document.getElementById('docFee')?.value.trim() || '500';
    const avail = document.getElementById('docAvail')?.value.trim() || 'Mon-Sat 10:00 AM - 5:00 PM';
    const room = document.getElementById('docRoom')?.value.trim() || 'Room 101';
    const qualification = document.getElementById('docQualification')?.value.trim() || 'MBBS';
    const regNo = document.getElementById('docRegNo')?.value.trim() || '';
    const bio = document.getElementById('docBio')?.value.trim();

    if (!name) {
        showToast("Validation Error", "Doctor name is required", "warning");
        return;
    }

    if (existingUid) {
        showLoader("Updating doctor profile...");
        try {
            const batch = window.db.batch();
            batch.set(window.db.collection('doctors_info').doc(existingUid), {
                name,
                specialty,
                phone: phone || '',
                fee,
                availability: avail,
                room,
                qualification,
                regNo,
                bio: bio || '',
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            }, { merge: true });
            batch.set(window.db.collection('users').doc(existingUid), {
                name: `Dr. ${name}`,
                specialty,
                phone: phone || '',
                fee,
                availability: avail,
                room,
                qualification,
                regNo,
                bio: bio || '',
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            }, { merge: true });
            await batch.commit();
            logActivity(sessionStorage.getItem('userUid'), `UPDATE_DOCTOR: Dr. ${name}`, 'admin');
            showToast("Doctor Updated", `Dr. ${name} profile updated.`, "success");
            closeModal('addDoctorModal');
        } catch (err) {
            console.error("Update doctor error:", err);
            showToast("Error", "Could not update doctor details.", "error");
        } finally {
            hideLoader();
        }
        return;
    }

    if (!email || !password) {
        showToast("Validation Error", "Doctor login email and password (min 6 chars) are required", "warning");
        return;
    }
    if (password.length < 6) {
        showToast("Validation Error", "Password must be at least 6 characters", "warning");
        return;
    }

    showLoader("Creating doctor account in Firebase...");

    try {
        // Create user in Firebase Auth using secondary app instance so current admin session remains untouched
        const secAppName = `SecDoctorApp_${Date.now()}`;
        const secApp = firebase.initializeApp(window.firebaseConfig, secAppName);
        const secAuth = secApp.auth();

        let docUid;
        try {
            const cred = await secAuth.createUserWithEmailAndPassword(email, password);
            docUid = cred.user.uid;
            await cred.user.updateProfile({ displayName: `Dr. ${name}` }).catch(() => { });
        } finally {
            await secAuth.signOut();
            await secApp.delete().catch(() => { });
        }

        // 1. Create User Document in `users` collection with role: 'doctor'
        await window.db.collection('users').doc(docUid).set({
            uid: docUid,
            name: `Dr. ${name}`,
            email: email,
            phone: phone || '',
            role: 'doctor',
            roleVerified: true,
            specialty: specialty,
            fee: fee,
            room: room,
            availability: avail,
            qualification: qualification,
            regNo: regNo,
            bio: bio || '',
            isActive: true,
            isOnline: false,
            createdAt: firebase.firestore.FieldValue.serverTimestamp(),
            lastLogin: null
        });

        // 2. Create entry in `doctors_info` collection
        await window.db.collection('doctors_info').doc(docUid).set({
            id: docUid,
            uid: docUid,
            name: name,
            email: email,
            phone: phone || '',
            specialty: specialty,
            fee: fee,
            availability: avail,
            room: room,
            qualification: qualification,
            regNo: regNo,
            bio: bio || '',
            status: 'active',
            roleVerified: true,
            createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });

        logActivity(sessionStorage.getItem('userUid'), `CREATE_DOCTOR: Dr. ${name} (${email})`, 'admin');
        showToast("Doctor Created", `Dr. ${name} account created! They can now log in using ${email}.`, "success");
        closeModal('addDoctorModal');

        const form = document.getElementById('addDoctorForm');
        if (form) form.reset();
    } catch (err) {
        console.error("Save doctor error:", err);
        let msg = err.message || "Failed to create doctor account.";
        if (err.code === 'auth/email-already-in-use') msg = "This email is already registered.";
        showToast("Error", msg, "error");
    } finally {
        hideLoader();
    }
};

window.openAddPatientModal = function () {
    const roleSelect = document.getElementById('newUserRole');
    if (roleSelect) roleSelect.value = 'patient';
    const title = document.getElementById('userModalTitle');
    if (title) title.textContent = '👤 Add New Patient';
    openModal('addUserModal');
};

window.submitCreateUser = async function () {
    const name = document.getElementById('newUserName')?.value.trim();
    const role = document.getElementById('newUserRole')?.value || 'patient';
    const email = document.getElementById('newUserEmail')?.value.trim().toLowerCase();
    const password = document.getElementById('newUserPassword')?.value;
    const phone = document.getElementById('newUserPhone')?.value.trim();
    const age = document.getElementById('newUserAge')?.value.trim();
    const gender = document.getElementById('newUserGender')?.value;
    const bloodGroup = document.getElementById('newUserBlood')?.value;

    if (role === 'admin') {
        showToast('Admin Account Restricted', 'Use the verified clinic administrator account for administration access.', 'error');
        return;
    }
    if (!name || !email || !password) {
        showToast("Validation Error", "Please provide name, email, and password", "warning");
        return;
    }
    if (password.length < 6) {
        showToast("Validation Error", "Password must be at least 6 characters", "warning");
        return;
    }

    showLoader(`Creating ${role} account...`);

    try {
        const secAppName = `SecUserApp_${Date.now()}`;
        const secApp = firebase.initializeApp(window.firebaseConfig, secAppName);
        const secAuth = secApp.auth();

        let newUid;
        try {
            const cred = await secAuth.createUserWithEmailAndPassword(email, password);
            newUid = cred.user.uid;
            await cred.user.updateProfile({ displayName: name }).catch(() => { });
        } finally {
            await secAuth.signOut();
            await secApp.delete().catch(() => { });
        }

        // Write to Firestore users
        await window.db.collection('users').doc(newUid).set({
            uid: newUid,
            name: name,
            email: email,
            phone: phone || '',
            role: role,
            roleVerified: role === 'doctor' || role === 'receptionist',
            age: age || '',
            gender: gender || '',
            bloodGroup: bloodGroup || '',
            isActive: true,
            isOnline: false,
            createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });

        // If created as doctor, also mirror to doctors_info
        if (role === 'doctor') {
            await window.db.collection('doctors_info').doc(newUid).set({
                id: newUid,
                uid: newUid,
                name: name,
                email: email,
                phone: phone || '',
                specialty: 'General Physician',
                fee: '500',
                availability: 'Mon-Sat 10:00 AM - 5:00 PM',
                room: 'Room 101',
                status: 'active',
                roleVerified: true,
                createdAt: firebase.firestore.FieldValue.serverTimestamp()
            });
        }

        logActivity(sessionStorage.getItem('userUid'), `CREATE_USER: ${name} (${role})`, 'admin');
        showToast("Account Created", `${role.toUpperCase()} account created for ${name} (${email}).`, "success");
        closeModal('addUserModal');

        const form = document.getElementById('addUserForm');
        if (form) form.reset();
    } catch (err) {
        console.error("Create user error:", err);
        let msg = err.message || "Could not create user account.";
        if (err.code === 'auth/email-already-in-use') msg = "This email is already in use.";
        showToast("Error", msg, "error");
    } finally {
        hideLoader();
    }
};

window.deleteDoctor = async function (docId, docName) {
    if (!confirm(`Are you sure you want to remove Dr. ${docName || 'Doctor'}?`)) return;
    try {
        const userRef = window.db.collection('users').doc(docId);
        const userSnapshot = await userRef.get();
        const batch = window.db.batch();
        batch.delete(window.db.collection('doctors_info').doc(docId));
        if (userSnapshot.exists) {
            batch.update(userRef, {
                role: 'patient',
                roleVerified: false,
                claimsUpdatedAt: firebase.firestore.FieldValue.serverTimestamp()
            });
        }
        await batch.commit();
        logActivity(sessionStorage.getItem('userUid'), `DELETE_DOCTOR: ${docName} (${docId})`, 'admin');
        showToast("Removed", "Doctor removed from directory", "info");
    } catch (err) {
        showToast("Error", "Could not delete doctor", "error");
    }
};

window.deleteUserRecord = async function (uid, userName) {
    if (!confirm(`Deactivate ${userName}'s account? Their records will be retained.`)) return;
    try {
        await window.db.collection('users').doc(uid).update({ isActive: false });
        await window.db.collection('doctors_info').doc(uid).set({ status: 'inactive' }, { merge: true }).catch(() => {});
        logActivity(sessionStorage.getItem('userUid'), `DEACTIVATE_USER: ${userName} (${uid})`, 'admin');
        showToast("Account Deactivated", `${userName}'s account is disabled.`, "success");
    } catch (err) {
        showToast("Error", "Failed to delete user", "error");
    }
};

window.toggleUserActive = async function (uid, currentActive) {
    try {
        await window.db.collection('users').doc(uid).update({ isActive: !currentActive });
        const user = cachedUsers.find(item => item.id === uid);
        if (user?.role === 'doctor') {
            await window.db.collection('doctors_info').doc(uid).set({ status: currentActive ? 'inactive' : 'active' }, { merge: true });
        }
        logActivity(sessionStorage.getItem('userUid'), `TOGGLE_ACTIVE: ${uid} -> ${!currentActive}`, 'admin');
        showToast("Updated", `User account ${!currentActive ? 'enabled' : 'deactivated'}`, "success");
    } catch (err) {
        showToast("Error", "Failed to update user status", "error");
    }
};

window.openRoleModal = function (uid, name, role) {
    const nameEl = document.getElementById('roleUserName');
    const uidEl = document.getElementById('roleTargetUid');
    const selectEl = document.getElementById('roleSelect');
    if (nameEl) nameEl.textContent = name || 'User';
    if (uidEl) uidEl.value = uid;
    if (selectEl) selectEl.value = role || 'patient';
    openModal('roleModal');
};

window.confirmRoleChange = async function () {
    const uid = document.getElementById('roleTargetUid')?.value;
    const newRole = document.getElementById('roleSelect')?.value;
    if (!uid || !['patient', 'doctor', 'receptionist'].includes(newRole)) return;

    try {
        const userRef = window.db.collection('users').doc(uid);
        const userSnapshot = await userRef.get();
        if (!userSnapshot.exists) throw new Error('User profile not found');
        const user = userSnapshot.data();
        const batch = window.db.batch();
        batch.update(userRef, {
            role: newRole,
            roleVerified: newRole === 'doctor' || newRole === 'receptionist',
            claimsUpdatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        const doctorRef = window.db.collection('doctors_info').doc(uid);
        if (newRole === 'doctor') {
            batch.set(doctorRef, {
                id: uid,
                uid,
                name: user.name || user.email || 'Doctor',
                email: user.email || '',
                phone: user.phone || '',
                specialty: user.specialty || 'General Physician',
                fee: user.fee || '500',
                availability: user.availability || 'Schedule not listed',
                roleVerified: true,
                status: user.isActive === false ? 'inactive' : 'active'
            }, { merge: true });
        } else {
            batch.delete(doctorRef);
        }
        await batch.commit();
        logActivity(sessionStorage.getItem('userUid'), `CHANGE_ROLE: ${uid} -> ${newRole}`, 'admin');
        showToast("Role Updated", `Role updated to ${newRole.toUpperCase()}`, "success");
        closeModal('roleModal');
    } catch (err) {
        showToast("Error", "Failed to update role", "error");
    }
};

window.viewPatientHistory = async function (patientUid, patientName) {
    const content = document.getElementById('patientHistoryContent');
    const title = document.querySelector('#patientHistoryModal .modal-title');
    if (title) title.textContent = `Medical History: ${patientName}`;
    if (content) content.innerHTML = `<div class="skeleton" style="height:200px;"></div>`;
    openModal('patientHistoryModal');

    try {
        const [apptsSnap, recordsSnap, profileSnap] = await Promise.all([
            window.db.collection('appointments').where('patientUid', '==', patientUid).get().catch(() => ({ docs: [] })),
            window.db.collection('medical_records').where('patientUid', '==', patientUid).get().catch(() => ({ docs: [] })),
            window.db.collection('users').doc(patientUid).get().catch(() => null)
        ]);

        const appts = [];
        apptsSnap.forEach(d => appts.push({ id: d.id, ...d.data() }));
        const records = [];
        recordsSnap.forEach(d => records.push({ id: d.id, ...d.data() }));
        cachedRecords = [...new Map([...cachedRecords, ...records].map(item => [item.id, item])).values()];
        const pData = profileSnap?.exists ? profileSnap.data() : {};

        let html = `
            <div style="margin-bottom:20px;">
                <h4 style="font-size:16px;font-weight:700;margin-bottom:8px;">🩺 Clinical Summary</h4>
                <div style="display:flex;gap:16px;flex-wrap:wrap;background:var(--bg-input);padding:14px;border-radius:var(--radius-md);font-size:13px;">
                    <div>Total Visits: <strong>${appts.length}</strong></div>
                    <div>Prescriptions: <strong>${records.length}</strong></div>
                    <div>Blood Group: <strong>${escapeHtml(pData.bloodGroup || '—')}</strong></div>
                    <div>Allergies: <strong style="color:${pData.allergies ? '#b91c1c' : 'inherit'};">${escapeHtml(pData.allergies || 'None recorded')}</strong></div>
                </div>
            </div>
            <h4 style="font-size:16px;font-weight:700;margin-bottom:12px;">💊 Prescriptions (Clinic Rx Pad Format)</h4>
        `;

        if (records.length === 0) {
            html += `<p style="color:var(--text-muted);font-size:14px;">No prescription records found for this patient.</p>`;
        } else {
            html += records.map(r => renderPrescriptionPadMarkup(r, true)).join('');
        }

        if (content) content.innerHTML = html;
    } catch (err) {
        console.error("View patient history error:", err);
        if (content) content.innerHTML = `<p style="color:var(--danger);">Failed to load history.</p>`;
    }
};

function attachAdminForms() {
    // 1. Walk-in Registration
    const walkInForm = document.getElementById('walkInForm');
    if (walkInForm && !walkInForm.dataset.bound) {
        walkInForm.dataset.bound = "true";
        walkInForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const name = document.getElementById('wiName')?.value.trim();
            const age = document.getElementById('wiAge')?.value.trim();
            const phone = document.getElementById('wiPhone')?.value.trim();
            const type = document.getElementById('wiType')?.value || 'walk-in';
            const doctorId = document.getElementById('wiDoctor')?.value;
            const doctor = cachedDoctors.find(item => item.id === doctorId);
            const allergies = document.getElementById('wiAllergies')?.value.trim() || '';
            const symptoms = document.getElementById('wiSymptoms')?.value.trim();

            if (!name || !phone || !doctor) {
                showToast("Validation Error", "Please provide patient details and select an active doctor.", "warning");
                return;
            }

            const triage = runLocalTriage(symptoms, age, type);
            try {
                await window.db.collection('appointments').add({
                    patientName: name,
                    age: age,
                    phone: phone,
                    type: type,
                    doctorId: doctor.id,
                    doctorName: doctor.name,
                    createdByUid: sessionStorage.getItem('userUid') || auth.currentUser?.uid || '',
                    createdByRole: 'admin',
                    allergies: allergies,
                    triageUrgency: triage.urgency,
                    triageSummary: triage.summary,
                    symptoms: symptoms || 'Walk-in Consultation',
                    status: 'waiting',
                    date: getLocalDateString(),
                    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                    createdAt: firebase.firestore.FieldValue.serverTimestamp()
                });

                await window.createNotification({
                    targetRole: 'doctor',
                    title: triage.urgency === 'urgent' ? '🚨 Urgent Walk-in Patient' : '🚶 New Walk-in Patient',
                    doctorId: doctor.id,
                    message: `${name} (${triage.urgency.toUpperCase()}) added to queue for Dr. ${doctor.name}.`,
                    type: 'walkin'
                });

                logActivity(sessionStorage.getItem('userUid'), `WALK_IN_REGISTER: ${name}`, 'admin');
                showToast("Registered", `Patient ${name} added to queue (${triage.urgency.toUpperCase()})`, triage.urgency === 'urgent' ? 'warning' : 'success');
                walkInForm.reset();
                const triageBox = document.getElementById('adminWalkInTriageOutput');
                if (triageBox) triageBox.hidden = true;
                switchTab('appointments');
            } catch (err) {
                console.error("Walk-in error:", err);
                showToast("Error", "Could not register walk-in patient", "error");
            }
        });
    }

    // 2. Settings Form
    const settingsForm = document.getElementById('settingsForm');
    if (settingsForm && !settingsForm.dataset.bound) {
        settingsForm.dataset.bound = "true";
        settingsForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const clinicName = document.getElementById('setClinicName')?.value.trim();
            const tagline = document.getElementById('setClinicTagline')?.value.trim();
            const openTime = document.getElementById('setOpenTime')?.value;
            const closeTime = document.getElementById('setCloseTime')?.value;
            const emergencyPhone = document.getElementById('setEmergencyNum')?.value.trim();
            const clinicEmail = document.getElementById('setClinicEmail')?.value.trim();
            const address = document.getElementById('setAddress')?.value.trim();
            const fee = document.getElementById('setConsultationFee')?.value;
            const slotDuration = document.getElementById('setSlotDuration')?.value;

            try {
                await window.db.collection('clinic_settings').doc('main').set({
                    clinicName: clinicName || 'Ayuker Clinic',
                    tagline: tagline || 'Better Health · Brighter Life',
                    openTime: openTime || '09:00',
                    closeTime: closeTime || '21:00',
                    emergencyPhone: emergencyPhone || '',
                    clinicEmail: clinicEmail || '',
                    address: address || '',
                    consultationFee: Number(fee) || 500,
                    slotDuration: Number(slotDuration) || 30,
                    status: 'active',
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                }, { merge: true });
                clinicSettingsCache = {
                    ...(clinicSettingsCache || {}),
                    clinicName: clinicName || 'Ayuker Clinic',
                    tagline: tagline || 'Better Health · Brighter Life',
                    emergencyPhone: emergencyPhone || '',
                    clinicEmail: clinicEmail || '',
                    address: address || '',
                    consultationFee: Number(fee) || 500
                };

                await window.createNotification({
                    targetRole: 'admin',
                    title: '⚙️ Settings Updated',
                    message: `Clinic settings updated: ${clinicName || 'Ayuker Clinic'}`,
                    type: 'settings'
                });

                logActivity(sessionStorage.getItem('userUid'), `UPDATE_SETTINGS: ${clinicName}`, 'admin');
                showToast("Settings Saved", "Clinic settings updated successfully", "success");
            } catch (err) {
                console.error("Save settings error:", err);
                showToast("Error", "Could not save settings", "error");
            }
        });
    }

    // 3. Add Doctor Form
    const addDoctorForm = document.getElementById('addDoctorForm');
    if (addDoctorForm && !addDoctorForm.dataset.bound) {
        addDoctorForm.dataset.bound = "true";
        addDoctorForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            await saveDoctorInfo();
        });
    }

    // 4. Add User Form
    const addUserForm = document.getElementById('addUserForm');
    if (addUserForm && !addUserForm.dataset.bound) {
        addUserForm.dataset.bound = "true";
        addUserForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            await submitCreateUser();
        });
    }
}

// ------------------------------------------
// ADMIN: Analytics & Charts
// ------------------------------------------

function renderAnalyticsCharts(appts) {
    if (typeof Chart === 'undefined') return;

    // 1. Weekly Appointments Chart
    const weeklyCanvas = document.getElementById('weeklyChart');
    if (weeklyCanvas) {
        const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const dayCounts = [0, 0, 0, 0, 0, 0, 0];

        appts.forEach(a => {
            if (a.date) {
                const d = new Date(a.date);
                if (!isNaN(d.getDay())) dayCounts[d.getDay()]++;
            }
        });

        if (chartsInstances.weekly) chartsInstances.weekly.destroy();
        chartsInstances.weekly = new Chart(weeklyCanvas, {
            type: 'line',
            data: {
                labels: days,
                datasets: [{
                    label: 'Appointments',
                    data: dayCounts,
                    borderColor: '#0f2f26',
                    backgroundColor: 'rgba(201, 153, 63, 0.16)',
                    fill: true,
                    tension: 0.35
                }]
            },
            options: { responsive: true, plugins: { legend: { display: false } } }
        });
    }

    // 2. Status Breakdown Chart
    const statusCanvas = document.getElementById('statusChart');
    if (statusCanvas) {
        const waiting = appts.filter(a => a.status === 'waiting' || a.status === 'pending').length;
        const inConsult = appts.filter(a => a.status === 'in-consultation' || a.status === 'in-progress').length;
        const completed = appts.filter(a => a.status === 'completed').length;
        const cancelled = appts.filter(a => a.status === 'cancelled').length;

        if (chartsInstances.status) chartsInstances.status.destroy();
        chartsInstances.status = new Chart(statusCanvas, {
            type: 'doughnut',
            data: {
                labels: ['Waiting', 'In Progress', 'Completed', 'Cancelled'],
                datasets: [{
                    data: [waiting, inConsult, completed, cancelled],
                    backgroundColor: ['#c9993f', '#1f5a47', '#0f2f26', '#b3341f']
                }]
            },
            options: { responsive: true }
        });
    }

    // 3. Department Load Chart
    const deptCanvas = document.getElementById('deptChart');
    if (deptCanvas) {
        const docCounts = {};
        appts.forEach(a => {
            const doc = a.doctorName || 'General';
            docCounts[doc] = (docCounts[doc] || 0) + 1;
        });

        const labels = Object.keys(docCounts).slice(0, 6);
        const data = labels.map(l => docCounts[l]);

        if (chartsInstances.dept) chartsInstances.dept.destroy();
        chartsInstances.dept = new Chart(deptCanvas, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Consultations',
                    data: data,
                    backgroundColor: '#164235'
                }]
            },
            options: { responsive: true, plugins: { legend: { display: false } } }
        });
    }

    // 4. Type Chart
    const typeCanvas = document.getElementById('typeChart');
    if (typeCanvas) {
        const walkIn = appts.filter(a => a.type === 'walk-in').length;
        const online = appts.filter(a => a.type === 'online' || !a.type).length;
        const emerg = appts.filter(a => a.type === 'emergency').length;

        if (chartsInstances.type) chartsInstances.type.destroy();
        chartsInstances.type = new Chart(typeCanvas, {
            type: 'pie',
            data: {
                labels: ['Walk-in', 'Online Booked', 'Emergency'],
                datasets: [{
                    data: [walkIn, online, emerg],
                    backgroundColor: ['#c9993f', '#164235', '#b3341f']
                }]
            },
            options: { responsive: true }
        });
    }
}

function renderAiInsights(appts) {
    const weekdayCounts = { Mon: 0, Tue: 0, Wed: 0, Thu: 0, Fri: 0, Sat: 0, Sun: 0 };
    const timeWindowCounts = { morning: 0, afternoon: 0, evening: 0 };
    appts.forEach(appointment => {
        if (appointment.date) {
            const date = new Date(`${appointment.date}T12:00:00`);
            if (!Number.isNaN(date.getTime())) {
                const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getDay()];
                weekdayCounts[weekday]++;
            }
        }
        const match = String(appointment.time || '').match(/^(\d{1,2}):\d{2}\s*(AM|PM)?$/i);
        if (match) {
            let hour = Number(match[1]);
            if (match[2]?.toUpperCase() === 'PM' && hour < 12) hour += 12;
            if (match[2]?.toUpperCase() === 'AM' && hour === 12) hour = 0;
            if (hour < 12) timeWindowCounts.morning++;
            else if (hour < 17) timeWindowCounts.afternoon++;
            else timeWindowCounts.evening++;
        }
    });

    const metrics = {
        totalAppointments: appts.length,
        waiting: appts.filter(item => ['waiting', 'pending'].includes(item.status)).length,
        inProgress: appts.filter(item => ['in-consultation', 'in-progress'].includes(item.status)).length,
        completed: appts.filter(item => item.status === 'completed').length,
        cancelled: appts.filter(item => item.status === 'cancelled').length,
        byWeekday: weekdayCounts,
        byTimeWindow: timeWindowCounts
    };
    const requestKey = JSON.stringify(metrics);
    if (requestKey === aiInsightsRequestKey) return;
    aiInsightsRequestKey = requestKey;

    const summaryBox = document.getElementById('aiCrowdPrediction');
    const recommendationsBox = document.getElementById('aiSlotSuggestions');
    const patternBox = document.getElementById('aiWeeklyPattern');
    const sourceBadge = document.getElementById('geminiInsightsBadge');
    const recommendationBadge = document.getElementById('aiRecommendationBadge');
    const busiestDay = Object.entries(weekdayCounts).sort((a, b) => b[1] - a[1])[0];
    const busiestWindow = Object.entries(timeWindowCounts).sort((a, b) => b[1] - a[1])[0];
    const completionRate = metrics.totalAppointments
        ? Math.round((metrics.completed / metrics.totalAppointments) * 100)
        : 0;
    const cancellationRate = metrics.totalAppointments
        ? Math.round((metrics.cancelled / metrics.totalAppointments) * 100)
        : 0;
    const localSummary = appts.length
        ? `On-Device Ops Engine (${metrics.totalAppointments} appointments): ${metrics.waiting} waiting, ${metrics.inProgress} in consultation, ${metrics.completed} completed (${completionRate}%), and ${metrics.cancelled} cancelled (${cancellationRate}%).`
        : 'No appointment history is available yet. Insights will appear as appointments are recorded.';
    const localRecommendations = [];
    const doctorLoad = {};
    const doctorWaiting = {};
    let urgentActive = 0;
    appts.forEach(a => {
        const dName = a.doctorName ? `Dr. ${String(a.doctorName).replace(/^Dr\.\s*/i, '')}` : 'Unassigned';
        doctorLoad[dName] = (doctorLoad[dName] || 0) + 1;
        if (['waiting', 'pending'].includes(a.status)) {
            doctorWaiting[dName] = (doctorWaiting[dName] || 0) + 1;
            if (a.triageUrgency === 'urgent') urgentActive++;
        }
    });
    const topDoctor = Object.entries(doctorLoad).sort((a, b) => b[1] - a[1])[0];
    const bottleneckDoc = Object.entries(doctorWaiting).sort((a, b) => b[1] - a[1])[0];

    if (urgentActive > 0) {
        localRecommendations.push(`URGENT QUEUE ALERT: ${urgentActive} urgent-triage patient(s) currently waiting — prioritize immediate vitals and physician call-in.`);
    }
    if (metrics.waiting || metrics.inProgress) {
        const activeCount = metrics.waiting + metrics.inProgress;
        const bottleneckNote = bottleneckDoc && bottleneckDoc[1] > 1 ? ` Highest active queue: ${bottleneckDoc[0]} (${bottleneckDoc[1]} waiting).` : '';
        localRecommendations.push(`${activeCount} active queue item(s) (${metrics.waiting} waiting, ${metrics.inProgress} in consultation).${bottleneckNote}`);
    }
    if (topDoctor && metrics.totalAppointments >= 3) {
        const share = Math.round((topDoctor[1] / metrics.totalAppointments) * 100);
        localRecommendations.push(`Workload concentration: ${topDoctor[0]} handles ${share}% of all clinic visits (${topDoctor[1]}). Balance walk-in routing if wait times rise.`);
    }
    if (metrics.totalAppointments > 0 && busiestDay[1] > 0) {
        const busiestDayShare = Math.round((busiestDay[1] / metrics.totalAppointments) * 100);
        localRecommendations.push(`Peak day: ${busiestDay[0]} (${busiestDay[1]} visits, ${busiestDayShare}%) & Peak window: ${busiestWindow[0]} (${busiestWindow[1]} visits). Align receptionist/triage staffing accordingly.`);
    }
    if (cachedInvoices.length > 0) {
        const unpaidAmt = cachedInvoices.filter(i => i.paymentStatus === 'unpaid' || i.paymentStatus === 'partial').reduce((s, i) => s + (Number(i.totalAmount) || 0), 0);
        if (unpaidAmt > 0) localRecommendations.push(`Billing Alert: ₹${unpaidAmt.toFixed(0)} pending collection across unpaid/partial invoices.`);
    }
    if (cancellationRate >= 20 && metrics.cancelled >= 2) {
        localRecommendations.push(`High cancellation rate (${cancellationRate}%): enable automated slot reminders and waitlist backfill.`);
    }
    if (!localRecommendations.length) localRecommendations.push('Clinic operations balanced — no immediate bottlenecks detected.');
    if (summaryBox) summaryBox.textContent = localSummary;
    if (recommendationsBox) {
        recommendationsBox.replaceChildren();
        const list = document.createElement('ul');
        localRecommendations.forEach(item => {
            const entry = document.createElement('li');
            entry.textContent = item;
            list.appendChild(entry);
        });
        recommendationsBox.appendChild(list);
    }
    if (patternBox) {
        const dayBars = Object.entries(weekdayCounts).map(([d, c]) => `${d}: ${c}`).join(' · ');
        const winBars = `Morning: ${timeWindowCounts.morning} · Afternoon: ${timeWindowCounts.afternoon} · Evening: ${timeWindowCounts.evening}`;
        patternBox.textContent = appts.length
            ? `Weekday distribution: ${dayBars} | Time windows: ${winBars}`
            : 'No appointment history is available yet.';
    }
    if (sourceBadge) {
        sourceBadge.textContent = 'AI ✨ Local analysis';
        sourceBadge.dataset.source = 'local';
    }
    if (recommendationBadge) {
        recommendationBadge.textContent = 'AI ✨ Local';
        recommendationBadge.dataset.source = 'local';
    }

    const revision = ++aiInsightsRevision;
    const user = auth.currentUser;
    if (!user) return;

    user.getIdToken().then(token => fetch('/api/clinic-insights', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(metrics)
    })).then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'AI insights are unavailable.');
        return result;
    }).then(result => {
        if (revision !== aiInsightsRevision) return;
        if (sourceBadge) {
            sourceBadge.textContent = 'AI ✨ Gemini API';
            sourceBadge.dataset.source = 'gemini';
        }
        if (recommendationBadge) {
            recommendationBadge.textContent = 'AI ✨ Gemini API';
            recommendationBadge.dataset.source = 'gemini';
        }
        if (summaryBox) summaryBox.textContent = result.summary || 'No summary was returned.';
        if (recommendationsBox) {
            recommendationsBox.replaceChildren();
            const recommendations = Array.isArray(result.recommendations) ? result.recommendations : [];
            if (recommendations.length === 0) {
                recommendationsBox.textContent = 'No operational recommendations were returned.';
            } else {
                const list = document.createElement('ul');
                recommendations.forEach(item => {
                    const entry = document.createElement('li');
                    entry.textContent = item;
                    list.appendChild(entry);
                });
                recommendationsBox.appendChild(list);
            }
        }
    }).catch(error => {
        if (revision !== aiInsightsRevision) return;
        console.info('Gemini insights unavailable; keeping local analysis active:', error.message);
        if (sourceBadge) {
            sourceBadge.textContent = 'AI ✨ Local analysis';
            sourceBadge.dataset.source = 'local';
        }
        if (recommendationBadge) {
            recommendationBadge.textContent = 'AI ✨ Local';
            recommendationBadge.dataset.source = 'local';
        }
    });
}

window.organizePatientSymptoms = function () {
    const notesField = document.getElementById('prescNotes');
    const status = document.getElementById('symptomOrganizerStatus');
    const items = activePrescriptionSymptoms
        .split(/[\n,;]+/)
        .map(item => item.replace(/^\s*[-*]+\s*/, '').replace(/\s+/g, ' ').trim())
        .filter(Boolean);
    if (!items.length) {
        if (status) status.textContent = 'No symptom notes were provided for this appointment.';
        return;
    }
    const organized = `Patient-reported concerns:\n${items.map(item => `- ${item}`).join('\n')}`;
    if (notesField) {
        notesField.value = notesField.value.trim()
            ? `${notesField.value.trim()}\n\n${organized}`
            : organized;
    }
    if (status) status.textContent = 'Formatted on this device. Review and edit before saving; no diagnosis or treatment was generated.';
};

window.reviewPrescriptionCompleteness = async function () {
    const output = document.getElementById('prescCompletenessOutput');
    if (!output) return;
    const diagnosis = document.getElementById('prescDiagnosis')?.value.trim() || '';
    const allergies = document.getElementById('prescAllergies')?.value.trim() || '';
    const age = document.getElementById('prescPatientAge')?.textContent.trim() || '';

    const medicineRows = [...document.querySelectorAll('#medicinesList .medicine-entry')];
    const medicines = medicineRows
        .map(row => ({
            name: row.querySelector('.med-name')?.value.trim() || '',
            generic: row.querySelector('.med-generic')?.value.trim() || '',
            strength: row.querySelector('.med-strength')?.value.trim() || '',
            dosage: row.querySelector('.med-dosage')?.value.trim() || '',
            frequency: row.querySelector('.med-frequency')?.value.trim() || '',
            route: row.querySelector('.med-route')?.value.trim() || '',
            days: row.querySelector('.med-days')?.value.trim() || ''
        }))
        .filter(m => m.name);

    const localSafety = runLocalRxSafetyChecks(allergies, diagnosis, medicines);
    renderRxSafetyOutput(output, {
        riskLevel: localSafety.alerts.some(a => a.startsWith('ALLERGY CONFLICT')) ? 'high' : (localSafety.alerts.length ? 'moderate' : 'low'),
        alerts: localSafety.alerts,
        completenessWarnings: localSafety.completenessWarnings,
        source: 'rules',
        disclaimer: 'Checking pharmacological & allergy rules...'
    });

    const aiResult = await callClinicalAi('rx_safety_check', {
        age,
        allergies,
        diagnosis,
        medicines
    });
    if (aiResult) {
        renderRxSafetyOutput(output, aiResult);
    }
};

window.preparePatientVisit = async function () {
    const symptoms = document.getElementById('bookSymptoms')?.value.trim() || '';
    const department = document.getElementById('bookDoctorDept')?.textContent.trim() || '';
    const output = document.getElementById('visitPrepOutput');
    const triageOutput = document.getElementById('bookTriageOutput');
    if (!output) return;

    const localTriage = runLocalTriage(symptoms, currentPatientContextData?.age || currentUserData?.age || '', 'online');
    if (triageOutput && symptoms) {
        renderTriageBox(triageOutput, localTriage);
    }

    const prepQuestions = [];
    const lower = symptoms.toLowerCase();
    if (/fever|chills|cold|cough|throat/.test(lower)) {
        prepQuestions.push('Note exact fever peak (°F), duration in days, and whether cough is dry or productive.');
    }
    if (/pain|ache|cramp|migraine|headache/.test(lower)) {
        prepQuestions.push('Track pain severity (1–10), exact location, and what makes it better or worse.');
    }
    if (/stomach|vomit|diarrhea|acidity|nausea/.test(lower)) {
        prepQuestions.push('Note recent meals, hydration intake, and frequency of vomiting/loose stools.');
    }
    if (/bp|pressure|sugar|diabetes|thyroid/.test(lower)) {
        prepQuestions.push('Bring your last 7 days BP or blood sugar log and current daily medicine strip.');
    }
    if (!prepQuestions.length) {
        prepQuestions.push('Note when each concern started, how often it happens, and any recent triggers.');
    }
    const allergies = currentPatientContextData?.allergies || currentUserData?.allergies || '';
    if (allergies) {
        prepQuestions.push(`Confirm your recorded allergy ("${allergies}") with the doctor before medicines are prescribed.`);
    } else {
        prepQuestions.push('Keep a list of current medicines, supplements, and any known drug allergies ready.');
    }
    prepQuestions.push('Ask the doctor which warning signs should prompt an earlier follow-up.');

    output.replaceChildren();
    const prepHeading = document.createElement('strong');
    prepHeading.textContent = `Smart Visit Prep (${department || 'OPD'}) · On-Device Assistant`;
    output.appendChild(prepHeading);
    const list = document.createElement('ul');
    prepQuestions.forEach(line => {
        const item = document.createElement('li');
        item.textContent = line;
        list.appendChild(item);
    });
    output.appendChild(list);
    output.hidden = false;

    if (symptoms) {
        const [aiTriage, aiPrep] = await Promise.all([
            callClinicalAi('triage', { symptoms, age: currentPatientContextData?.age || currentUserData?.age || '', appointmentType: 'online' }),
            callClinicalAi('visit_prep', { symptoms, department })
        ]);
        if (aiTriage && triageOutput) renderTriageBox(triageOutput, aiTriage);
        if (aiPrep && aiPrep.source === 'gemini') {
            output.replaceChildren();
            const heading = document.createElement('strong');
            heading.textContent = 'Visit Prep (AI ✨ Gemini)';
            output.appendChild(heading);
            const prepList = document.createElement('ul');
            [...(aiPrep.questionsToAsk || []), ...(aiPrep.whatToBring || []).slice(0, 2)].forEach(line => {
                const li = document.createElement('li');
                li.textContent = line;
                prepList.appendChild(li);
            });
            output.appendChild(prepList);
            if (aiPrep.redFlagNotice) {
                const notice = document.createElement('p');
                notice.textContent = aiPrep.redFlagNotice;
                output.appendChild(notice);
            }
        }
    }
};

window.refreshAiInsights = function () {
    aiInsightsRequestKey = '';
    renderAiInsights(cachedAppointments);
};

// ------------------------------------------
// ADMIN: Search, Sort, Export
// ------------------------------------------

window.searchUsers = function () {
    const q = (document.getElementById('userSearch')?.value || '').toLowerCase();
    const role = (document.getElementById('userRoleFilter')?.value || '').toLowerCase();
    const rows = document.querySelectorAll('#usersBody tr');
    rows.forEach(r => {
        const text = r.textContent.toLowerCase();
        const rowRole = (r.dataset.role || '').toLowerCase();
        const matchesQuery = !q || text.includes(q);
        const matchesRole = !role || (rowRole ? rowRole === role : text.includes(role));
        r.style.display = (matchesQuery && matchesRole) ? '' : 'none';
    });
};

window.filterUsers = window.searchUsers;

window.searchPatients = function () {
    const q = (document.getElementById('patientSearch')?.value || '').toLowerCase();
    const rows = document.querySelectorAll('#patientsBody tr');
    rows.forEach(r => {
        const text = r.textContent.toLowerCase();
        r.style.display = (!q || text.includes(q)) ? '' : 'none';
    });
};

window.filterAppointments = function () {
    const queryText = (document.getElementById('apptSearch')?.value || '').trim().toLowerCase();
    const status = normalizeStatusForFilter(document.getElementById('apptStatusFilter')?.value || '');
    const type = (document.getElementById('apptTypeFilter')?.value || '').toLowerCase();
    const dateScope = (document.getElementById('apptDateFilter')?.value || '').toLowerCase();
    const today = getLocalDateString();
    document.querySelectorAll('#allAppointmentsBody tr').forEach(row => {
        const text = row.textContent.toLowerCase();
        const rowStatus = normalizeStatusForFilter(row.dataset.status || '');
        const rowType = (row.dataset.type || '').toLowerCase();
        const rowDate = row.dataset.date || '';
        const matchesText = !queryText || text.includes(queryText);
        const matchesStatus = !status || (rowStatus ? rowStatus === status : text.includes(status));
        const matchesType = !type || (rowType ? rowType === type : text.includes(type));
        const matchesDate = !dateScope
            || (dateScope === 'today' && rowDate === today)
            || (dateScope === 'upcoming' && rowDate >= today);
        row.style.display = matchesText && matchesStatus && matchesType && matchesDate ? '' : 'none';
    });
};

window.sortTable = function (col) {
    if (currentSortColumn === col) {
        currentSortAsc = !currentSortAsc;
    } else {
        currentSortColumn = col;
        currentSortAsc = true;
    }
    renderAdminAppointments(cachedAppointments);
};

window.exportCSV = function (type) {
    let rows = [];
    let filename = `ayuker_${type}_${Date.now()}.csv`;

    if (type === 'appointments') {
        rows.push(['Patient Name', 'Phone', 'Doctor', 'Date', 'Time', 'Type', 'Status']);
        cachedAppointments.forEach(a => {
            rows.push([a.patientName || a.name || '', a.phone || '', a.doctorName || '', a.date || '', a.time || '', a.type || '', a.status || '']);
        });
    } else if (type === 'patients') {
        rows.push(['Name', 'Email', 'Phone', 'Role', 'Active']);
        cachedUsers.filter(u => u.role === 'patient').forEach(p => {
            rows.push([p.name || '', p.email || '', p.phone || '', p.role || '', p.isActive !== false ? 'Active' : 'Disabled']);
        });
    } else if (type === 'logs') {
        rows.push(['User', 'Role', 'Action', 'Timestamp']);
        cachedLogs.forEach(l => {
            rows.push([l.userId || '', l.userRole || '', l.action || '', l.timestamp?.toDate ? l.timestamp.toDate().toISOString() : '']);
        });
    } else if (type === 'invoices') {
        rows.push(['Invoice #', 'Patient', 'Doctor', 'Date', 'Total', 'Status', 'Method']);
        cachedInvoices.forEach(inv => {
            rows.push([inv.invoiceNumber || inv.id, inv.patientName || '', inv.doctorName || '', inv.date || '', inv.totalAmount || 0, inv.paymentStatus || 'unpaid', inv.paymentMethod || '']);
        });
    }

    if (rows.length <= 1) {
        showToast("Export Notice", "No data available to export", "info");
        return;
    }

    const csvContent = "data:text/csv;charset=utf-8," + rows.map(e => e.map(val => `"${String(val).replace(/"/g, '""')}"`).join(",")).join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast("Export Complete", `Downloaded ${filename}`, "success");
};

// =============================================
// 4. DOCTOR & RECEPTIONIST DASHBOARD LOGIC
// =============================================

function initDoctorDashboard() {
    if (!window.db) return;

    // 1. Appointments Stream
    const appointmentsQuery = currentAccountRole === 'admin' || currentRole === 'receptionist'
        ? window.db.collection('appointments')
        : window.db.collection('appointments').where('doctorId', '==', currentUserData.uid);
    unsubscribeAppointments = appointmentsQuery.onSnapshot(snapshot => {
        const appts = [];
        snapshot.forEach(doc => appts.push({ id: doc.id, ...doc.data() }));
        cachedAppointments = appts;
        renderDoctorQueue(appts);
    }, err => window.reportFirestoreError('appointments', err));

    // 2. Doctors Stream
    unsubscribeDoctors = window.db.collection('doctors_info').onSnapshot(snapshot => {
        const doctors = [];
        snapshot.forEach(doc => doctors.push({ id: doc.id, ...doc.data() }));
        cachedDoctors = doctors;
        populateDoctorSelects(doctors);
        const myDoc = doctors.find(d => d.id === currentUserData?.uid);
        if (myDoc?.availabilityStatus) {
            ['doctorStatusToggle', 'overviewDoctorStatusToggle'].forEach(selId => {
                const el = document.getElementById(selId);
                if (el) el.value = myDoc.availabilityStatus;
            });
        }
    }, err => window.reportFirestoreError('doctors_info', err));

    // 3. Medical Records Stream (full live stream, sorted newest-first)
    const recordsQuery = currentAccountRole === 'admin' || currentRole === 'receptionist'
        ? window.db.collection('medical_records')
        : window.db.collection('medical_records').where('doctorId', '==', currentUserData.uid);
    unsubscribeRecords = recordsQuery.onSnapshot(snapshot => {
        const records = [];
        snapshot.forEach(doc => records.push({ id: doc.id, ...doc.data() }));
        cachedRecords = sortRecordsNewestFirst(records);
        renderDoctorPrescriptionsList(cachedRecords);
        renderDoctorQueue(cachedAppointments);
    }, err => window.reportFirestoreError('medical_records', err));

    // 4. Invoices Stream
    const invoicesQuery = currentAccountRole === 'admin' || currentRole === 'receptionist'
        ? window.db.collection('invoices')
        : window.db.collection('invoices').where('doctorId', '==', currentUserData.uid);
    unsubscribeInvoices = invoicesQuery.onSnapshot(snapshot => {
        const invoices = [];
        snapshot.forEach(doc => invoices.push({ id: doc.id, ...doc.data() }));
        cachedInvoices = invoices;
        renderBillingInvoices(invoices);
    }, err => console.warn('Doctor billing snapshot warning:', err));

    // 5. Clinic settings cache
    window.db.collection('clinic_settings').doc('main').get().then(doc => {
        if (doc.exists) clinicSettingsCache = doc.data();
    }).catch(() => {});

    // 6. Check Cloudflare KV & WhatsApp Cloud API availability
    fetch('/api/rx-pdf?status=1').then(r => r.ok ? r.json() : null).then(st => {
        window.__ayukerWhatsAppCloudReady = Boolean(st?.whatsappCloudReady);
    }).catch(() => {
        window.__ayukerWhatsAppCloudReady = false;
    });

    attachDoctorForms();
}

function renderDoctorQueue(appts) {
    const queueBadge = document.getElementById('queueBadge');
    const queueCountBadge = document.getElementById('queueCountBadge');
    const statWaiting = document.getElementById('statWaiting');
    const statInProgress = document.getElementById('statInProgress');
    const statCompleted = document.getElementById('statCompleted');
    const statTotalToday = document.getElementById('statTotalToday');
    const patientFilter = document.getElementById('doctorPatientFilter');

    if (patientFilter) {
        const selectedPatient = patientFilter.value;
        const patients = [...new Map(appts.map(appointment => {
            const id = appointment.patientUid || appointment.patientName || appointment.name;
            return [id, { id, name: appointment.patientName || appointment.name || 'Patient' }];
        })).values()].filter(patient => patient.id);
        patientFilter.innerHTML = '<option value="">All Patients</option>' + patients.map(patient =>
            `<option value="${escapeHtml(patient.id)}">${escapeHtml(patient.name)}</option>`
        ).join('');
        if (patients.some(patient => patient.id === selectedPatient)) patientFilter.value = selectedPatient;
    }

    const today = getLocalDateString();
    const todayAppointments = appts.filter(appointment => appointment.date === today);
    const waitingAppts = todayAppointments.filter(a => a.status === 'waiting' || a.status === 'pending');
    const inProgressAppts = todayAppointments.filter(a => a.status === 'in-consultation' || a.status === 'in-progress');
    const completedAppts = todayAppointments.filter(a => a.status === 'completed');

    if (queueBadge) {
        queueBadge.textContent = waitingAppts.length;
        queueBadge.style.display = waitingAppts.length > 0 ? 'inline-block' : 'none';
    }
    if (queueCountBadge) {
        queueCountBadge.textContent = `${waitingAppts.length} waiting`;
    }

    if (statWaiting) statWaiting.textContent = waitingAppts.length;
    if (statInProgress) statInProgress.textContent = inProgressAppts.length;
    if (statCompleted) statCompleted.textContent = completedAppts.length;
    if (statTotalToday) statTotalToday.textContent = todayAppointments.length;

    // Live Queue Render (cards in queue-list)
    const queueListElements = [document.getElementById('quickQueueList'), document.getElementById('liveQueueList')];
    const urgencyRank = { urgent: 0, priority: 1, routine: 2 };
    const sortedInProgress = [...inProgressAppts].sort((a, b) => (urgencyRank[a.triageUrgency] ?? 2) - (urgencyRank[b.triageUrgency] ?? 2));
    const sortedWaiting = [...waitingAppts].sort((a, b) => (urgencyRank[a.triageUrgency] ?? 2) - (urgencyRank[b.triageUrgency] ?? 2));
    const activeQueue = [...sortedInProgress, ...sortedWaiting];

    queueListElements.forEach(container => {
        if (!container) return;

        if (activeQueue.length === 0) {
            container.innerHTML = `
                <div class="empty-state" style="padding:40px;">
                    <span class="empty-state-icon">✨</span>
                    <span class="empty-state-title">Queue is empty</span>
                    <span class="empty-state-text">No patients waiting right now</span>
                </div>
            `;
            return;
        }

        container.innerHTML = activeQueue.map((a, idx) => {
            const isInConsult = a.status === 'in-consultation' || a.status === 'in-progress';
            const canPrescribe = currentRole === 'doctor' || currentAccountRole === 'admin';
            const triageClass = ['urgent', 'priority', 'routine'].includes(a.triageUrgency) ? a.triageUrgency : '';
            const vitalsMarkup = renderVitalsPills(a.vitals);
            return `
            <div class="card" style="padding:18px;margin-bottom:12px;border-left:4px solid ${a.triageUrgency === 'urgent' ? 'var(--danger)' : isInConsult ? 'var(--primary)' : 'var(--warning)'};border-radius:var(--radius-md);">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:12px;">
                    <div>
                        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
                            <span class="badge ${isInConsult ? 'badge-blue' : 'badge-amber'}">
                                ${isInConsult ? '🔄 IN CONSULTATION' : `#${idx + 1} WAITING`}
                            </span>
                            <span class="badge ${a.type === 'walk-in' ? 'badge-amber' : 'badge-blue'}">${escapeHtml(a.type || 'Online')}</span>
                            ${triageClass ? `<span class="triage-badge ${triageClass}">${triageClass === 'urgent' ? '🚨 URGENT' : triageClass.toUpperCase()}</span>` : ''}
                            ${a.allergies && !['none', 'nil', 'nka', 'na'].includes(String(a.allergies).toLowerCase().trim()) ? `<span class="badge badge-red">⚠️ Allergy: ${escapeHtml(a.allergies)}</span>` : ''}
                        </div>
                        <h3 style="font-size:18px;font-weight:700;margin:4px 0;">${escapeHtml(a.patientName || a.name || 'Patient')}</h3>
                        <div style="font-size:13px;color:var(--text-secondary);">
                            Age: ${escapeHtml(a.age || '—')} | Phone: ${escapeHtml(a.phone || '—')} | Symptoms: <strong>${escapeHtml(a.symptoms || 'General')}</strong>
                        </div>
                        ${vitalsMarkup}
                    </div>
                    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                        <button class="btn btn-outline btn-sm" onclick="openVitalsModal('${escapeHtml(a.id)}')">🩺 Vitals</button>
                        ${!isInConsult ? `
                            <button class="btn btn-primary btn-sm" onclick="updateAppointmentStatus('${escapeHtml(a.id)}', 'in-consultation')">▶ Call Patient</button>
                        ` : ''}
                        ${canPrescribe ? `<button class="btn btn-success btn-sm" onclick="openPrescriptionModalById('${escapeHtml(a.id)}')">💊 Prescribe & Complete</button>` : ''}
                        <button class="btn btn-ghost btn-sm" onclick="updateAppointmentStatus('${escapeHtml(a.id)}', 'cancelled')">✕</button>
                    </div>
                </div>
            </div>
        `;
        }).join('');
    });

    // Doctor Appointments Table
    const docApptsBody = document.getElementById('docAppointmentsBody');
    if (docApptsBody) {
        if (appts.length === 0) {
            docApptsBody.innerHTML = `<tr><td colspan="7" class="empty-state" style="padding:40px;"><span class="empty-state-text">No appointments found.</span></td></tr>`;
        } else {
            const canPrescribe = currentRole === 'doctor' || currentAccountRole === 'admin';
            docApptsBody.innerHTML = appts.map(a => `
                <tr data-status="${escapeHtml((a.status || 'pending').toLowerCase())}">
                    <td>
                        <strong>${escapeHtml(a.patientName || a.name || 'Patient')}</strong>
                        ${a.triageUrgency === 'urgent' ? ' <span class="triage-badge urgent">URGENT</span>' : ''}
                    </td>
                    <td>${escapeHtml(a.age || '—')}</td>
                    <td>${escapeHtml(a.phone || '—')}</td>
                    <td><span class="badge ${a.type === 'walk-in' ? 'badge-amber' : 'badge-blue'}">${escapeHtml(a.type || 'Online')}</span></td>
                    <td>${escapeHtml(a.symptoms || 'Checkup')}</td>
                    <td><span class="badge ${getStatusBadgeClass(a.status)}">${escapeHtml(a.status || 'Pending')}</span></td>
                    <td>
                        <div style="display:flex;gap:6px;flex-wrap:wrap;">
                            <button class="btn btn-outline btn-xs" onclick="openVitalsModal('${escapeHtml(a.id)}')">🩺 Vitals</button>
                            ${canPrescribe ? (a.status !== 'completed' ? `<button class="btn btn-primary btn-xs" data-patient-uid="${escapeHtml(a.patientUid || '')}" data-patient-name="${escapeHtml(a.patientName || a.name || '')}" onclick="openPrescriptionModalById('${escapeHtml(a.id)}')">💊 Prescribe</button>` : `<button class="btn btn-primary btn-xs" onclick="printPrescriptionByApptId('${escapeHtml(a.id)}')">🖨️ Print Rx</button><button class="btn btn-outline btn-xs" onclick="openInvoiceModal('${escapeHtml(a.id)}')">💳 Bill</button>`) : '—'}
                        </div>
                    </td>
                </tr>
            `).join('');
        }
    }

    // Receptionist Appointments Table
    const recApptsBody = document.getElementById('recAppointmentsBody');
    if (recApptsBody) {
        if (appts.length === 0) {
            recApptsBody.innerHTML = `<tr><td colspan="6" class="empty-state" style="padding:40px;"><span class="empty-state-text">No clinic appointments recorded.</span></td></tr>`;
        } else {
            recApptsBody.innerHTML = appts.map(a => `
                <tr data-status="${escapeHtml((a.status || 'pending').toLowerCase())}">
                    <td><strong>${escapeHtml(a.patientName || a.name || 'Patient')}</strong><br><small style="color:var(--text-muted);">${escapeHtml(a.phone || '')}</small></td>
                    <td>Dr. ${escapeHtml(a.doctorName || 'General')}</td>
                    <td>${escapeHtml(a.date || 'Today')}</td>
                    <td><span class="badge ${a.type === 'walk-in' ? 'badge-amber' : 'badge-blue'}">${escapeHtml(a.type || 'Online')}</span></td>
                    <td><span class="badge ${getStatusBadgeClass(a.status)}">${escapeHtml(a.status || 'Pending')}</span></td>
                    <td>
                        <div style="display:flex;gap:6px;">
                            ${a.status !== 'completed' ? `<button class="btn btn-success btn-xs" onclick="updateAppointmentStatus('${a.id}', 'completed')">✓ Done</button>` : ''}
                            ${a.status !== 'cancelled' ? `<button class="btn btn-danger btn-xs" onclick="updateAppointmentStatus('${a.id}', 'cancelled')">✕</button>` : ''}
                        </div>
                    </td>
                </tr>
            `).join('');
        }
    }
}

function renderDoctorPrescriptionsList(records) {
    const list = document.getElementById('prescriptionsList');
    const sorted = sortRecordsNewestFirst(records);
    const statDocRxCount = document.getElementById('statDocRxCount');
    if (statDocRxCount) statDocRxCount.textContent = sorted.length;

    const recentCard = document.getElementById('docRecentRxCard');
    if (recentCard) {
        if (!sorted.length) {
            recentCard.innerHTML = `<div class="empty-state" style="padding:30px;"><span class="empty-state-icon">💊</span><span class="empty-state-text">Issued prescriptions appear here for 1-click printing</span></div>`;
        } else {
            recentCard.innerHTML = sorted.slice(0, 5).map((r, idx) => `
                <div class="rx-mini-card ${idx === 0 ? 'is-new' : ''}">
                    <div>
                        <div class="rx-mini-title">${escapeHtml(r.patientName || 'Patient')} — ${escapeHtml(r.diagnosis || 'Consultation')}</div>
                        <div class="rx-mini-meta">📅 ${escapeHtml(r.date || 'Today')} · ${(r.medicines || []).length} medicine(s)</div>
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        <button type="button" class="btn btn-primary btn-xs" onclick="printPatientPrescription('${escapeHtml(r.id)}')">🖨️ Print Rx</button>
                        <button type="button" class="btn btn-outline btn-xs" onclick="downloadPrescriptionPdf('${escapeHtml(r.id)}')">📄 PDF</button>
                    </div>
                </div>
            `).join('');
        }
    }

    if (!list) return;

    if (!sorted.length) {
        list.innerHTML = `
            <div class="empty-state" style="padding:60px;">
                <span class="empty-state-icon">💊</span>
                <span class="empty-state-title">No prescriptions yet</span>
                <span class="empty-state-text">Prescriptions issued will appear here</span>
            </div>
        `;
        return;
    }

    list.innerHTML = sorted.map(r => renderPrescriptionPadMarkup(r, true)).join('');
}

window.openPrescriptionModalById = function (apptId) {
    const appt = cachedAppointments.find(item => item.id === apptId);
    if (!appt) {
        showToast("Appointment Not Found", "Please refresh and try again.", "warning");
        return;
    }
    return window.openPrescriptionModal(
        appt.id,
        appt.patientName || appt.name || 'Patient',
        appt.age || '',
        appt.symptoms || '',
        appt.patientUid || ''
    );
};

window.openPrescriptionModal = async function (apptId, patientName, patientAge, patientSymptoms, patientUid) {
    activePrescriptionSymptoms = patientSymptoms || '';
    const linkedAppt = apptId ? cachedAppointments.find(item => item.id === apptId) : null;
    if (document.getElementById('prescApptId')) document.getElementById('prescApptId').value = apptId || '';
    if (document.getElementById('prescPatientId')) document.getElementById('prescPatientId').value = patientUid || '';
    if (document.getElementById('prescPatientName')) document.getElementById('prescPatientName').textContent = patientName || 'Patient';
    if (document.getElementById('prescPatientAge')) document.getElementById('prescPatientAge').textContent = patientAge || '—';
    if (document.getElementById('prescPatientPhone')) document.getElementById('prescPatientPhone').value = linkedAppt?.phone || '';
    if (document.getElementById('prescPatientSymptoms')) document.getElementById('prescPatientSymptoms').textContent = patientSymptoms || 'Checkup';
    const organizerStatus = document.getElementById('symptomOrganizerStatus');
    if (organizerStatus) organizerStatus.textContent = '';
    const completenessOutput = document.getElementById('prescCompletenessOutput');
    if (completenessOutput) {
        completenessOutput.replaceChildren();
        completenessOutput.hidden = true;
    }

    // Pre-fill vitals from appointment if recorded during triage
    const vitals = linkedAppt?.vitals || {};
    if (document.getElementById('prescVitalBp')) document.getElementById('prescVitalBp').value = vitals.bp || '';
    if (document.getElementById('prescVitalPulse')) document.getElementById('prescVitalPulse').value = vitals.pulse || '';
    if (document.getElementById('prescVitalTemp')) document.getElementById('prescVitalTemp').value = vitals.temp || '';
    if (document.getElementById('prescVitalSpo2')) document.getElementById('prescVitalSpo2').value = vitals.spo2 || '';
    if (document.getElementById('prescVitalWeight')) document.getElementById('prescVitalWeight').value = vitals.weight || '';

    // Pre-fill allergies and official registered phone (preferring patient's registered profile phone)
    let knownAllergies = linkedAppt?.allergies || '';
    let knownPhone = '';
    if (patientUid) {
        try {
            const pDoc = await window.db.collection('users').doc(patientUid).get();
            if (pDoc.exists) {
                const pData = pDoc.data() || {};
                if (!knownAllergies) knownAllergies = pData.allergies || '';
                if (pData.phone) knownPhone = pData.phone;
            }
        } catch (_) { /* ignore */ }
    }
    if (!knownPhone) knownPhone = linkedAppt?.phone || cachedAppointments.find(a => a.phone && ((patientUid && a.patientUid === patientUid) || (patientName && a.patientName === patientName)))?.phone || '';
    const phoneInput = document.getElementById('prescPatientPhone');
    if (phoneInput) phoneInput.value = knownPhone || '';
    const allergiesInput = document.getElementById('prescAllergies');
    if (allergiesInput) allergiesInput.value = knownAllergies;
    updatePrescAllergyBanner(knownAllergies);

    // Clear the composer and start with one editable medicine row.
    ['prescDiagnosis', 'prescTests', 'prescFollowUp', 'prescNotes'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    const medList = document.getElementById('medicinesList');
    if (medList) {
        medList.innerHTML = createMedicineEntryMarkup();
    }

    // Load past records
    const pastSection = document.getElementById('pastRecordsList');
    if (pastSection) {
        pastSection.innerHTML = `<p style="color:var(--text-muted);font-size:13px;">Loading past records...</p>`;
        if (patientUid) {
            try {
                let pastQuery = window.db.collection('medical_records').where('patientUid', '==', patientUid);
                if (currentAccountRole !== 'admin' && currentRole !== 'receptionist') {
                    pastQuery = pastQuery.where('doctorId', '==', auth.currentUser?.uid || '');
                }
                const pastSnap = await pastQuery.limit(5).get();
                if (pastSnap.empty) {
                    pastSection.innerHTML = `<p style="color:var(--text-muted);font-size:13px;">No past records found for this patient.</p>`;
                } else {
                    pastSection.innerHTML = pastSnap.docs.map(doc => {
                        const d = { id: doc.id, ...doc.data() };
                        if (!cachedRecords.some(existing => existing.id === d.id)) cachedRecords.push(d);
                        return `
                            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 12px;background:var(--bg-input);border-radius:var(--radius-sm);margin-bottom:6px;font-size:13px;">
                                <div>
                                    <strong>${escapeHtml(d.diagnosis || 'Checkup')}</strong> (${escapeHtml(d.date || 'Past')})
                                    <div style="color:var(--text-muted);font-size:12px;">Dr. ${escapeHtml(d.doctorName || 'Doctor')}</div>
                                </div>
                                <button type="button" class="btn btn-outline btn-xs" onclick="printPatientPrescription('${escapeHtml(d.id)}')">🖨️ Print</button>
                            </div>
                        `;
                    }).join('');
                }
            } catch (e) {
                pastSection.innerHTML = `<p style="color:var(--text-muted);font-size:13px;">No past records available.</p>`;
            }
        } else {
            pastSection.innerHTML = `<p style="color:var(--text-muted);font-size:13px;">Walk-in patient without prior linked records.</p>`;
        }
    }

    openModal('prescriptionModal');
    window.setTimeout(() => {
        const diag = document.getElementById('prescDiagnosis');
        if (diag) diag.focus();
    }, 60);
};

function createMedicineEntryMarkup() {
    return `
        <div class="medicine-entry">
            <label class="rx-field rx-field-name">Tablet / Medicine Name *
                <div class="med-combobox">
                    <input type="text" class="form-input med-name" placeholder="Type e.g. para or dolo → Enter" autocomplete="off" oninput="onMedicineNameInput(this)" onkeydown="onMedicineNameKeydown(event, this)" onblur="hideMedicineSuggestionsDeferred(this)" required>
                    <div class="med-suggest-menu" hidden></div>
                </div>
            </label>
            <label class="rx-field rx-field-name">Generic / Composition
                <input type="text" class="form-input med-generic" placeholder="Auto-filled on Enter">
            </label>
            <label class="rx-field">Strength
                <input type="text" class="form-input med-strength" placeholder="650 mg">
            </label>
            <label class="rx-field">Dose
                <input type="text" class="form-input med-dosage" placeholder="1 tab">
            </label>
            <button type="button" class="btn btn-ghost rx-remove-medicine" aria-label="Remove medicine" onclick="this.closest('.medicine-entry').remove()">✕</button>
            <label class="rx-field">Frequency
                <input type="text" class="form-input med-frequency" placeholder="1-0-1 / BD">
            </label>
            <label class="rx-field">Meal timing
                <select class="form-select med-timing">
                    <option value="">Anytime</option>
                    <option>After food</option><option>Before food</option><option>With food</option><option>At bedtime</option>
                </select>
            </label>
            <label class="rx-field">Days
                <input type="number" class="form-input med-days" placeholder="5" min="1">
            </label>
            <label class="rx-field">Route
                <select class="form-select med-route">
                    <option value="">Oral</option>
                    <option>Oral</option><option>Topical</option><option>Inhalation</option><option>Ophthalmic</option><option>Other</option>
                </select>
            </label>
            <label class="rx-field">Qty / Note
                <input type="text" class="form-input med-instructions" placeholder="e.g. 10 tabs / SOS">
            </label>
            <div class="med-meta-hint" style="grid-column:1/-1;font-size:11px;color:var(--text-muted);" hidden></div>
        </div>
    `;
}

window.addMedicineRow = function (focusInput = false) {
    const list = document.getElementById('medicinesList');
    if (!list) return;

    list.insertAdjacentHTML('beforeend', createMedicineEntryMarkup());
    if (focusInput) {
        const lastInput = list.lastElementChild?.querySelector('.med-name');
        if (lastInput) lastInput.focus();
    }
};

window.applyMedicinePreset = function (frequency, timing, days) {
    const rows = document.querySelectorAll('#medicinesList .medicine-entry');
    const lastRow = rows[rows.length - 1];
    if (!lastRow) return;
    const freqInput = lastRow.querySelector('.med-frequency');
    const timingSelect = lastRow.querySelector('.med-timing');
    const daysInput = lastRow.querySelector('.med-days');
    const doseInput = lastRow.querySelector('.med-dosage');
    if (freqInput) freqInput.value = frequency;
    if (timingSelect) timingSelect.value = timing;
    if (daysInput) daysInput.value = String(days);
    if (doseInput && !doseInput.value.trim()) doseInput.value = '1 tablet';
};

window.filterDoctorPrescriptions = function () {
    const q = (document.getElementById('docRxSearch')?.value || '').trim().toLowerCase();
    const list = document.getElementById('prescriptionsList');
    if (!list) return;
    list.querySelectorAll('.prescription-sheet').forEach(card => {
        card.style.display = !q || card.textContent.toLowerCase().includes(q) ? '' : 'none';
    });
};

window.savePrescription = async function (options = {}) {
    if (isSavingPrescription) return;
    const apptId = document.getElementById('prescApptId')?.value;
    const patientUid = document.getElementById('prescPatientId')?.value || '';
    const patientName = document.getElementById('prescPatientName')?.textContent || 'Patient';
    const diagnosis = document.getElementById('prescDiagnosis')?.value.trim();
    const allergies = document.getElementById('prescAllergies')?.value.trim() || '';
    const tests = document.getElementById('prescTests')?.value.trim();
    const followUpDate = document.getElementById('prescFollowUp')?.value || '';
    const notes = document.getElementById('prescNotes')?.value.trim();
    const vitals = {
        bp: document.getElementById('prescVitalBp')?.value.trim() || '',
        pulse: document.getElementById('prescVitalPulse')?.value.trim() || '',
        temp: document.getElementById('prescVitalTemp')?.value.trim() || '',
        spo2: document.getElementById('prescVitalSpo2')?.value.trim() || '',
        weight: document.getElementById('prescVitalWeight')?.value.trim() || ''
    };
    const hasVitals = Object.values(vitals).some(Boolean);

    const rows = document.querySelectorAll('#medicinesList .medicine-entry');
    const medicines = [];
    rows.forEach(r => {
        const name = r.querySelector('.med-name')?.value?.trim() || '';
        const generic = r.querySelector('.med-generic')?.value?.trim() || lookupTabletInfo(name)?.composition || lookupTabletInfo(name)?.generic || '';
        const strength = r.querySelector('.med-strength')?.value?.trim() || '';
        const dosage = r.querySelector('.med-dosage')?.value?.trim() || '';
        const frequency = r.querySelector('.med-frequency')?.value?.trim() || '';
        const route = r.querySelector('.med-route')?.value?.trim() || '';
        const timing = r.querySelector('.med-timing')?.value?.trim() || '';
        const days = r.querySelector('.med-days')?.value?.trim() || '';
        const quantity = r.querySelector('.med-quantity')?.value?.trim() || '';
        const instructions = r.querySelector('.med-instructions')?.value?.trim() || '';
        if (name) medicines.push({ name, generic, strength, dosage, frequency, route, timing, days, quantity, instructions });
    });

    if (!diagnosis) {
        showToast("Validation Error", "Please provide a diagnosis", "warning");
        return;
    }
    if (!patientUid && !apptId) {
        showToast("Appointment Required", "Open a patient from an appointment before prescribing.", "warning");
        return;
    }

    const saveBtns = document.querySelectorAll('#prescriptionModal .modal-footer button[onclick*="savePrescription"]');
    const autoWhatsApp = Boolean(document.getElementById('prescAutoWhatsApp')?.checked);
    const typedPatientPhone = document.getElementById('prescPatientPhone')?.value?.trim() || '';
    const canShareFilesMobile = (() => {
        try {
            return Boolean(navigator.share && typeof File !== 'undefined' && navigator.canShare?.({ files: [new File(['%PDF-1.4'], 'rx.pdf', { type: 'application/pdf' })] }));
        } catch (_) {
            return false;
        }
    })();
    let preOpenedWaWin = null;
    if (autoWhatsApp && !options?.printAfter && !window.__ayukerWhatsAppCloudReady && !canShareFilesMobile) {
        preOpenedWaWin = window.open('about:blank', '_blank');
        if (preOpenedWaWin) preOpenedWaWin.opener = null;
    }

    isSavingPrescription = true;
    saveBtns.forEach(btn => { btn.disabled = true; });
    showLoader('Saving prescription...');

    try {
        const settingsSnapshot = await window.db.collection('clinic_settings').doc('main').get().catch(() => null);
        const settingsData = settingsSnapshot?.exists ? settingsSnapshot.data() : (clinicSettingsCache || {});
        const clinicName = settingsData.clinicName || 'Ayuker Clinic';
        const prescriptionDate = getLocalDateString();
        const linkedAppt = apptId ? cachedAppointments.find(item => item.id === apptId) : null;
        const effectiveDoctorId = (currentAccountRole === 'admin' && linkedAppt?.doctorId)
            ? linkedAppt.doctorId
            : (auth.currentUser?.uid || '');
        const effectiveDoctorName = (currentAccountRole === 'admin' && linkedAppt?.doctorName)
            ? linkedAppt.doctorName
            : (currentUserData?.name || 'Doctor');
        const doctorProfile = cachedDoctors.find(d => d.id === effectiveDoctorId) || {};
        let patientGender = linkedAppt?.gender || '';
        let patientPhone = typedPatientPhone || '';
        const patientAge = linkedAppt?.age || document.getElementById('prescPatientAge')?.textContent.trim() || '';
        if ((!patientGender || !patientPhone) && patientUid) {
            try {
                const pSnap = await window.db.collection('users').doc(patientUid).get();
                if (pSnap.exists) {
                    const pData = pSnap.data() || {};
                    if (!patientGender) patientGender = pData.gender || '';
                    if (!patientPhone && pData.phone) patientPhone = pData.phone;
                }
            } catch (_) { /* ignore */ }
        }
        if (!patientPhone) patientPhone = linkedAppt?.phone || '';
        const patientCode = patientUid ? `PT-${patientUid.slice(0, 6).toUpperCase()}` : (apptId ? `WK-${apptId.slice(0, 6).toUpperCase()}` : '');

        const batch = window.db.batch();
        const recordRef = window.db.collection('medical_records').doc();
        const newRecordPayload = {
            appointmentId: apptId || '',
            patientUid,
            patientCode,
            patientName: patientName,
            patientPhone,
            patientAge: patientAge === '—' ? '' : patientAge,
            patientGender,
            doctorId: effectiveDoctorId,
            doctorName: effectiveDoctorName,
            doctorSpecialty: doctorProfile.specialty || currentUserData?.specialty || 'General Physician',
            doctorQualification: doctorProfile.qualification || currentUserData?.qualification || 'MBBS',
            doctorRegNo: doctorProfile.regNo || currentUserData?.regNo || '',
            createdByUid: auth.currentUser?.uid || '',
            createdByRole: currentAccountRole || currentRole || 'doctor',
            clinicName,
            clinicTagline: settingsData.tagline || 'Better Health · Brighter Life',
            clinicAddress: settingsData.address || '',
            clinicPhone: settingsData.emergencyPhone || '',
            clinicEmail: settingsData.clinicEmail || '',
            diagnosis: diagnosis,
            allergies: allergies,
            vitals: hasVitals ? vitals : null,
            medicines: medicines,
            tests: tests || '',
            followUpDate,
            notes: notes || '',
            date: prescriptionDate,
            timestamp: firebase.firestore.FieldValue.serverTimestamp()
        };
        batch.set(recordRef, newRecordPayload);

        // Complete the appointment atomically with saving the prescription.
        if (apptId) {
            const apptUpdate = {
                status: 'completed',
                allergies: allergies,
                completedAt: firebase.firestore.FieldValue.serverTimestamp(),
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            };
            if (patientPhone) apptUpdate.phone = patientPhone;
            if (hasVitals) apptUpdate.vitals = vitals;
            batch.update(window.db.collection('appointments').doc(apptId), apptUpdate);
        }
        await batch.commit();

        if (patientUid && allergies) {
            await window.db.collection('users').doc(patientUid).update({
                allergies: allergies,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            }).catch(() => {});
        }

        if (patientUid) {
            await window.createNotification({
                userId: patientUid,
                patientUid,
                doctorId: effectiveDoctorId,
                targetRole: 'patient',
                title: '💊 New Prescription Issued',
                message: `Dr. ${effectiveDoctorName} has issued your digital prescription for ${diagnosis}.`,
                type: 'prescription'
            });
        }

        logActivity(sessionStorage.getItem('userUid'), `PRESCRIBE: ${patientName} (${diagnosis})`, currentAccountRole || 'doctor');
        const optimisticRecord = { id: recordRef.id, ...newRecordPayload, timestamp: { toMillis: () => Date.now() } };
        cachedRecords = [optimisticRecord, ...cachedRecords.filter(r => r.id !== recordRef.id)];
        renderDoctorPrescriptionsList(cachedRecords);

        showToast("Prescription Saved", patientUid ? "Prescription saved and synced live to patient portal." : "Prescription saved for walk-in visit.", "success");
        closeModal('prescriptionModal');

        const form = document.getElementById('prescriptionForm');
        if (form) form.reset();

        if (options && options.printAfter) {
            if (autoWhatsApp) {
                if (window.__ayukerWhatsAppCloudReady) {
                    sharePrescriptionWhatsApp(recordRef.id, { preOpenedWindow: null });
                } else {
                    window.addEventListener('afterprint', () => {
                        sharePrescriptionWhatsApp(recordRef.id);
                    }, { once: true });
                }
            }
            window.setTimeout(() => {
                printPatientPrescription(recordRef.id);
            }, 180);
        } else if (autoWhatsApp) {
            await sharePrescriptionWhatsApp(recordRef.id, { preOpenedWindow: preOpenedWaWin, isAutoSend: true });
        }
    } catch (err) {
        if (preOpenedWaWin && !preOpenedWaWin.closed) preOpenedWaWin.close();
        console.error("Save prescription error:", err);
        showToast("Error", err?.message || err?.code || "Failed to save prescription", "error");
    } finally {
        isSavingPrescription = false;
        saveBtns.forEach(btn => { btn.disabled = false; });
        hideLoader();
    }
};

function attachDoctorForms() {
    const walkInForm = document.getElementById('walkInForm');
    if (walkInForm && !walkInForm.dataset.bound) {
        walkInForm.dataset.bound = "true";
        walkInForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const name = document.getElementById('wiName')?.value.trim();
            const age = document.getElementById('wiAge')?.value.trim();
            const phone = document.getElementById('wiPhone')?.value.trim();
            const type = document.getElementById('wiType')?.value || 'walk-in';
            const doctorId = document.getElementById('wiDoctor')?.value;
            const doctor = cachedDoctors.find(item => item.id === doctorId);
            const allergies = document.getElementById('wiAllergies')?.value.trim() || '';
            const symptoms = document.getElementById('wiSymptoms')?.value.trim();

            if (!name || !phone || !doctor || (currentRole !== 'receptionist' && currentAccountRole !== 'admin')) {
                showToast("Validation Error", "Patient details and an active doctor are required.", "warning");
                return;
            }

            const triage = runLocalTriage(symptoms, age, type);
            try {
                await window.db.collection('appointments').add({
                    patientName: name,
                    age: age,
                    phone: phone,
                    type: type,
                    doctorId: doctor.id,
                    doctorName: doctor.name,
                    createdByUid: sessionStorage.getItem('userUid') || auth.currentUser?.uid || '',
                    createdByRole: currentAccountRole || currentRole || 'receptionist',
                    allergies: allergies,
                    triageUrgency: triage.urgency,
                    triageSummary: triage.summary,
                    symptoms: symptoms || 'Walk-in Consultation',
                    status: 'waiting',
                    date: getLocalDateString(),
                    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                    createdAt: firebase.firestore.FieldValue.serverTimestamp()
                });

                await window.createNotification({
                    targetRole: 'doctor',
                    title: triage.urgency === 'urgent' ? '🚨 Urgent Walk-in Patient' : '🚶 New Walk-in Patient',
                    doctorId: doctor.id,
                    message: `${name} (${triage.urgency.toUpperCase()}) added to queue for Dr. ${doctor.name}.`,
                    type: 'walkin'
                });

                logActivity(sessionStorage.getItem('userUid'), `WALK_IN_REGISTER: ${name}`, currentAccountRole || 'receptionist');
                showToast("Success", `Patient ${name} added to queue (${triage.urgency.toUpperCase()})`, triage.urgency === 'urgent' ? 'warning' : 'success');
                walkInForm.reset();
                const triageBox = document.getElementById('docWalkInTriageOutput');
                if (triageBox) triageBox.hidden = true;
                switchTab('liveQueue');
            } catch (err) {
                console.error("Doctor walk-in error:", err);
                showToast("Error", "Could not add walk-in patient", "error");
            }
        });
    }
}

window.filterDoctorAppointments = function () {
    const q = (document.getElementById('docApptSearch')?.value || '').toLowerCase();
    const st = normalizeStatusForFilter(document.getElementById('docApptStatus')?.value || '');
    const patientUid = document.getElementById('doctorPatientFilter')?.value || '';
    const rows = document.querySelectorAll('#docAppointmentsBody tr');
    rows.forEach(r => {
        const text = r.textContent.toLowerCase();
        const rowStatus = normalizeStatusForFilter(r.dataset.status || '');
        const matchesQuery = !q || text.includes(q);
        const matchesStatus = !st || (rowStatus ? rowStatus === st : text.includes(st));
        const patientButton = r.querySelector('[data-patient-uid]');
        const rowPatientUid = patientButton?.dataset.patientUid || '';
        const rowPatientName = patientButton?.dataset.patientName?.toLowerCase() || '';
        const matchesPatient = !patientUid || rowPatientUid === patientUid || rowPatientName === patientUid.toLowerCase();
        r.style.display = (matchesQuery && matchesStatus && matchesPatient) ? '' : 'none';
    });
};

window.filterAllAppointmentsReception = function () {
    const q = (document.getElementById('recApptSearch')?.value || '').toLowerCase();
    const st = normalizeStatusForFilter(document.getElementById('recApptStatus')?.value || '');
    const rows = document.querySelectorAll('#recAppointmentsBody tr');
    rows.forEach(r => {
        const text = r.textContent.toLowerCase();
        const rowStatus = normalizeStatusForFilter(r.dataset.status || '');
        const matchesQuery = !q || text.includes(q);
        const matchesStatus = !st || (rowStatus ? rowStatus === st : text.includes(st));
        r.style.display = (matchesQuery && matchesStatus) ? '' : 'none';
    });
};

// =============================================
// 5. PATIENT DASHBOARD LOGIC
// =============================================

function initPatientDashboard() {
    if (!window.db) return;
    const adminPatientView = currentAccountRole === 'admin';
    const adminUid = sessionStorage.getItem('userUid');
    const patientSelect = document.getElementById('adminPatientSelect');

    if (adminPatientView && patientSelect) {
        const savedContextUid = sessionStorage.getItem('adminPatientContextUid') || '';
        patientSelect.addEventListener('change', () => {
            const selectedUid = patientSelect.value;
            sessionStorage.setItem('adminPatientContextUid', selectedUid);
            const selectedPatient = adminPatientRoster.find(patient => patient.id === selectedUid);
            loadPatientContext(selectedUid || adminUid, selectedPatient || currentUserData);
        });

        unsubscribeAdminPatientRoster = window.db.collection('users').onSnapshot(snapshot => {
            const patients = [];
            snapshot.forEach(doc => {
                const data = doc.data() || {};
                if (data.role === 'patient' && data.isActive !== false) patients.push({ id: doc.id, ...data });
            });
            adminPatientRoster = patients.sort((left, right) => (left.name || '').localeCompare(right.name || ''));
            const selectedUid = sessionStorage.getItem('adminPatientContextUid') || '';
            patientSelect.innerHTML = '<option value="">My admin profile</option>' + adminPatientRoster.map(patient =>
                `<option value="${escapeHtml(patient.id)}">${escapeHtml(patient.name || patient.email || 'Patient')} · ${escapeHtml(patient.email || patient.id)}</option>`
            ).join('');
            const validSelection = adminPatientRoster.some(patient => patient.id === selectedUid);
            patientSelect.value = validSelection ? selectedUid : '';
            if (!validSelection) sessionStorage.removeItem('adminPatientContextUid');
            const targetUid = validSelection ? selectedUid : adminUid;
            const targetData = validSelection ? adminPatientRoster.find(patient => patient.id === selectedUid) : currentUserData;
            loadPatientContext(targetUid, targetData);
        }, err => window.reportFirestoreError('users', err));

        if (savedContextUid) patientSelect.value = savedContextUid;
    } else {
        loadPatientContext(adminUid, currentUserData);
    }

    // Keep the doctor directory live while the selected patient changes.
    unsubscribeDoctors = window.db.collection('doctors_info').onSnapshot(snapshot => {
        const doctors = [];
        snapshot.forEach(doc => doctors.push({ id: doc.id, ...doc.data() }));
        cachedDoctors = doctors;
        renderPatientDoctors(doctors);
    });

    attachPatientForms();
}

function loadPatientContext(userUid, profile) {
    if (!userUid) return;
    if (currentPatientContextUid === userUid) {
        if (profile) updatePatientProfileDisplay(profile);
        return;
    }

    if (unsubscribeAppointments) unsubscribeAppointments();
    if (unsubscribeRecords) unsubscribeRecords();
    if (unsubscribeInvoices) unsubscribeInvoices();
    if (unsubscribePatientProfile) unsubscribePatientProfile();
    const recordSummary = document.getElementById('localRecordSummary');
    if (recordSummary) {
        recordSummary.replaceChildren();
        recordSummary.hidden = true;
    }
    currentPatientContextUid = userUid;
    currentPatientContextData = profile || null;

    unsubscribeAppointments = window.db.collection('appointments')
        .where('patientUid', '==', userUid)
        .onSnapshot(snapshot => {
            const appts = [];
            snapshot.forEach(doc => appts.push({ id: doc.id, ...doc.data() }));
            cachedAppointments = appts;
            renderPatientAppointments(appts);
        }, err => window.reportFirestoreError('appointments', err));

    let initialRecordsLoaded = false;
    unsubscribeRecords = window.db.collection('medical_records')
        .where('patientUid', '==', userUid)
        .onSnapshot(snapshot => {
            const records = [];
            snapshot.forEach(doc => records.push({ id: doc.id, ...doc.data() }));
            const sorted = sortRecordsNewestFirst(records);
            cachedRecords = sorted;
            renderPatientRecords(sorted);
            renderPatientAppointments(cachedAppointments);

            if (initialRecordsLoaded) {
                const newlyAdded = snapshot.docChanges().find(ch => ch.type === 'added');
                if (newlyAdded) {
                    const rxData = newlyAdded.doc.data() || {};
                    const recBadge = document.getElementById('recordsBadge');
                    if (recBadge) recBadge.style.display = 'inline-block';
                    const banner = document.getElementById('liveRxBanner');
                    const bannerText = document.getElementById('liveRxBannerText');
                    if (bannerText) {
                        bannerText.textContent = `Dr. ${rxData.doctorName || 'Doctor'} issued your Rx for ${rxData.diagnosis || 'Consultation'} — ready to print.`;
                    }
                    if (banner) banner.hidden = false;
                    showToast('💊 New Prescription Ready!', `Dr. ${rxData.doctorName || 'Doctor'} issued your prescription (${rxData.diagnosis || 'Consultation'}).`, 'success');
                }
            }
            initialRecordsLoaded = true;
        }, err => window.reportFirestoreError('medical_records', err));

    unsubscribeInvoices = window.db.collection('invoices')
        .where('patientUid', '==', userUid)
        .onSnapshot(snapshot => {
            const invoices = [];
            snapshot.forEach(doc => invoices.push({ id: doc.id, ...doc.data() }));
            cachedInvoices = invoices;
            renderPatientInvoices(invoices);
        }, err => console.warn('Patient invoices snapshot warning:', err));

    unsubscribePatientProfile = window.db.collection('users').doc(userUid).onSnapshot(snapshot => {
        if (!snapshot.exists) return;
        currentPatientContextData = { id: snapshot.id, ...snapshot.data() };
        updatePatientProfileDisplay(currentPatientContextData);
    }, err => window.reportFirestoreError('users', err));
}

function updatePatientProfileDisplay(profile) {
    const fields = {
        profName: profile.name,
        profPhone: profile.phone,
        profAge: profile.age,
        profBlood: profile.bloodGroup,
        profAddress: profile.address,
        profAllergies: profile.allergies,
        profNote: profile.notes
    };
    Object.entries(fields).forEach(([id, value]) => {
        const input = document.getElementById(id);
        if (input && document.activeElement !== input) input.value = value || '';
    });
    const displayName = profile.name || 'Patient';
    const profileName = document.getElementById('profileDisplayName');
    const profileEmail = document.getElementById('profileEmail');
    const profileAvatar = document.getElementById('profileAvatar');
    const welcome = document.getElementById('welcomeName');
    if (profileName) profileName.textContent = displayName;
    if (profileEmail) profileEmail.textContent = profile.email || '—';
    if (profileAvatar) profileAvatar.textContent = displayName.charAt(0).toUpperCase();
    if (welcome) welcome.textContent = displayName;
    const snapBlood = document.getElementById('snapBlood');
    const snapAllergies = document.getElementById('snapAllergies');
    if (snapBlood) snapBlood.textContent = profile.bloodGroup || '—';
    if (snapAllergies) {
        snapAllergies.textContent = profile.allergies || 'None recorded';
        snapAllergies.style.color = profile.allergies && !['none', 'nil', 'nka'].includes(String(profile.allergies).toLowerCase().trim()) ? '#b91c1c' : '';
    }
}

function renderPatientAppointments(appts) {
    const body = document.getElementById('myAppointmentsBody');
    const statMyTotal = document.getElementById('statMyTotal');
    const statUpcoming = document.getElementById('statMyUpcoming');
    const statCompleted = document.getElementById('statMyCompleted');
    const upcomingContainer = document.getElementById('upcomingList');

    if (statMyTotal) statMyTotal.textContent = appts.length;

    const upcoming = appts
        .filter(a => ['pending', 'confirmed', 'waiting', 'in-consultation', 'in-progress'].includes(a.status))
        .sort((left, right) => {
            const leftKey = `${left.date || '9999-99-99'} ${left.time || '99:99'}`;
            const rightKey = `${right.date || '9999-99-99'} ${right.time || '99:99'}`;
            return leftKey.localeCompare(rightKey);
        });
    const completed = appts.filter(a => a.status === 'completed');

    if (statUpcoming) statUpcoming.textContent = upcoming.length;
    if (statCompleted) statCompleted.textContent = completed.length;

    // Overview Upcoming Card
    if (upcomingContainer) {
        if (upcoming.length > 0) {
            const next = upcoming[0];
            const isConsult = next.status === 'in-consultation' || next.status === 'in-progress';
            const isWaiting = next.status === 'waiting';
            const statusLabel = isConsult
                ? '🟢 DOCTOR IN CONSULTATION'
                : isWaiting
                    ? '⏳ IN QUEUE'
                    : '📅 SCHEDULED';
            upcomingContainer.innerHTML = `
                <div style="background:linear-gradient(135deg,#164235,#0f2f26);color:#fffdf8;border:1px solid rgba(201,153,63,0.4);padding:20px;border-radius:var(--radius-lg);margin-bottom:8px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;flex-wrap:wrap;">
                        <span class="badge" style="background:rgba(255,255,255,0.22);color:#fff;font-weight:700;">${statusLabel}</span>
                        <span style="font-size:13px;opacity:0.9;">Dr. ${escapeHtml(next.doctorName || 'General Physician')}</span>
                    </div>
                    <h3 style="font-size:21px;font-weight:800;margin:4px 0 6px 0;">📅 ${escapeHtml(next.date || 'Today')} at ${escapeHtml(next.time || '10:00 AM')}</h3>
                    <div style="font-size:13px;opacity:0.86;">Reason: ${escapeHtml(next.symptoms || 'General Checkup')}</div>
                    <div class="visit-stepper">
                        <div class="visit-step ${!isWaiting && !isConsult ? 'is-current' : 'is-done'}">1. Booked</div>
                        <div class="visit-step ${isWaiting ? 'is-current' : isConsult ? 'is-done' : ''}">2. Waiting</div>
                        <div class="visit-step ${isConsult ? 'is-current' : ''}">3. In Room</div>
                        <div class="visit-step">4. Rx Ready</div>
                    </div>
                    <div style="display:flex;gap:10px;flex-wrap:wrap;">
                        <button class="btn btn-light btn-sm" style="color:var(--primary);font-weight:700;" onclick="openRescheduleModal('${next.id}')">📅 Reschedule</button>
                        <button class="btn btn-outline btn-sm" style="color:#fffdf8;border-color:rgba(255,255,255,0.35);" onclick="cancelAppointment('${next.id}')">Cancel Visit</button>
                    </div>
                </div>
            `;
        } else {
            const latestRx = sortRecordsNewestFirst(cachedRecords)[0];
            if (latestRx && latestRx.date === getLocalDateString()) {
                upcomingContainer.innerHTML = `
                    <div style="background:linear-gradient(135deg,#0f2f26,#164235);color:#fffdf8;border:1.5px solid #c9993f;padding:20px;border-radius:var(--radius-lg);">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;flex-wrap:wrap;">
                            <span class="badge" style="background:rgba(201,153,63,0.25);color:#e4c27d;font-weight:800;">✅ VISIT COMPLETED</span>
                            <span style="font-size:13px;opacity:0.9;">Dr. ${escapeHtml(latestRx.doctorName || 'Doctor')}</span>
                        </div>
                        <h3 style="font-size:20px;font-weight:800;margin:4px 0 6px 0;">💊 Prescription Ready: ${escapeHtml(latestRx.diagnosis || 'Consultation')}</h3>
                        <div class="visit-stepper">
                            <div class="visit-step is-done">1. Booked</div>
                            <div class="visit-step is-done">2. Waiting</div>
                            <div class="visit-step is-done">3. Consulted</div>
                            <div class="visit-step is-current">4. Rx Ready ✓</div>
                        </div>
                        <div style="display:flex;gap:10px;flex-wrap:wrap;">
                            <button class="btn btn-light btn-sm" style="color:#0f2f26;font-weight:800;" onclick="printPatientPrescription('${escapeHtml(latestRx.id)}')">🖨️ Print Rx Pad</button>
                            <button class="btn btn-outline btn-sm" style="color:#fff;border-color:rgba(255,255,255,0.4);" onclick="switchTab('myRecords')">📋 Open Records</button>
                        </div>
                    </div>
                `;
            } else {
                upcomingContainer.innerHTML = `
                    <div class="empty-state" style="padding:30px;">
                        <span class="empty-state-icon">📅</span>
                        <span class="empty-state-title">No upcoming appointments</span>
                        <span class="empty-state-text">Book a specialist slot anytime in seconds</span>
                    </div>
                `;
            }
        }
    }

    // Table
    if (body) {
        if (appts.length === 0) {
            body.innerHTML = `<tr><td colspan="6" class="empty-state" style="padding:40px;"><span class="empty-state-text">No appointments found. Book your first consultation above!</span></td></tr>`;
            return;
        }

        body.innerHTML = appts.map(a => `
            <tr data-status="${escapeHtml((a.status || 'pending').toLowerCase())}">
                <td><strong>Dr. ${escapeHtml(a.doctorName || 'General')}</strong></td>
                <td>${escapeHtml(a.date || '—')}</td>
                <td>${escapeHtml(a.time || '—')}</td>
                <td><span class="badge ${a.type === 'walk-in' ? 'badge-amber' : 'badge-blue'}">${escapeHtml(a.type || 'Online')}</span></td>
                <td><span class="badge ${getStatusBadgeClass(a.status)}">${escapeHtml(a.status || 'Pending')}</span></td>
                <td>
                    ${a.status !== 'cancelled' && a.status !== 'completed' ? `
                        <div style="display:flex;gap:6px;flex-wrap:wrap;">
                            <button class="btn btn-outline btn-xs" onclick="openRescheduleModal('${a.id}')">📅 Reschedule</button>
                            <button class="btn btn-danger btn-xs" onclick="cancelAppointment('${a.id}')">Cancel</button>
                        </div>
                    ` : '—'}
                </td>
            </tr>
        `).join('');
    }
}

function renderPatientDoctors(doctors) {
    const list = document.getElementById('doctorsList');
    if (!list) return;
    const availableDoctors = doctors.filter(doctor => doctor.status !== 'inactive' && doctor.roleVerified === true);

    const specFilter = document.getElementById('patDocSpecFilter');
    const chipRow = document.getElementById('specialtyChipRow');
    const specs = Array.from(new Set(availableDoctors.map(d => d.specialty || d.specialization || 'General Physician').filter(Boolean))).sort();
    if (specFilter) {
        const currentVal = specFilter.value;
        specFilter.innerHTML = `<option value="">All Specialties</option>` + specs.map(s => `<option value="${escapeHtml(s.toLowerCase())}">${escapeHtml(s)}</option>`).join('');
        if (currentVal) specFilter.value = currentVal;
    }
    if (chipRow) {
        const activeSpec = (specFilter?.value || '').toLowerCase();
        chipRow.innerHTML = `<button type="button" class="specialty-chip ${!activeSpec ? 'is-active' : ''}" onclick="selectSpecialtyChip('')">All Doctors</button>` +
            specs.map(s => `<button type="button" class="specialty-chip ${activeSpec === s.toLowerCase() ? 'is-active' : ''}" onclick="selectSpecialtyChip('${escapeHtml(s.toLowerCase())}')">${escapeHtml(s)}</button>`).join('');
    }

    if (!availableDoctors.length) {
        list.innerHTML = `<div class="empty-state" style="grid-column: 1/-1;padding:40px;"><span class="empty-state-text">No doctors currently listed. Please check back shortly.</span></div>`;
        return;
    }

    list.innerHTML = availableDoctors.map(d => {
        const spec = d.specialty || d.specialization || 'General Physician';
        const availState = d.availabilityStatus || 'available';
        const availLabel = availState === 'busy' ? '🔴 Busy' : availState === 'break' ? '🟡 On Break' : '🟢 Available';
        const availBadge = availState === 'busy' ? 'badge-red' : availState === 'break' ? 'badge-amber' : 'badge-green';
        return `
        <div class="card doc-card" data-specialty="${escapeHtml(spec.toLowerCase())}" data-name="${escapeHtml((d.name || '').toLowerCase())}" style="padding:22px;border-radius:var(--radius-lg);box-shadow:var(--shadow-sm);display:flex;flex-direction:column;justify-content:space-between;">
            <div>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;">
                    <div style="display:flex;align-items:center;gap:14px;">
                        <div style="width:50px;height:50px;background:linear-gradient(135deg,#164235,#0f2f26);color:#e4c27d;border:1px solid rgba(201,153,63,0.4);border-radius:14px;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:700;flex-shrink:0;">
                            🩺
                        </div>
                        <div>
                            <h3 style="font-size:17px;font-weight:700;margin:0;">Dr. ${escapeHtml(d.name || 'Specialist')}</h3>
                            <div style="font-size:13px;color:var(--primary);font-weight:600;margin-top:2px;">${escapeHtml(spec)}</div>
                        </div>
                    </div>
                    <span class="badge ${availBadge}">${availLabel}</span>
                </div>
                <div style="font-size:13px;color:var(--text-secondary);display:flex;flex-direction:column;gap:6px;background:var(--bg-input);padding:12px;border-radius:var(--radius-md);margin-bottom:14px;">
                    <div>📍 <strong>Room:</strong> ${escapeHtml(d.room || 'Not listed')}</div>
                    <div>⏰ <strong>Hours:</strong> ${escapeHtml(d.availability || d.availableHours || 'Schedule not listed')}</div>
                    <div>💰 <strong>Fee:</strong> ${d.fee || d.consultationFee ? `₹${escapeHtml(d.fee || d.consultationFee)}` : 'Confirm with clinic'}</div>
                </div>
                ${d.bio ? `<div style="font-size:12px;color:var(--text-muted);margin-bottom:14px;">${escapeHtml(d.bio)}</div>` : ''}
            </div>
            <button class="btn btn-primary" style="width:100%;" data-book-doctor="${escapeHtml(d.id)}">
                📅 Book Consultation
            </button>
        </div>
    `;
    }).join('');

    list.querySelectorAll('[data-book-doctor]').forEach(button => {
        button.addEventListener('click', () => {
            const doctor = cachedDoctors.find(item => item.id === button.dataset.bookDoctor);
            if (!doctor) return;
            window.openBookModal(
                doctor.id,
                doctor.name || '',
                doctor.specialty || doctor.specialization || '',
                doctor.fee || doctor.consultationFee || ''
            );
        });
    });
    if (typeof window.filterPatientDoctors === 'function') window.filterPatientDoctors();
}

function renderPatientRecords(records) {
    const list = document.getElementById('myRecordsList');
    const statMyRecords = document.getElementById('statMyRecords');
    if (statMyRecords) statMyRecords.textContent = (records || []).length;

    const sortedRecords = sortRecordsNewestFirst(records);
    const heroPrintBtn = document.getElementById('heroPrintLatestRxBtn');
    if (heroPrintBtn) heroPrintBtn.hidden = sortedRecords.length === 0;

    const snapVitals = document.getElementById('snapVitals');
    if (snapVitals) {
        const latestWithVitals = sortedRecords.find(r => r.vitals && Object.values(r.vitals).some(Boolean));
        if (latestWithVitals) {
            const v = latestWithVitals.vitals;
            snapVitals.textContent = [v.bp && `BP ${v.bp}`, v.pulse && `${v.pulse}bpm`, v.temp && `${v.temp}°F`].filter(Boolean).join(' · ') || 'Recorded';
        } else {
            snapVitals.textContent = 'No vitals yet';
        }
    }

    const activeMedsCard = document.getElementById('activeMedsCard');
    if (activeMedsCard) {
        const latestRx = sortedRecords[0];
        if (!latestRx) {
            activeMedsCard.innerHTML = `<div class="empty-state" style="padding:20px;"><span class="empty-state-text">Your current prescribed medicines and print-ready Rx pad will appear here right after consultation.</span></div>`;
        } else {
            const meds = Array.isArray(latestRx.medicines) ? latestRx.medicines : [];
            const medsHtml = meds.length
                ? meds.map(m => {
                    const doseStr = [m.frequency || m.dosage, m.timing, m.duration || (m.days ? `${m.days} days` : '')].filter(Boolean).join(' · ');
                    const genLabel = m.generic || m.genericName || '';
                    return `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px dashed var(--border);gap:8px;">
                        <div><strong>${escapeHtml(m.name || 'Medicine')}</strong>${genLabel ? ` <small style="color:var(--text-muted);">(${escapeHtml(genLabel)})</small>` : ''}</div>
                        <span class="badge badge-blue">${escapeHtml(doseStr || 'As directed')}</span>
                    </div>`;
                }).join('')
                : `<div style="font-size:13px;color:var(--text-muted);padding:6px 0;">General instructions &amp; tests recorded — open Rx pad for full details.</div>`;

            activeMedsCard.innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px;">
                    <div>
                        <div style="font-size:14px;font-weight:800;color:var(--text-primary);">${escapeHtml(latestRx.diagnosis || 'Consultation')}</div>
                        <div style="font-size:12px;color:var(--text-muted);">Dr. ${escapeHtml(latestRx.doctorName || 'Doctor')} · ${escapeHtml(latestRx.date || 'Today')}</div>
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        ${latestRx.followUpDate ? `<span class="badge badge-amber">📅 Follow-up: ${escapeHtml(latestRx.followUpDate)}</span>` : ''}
                        <button type="button" class="btn btn-primary btn-xs" onclick="printPatientPrescription('${escapeHtml(latestRx.id)}')">🖨️ Print Rx</button>
                        <button type="button" class="btn btn-outline btn-xs" onclick="downloadPrescriptionPdf('${escapeHtml(latestRx.id)}')">📄 PDF</button>
                    </div>
                </div>
                ${medsHtml}
            `;
        }
    }

    if (!list) return;

    if (!sortedRecords.length) {
        list.innerHTML = `
            <div class="empty-state" style="padding:60px;">
                <span class="empty-state-icon">📋</span>
                <span class="empty-state-title">No records yet</span>
                <span class="empty-state-text">Your medical records and prescriptions will appear here after consultations</span>
            </div>
        `;
        return;
    }

    list.innerHTML = sortedRecords.map(r => renderPrescriptionPadMarkup(r, false)).join('');
    if (typeof window.filterPatientRecords === 'function') window.filterPatientRecords();
}

window.summarizePatientRecordsLocally = async function () {
    const output = document.getElementById('localRecordSummary');
    if (!output) return;
    const records = [...cachedRecords].sort((left, right) => String(right.date || '').localeCompare(String(left.date || '')));
    output.replaceChildren();
    if (!records.length) {
        output.textContent = 'No medical records are available to summarize.';
        output.hidden = false;
        return;
    }
    const allMeds = new Set();
    const allTests = new Set();
    const nextFollowUps = [];
    records.forEach(r => {
        (Array.isArray(r.medicines) ? r.medicines : []).forEach(m => {
            if (m?.name) allMeds.add(m.name);
        });
        if (r.tests) {
            String(r.tests).split(/[,;]+/).map(s => s.trim()).filter(Boolean).forEach(t => allTests.add(t));
        }
        if (r.followUpDate && r.followUpDate >= getLocalDateString()) {
            nextFollowUps.push(`${formatDateDDMMYYYY(r.followUpDate)} (Dr. ${r.doctorName || 'Doctor'})`);
        }
    });

    const heading = document.createElement('strong');
    heading.textContent = `Smart Health Timeline · ${records.length} record${records.length === 1 ? '' : 's'}`;
    output.appendChild(heading);
    const overview = document.createElement('p');
    overview.textContent = `Latest visit: ${records[0].date || 'not recorded'} (${records[0].diagnosis || 'Consultation'}). Unique medicines recorded: ${allMeds.size}.`;
    output.appendChild(overview);
    const list = document.createElement('ul');
    records.slice(0, 5).forEach(record => {
        const item = document.createElement('li');
        const medCount = Array.isArray(record.medicines) ? record.medicines.length : 0;
        item.textContent = `${record.date || 'Past'}: ${record.diagnosis || 'Consultation'} · Dr. ${record.doctorName || 'Doctor'} (${medCount} med${medCount === 1 ? '' : 's'})`;
        list.appendChild(item);
    });
    if (allTests.size) {
        const tLi = document.createElement('li');
        tLi.textContent = `Tests advised across visits: ${[...allTests].slice(0, 6).join(', ')}`;
        list.appendChild(tLi);
    }
    if (nextFollowUps.length) {
        const fLi = document.createElement('li');
        fLi.textContent = `Upcoming follow-up(s): ${nextFollowUps.join(', ')}`;
        list.appendChild(fLi);
    }
    output.appendChild(list);
    const note = document.createElement('p');
    note.textContent = 'On-device longitudinal summary from your clinic records (not a medical diagnosis).';
    output.appendChild(note);
    output.hidden = false;

    const aiSummary = await callClinicalAi('record_summary', {
        records: records.slice(0, 10).map(r => ({
            date: r.date || '',
            diagnosis: r.diagnosis || 'Consultation',
            medicinesCount: Array.isArray(r.medicines) ? r.medicines.length : 0,
            tests: r.tests || ''
        }))
    });
    if (aiSummary && aiSummary.overview) {
        output.replaceChildren();
        const aiHeading = document.createElement('strong');
        aiHeading.textContent = `Timeline overview (${aiSummary.source === 'gemini' ? 'AI ✨ Gemini' : 'Local'}) · ${records.length} record${records.length === 1 ? '' : 's'}`;
        output.appendChild(aiHeading);
        const aiOv = document.createElement('p');
        aiOv.textContent = aiSummary.overview;
        output.appendChild(aiOv);
        if (Array.isArray(aiSummary.highlights) && aiSummary.highlights.length) {
            const aiList = document.createElement('ul');
            aiSummary.highlights.forEach(text => {
                const li = document.createElement('li');
                li.textContent = text;
                aiList.appendChild(li);
            });
            output.appendChild(aiList);
        }
        const aiNote = document.createElement('p');
        aiNote.textContent = aiSummary.disclaimer || 'Timeline overview only — consult your doctor for clinical advice.';
        output.appendChild(aiNote);
    }
};

window.printPatientPrescription = function (recordId) {
    const sheet = document.getElementById(`prescription-${recordId}`);
    if (!sheet) return;
    let mount = document.getElementById('rxPrintMount');
    if (!mount) {
        mount = document.createElement('div');
        mount.id = 'rxPrintMount';
        document.body.appendChild(mount);
    }
    const clone = sheet.cloneNode(true);
    clone.classList.add('print-target');
    clone.querySelectorAll('.prescription-actions, .rx-pad-actions-bar').forEach(el => el.remove());
    mount.replaceChildren(clone);
    document.body.classList.add('prescription-printing');

    const cleanup = () => {
        document.body.classList.remove('prescription-printing');
        mount.replaceChildren();
    };
    window.addEventListener('afterprint', cleanup, { once: true });
    window.print();
};

if (!window.__ayukerBeforePrintBound) {
    window.__ayukerBeforePrintBound = true;
    window.addEventListener('beforeprint', () => {
        if (document.body.classList.contains('prescription-printing')) return;
        const firstPad = document.querySelector('.tab-content.active .rx-pad') || document.querySelector('.rx-pad');
        if (!firstPad) return;
        let mount = document.getElementById('rxPrintMount');
        if (!mount) {
            mount = document.createElement('div');
            mount.id = 'rxPrintMount';
            document.body.appendChild(mount);
        }
        const clone = firstPad.cloneNode(true);
        clone.classList.add('print-target');
        clone.querySelectorAll('.prescription-actions, .rx-pad-actions-bar').forEach(el => el.remove());
        mount.replaceChildren(clone);
        document.body.classList.add('prescription-printing');
        window.addEventListener('afterprint', () => {
            document.body.classList.remove('prescription-printing');
            mount.replaceChildren();
        }, { once: true });
    });
}

window.loadAvailableSlotsForBooking = async function () {
    const grid = document.getElementById('bookSlotsGrid');
    const docId = document.getElementById('bookDoctorId')?.value;
    const date = document.getElementById('bookDate')?.value;
    const timeInput = document.getElementById('bookTime');
    if (!grid || !docId || !date) return;

    grid.innerHTML = '<span style="font-size:12px;color:var(--text-muted);">Loading available slots...</span>';
    const openStr = clinicSettingsCache?.openTime || '09:00';
    const closeStr = clinicSettingsCache?.closeTime || '21:00';
    const stepMins = Math.max(15, Math.min(90, Number(clinicSettingsCache?.slotDuration) || 30));

    const toMins = (hhmm) => {
        const [h, m] = String(hhmm).split(':').map(Number);
        return (Number.isFinite(h) ? h : 9) * 60 + (Number.isFinite(m) ? m : 0);
    };
    const startM = toMins(openStr);
    const endM = Math.max(startM + stepMins, toMins(closeStr));
    const slots = [];
    for (let m = startM; m < endM; m += stepMins) {
        const hh = String(Math.floor(m / 60)).padStart(2, '0');
        const mm = String(m % 60).padStart(2, '0');
        slots.push(`${hh}:${mm}`);
    }

    let bookedTimes = new Set();
    try {
        const snap = await window.db.collection('appointment_slots')
            .where('doctorId', '==', docId)
            .where('date', '==', date)
            .get();
        snap.forEach(d => {
            if (d.data()?.time) bookedTimes.add(d.data().time);
        });
    } catch (_) { /* fallback gracefully if index building */ }

    const now = new Date();
    const todayStr = getLocalDateString(now);
    const nowMins = now.getHours() * 60 + now.getMinutes();

    grid.innerHTML = slots.map(t => {
        const isPast = date === todayStr && toMins(t) <= nowMins;
        const isTaken = bookedTimes.has(t) || isPast;
        const isSelected = timeInput && timeInput.value === t && !isTaken;
        return `<button type="button" class="slot-chip ${isTaken ? 'is-taken' : ''} ${isSelected ? 'is-selected' : ''}" ${isTaken ? 'disabled' : ''} data-slot-time="${t}">${t}</button>`;
    }).join('');

    const firstFree = slots.find(t => !bookedTimes.has(t) && !(date === todayStr && toMins(t) <= nowMins));
    if (timeInput && (!timeInput.value || bookedTimes.has(timeInput.value) || (date === todayStr && toMins(timeInput.value) <= nowMins)) && firstFree) {
        timeInput.value = firstFree;
        grid.querySelector(`[data-slot-time="${firstFree}"]`)?.classList.add('is-selected');
    }

    grid.querySelectorAll('.slot-chip:not(:disabled)').forEach(btn => {
        btn.addEventListener('click', () => {
            grid.querySelectorAll('.slot-chip').forEach(el => el.classList.remove('is-selected'));
            btn.classList.add('is-selected');
            if (timeInput) timeInput.value = btn.dataset.slotTime;
        });
    });
};

window.openBookModal = function (docId, docName, docDept, docFee) {
    if (document.getElementById('bookDoctorId')) document.getElementById('bookDoctorId').value = docId;
    if (document.getElementById('bookDoctorNameHidden')) document.getElementById('bookDoctorNameHidden').value = docName;
    if (document.getElementById('bookDoctorName')) document.getElementById('bookDoctorName').textContent = `Dr. ${docName}`;
    if (document.getElementById('bookDoctorDept')) document.getElementById('bookDoctorDept').textContent = docDept || 'General Physician';
    if (document.getElementById('bookDoctorFee')) document.getElementById('bookDoctorFee').textContent = `Consultation Fee: ₹${docFee || '500'}`;

    // Set minimum date to today
    const dateInput = document.getElementById('bookDate');
    if (dateInput) {
        const todayStr = getLocalDateString();
        dateInput.min = todayStr;
        dateInput.value = todayStr;
    }
    const timeInput = document.getElementById('bookTime');
    if (timeInput) timeInput.value = '';
    const activeBookingProfile = currentAccountRole === 'admin' && currentRole === 'patient'
        ? (currentPatientContextData || currentUserData)
        : currentUserData;
    const phoneInput = document.getElementById('bookPhone');
    if (phoneInput) phoneInput.value = activeBookingProfile?.phone || '';
    ['bookTriageOutput', 'visitPrepOutput'].forEach(id => {
        const el = document.getElementById(id);
        if (el) { el.replaceChildren(); el.hidden = true; }
    });

    openModal('bookModal');
    loadAvailableSlotsForBooking();
};

window.confirmBooking = async function () {
    const docId = document.getElementById('bookDoctorId')?.value;
    const docName = document.getElementById('bookDoctorNameHidden')?.value || 'General Physician';
    const date = document.getElementById('bookDate')?.value;
    const time = document.getElementById('bookTime')?.value;
    const bookPhone = document.getElementById('bookPhone')?.value?.trim() || '';
    const symptoms = document.getElementById('bookSymptoms')?.value.trim();

    const user = auth.currentUser;
    const actorUid = user?.uid;
    const userUid = currentAccountRole === 'admin' && currentRole === 'patient'
        ? (currentPatientContextUid || actorUid)
        : actorUid;
    const bookingProfile = currentAccountRole === 'admin' && currentRole === 'patient'
        ? (currentPatientContextData || currentUserData)
        : currentUserData;
    const doctor = cachedDoctors.find(item => item.id === docId);

    const isAdminPatientView = currentAccountRole === 'admin' && currentRole === 'patient';
    if (!actorUid || !userUid || (currentRole !== 'patient' && !isAdminPatientView) ||
        (!isAdminPatientView && currentUserData?.uid !== actorUid) || bookingProfile?.id && bookingProfile.id !== userUid) {
        showToast('Sign-in Required', 'Please sign in with your patient account before booking.', 'error');
        return;
    }
    if (!doctor || doctor.status === 'inactive' || doctor.roleVerified !== true) {
        showToast('Doctor Unavailable', 'This doctor is no longer accepting appointments. Please choose another doctor.', 'warning');
        return;
    }
    if (!date || !time) {
        showToast('Validation Error', 'Please select an appointment date and time.', 'warning');
        return;
    }
    const resolvedPhone = bookPhone || bookingProfile?.phone || '';
    if (!resolvedPhone) {
        showToast('Mobile Number Required', 'Enter your WhatsApp / mobile number so the clinic can send your Rx PDF.', 'warning');
        return;
    }

    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (date < today || new Date(`${date}T${time}`) <= now) {
        showToast('Invalid Appointment Time', 'Choose a future date and time.', 'warning');
        return;
    }

    try {
        const appointmentRef = window.db.collection('appointments').doc();
        const slotId = `${docId}_${date}_${time}`;
        const slotRef = window.db.collection('appointment_slots').doc(slotId);
        const patientName = bookingProfile?.name || user.displayName || 'Patient';
        const triage = runLocalTriage(symptoms, bookingProfile?.age || '', 'online');
        await window.db.runTransaction(async transaction => {
            const slot = await transaction.get(slotRef);
            if (slot.exists) throw new Error('appointment-slot-taken');

            transaction.set(slotRef, {
                doctorId: docId,
                date,
                time,
                appointmentId: appointmentRef.id,
                createdAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            transaction.set(appointmentRef, {
                patientUid: userUid,
                patientName,
                email: bookingProfile?.email || user.email || '',
                phone: resolvedPhone,
                age: bookingProfile?.age || '',
                allergies: bookingProfile?.allergies || '',
                triageUrgency: triage.urgency,
                triageSummary: triage.summary,
                createdByUid: actorUid,
                createdByRole: isAdminPatientView ? 'admin' : 'patient',
                adminAssisted: isAdminPatientView,
                doctorId: docId,
                doctorName: doctor.name || docName,
                department: doctor.specialty || doctor.specialization || '',
                date,
                time,
                slotId,
                symptoms: symptoms || 'General Consultation',
                type: 'online',
                status: 'pending',
                createdAt: firebase.firestore.FieldValue.serverTimestamp()
            });
        });

        if (bookPhone && userUid && !bookingProfile?.phone) {
            window.db.collection('users').doc(userUid).update({
                phone: bookPhone,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            }).catch(() => {});
        }

        await window.createNotification({
            patientUid: userUid,
            targetRole: 'admin',
            doctorId: docId || '',
            title: '📅 New Appointment Booked',
            message: `${patientName} booked an appointment with Dr. ${doctor.name || docName} on ${date} at ${time}.`,
            type: 'booking'
        });

        logActivity(actorUid, `BOOK_APPOINTMENT: ${patientName} with Dr. ${doctor.name || docName} on ${date}`, currentAccountRole || 'patient');
        showToast('Appointment Booked', `Your request with Dr. ${doctor.name || docName} is booked for ${date} at ${time}.`, 'success');
        closeModal('bookModal');

        const form = document.getElementById('bookForm');
        if (form) form.reset();
        switchTab('myAppointments');
    } catch (err) {
        console.error("Booking error:", err);
        let message = 'Could not complete booking. Please try again.';
        if (err.message === 'appointment-slot-taken') {
            message = 'That time was just booked. Please choose another slot.';
        } else if (err.code === 'permission-denied') {
            message = 'Firestore denied the booking. Check this tab is signed into the expected account, the selected patient and approved doctor profiles are valid, and the latest firestore.rules are published.';
        } else if (err.code === 'unavailable') {
            message = 'Firebase is temporarily unavailable. Check your connection and retry.';
        }
        showToast('Booking Failed', message, 'error');
    }
};

function attachPatientForms() {
    const bookForm = document.getElementById('bookForm');
    if (bookForm && !bookForm.dataset.bound) {
        bookForm.dataset.bound = 'true';
        bookForm.addEventListener('submit', event => {
            event.preventDefault();
            window.confirmBooking();
        });
    }

    // 1. Profile Form
    const profForm = document.getElementById('profileForm');
    if (profForm && !profForm.dataset.bound) {
        profForm.dataset.bound = "true";
        profForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const actorUid = sessionStorage.getItem('userUid');
            const userUid = currentAccountRole === 'admin' && currentRole === 'patient'
                ? (currentPatientContextUid || actorUid)
                : actorUid;
            if (!userUid) return;

            const name = document.getElementById('profName')?.value?.trim() || '';
            const phone = document.getElementById('profPhone')?.value?.trim() || '';
            const age = document.getElementById('profAge')?.value?.trim() || '';
            const blood = document.getElementById('profBlood')?.value || '';
            const address = document.getElementById('profAddress')?.value?.trim() || '';
            const allergies = document.getElementById('profAllergies')?.value?.trim() || '';
            const notes = document.getElementById('profNote')?.value?.trim() || '';

            try {
                await window.db.collection('users').doc(userUid).set({
                    name: name,
                    phone: phone,
                    age: age,
                    bloodGroup: blood,
                    address: address,
                    allergies: allergies,
                    notes: notes,
                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                }, { merge: true });

                if (currentAccountRole !== 'admin' && name) sessionStorage.setItem('userName', name);
                const welcome = document.getElementById('welcomeName');
                if (welcome && name) welcome.textContent = name;

                logActivity(actorUid, `UPDATE_PATIENT_PROFILE: ${userUid}`, currentAccountRole || 'patient');
                showToast("Profile Updated", "Your profile details have been saved", "success");
            } catch (err) {
                console.error('Profile update error:', err);
                showToast("Profile Update Failed", err?.message || err?.code || "Could not update profile", "error");
            }
        });
    }

}

window.filterMyAppointments = function () {
    const q = (document.getElementById('patApptSearch')?.value || '').toLowerCase();
    const st = normalizeStatusForFilter(document.getElementById('patApptStatus')?.value || '');
    const rows = document.querySelectorAll('#myAppointmentsBody tr');
    rows.forEach(r => {
        const text = r.textContent.toLowerCase();
        const rowStatus = normalizeStatusForFilter(r.dataset.status || '');
        const matchesQuery = !q || text.includes(q);
        const matchesStatus = !st || (rowStatus ? rowStatus === st : text.includes(st));
        r.style.display = (matchesQuery && matchesStatus) ? '' : 'none';
    });
};

// =============================================
// 6. SHARED COMMON ACTIONS
// =============================================

window.updateAppointmentStatus = async function (id, newStatus) {
    try {
        const appt = cachedAppointments.find(a => a.id === id);
        const appointmentRef = window.db.collection('appointments').doc(id);
        await window.db.runTransaction(async transaction => {
            const appointment = await transaction.get(appointmentRef);
            if (!appointment.exists) throw new Error('Appointment not found');
            const data = appointment.data();
            const slotRef = newStatus === 'cancelled' && data.slotId
                ? window.db.collection('appointment_slots').doc(data.slotId)
                : null;
            if (slotRef) await transaction.get(slotRef);

            transaction.update(appointmentRef, {
                status: newStatus,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            });
            if (slotRef) transaction.delete(slotRef);
        });

        if (appt) {
            await window.createNotification({
                userId: appt.patientUid || 'all',
                patientUid: appt.patientUid || '',
                doctorId: currentRole === 'doctor' ? currentUserData.uid : '',
                targetRole: 'patient',
                title: `Appointment ${newStatus.toUpperCase()}`,
                message: `Your appointment with Dr. ${appt.doctorName || 'Doctor'} has been marked as ${newStatus}.`,
                type: 'status'
            });
        }

        logActivity(sessionStorage.getItem('userUid'), `UPDATE_STATUS: ${id} -> ${newStatus}`, currentAccountRole || currentRole || 'user');
        showToast("Status Updated", `Appointment marked as ${newStatus}`, "success");
    } catch (err) {
        showToast("Error", "Could not update status", "error");
    }
};

window.cancelAppointment = async function (id) {
    if (!confirm("Are you sure you want to cancel this appointment?")) return;
    await updateAppointmentStatus(id, 'cancelled');
};

function populateDoctorSelects(doctors) {
    const selects = [document.getElementById('wDoctor'), document.getElementById('wiDoctor'), document.getElementById('bDoctor')];
    selects.forEach(select => {
        if (!select) return;
        select.innerHTML = `<option value="">Select Doctor</option>` + doctors.filter(d => d.status !== 'inactive' && d.roleVerified === true).map(d => `
            <option value="${escapeHtml(d.id)}">Dr. ${escapeHtml(d.name)} (${escapeHtml(d.specialty || d.specialization || 'General')})</option>
        `).join('');
    });
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function getStatusBadgeClass(status) {
    switch (status) {
        case 'completed': return 'badge-green';
        case 'in-consultation':
        case 'in-progress': return 'badge-blue';
        case 'waiting':
        case 'pending': return 'badge-amber';
        case 'cancelled': return 'badge-red';
        default: return 'badge-secondary';
    }
}

function getRoleBadgeClass(role) {
    switch (role) {
        case 'admin': return 'badge-red';
        case 'doctor': return 'badge-blue';
        case 'receptionist': return 'badge-amber';
        case 'patient': return 'badge-green';
        default: return 'badge-secondary';
    }
}

// =============================================
// 7. VITALS, ALLERGIES, CLINICAL AI, BILLING & PDF
// =============================================

function renderVitalsPills(vitals) {
    if (!vitals || typeof vitals !== 'object') return '';
    const pills = [
        vitals.bp ? `BP: ${vitals.bp}` : '',
        vitals.pulse ? `Pulse: ${vitals.pulse} bpm` : '',
        vitals.temp ? `Temp: ${vitals.temp}°F` : '',
        vitals.spo2 ? `SpO2: ${vitals.spo2}%` : '',
        vitals.weight ? `Wt: ${vitals.weight} kg` : ''
    ].filter(Boolean);
    if (!pills.length) return '';
    return `<div class="vitals-pill-row">${pills.map(p => `<span class="vital-pill">${escapeHtml(p)}</span>`).join('')}</div>`;
}

window.updatePrescAllergyBanner = function (value) {
    const banner = document.getElementById('prescAllergyBanner');
    const textEl = document.getElementById('prescAllergyText');
    if (!banner || !textEl) return;
    const cleaned = String(value || '').trim();
    const isClear = !cleaned || ['none', 'nil', 'no known allergies', 'nka', 'na'].includes(cleaned.toLowerCase());
    if (isClear) {
        banner.classList.add('is-clear');
        textEl.textContent = cleaned ? `${cleaned} (confirm with patient before prescribing)` : 'None recorded — confirm with patient before prescribing.';
    } else {
        banner.classList.remove('is-clear');
        textEl.textContent = `${cleaned} — check drug-allergy compatibility before saving!`;
    }
};

window.openVitalsModal = async function (apptId) {
    const appt = cachedAppointments.find(a => a.id === apptId);
    if (!appt) {
        showToast('Appointment Not Found', 'Refresh and try again.', 'warning');
        return;
    }
    if (document.getElementById('vitApptId')) document.getElementById('vitApptId').value = appt.id;
    if (document.getElementById('vitPatientName')) document.getElementById('vitPatientName').textContent = appt.patientName || 'Patient';
    const v = appt.vitals || {};
    if (document.getElementById('vitBp')) document.getElementById('vitBp').value = v.bp || '';
    if (document.getElementById('vitPulse')) document.getElementById('vitPulse').value = v.pulse || '';
    if (document.getElementById('vitTemp')) document.getElementById('vitTemp').value = v.temp || '';
    if (document.getElementById('vitSpo2')) document.getElementById('vitSpo2').value = v.spo2 || '';
    if (document.getElementById('vitWeight')) document.getElementById('vitWeight').value = v.weight || '';

    let allergies = appt.allergies || '';
    if (!allergies && appt.patientUid) {
        try {
            const pDoc = await window.db.collection('users').doc(appt.patientUid).get();
            if (pDoc.exists) allergies = pDoc.data()?.allergies || '';
        } catch (_) { /* ignore */ }
    }
    if (document.getElementById('vitAllergies')) document.getElementById('vitAllergies').value = allergies;
    openModal('vitalsModal');
};

window.saveVitals = async function () {
    const apptId = document.getElementById('vitApptId')?.value;
    if (!apptId) return;
    const vitals = {
        bp: document.getElementById('vitBp')?.value.trim() || '',
        pulse: document.getElementById('vitPulse')?.value.trim() || '',
        temp: document.getElementById('vitTemp')?.value.trim() || '',
        spo2: document.getElementById('vitSpo2')?.value.trim() || '',
        weight: document.getElementById('vitWeight')?.value.trim() || '',
        recordedAt: new Date().toISOString()
    };
    const allergies = document.getElementById('vitAllergies')?.value.trim() || '';
    try {
        await window.db.collection('appointments').doc(apptId).update({
            vitals,
            allergies,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        logActivity(sessionStorage.getItem('userUid'), `RECORD_VITALS: ${apptId}`, currentAccountRole || currentRole || 'staff');
        showToast('Vitals Saved', 'Patient vitals and allergy details updated.', 'success');
        closeModal('vitalsModal');
    } catch (err) {
        console.error('Save vitals error:', err);
        showToast('Error', 'Could not save vitals.', 'error');
    }
};

async function callClinicalAi(action, payload) {
    try {
        const user = auth.currentUser;
        if (!user) return null;
        const token = await user.getIdToken();
        const res = await fetch('/api/clinical-ai', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ action, ...payload })
        });
        if (!res.ok) return null;
        return await res.json();
    } catch (_) {
        return null;
    }
}

function evaluateVitalsFlags(vitals) {
    const flags = [];
    if (!vitals || typeof vitals !== 'object') return flags;
    const spo2 = parseFloat(vitals.spo2);
    const temp = parseFloat(vitals.temp);
    const pulse = parseFloat(vitals.pulse);
    const bpMatch = String(vitals.bp || '').match(/(\d{2,3})\s*\/\s*(\d{2,3})/);
    if (!Number.isNaN(spo2) && spo2 < 94) flags.push({ urgent: true, text: `Low SpO2 (${spo2}%)` });
    if (!Number.isNaN(temp) && temp >= 102) flags.push({ urgent: true, text: `High Fever (${temp}°F)` });
    else if (!Number.isNaN(temp) && temp >= 99.6) flags.push({ urgent: false, text: `Febrile (${temp}°F)` });
    if (!Number.isNaN(pulse) && (pulse > 115 || pulse < 48)) flags.push({ urgent: true, text: `Abnormal Pulse (${pulse} bpm)` });
    if (bpMatch) {
        const sys = Number(bpMatch[1]);
        const dia = Number(bpMatch[2]);
        if (sys >= 160 || dia >= 100 || sys < 90) flags.push({ urgent: true, text: `Critical BP (${sys}/${dia})` });
        else if (sys >= 140 || dia >= 90) flags.push({ urgent: false, text: `Elevated BP (${sys}/${dia})` });
    }
    return flags;
}

function runLocalTriage(symptoms, age, appointmentType, vitals = null) {
    const text = String(symptoms || '').trim();
    const numericAge = parseFloat(age);
    const redFlags = [];
    const checks = [
        [/\b(chest pain|chest tightness|pressure in chest|left arm pain)\b/i, 'Possible acute cardiac symptom (chest pain/tightness)'],
        [/\b(shortness of breath|difficulty breathing|can't breathe|cannot breathe|breathless|wheezing severely)\b/i, 'Acute respiratory distress'],
        [/\b(unconscious|fainted|passed out|unresponsive|seizure|convulsion)\b/i, 'Altered consciousness or seizure'],
        [/\b(stroke|face droop|slurred speech|one side weak|paralysis)\b/i, 'Possible neurological emergency'],
        [/\b(severe bleeding|uncontrolled bleeding|vomiting blood|coughing blood)\b/i, 'Severe bleeding / hemorrhage'],
        [/\b(anaphylaxis|swollen tongue|throat swelling|severe allergic)\b/i, 'Possible severe allergic reaction'],
        [/\b(suicidal|self harm|overdose|poison)\b/i, 'Urgent crisis / toxicology risk']
    ];
    checks.forEach(([regex, label]) => {
        if (regex.test(text)) redFlags.push(label);
    });

    const vitalFlags = evaluateVitalsFlags(vitals);
    vitalFlags.filter(v => v.urgent).forEach(v => redFlags.push(`Vital Red Flag: ${v.text}`));

    let urgency = (redFlags.length > 0 || appointmentType === 'emergency') ? 'urgent' : 'routine';
    if (urgency === 'routine' && (
        /\b(high fever|persistent vomiting|severe pain|dizziness|infection|injury|dehydration|palpitation)\b/i.test(text) ||
        vitalFlags.length > 0 ||
        (!Number.isNaN(numericAge) && (numericAge < 5 || numericAge >= 70) && /\b(fever|cough|breath|vomit|weak)\b/i.test(text))
    )) {
        urgency = 'priority';
    }

    let departmentHint = 'General Physician';
    if (/\b(chest|palpitation|bp|blood pressure|heart)\b/i.test(text)) departmentHint = 'Cardiology / Urgent Care';
    else if (/\b(skin|rash|itch|acne|eczema|fungal)\b/i.test(text)) departmentHint = 'Dermatology';
    else if (/\b(child|infant|baby|pediatric)\b/i.test(text) || (!Number.isNaN(numericAge) && numericAge < 14)) departmentHint = 'Pediatrics';
    else if (/\b(bone|fracture|joint|knee|back pain|sprain)\b/i.test(text)) departmentHint = 'Orthopedics';
    else if (/\b(eye|vision|blurry|red eye)\b/i.test(text)) departmentHint = 'Ophthalmology';
    else if (/\b(tooth|dental|gum)\b/i.test(text)) departmentHint = 'Dental';
    else if (/\b(anxiety|depress|panic|insomnia|stress)\b/i.test(text)) departmentHint = 'Psychiatry / Counseling';

    const matchedDoctor = cachedDoctors.find(d =>
        d.status !== 'inactive' && d.roleVerified === true &&
        String(d.specialty || '').toLowerCase().includes(departmentHint.split(' ')[0].toLowerCase())
    );
    const deptDisplay = matchedDoctor ? `${departmentHint} (Available: Dr. ${matchedDoctor.name})` : departmentHint;

    return {
        urgency,
        redFlags,
        departmentHint: deptDisplay,
        summary: redFlags.length
            ? 'Critical symptom/vital red flags detected. Prioritize immediate clinical evaluation & vitals monitoring.'
            : urgency === 'priority'
                ? 'Priority outpatient evaluation advised (elevated symptom burden, age risk, or abnormal vitals).'
                : 'Routine outpatient triage based on reported concerns.',
        source: 'local',
        disclaimer: 'On-device clinical triage aid only — not a medical diagnosis.'
    };
}

function renderTriageBox(container, triage) {
    if (!container || !triage) return;
    container.replaceChildren();
    const header = document.createElement('div');
    header.style.display = 'flex';
    header.style.alignItems = 'center';
    header.style.gap = '8px';
    header.style.marginBottom = '6px';

    const badge = document.createElement('span');
    badge.className = `triage-badge ${triage.urgency || 'routine'}`;
    badge.textContent = `${(triage.urgency || 'routine').toUpperCase()} TRIAGE`;

    const meta = document.createElement('small');
    meta.textContent = `${triage.departmentHint || 'General'} · ${triage.source === 'gemini' ? 'AI ✨ Gemini' : 'Local rules'}`;

    header.append(badge, meta);
    container.appendChild(header);

    const summary = document.createElement('p');
    summary.textContent = triage.summary || '';
    container.appendChild(summary);

    if (Array.isArray(triage.redFlags) && triage.redFlags.length) {
        const list = document.createElement('ul');
        triage.redFlags.forEach(flag => {
            const li = document.createElement('li');
            li.textContent = `Red Flag: ${flag}`;
            list.appendChild(li);
        });
        container.appendChild(list);
    }
    container.hidden = false;
}

window.runWalkInTriage = async function (outputId) {
    const symptoms = document.getElementById('wiSymptoms')?.value.trim() || '';
    const age = document.getElementById('wiAge')?.value.trim() || '';
    const type = document.getElementById('wiType')?.value || 'walk-in';
    const output = document.getElementById(outputId);
    if (!output) return;
    if (!symptoms) {
        showToast('Enter Symptoms', 'Type patient symptoms before running triage.', 'info');
        return;
    }
    const localResult = runLocalTriage(symptoms, age, type);
    renderTriageBox(output, localResult);

    const aiResult = await callClinicalAi('triage', { symptoms, age, appointmentType: type });
    if (aiResult) renderTriageBox(output, aiResult);
};

window.draftSoapNoteWithAi = async function () {
    const status = document.getElementById('symptomOrganizerStatus');
    const notesField = document.getElementById('prescNotes');
    if (!notesField) return;
    if (status) status.textContent = 'Generating SOAP note draft...';

    const payload = {
        age: document.getElementById('prescPatientAge')?.textContent.trim() || '',
        allergies: document.getElementById('prescAllergies')?.value.trim() || '',
        symptoms: activePrescriptionSymptoms || '',
        notes: notesField.value.trim(),
        vitals: {
            bp: document.getElementById('prescVitalBp')?.value.trim() || '',
            pulse: document.getElementById('prescVitalPulse')?.value.trim() || '',
            temp: document.getElementById('prescVitalTemp')?.value.trim() || '',
            spo2: document.getElementById('prescVitalSpo2')?.value.trim() || '',
            weight: document.getElementById('prescVitalWeight')?.value.trim() || ''
        }
    };

    const ai = await callClinicalAi('soap_draft', payload);
    let draft = ai;
    if (!draft) {
        const vitalFlags = evaluateVitalsFlags(payload.vitals);
        const vitalText = Object.values(payload.vitals).some(Boolean)
            ? `Vitals — ${[payload.vitals.bp && `BP ${payload.vitals.bp}`, payload.vitals.pulse && `Pulse ${payload.vitals.pulse} bpm`, payload.vitals.temp && `Temp ${payload.vitals.temp}°F`, payload.vitals.spo2 && `SpO2 ${payload.vitals.spo2}%`, payload.vitals.weight && `Wt ${payload.vitals.weight} kg`].filter(Boolean).join(', ')}.${vitalFlags.length ? ` Notable findings: ${vitalFlags.map(f => f.text).join('; ')}.` : ' Within normal resting limits.'}`
            : 'Vitals not yet recorded; document BP/Temp/Pulse/SpO2.';

        const diagnosisTyped = document.getElementById('prescDiagnosis')?.value.trim();
        const medsTyped = [...document.querySelectorAll('#medicinesList .med-name')].map(el => el.value.trim()).filter(Boolean);
        const testsTyped = document.getElementById('prescTests')?.value.trim();
        const triageHints = runLocalTriage(payload.symptoms, payload.age, 'online', payload.vitals);

        draft = {
            subjective: payload.symptoms
                ? `Age ${payload.age || '—'} presents with: ${payload.symptoms}.${payload.allergies ? ` Known allergies: ${payload.allergies}.` : ' No known drug allergies reported.'}`
                : 'Outpatient follow-up / consultation.',
            objective: vitalText,
            assessmentDraft: diagnosisTyped
                ? `Working clinical diagnosis: ${diagnosisTyped}. (${triageHints.departmentHint})`
                : `Evaluate under ${triageHints.departmentHint}.${triageHints.redFlags.length ? ` Rule out: ${triageHints.redFlags.join('; ')}.` : ''}`,
            planDraft: [
                medsTyped.length ? `Medications planned: ${medsTyped.join(', ')}.` : 'Confirm pharmacotherapy & check allergy compatibility.',
                testsTyped ? `Investigations advised: ${testsTyped}.` : '',
                'Educate patient on medication adherence, hydration, and red-flag return precautions.'
            ].filter(Boolean).join(' '),
            source: 'local'
        };
    }

    const soapBlock = [
        `[SOAP Draft — ${draft.source === 'gemini' ? 'AI ✨ Gemini' : 'Local'} | Doctor review required]`,
        `S: ${draft.subjective}`,
        `O: ${draft.objective}`,
        `A: ${draft.assessmentDraft}`,
        `P: ${draft.planDraft}`
    ].join('\n');

    notesField.value = notesField.value.trim() ? `${notesField.value.trim()}\n\n${soapBlock}` : soapBlock;
    if (status) status.textContent = `${draft.source === 'gemini' ? 'AI ✨ Gemini' : 'Local'} SOAP draft inserted. Review and edit before saving.`;
};

function runLocalRxSafetyChecks(allergiesText, diagnosis, medicines) {
    const alerts = [];
    const completenessWarnings = [];
    const allergiesLower = String(allergiesText || '').toLowerCase().trim();
    if (!diagnosis) completenessWarnings.push('Diagnosis field is blank.');
    if (!medicines.length) completenessWarnings.push('No medicine name entered; confirm whether intentional.');

    const seen = new Set();
    const seenSalts = new Set();
    let nsaidCount = 0;
    const nsaidKeys = ['ibuprofen', 'naproxen', 'diclofenac', 'aspirin', 'aceclofenac', 'nimesulide', 'etoricoxib', 'piroxicam', 'ketorolac'];
    const betaLactams = ['amoxicillin', 'ampicillin', 'cefixime', 'cefuroxime', 'cephalexin', 'cefpodoxime', 'penicillin'];

    medicines.forEach((m, idx) => {
        const lower = m.name.toLowerCase();
        const datasetMatch = lookupTabletInfo(m.name);
        const compositionText = String(m.generic || datasetMatch?.composition || datasetMatch?.generic || '').toLowerCase();
        const combinedDrugText = `${lower} ${compositionText}`.trim();

        const missing = [
            ['strength', m.strength],
            ['dose', m.dosage],
            ['frequency', m.frequency],
            ['route', m.route],
            ['duration', m.days]
        ].filter(([, val]) => !val).map(([label]) => label);
        if (missing.length) completenessWarnings.push(`Medicine ${idx + 1} (${m.name}): missing ${missing.join(', ')}.`);
        if (seen.has(lower)) alerts.push(`Duplicate medicine entry: ${m.name}.`);
        seen.add(lower);

        const activeGeneric = (datasetMatch?.generic || m.generic || '').toLowerCase();
        if (activeGeneric) {
            activeGeneric.split('+').map(s => s.trim().split(/\s+\d/)[0].trim()).filter(s => s.length > 3).forEach(salt => {
                if (seenSalts.has(salt)) {
                    alerts.push(`Duplicate active ingredient "${salt}" across prescribed tablets (e.g. ${m.name}).`);
                } else {
                    seenSalts.add(salt);
                }
            });
        }

        if (nsaidKeys.some(k => combinedDrugText.includes(k))) nsaidCount++;
        if (allergiesLower && !['none', 'nil', 'no known allergies', 'nka', 'na'].includes(allergiesLower)) {
            const tokens = combinedDrugText.split(/[^a-z0-9]+/).filter(t => t.length > 3);
            if (allergiesLower.includes(lower) || tokens.some(t => allergiesLower.includes(t))) {
                alerts.push(`ALLERGY CONFLICT: Patient allergy "${allergiesText}" matches "${m.name}"${compositionText ? ` (${m.generic || datasetMatch?.generic})` : ''}.`);
            }
            if ((allergiesLower.includes('penicillin') || allergiesLower.includes('amoxicillin')) && betaLactams.some(b => combinedDrugText.includes(b))) {
                alerts.push(`ALLERGY CAUTION: Penicillin/beta-lactam sensitivity with "${m.name}".`);
            }
            if (allergiesLower.includes('nsaid') && nsaidKeys.some(k => combinedDrugText.includes(k))) {
                alerts.push(`ALLERGY CONFLICT: NSAID sensitivity recorded with "${m.name}".`);
            }
            if ((allergiesLower.includes('sulfa') || allergiesLower.includes('sulfonamide')) && (combinedDrugText.includes('co-trimoxazole') || combinedDrugText.includes('sulfamethoxazole'))) {
                alerts.push(`ALLERGY CONFLICT: Sulfonamide sensitivity recorded with "${m.name}".`);
            }
        }
    });
    if (nsaidCount > 1) alerts.push('Multiple NSAIDs prescribed together — verify clinical necessity (increased GI/renal risk).');

    // Cross-drug clinical interactions & pediatric age guardrails
    const allCompText = medicines.map(m => `${m.name} ${m.generic || lookupTabletInfo(m.name)?.composition || ''}`.toLowerCase()).join(' | ');
    const patientAgeNum = parseFloat(document.getElementById('prescPatientAge')?.textContent || '');
    if (!Number.isNaN(patientAgeNum) && patientAgeNum < 12) {
        if (allCompText.includes('nimesulide')) alerts.push('PEDIATRIC WARNING: Nimesulide is contraindicated in children under 12 years.');
        if (allCompText.includes('aspirin')) alerts.push('PEDIATRIC CAUTION: Avoid Aspirin in children/viral fever (Reye syndrome risk).');
    }
    if ((allCompText.includes('clopidogrel')) && (allCompText.includes('omeprazole') || allCompText.includes('esomeprazole'))) {
        alerts.push('DRUG INTERACTION: Omeprazole/Esomeprazole may reduce Clopidogrel activation; consider Pantoprazole.');
    }
    if (nsaidCount >= 1 && (allCompText.includes('clopidogrel') || allCompText.includes('warfarin') || allCompText.includes('apixaban') || allCompText.includes('rivaroxaban'))) {
        alerts.push('BLEEDING RISK: NSAID combined with antiplatelet/anticoagulant increases GI bleeding risk.');
    }
    if (nsaidCount >= 1 && (allCompText.includes('enalapril') || allCompText.includes('ramipril') || allCompText.includes('losartan') || allCompText.includes('telmisartan'))) {
        alerts.push('RENAL/BP CAUTION: NSAIDs may reduce antihypertensive efficacy and stress kidneys with ACEi/ARB.');
    }
    if ((allCompText.includes('azithromycin') || allCompText.includes('ondansetron')) && (allCompText.includes('ciprofloxacin') || allCompText.includes('levofloxacin') || allCompText.includes('ofloxacin'))) {
        alerts.push('QT PROLONGATION CAUTION: Combined Macrolide/Ondansetron with Fluoroquinolone.');
    }

    return { alerts, completenessWarnings };
}

function renderRxSafetyOutput(output, result) {
    output.replaceChildren();
    output.className = `ai-helper-output prescription-review-output ai-safety-box risk-${result.riskLevel || 'low'}`;

    const heading = document.createElement('strong');
    const sourceText = result.source === 'gemini+rules' ? 'AI ✨ Gemini + Safety Rules' : 'Safety & Completeness Check';
    heading.textContent = `${sourceText} · Risk: ${(result.riskLevel || 'low').toUpperCase()}`;
    output.appendChild(heading);

    const allItems = [...(result.alerts || []), ...(result.completenessWarnings || [])];
    const list = document.createElement('ul');
    (allItems.length ? allItems : ['No drug-allergy conflicts or blank required fields detected.']).forEach(text => {
        const li = document.createElement('li');
        li.textContent = text;
        list.appendChild(li);
    });
    output.appendChild(list);

    const note = document.createElement('p');
    note.textContent = result.disclaimer || 'Clinical decision support only — clinician review is required.';
    output.appendChild(note);
    output.hidden = false;
}

// =============================================
// 7.1 BILLING & INVOICES MODULE
// =============================================

function updateBillingStats(invoices) {
    const totalBilled = invoices.reduce((sum, inv) => sum + (Number(inv.totalAmount) || 0), 0);
    const collected = invoices.filter(i => i.paymentStatus === 'paid').reduce((sum, i) => sum + (Number(i.totalAmount) || 0), 0);
    const pending = invoices.filter(i => i.paymentStatus === 'unpaid' || i.paymentStatus === 'partial').reduce((sum, i) => sum + (Number(i.totalAmount) || 0), 0);
    const today = getLocalDateString();
    const todayCollected = invoices.filter(i => i.paymentStatus === 'paid' && i.date === today).reduce((sum, i) => sum + (Number(i.totalAmount) || 0), 0);

    if (document.getElementById('billStatTotal')) document.getElementById('billStatTotal').textContent = `₹${totalBilled.toFixed(0)}`;
    if (document.getElementById('billStatCollected')) document.getElementById('billStatCollected').textContent = `₹${collected.toFixed(0)}`;
    if (document.getElementById('billStatPending')) document.getElementById('billStatPending').textContent = `₹${pending.toFixed(0)}`;
    if (document.getElementById('billStatToday')) document.getElementById('billStatToday').textContent = `₹${todayCollected.toFixed(0)}`;
    if (document.getElementById('statTodayRevenue')) document.getElementById('statTodayRevenue').textContent = `₹${todayCollected.toFixed(0)}`;
    if (document.getElementById('statPendingDues')) document.getElementById('statPendingDues').textContent = `₹${pending.toFixed(0)}`;
}

function renderBillingInvoices(invoices) {
    const body = document.getElementById('billingInvoicesBody');
    if (!body) return;
    if (!invoices || !invoices.length) {
        body.innerHTML = `<tr><td colspan="7" class="empty-state" style="padding:40px;"><span class="empty-state-text">No invoices generated yet.</span></td></tr>`;
        return;
    }

    const sorted = [...invoices].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    body.innerHTML = sorted.map(inv => {
        const status = (inv.paymentStatus || 'unpaid').toLowerCase();
        const badgeClass = status === 'paid' ? 'badge-green' : status === 'waived' ? 'badge-blue' : 'badge-amber';
        return `
            <tr data-status="${escapeHtml(status)}">
                <td><strong>${escapeHtml(inv.invoiceNumber || inv.id.slice(0, 8))}</strong></td>
                <td>${escapeHtml(inv.patientName || 'Patient')}${inv.patientPhone ? `<br><small style="color:var(--text-muted);">${escapeHtml(inv.patientPhone)}</small>` : ''}</td>
                <td>Dr. ${escapeHtml(inv.doctorName || 'Doctor')}</td>
                <td>${escapeHtml(inv.date || '—')}</td>
                <td><strong>₹${Number(inv.totalAmount || 0).toFixed(2)}</strong></td>
                <td><span class="badge ${badgeClass}">${escapeHtml(status.toUpperCase())}</span>${inv.paymentMethod ? ` <small>(${escapeHtml(inv.paymentMethod)})</small>` : ''}</td>
                <td>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        ${status !== 'paid' && (currentAccountRole === 'admin' || currentRole === 'receptionist') ? `<button class="btn btn-success btn-xs" onclick="markInvoicePaid('${escapeHtml(inv.id)}')">✓ Mark Paid</button>` : ''}
                        <button class="btn btn-outline btn-xs" onclick="downloadInvoicePdf('${escapeHtml(inv.id)}')">📄 PDF</button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');
}

function renderPatientInvoices(invoices) {
    const container = document.getElementById('patientBillsList');
    const snapDues = document.getElementById('snapDues');
    if (snapDues) {
        const dues = (invoices || [])
            .filter(i => i.paymentStatus === 'unpaid' || i.paymentStatus === 'partial')
            .reduce((sum, i) => sum + (Number(i.totalAmount) || 0), 0);
        snapDues.textContent = `₹${dues.toFixed(0)}`;
        snapDues.style.color = dues > 0 ? '#b45309' : '';
    }
    if (!container) return;
    if (!invoices || !invoices.length) {
        container.innerHTML = `<div class="empty-state" style="padding:60px;"><span class="empty-state-icon">💳</span><span class="empty-state-title">No invoices yet</span><span class="empty-state-text">Clinic consultation and test bills will appear here</span></div>`;
        return;
    }
    const sorted = [...invoices].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    container.innerHTML = sorted.map(inv => {
        const status = (inv.paymentStatus || 'unpaid').toLowerCase();
        const badgeClass = status === 'paid' ? 'badge-green' : status === 'waived' ? 'badge-blue' : 'badge-amber';
        const items = Array.isArray(inv.items) ? inv.items : [];
        return `
            <article class="prescription-sheet">
                <header class="prescription-sheet-header">
                    <div>
                        <span class="prescription-sheet-label">${escapeHtml(inv.clinicName || 'Ayuker Clinic')} · Invoice ${escapeHtml(inv.invoiceNumber || inv.id.slice(0, 8))}</span>
                        <h3 style="font-size:18px;font-weight:800;">Total: ₹${Number(inv.totalAmount || 0).toFixed(2)}</h3>
                    </div>
                    <span class="badge ${badgeClass}">${escapeHtml(status.toUpperCase())}</span>
                </header>
                <div class="prescription-sheet-meta">
                    <div><span class="prescription-sheet-label">Date</span><strong>${escapeHtml(inv.date || '—')}</strong></div>
                    <div><span class="prescription-sheet-label">Doctor</span><strong>Dr. ${escapeHtml(inv.doctorName || 'Doctor')}</strong></div>
                    <div><span class="prescription-sheet-label">Method</span><strong>${escapeHtml((inv.paymentMethod || 'Pending').toUpperCase())}</strong></div>
                </div>
                <div class="prescription-table-wrap">
                    <table class="prescription-table">
                        <thead><tr><th>Item</th><th>Qty</th><th>Unit Price</th><th>Amount</th></tr></thead>
                        <tbody>${items.map(it => `<tr><td>${escapeHtml(it.label || 'Service')}</td><td>${Number(it.qty || 1)}</td><td>₹${Number(it.unitPrice || 0).toFixed(2)}</td><td>₹${Number(it.total || 0).toFixed(2)}</td></tr>`).join('')}</tbody>
                    </table>
                </div>
                <div class="prescription-sheet-section">
                    <div class="prescription-actions">
                        <button class="btn btn-outline btn-sm" type="button" onclick="downloadInvoicePdf('${escapeHtml(inv.id)}')">📄 Download Receipt PDF</button>
                    </div>
                </div>
            </article>
        `;
    }).join('');
}

window.openInvoiceModal = function (apptId = '') {
    const select = document.getElementById('invApptSelect');
    if (select) {
        select.innerHTML = '<option value="">Manual / Custom Invoice</option>' +
            cachedAppointments.slice(0, 50).map(a =>
                `<option value="${escapeHtml(a.id)}">${escapeHtml(a.patientName || 'Patient')} · Dr. ${escapeHtml(a.doctorName || '')} (${escapeHtml(a.date || '')})</option>`
            ).join('');
        select.value = apptId || '';
    }
    const list = document.getElementById('invoiceItemsList');
    if (list) list.innerHTML = '';
    if (document.getElementById('invDiscount')) document.getElementById('invDiscount').value = '0';
    if (document.getElementById('invTaxPercent')) document.getElementById('invTaxPercent').value = '0';
    if (document.getElementById('invPayStatus')) document.getElementById('invPayStatus').value = 'unpaid';
    if (document.getElementById('invPayMethod')) document.getElementById('invPayMethod').value = '';

    if (apptId) {
        prefillInvoiceFromAppointment(apptId);
    } else {
        if (document.getElementById('invApptId')) document.getElementById('invApptId').value = '';
        if (document.getElementById('invPatientUid')) document.getElementById('invPatientUid').value = '';
        if (document.getElementById('invDoctorId')) document.getElementById('invDoctorId').value = '';
        if (document.getElementById('invDoctorName')) document.getElementById('invDoctorName').value = '';
        if (document.getElementById('invPatientName')) document.getElementById('invPatientName').value = '';
        if (document.getElementById('invPatientPhone')) document.getElementById('invPatientPhone').value = '';
        addInvoiceItemRow('Consultation Fee', 1, Number(clinicSettingsCache?.consultationFee) || 500);
    }
    openModal('invoiceModal');
};

window.prefillInvoiceFromAppointment = function (apptId) {
    const list = document.getElementById('invoiceItemsList');
    if (list) list.innerHTML = '';
    const appt = cachedAppointments.find(a => a.id === apptId);
    if (!appt) {
        addInvoiceItemRow('Consultation Fee', 1, Number(clinicSettingsCache?.consultationFee) || 500);
        return;
    }
    const doctor = cachedDoctors.find(d => d.id === appt.doctorId);
    const fee = Number(doctor?.fee || clinicSettingsCache?.consultationFee) || 500;
    if (document.getElementById('invApptId')) document.getElementById('invApptId').value = appt.id;
    if (document.getElementById('invPatientUid')) document.getElementById('invPatientUid').value = appt.patientUid || '';
    if (document.getElementById('invDoctorId')) document.getElementById('invDoctorId').value = appt.doctorId || '';
    if (document.getElementById('invDoctorName')) document.getElementById('invDoctorName').value = appt.doctorName || '';
    if (document.getElementById('invPatientName')) document.getElementById('invPatientName').value = appt.patientName || '';
    if (document.getElementById('invPatientPhone')) document.getElementById('invPatientPhone').value = appt.phone || '';
    addInvoiceItemRow('OPD Consultation Fee', 1, fee);
};

window.addInvoiceItemRow = function (label = '', qty = 1, price = 0) {
    const list = document.getElementById('invoiceItemsList');
    if (!list) return;
    const row = document.createElement('div');
    row.className = 'invoice-item-row';
    row.innerHTML = `
        <input type="text" class="form-input inv-item-label" placeholder="Service / Test / Medicine" value="${escapeHtml(label)}" required>
        <input type="number" class="form-input inv-item-qty" min="1" value="${Number(qty) || 1}" oninput="recalculateInvoiceTotal()">
        <input type="number" class="form-input inv-item-price" min="0" value="${Number(price) || 0}" oninput="recalculateInvoiceTotal()">
        <button type="button" class="btn btn-ghost btn-xs" onclick="this.parentElement.remove(); recalculateInvoiceTotal();">✕</button>
    `;
    list.appendChild(row);
    recalculateInvoiceTotal();
};

window.recalculateInvoiceTotal = function () {
    const rows = document.querySelectorAll('#invoiceItemsList .invoice-item-row');
    let subtotal = 0;
    rows.forEach(r => {
        const qty = Math.max(1, Number(r.querySelector('.inv-item-qty')?.value) || 1);
        const price = Math.max(0, Number(r.querySelector('.inv-item-price')?.value) || 0);
        subtotal += qty * price;
    });
    const discount = Math.max(0, Number(document.getElementById('invDiscount')?.value) || 0);
    const taxPercent = Math.max(0, Number(document.getElementById('invTaxPercent')?.value) || 0);
    const taxable = Math.max(0, subtotal - discount);
    const taxAmount = taxable * (taxPercent / 100);
    const total = Math.max(0, taxable + taxAmount);
    const display = document.getElementById('invGrandTotalDisplay');
    if (display) display.textContent = `₹${total.toFixed(2)}`;
    return { subtotal, discount, taxPercent, taxAmount, total };
};

window.saveInvoice = async function () {
    const patientName = document.getElementById('invPatientName')?.value.trim();
    if (!patientName) {
        showToast('Validation Error', 'Patient name is required.', 'warning');
        return;
    }
    const items = [...document.querySelectorAll('#invoiceItemsList .invoice-item-row')]
        .map(r => {
            const label = r.querySelector('.inv-item-label')?.value.trim();
            const qty = Math.max(1, Number(r.querySelector('.inv-item-qty')?.value) || 1);
            const unitPrice = Math.max(0, Number(r.querySelector('.inv-item-price')?.value) || 0);
            return label ? { label, qty, unitPrice, total: qty * unitPrice } : null;
        })
        .filter(Boolean);

    if (!items.length) {
        showToast('Validation Error', 'Add at least one billable item.', 'warning');
        return;
    }

    const totals = recalculateInvoiceTotal();
    const patientUid = document.getElementById('invPatientUid')?.value || '';
    const doctorId = document.getElementById('invDoctorId')?.value || (currentRole === 'doctor' ? auth.currentUser?.uid : '');
    const doctorName = document.getElementById('invDoctorName')?.value.trim() || currentUserData?.name || 'Doctor';
    const paymentStatus = document.getElementById('invPayStatus')?.value || 'unpaid';
    const paymentMethod = document.getElementById('invPayMethod')?.value || '';
    const invoiceNumber = `INV-${getLocalDateString().replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

    try {
        await window.db.collection('invoices').add({
            invoiceNumber,
            clinicName: clinicSettingsCache?.clinicName || 'Ayuker Clinic',
            appointmentId: document.getElementById('invApptId')?.value || '',
            patientUid,
            patientName,
            patientPhone: document.getElementById('invPatientPhone')?.value.trim() || '',
            doctorId,
            doctorName,
            items,
            subtotal: totals.subtotal,
            discount: totals.discount,
            taxPercent: totals.taxPercent,
            taxAmount: totals.taxAmount,
            totalAmount: totals.total,
            paymentStatus,
            paymentMethod,
            date: getLocalDateString(),
            createdByUid: auth.currentUser?.uid || '',
            createdByRole: currentAccountRole || currentRole || 'staff',
            createdAt: firebase.firestore.FieldValue.serverTimestamp(),
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });

        if (patientUid) {
            await window.createNotification({
                userId: patientUid,
                patientUid,
                doctorId,
                targetRole: 'patient',
                title: '💳 New Clinic Invoice',
                message: `Invoice ${invoiceNumber} for ₹${totals.total.toFixed(2)} (${paymentStatus.toUpperCase()}) has been generated.`,
                type: 'billing'
            });
        }
        logActivity(sessionStorage.getItem('userUid'), `CREATE_INVOICE: ${invoiceNumber} (₹${totals.total.toFixed(2)})`, currentAccountRole || currentRole || 'staff');
        showToast('Invoice Saved', `${invoiceNumber} created for ₹${totals.total.toFixed(2)}.`, 'success');
        closeModal('invoiceModal');
    } catch (err) {
        console.error('Save invoice error:', err);
        showToast('Error', 'Could not save invoice.', 'error');
    }
};

window.markInvoicePaid = async function (invoiceId) {
    const method = prompt('Enter payment method (cash / upi / card / online):', 'upi');
    if (method === null) return;
    try {
        await window.db.collection('invoices').doc(invoiceId).update({
            paymentStatus: 'paid',
            paymentMethod: method.trim().toLowerCase() || 'cash',
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        logActivity(sessionStorage.getItem('userUid'), `MARK_INVOICE_PAID: ${invoiceId}`, currentAccountRole || currentRole || 'staff');
        showToast('Payment Recorded', 'Invoice marked as PAID.', 'success');
    } catch (err) {
        showToast('Error', 'Could not update payment status.', 'error');
    }
};

window.filterInvoices = function () {
    const q = (document.getElementById('billSearch')?.value || '').toLowerCase();
    const status = (document.getElementById('billStatusFilter')?.value || '').toLowerCase();
    document.querySelectorAll('#billingInvoicesBody tr').forEach(row => {
        const text = row.textContent.toLowerCase();
        const rowStatus = (row.dataset.status || '').toLowerCase();
        row.style.display = ((!q || text.includes(q)) && (!status || rowStatus === status)) ? '' : 'none';
    });
};

// =============================================
// 7.2 DIRECT PDF GENERATION & WHATSAPP SHARING
// =============================================

function buildPrescriptionPdfDoc(record) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const navy = [15, 47, 38];
    const gold = [201, 153, 63];
    const slate = [246, 243, 236];
    const ink = [17, 36, 29];
    const muted = [74, 107, 94];

    const clinicName = String(record.clinicName || clinicSettingsCache?.clinicName || 'Ayuker Clinic');
    const tagline = String(record.clinicTagline || clinicSettingsCache?.tagline || 'Better Health · Brighter Life');
    const clinicAddress = String(record.clinicAddress || clinicSettingsCache?.address || 'Clinic OPD Center');
    const clinicPhone = String(record.clinicPhone || clinicSettingsCache?.emergencyPhone || '—');
    const clinicEmail = String(record.clinicEmail || clinicSettingsCache?.clinicEmail || 'ayukerclinic@gmail.com');
    const doctorDoc = cachedDoctors.find(d => d.id === record.doctorId) || {};
    const doctorName = String(record.doctorName || doctorDoc.name || 'Doctor').replace(/^Dr\.\s*/i, '');
    const doctorQual = String(record.doctorQualification || doctorDoc.qualification || 'MBBS');
    const doctorSpec = String(record.doctorSpecialty || doctorDoc.specialty || 'General Physician');
    const doctorReg = String(record.doctorRegNo || doctorDoc.regNo || '—');
    const patientCode = String(record.patientCode || (record.patientUid ? `PT-${record.patientUid.slice(0, 6).toUpperCase()}` : 'Walk-in'));
    const ageGender = [record.patientAge || '', record.patientGender || ''].filter(Boolean).join(' / ') || '—';
    const weightStr = record.vitals?.weight ? `${record.vitals.weight} kg` : '—';

    // Top Header Banner (Navy & Gold accent)
    doc.setFillColor(...navy);
    doc.triangle(pageW * 0.56, 0, pageW, 0, pageW, 74, 'F');
    doc.setFillColor(...gold);
    doc.rect(pageW * 0.52, 0, pageW * 0.48, 8, 'F');

    doc.setDrawColor(...navy);
    doc.setLineWidth(1.6);
    doc.circle(62, 46, 21);
    doc.setDrawColor(...gold);
    doc.setLineWidth(1.4);
    doc.circle(62, 46, 17);
    doc.setTextColor(...navy);
    doc.setFontSize(13);
    doc.text('Rx', 54, 51);
    doc.line(94, 24, 94, 68);

    doc.setFontSize(18);
    doc.text(clinicName, 106, 42);
    doc.setFontSize(9);
    doc.setTextColor(...muted);
    doc.text(tagline, 106, 58);

    // Contact Strip
    doc.setFillColor(246, 243, 236);
    doc.rect(32, 82, pageW - 64, 24, 'F');
    doc.setDrawColor(...navy);
    doc.setLineWidth(1.2);
    doc.line(32, 82, pageW - 32, 82);
    doc.line(32, 106, pageW - 32, 106);
    doc.setFontSize(8.5);
    doc.setTextColor(...navy);
    doc.text(`Loc: ${clinicAddress.slice(0, 36)}`, 40, 97);
    doc.text(`Ph: ${clinicPhone}`, 250, 97);
    doc.text(`Email: ${clinicEmail}`, 390, 97);

    // Doctor Details & Patient Details Cards
    doc.setFillColor(...slate);
    doc.setDrawColor(...muted);
    doc.setLineWidth(1);
    doc.roundedRect(32, 122, 206, 78, 8, 8, 'FD');
    doc.roundedRect(248, 122, pageW - 280, 78, 8, 8, 'FD');

    doc.setFillColor(...navy);
    doc.roundedRect(44, 114, 96, 16, 7, 7, 'F');
    doc.roundedRect(260, 114, 96, 16, 7, 7, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(8.5);
    doc.text('Doctor Details', 58, 125);
    doc.text('Patient Details', 274, 125);

    doc.setTextColor(...ink);
    doc.setFontSize(9.5);
    doc.text(`Dr. ${doctorName}`, 44, 144);
    doc.setFontSize(8.5);
    doc.text(`${doctorQual} (${doctorSpec})`.slice(0, 34), 44, 162);
    doc.text(`Reg. No. : ${doctorReg}`, 44, 180);

    doc.setFontSize(9.5);
    doc.text(`Name : ${String(record.patientName || 'Patient').slice(0, 24)}`, 260, 144);
    doc.setFontSize(8.5);
    doc.text(`Age / Gender : ${ageGender}`, 260, 162);
    doc.text(`Patient ID : ${patientCode}`, 260, 180);

    doc.line(430, 132, 430, 192);
    doc.text(`Date : ${formatDateDDMMYYYY(record.date)}`, 440, 150);
    doc.text(`Weight : ${weightStr}`, 440, 174);

    // Rx Symbol + Horizontal Rule
    doc.setFontSize(26);
    doc.setTextColor(...navy);
    doc.text('Rx', 34, 232);
    doc.setLineWidth(1.5);
    doc.line(74, 224, pageW - 32, 224);
    if (record.diagnosis) {
        doc.setFontSize(9.5);
        doc.text(`Diagnosis: ${record.diagnosis}`, 80, 239);
    }

    // 5-Column Medicine Table
    let y = 256;
    const colX = [32, 64, 204, 336, 488, pageW - 32];
    const headers = ['Sr.', 'Tablet / Medicine (Brand)', 'Generic / Composition', 'Dosage & Instructions', 'Duration'];
    doc.setFillColor(...navy);
    doc.rect(colX[0], y, colX[5] - colX[0], 26, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(8);
    headers.forEach((h, i) => {
        doc.text(h, colX[i] + 5, y + 16);
    });
    y += 26;

    const meds = Array.isArray(record.medicines) ? record.medicines : [];
    const totalRows = Math.max(meds.length, 5);
    doc.setTextColor(...ink);
    doc.setDrawColor(141, 163, 153);
    doc.setLineWidth(0.7);

    for (let i = 0; i < totalRows; i++) {
        const m = meds[i];
        if (y > pageH - 200) {
            doc.addPage();
            y = 48;
        }
        const brandCol = m ? `${m.name || ''}${m.strength ? ` (${m.strength})` : ''}` : '';
        const genCol = m ? (m.generic || lookupTabletInfo(m.name)?.composition || lookupTabletInfo(m.name)?.generic || '—') : '';
        const doseCol = m ? [m.dosage, m.frequency, m.timing, m.route, m.instructions].filter(Boolean).join(' · ') || 'As directed' : '';
        const durCol = m ? (m.days ? `${m.days} days` : (m.quantity || '—')) : '';

        const bLines = doc.splitTextToSize(brandCol, colX[2] - colX[1] - 8);
        const gLines = doc.splitTextToSize(genCol, colX[3] - colX[2] - 8);
        const dLines = doc.splitTextToSize(doseCol, colX[4] - colX[3] - 8);
        const durLines = doc.splitTextToSize(durCol, colX[5] - colX[4] - 8);
        const rowLines = Math.max(1, bLines.length, gLines.length, dLines.length, durLines.length);
        const rowH = Math.max(24, rowLines * 12 + 10);

        for (let c = 0; c < 5; c++) {
            doc.rect(colX[c], y, colX[c + 1] - colX[c], rowH);
        }
        if (m) {
            doc.setFontSize(8.5);
            doc.text(String(i + 1), colX[0] + 8, y + 15);
            doc.text(bLines, colX[1] + 5, y + 15);
            doc.text(gLines, colX[2] + 5, y + 15);
            doc.text(dLines, colX[3] + 5, y + 15);
            doc.text(durLines, colX[4] + 5, y + 15);
        }
        y += rowH;
    }

    // Advice / Instructions Box
    y += 18;
    if (y > pageH - 165) { doc.addPage(); y = 50; }
    const adviceItems = buildAdviceLines(record);
    const adviceWrapped = adviceItems.flatMap(item => doc.splitTextToSize(`• ${item}`, pageW - 92));
    const adviceBoxH = Math.max(66, adviceWrapped.length * 13 + 28);
    doc.setDrawColor(...muted);
    doc.roundedRect(32, y, pageW - 64, adviceBoxH, 8, 8, 'S');
    doc.setFillColor(...navy);
    doc.roundedRect(44, y - 9, 122, 17, 7, 7, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(8.5);
    doc.text('Advice / Instructions', 54, y + 3);
    doc.setTextColor(...ink);
    doc.setFontSize(8.5);
    doc.text(adviceWrapped.length ? adviceWrapped : ['• Follow doctor instructions and stay hydrated.'], 44, y + 22);

    // Bottom Follow-up + Signature
    y += adviceBoxH + 26;
    doc.setDrawColor(...muted);
    doc.roundedRect(32, y - 14, 190, 26, 7, 7, 'S');
    doc.setTextColor(...navy);
    doc.setFontSize(9);
    doc.text(`Next Follow-up : ${record.followUpDate ? formatDateDDMMYYYY(record.followUpDate) : '__ / __ / ____'}`, 44, y + 3);

    doc.line(pageW - 205, y + 2, pageW - 32, y + 2);
    doc.text("Doctor's Signature", pageW - 156, y + 16);
    doc.setFontSize(8);
    doc.text(`Reg. No. : ${doctorReg}`, pageW - 152, y + 28);

    // Footer Wave / Bar
    doc.setFillColor(...gold);
    doc.rect(0, pageH - 42, pageW, 5, 'F');
    doc.setFillColor(...navy);
    doc.rect(0, pageH - 37, pageW, 37, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(8.5);
    doc.text(`${clinicName} · Digital Prescription`, 32, pageH - 15);
    doc.text('Verified Clinic Record', pageW - 125, pageH - 15);

    const safeName = String(record.patientName || 'patient').replace(/[^a-z0-9_-]/gi, '_');
    return {
        doc,
        filename: `Prescription_${safeName}_${record.date || 'visit'}.pdf`
    };
}

window.downloadPrescriptionPdf = function (recordId) {
    const record = cachedRecords.find(r => r.id === recordId);
    if (!record) {
        showToast('Record Not Found', 'Refresh and try again.', 'warning');
        return;
    }
    if (!window.jspdf?.jsPDF) {
        showToast('PDF Fallback', 'Opening print dialog to save as PDF.', 'info');
        printPatientPrescription(recordId);
        return;
    }
    const { doc, filename } = buildPrescriptionPdfDoc(record);
    doc.save(filename);
    showToast('PDF Downloaded', 'Prescription PDF saved in clinic pad format.', 'success');
};

function formatDateDDMMYYYY(dateStr) {
    if (!dateStr) return '__ / __ / ____';
    const match = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) return `${match[3]} / ${match[2]} / ${match[1]}`;
    return String(dateStr);
}

function buildAdviceLines(record) {
    const lines = [];
    if (record.diagnosis) lines.push(`Diagnosis: ${record.diagnosis}`);
    if (record.tests) lines.push(`Recommended Tests: ${record.tests}`);
    if (record.allergies && !['none', 'nil', 'nka', 'na'].includes(String(record.allergies).toLowerCase().trim())) {
        lines.push(`Allergy Alert: ${record.allergies}`);
    }
    if (record.vitals) {
        const vp = [
            record.vitals.bp && `BP ${record.vitals.bp}`,
            record.vitals.pulse && `Pulse ${record.vitals.pulse} bpm`,
            record.vitals.temp && `Temp ${record.vitals.temp}°F`,
            record.vitals.spo2 && `SpO2 ${record.vitals.spo2}%`
        ].filter(Boolean);
        if (vp.length) lines.push(`Recorded Vitals: ${vp.join(', ')}`);
    }
    if (record.notes) {
        String(record.notes).split(/\n+/).map(s => s.trim()).filter(Boolean).forEach(s => lines.push(s));
    }
    if (!lines.length) lines.push('Take prescribed medicines on time and contact the clinic if symptoms persist.');
    return lines;
}

function renderPrescriptionPadMarkup(r, isDoctorView) {
    const clinicName = r.clinicName || clinicSettingsCache?.clinicName || 'Ayuker Clinic';
    const tagline = r.clinicTagline || clinicSettingsCache?.tagline || 'Better Health · Brighter Life';
    const address = r.clinicAddress || clinicSettingsCache?.address || 'Clinic OPD Center';
    const phone = r.clinicPhone || clinicSettingsCache?.emergencyPhone || '—';
    const email = r.clinicEmail || clinicSettingsCache?.clinicEmail || 'ayukerclinic@gmail.com';
    const doctorDoc = cachedDoctors.find(d => d.id === r.doctorId) || {};
    const doctorName = String(r.doctorName || doctorDoc.name || 'Doctor').replace(/^Dr\.\s*/i, '');
    const qual = r.doctorQualification || doctorDoc.qualification || 'MBBS';
    const spec = r.doctorSpecialty || doctorDoc.specialty || 'General Physician';
    const regNo = r.doctorRegNo || doctorDoc.regNo || '—';
    const patientCode = r.patientCode || (r.patientUid ? `PT-${r.patientUid.slice(0, 6).toUpperCase()}` : 'Walk-in');
    const ageGender = [r.patientAge || '', r.patientGender || ''].filter(Boolean).join(' / ') || '—';
    const weight = r.vitals?.weight ? `${r.vitals.weight} kg` : '—';
    const meds = Array.isArray(r.medicines) ? r.medicines : [];
    const padRows = Math.max(meds.length, 4);
    const adviceLines = buildAdviceLines(r);
    const caduceusSvg = `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="44" stroke="#0f2f26" stroke-width="3"/><circle cx="50" cy="50" r="38" stroke="#c9993f" stroke-width="2.5"/><path d="M50 18V82M36 28C44 22 56 22 64 28M34 38C45 32 55 46 66 38M36 52C46 46 54 60 64 52M40 66C47 62 53 70 60 66" stroke="#0f2f26" stroke-width="3.2" stroke-linecap="round"/></svg>`;

    const tableRowsHtml = Array.from({ length: padRows }, (_, idx) => {
        const m = meds[idx];
        if (!m) {
            return `<tr><td style="height:28px;"></td><td></td><td></td><td></td><td></td></tr>`;
        }
        const genericText = m.generic || lookupTabletInfo(m.name)?.composition || lookupTabletInfo(m.name)?.generic || '—';
        const doseText = [m.dosage, m.frequency, m.timing, m.route, m.quantity, m.instructions].filter(Boolean).join(' · ') || 'As directed';
        const durText = m.days ? `${m.days} days` : '—';
        return `
            <tr>
                <td><strong>${idx + 1}</strong></td>
                <td><strong>${escapeHtml(m.name || '')}</strong>${m.strength ? ` <span style="color:#4a6b5e;">(${escapeHtml(m.strength)})</span>` : ''}</td>
                <td>${escapeHtml(genericText)}</td>
                <td>${escapeHtml(doseText)}</td>
                <td>${escapeHtml(durText)}</td>
            </tr>
        `;
    }).join('');

    return `
    <article class="prescription-sheet rx-pad" id="prescription-${escapeHtml(r.id || 'record')}">
        <div class="rx-pad-top">
            <svg class="rx-pad-wave-top" viewBox="0 0 400 90" preserveAspectRatio="none"><path d="M120 0 H400 V72 C320 50 220 20 120 0 Z" fill="#0f2f26"/><path d="M90 0 C210 28 310 56 400 76 V86 C295 66 190 34 70 0 Z" fill="#c9993f"/></svg>
            <div class="rx-pad-brand-left">
                <div class="rx-pad-emblem">${caduceusSvg}</div>
                <div class="rx-pad-vbar"></div>
                <div>
                    <div class="rx-pad-clinic-name">${escapeHtml(clinicName)}</div>
                    <div class="rx-pad-clinic-sub">Digital Medical Prescription</div>
                </div>
            </div>
            <div class="rx-pad-tagline-right">
                <span style="font-size:18px;color:#0f2f26;">✦</span>
                <div class="rx-pad-tagline-text">${escapeHtml(tagline)}</div>
            </div>
        </div>

        <div class="rx-pad-contact">
            <div><span>📍</span><span>${escapeHtml(address)}</span></div>
            <div><span>📞</span><span>${escapeHtml(phone)}</span></div>
            <div><span>✉️</span><span>${escapeHtml(email)}</span></div>
        </div>

        <div class="rx-pad-body">
            <div class="rx-pad-watermark">${caduceusSvg}</div>

            <div class="rx-pad-cards">
                <div class="rx-pad-card">
                    <span class="rx-pad-pill">🩺 Doctor Details</span>
                    <div class="rx-pad-line"><strong>Dr. ${escapeHtml(doctorName)}</strong></div>
                    <div class="rx-pad-line">${escapeHtml(qual)} (${escapeHtml(spec)})</div>
                    <div class="rx-pad-line">Reg. No. : <strong>${escapeHtml(regNo)}</strong></div>
                </div>
                <div class="rx-pad-card">
                    <span class="rx-pad-pill">👤 Patient Details</span>
                    <div class="rx-pad-card-grid">
                        <div>
                            <div class="rx-pad-line">Name : <strong>${escapeHtml(r.patientName || currentUserData?.name || 'Patient')}</strong></div>
                            <div class="rx-pad-line">Age / Gender : <strong>${escapeHtml(ageGender)}</strong></div>
                            <div class="rx-pad-line">Patient ID : <strong>${escapeHtml(patientCode)}</strong></div>
                        </div>
                        <div class="rx-pad-meta-col">
                            <div class="rx-pad-line">📅 Date : <strong>${escapeHtml(formatDateDDMMYYYY(r.date))}</strong></div>
                            <div class="rx-pad-line">⚖️ Weight : <strong>${escapeHtml(weight)}</strong></div>
                        </div>
                    </div>
                </div>
            </div>

            <div class="rx-pad-rx-row">
                <span class="rx-pad-rx-symbol">R<sub>x</sub></span>
                <div class="rx-pad-rx-rule"></div>
                ${r.diagnosis ? `<span class="rx-pad-rx-diag">${escapeHtml(r.diagnosis)}</span>` : ''}
            </div>

            <div class="rx-pad-table-wrap">
                <table class="rx-pad-table">
                    <thead>
                        <tr>
                            <th style="width:52px;">Sr. No.</th>
                            <th>Tablet / Medicine Name (Brand Name)</th>
                            <th>Generic Name / Composition</th>
                            <th>Dosage &amp; Instructions</th>
                            <th style="width:92px;">Duration</th>
                        </tr>
                    </thead>
                    <tbody>${tableRowsHtml}</tbody>
                </table>
            </div>

            <div class="rx-pad-advice">
                <span class="rx-pad-pill">📋 Advice / Instructions</span>
                <ul class="rx-pad-advice-list">
                    ${adviceLines.map(line => `<li>${escapeHtml(line)}</li>`).join('')}
                </ul>
            </div>

            <div class="rx-pad-bottom">
                <div class="rx-pad-followup">
                    <span>📅</span>
                    <span>Next Follow-up : ${escapeHtml(r.followUpDate ? formatDateDDMMYYYY(r.followUpDate) : '__ / __ / ____')}</span>
                </div>
                <div class="rx-pad-signature">
                    <div style="font-size:13px;font-style:italic;color:#4a6b5e;margin-bottom:4px;">Dr. ${escapeHtml(doctorName)}</div>
                    <div class="rx-pad-signature-line">Doctor's Signature</div>
                    <div style="font-size:11px;">Reg. No. : ${escapeHtml(regNo)}</div>
                </div>
            </div>
        </div>

        <div class="rx-pad-footer">
            <span style="font-size:12px;font-weight:700;color:#e4c27d;">✦ ${escapeHtml(clinicName)}</span>
            <span style="font-size:11px;opacity:0.85;">➕ &nbsp; 💊 &nbsp; 🩺</span>
        </div>

        <div class="rx-pad-actions-bar prescription-actions">
            <button class="btn btn-outline btn-sm" type="button" onclick="downloadPrescriptionPdf('${escapeHtml(r.id || 'record')}')">📄 Download PDF</button>
            <button class="btn btn-outline btn-sm" type="button" onclick="sharePrescriptionWhatsApp('${escapeHtml(r.id || 'record')}')">📲 WhatsApp PDF</button>
            <button class="btn btn-primary btn-sm" type="button" onclick="printPatientPrescription('${escapeHtml(r.id || 'record')}')">🖨️ Print Rx Pad</button>
        </div>
    </article>`;
}

function parseCsvTablets(csvText) {
    const lines = String(csvText || '').split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return [];
    const splitCsvRow = (line) => {
        const cols = [];
        let cur = '';
        let inQuotes = false;
        for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"') {
                if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
                else inQuotes = !inQuotes;
            } else if (ch === ',' && !inQuotes) {
                cols.push(cur.trim());
                cur = '';
            } else {
                cur += ch;
            }
        }
        cols.push(cur.trim());
        return cols;
    };
    const headers = splitCsvRow(lines[0]).map(h => h.toLowerCase());
    const idxOf = (name) => headers.indexOf(name);
    const iName = idxOf('tablet_name');
    const iBrand = idxOf('brand_or_manufacturer');
    const iGeneric = idxOf('generic_name');
    const iComp = idxOf('composition_strength');
    const iUses = idxOf('common_used_for');
    const iCat = idxOf('category');
    const iRx = idxOf('prescription_status');

    return lines.slice(1).map(line => {
        const c = splitCsvRow(line);
        return {
            name: c[iName] || '',
            brand: c[iBrand] || '',
            generic: c[iGeneric] || '',
            composition: c[iComp] || '',
            uses: c[iUses] || '',
            category: c[iCat] || '',
            rxStatus: c[iRx] || ''
        };
    }).filter(r => r.name);
}

async function loadIndianTabletsDataset() {
    if (cachedIndianTablets.length) return cachedIndianTablets;
    try {
        const res = await fetch('500_common_indian_tablets_dataset%20(1).csv');
        if (!res.ok) return [];
        const csvText = await res.text();
        const rows = parseCsvTablets(csvText);
        if (!rows.length) return [];
        cachedIndianTablets = rows;
        indianTabletsByName.clear();
        indianTabletsByGeneric.clear();
        rows.forEach(item => {
            if (item?.name) indianTabletsByName.set(item.name.toLowerCase(), item);
            if (item?.generic) {
                const gKey = item.generic.toLowerCase();
                if (!indianTabletsByGeneric.has(gKey)) indianTabletsByGeneric.set(gKey, item);
            }
        });
        const datalist = document.getElementById('commonMedicines');
        if (datalist) {
            const seen = new Set();
            const options = [];
            rows.forEach(item => {
                if (item.name && !seen.has(item.name.toLowerCase())) {
                    seen.add(item.name.toLowerCase());
                    options.push(`<option value="${escapeHtml(item.name)}">${escapeHtml(item.composition || item.generic || '')}</option>`);
                }
            });
            rows.forEach(item => {
                if (item.generic && !seen.has(item.generic.toLowerCase())) {
                    seen.add(item.generic.toLowerCase());
                    options.push(`<option value="${escapeHtml(item.generic)}">${escapeHtml(item.category || '')}</option>`);
                }
            });
            datalist.innerHTML = options.join('');
        }
        return rows;
    } catch (err) {
        console.warn('Could not load Indian tablets dataset:', err);
        return [];
    }
}

function lookupTabletInfo(name) {
    const key = String(name || '').trim().toLowerCase();
    if (!key) return null;
    return indianTabletsByName.get(key) || indianTabletsByGeneric.get(key) || null;
}

const COMMON_FALLBACK_TABLETS = [
    { name: 'Paracetamol 500', generic: 'Paracetamol', composition: 'Paracetamol 500 mg', category: 'Analgesic / Antipyretic', uses: 'Fever, mild to moderate pain' },
    { name: 'Paracetamol 650', generic: 'Paracetamol', composition: 'Paracetamol 650 mg', category: 'Analgesic / Antipyretic', uses: 'Fever, body ache, headache' },
    { name: 'Amoxicillin 500', generic: 'Amoxicillin', composition: 'Amoxicillin 500 mg', category: 'Antibiotic', uses: 'Bacterial infections' },
    { name: 'Azithromycin 500', generic: 'Azithromycin', composition: 'Azithromycin 500 mg', category: 'Antibiotic', uses: 'Respiratory / throat infections' },
    { name: 'Cetirizine 10', generic: 'Cetirizine', composition: 'Cetirizine 10 mg', category: 'Antihistamine', uses: 'Allergy, sneezing, cold' },
    { name: 'Pantoprazole 40', generic: 'Pantoprazole', composition: 'Pantoprazole 40 mg', category: 'PPI / Antacid', uses: 'Acidity, GERD, gastritis' },
    { name: 'Ibuprofen 400', generic: 'Ibuprofen', composition: 'Ibuprofen 400 mg', category: 'NSAID', uses: 'Pain, inflammation' },
    { name: 'Metformin 500', generic: 'Metformin', composition: 'Metformin 500 mg', category: 'Antidiabetic', uses: 'Type 2 Diabetes' }
];

function getMedicineSuggestions(queryText) {
    const q = String(queryText || '').trim().toLowerCase();
    if (!q) return [];
    const pool = [...cachedIndianTablets, ...COMMON_FALLBACK_TABLETS];
    const seen = new Set();
    const prefixMatches = [];
    const otherMatches = [];

    for (const item of pool) {
        const name = item?.name || '';
        const generic = item?.generic || '';
        const comp = item?.composition || '';
        const uses = item?.uses || '';
        const key = `${name.toLowerCase()}|${generic.toLowerCase()}`;
        if (!name || seen.has(key)) continue;

        const nameL = name.toLowerCase();
        const genL = generic.toLowerCase();
        const compL = comp.toLowerCase();
        const usesL = uses.toLowerCase();

        if (nameL.startsWith(q) || genL.startsWith(q)) {
            seen.add(key);
            prefixMatches.push(item);
        } else if (nameL.includes(q) || genL.includes(q) || compL.includes(q) || usesL.includes(q)) {
            seen.add(key);
            otherMatches.push(item);
        }
    }
    return [...prefixMatches, ...otherMatches].slice(0, 8);
}

function applyMedicineMatchToRow(row, match) {
    if (!row || !match) return;
    const genericInput = row.querySelector('.med-generic');
    const strengthInput = row.querySelector('.med-strength');
    const routeSelect = row.querySelector('.med-route');
    const hintEl = row.querySelector('.med-meta-hint');

    if (genericInput) genericInput.value = match.composition || match.generic || '';
    if (strengthInput && (!strengthInput.value.trim() || strengthInput.dataset.autoFilled === 'true') && (match.composition || match.name)) {
        const strengthMatch = (match.composition || match.name).match(/(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|IU|%))/i);
        if (strengthMatch) {
            strengthInput.value = strengthMatch[1];
            strengthInput.dataset.autoFilled = 'true';
        }
    }
    if (routeSelect && !routeSelect.value) routeSelect.value = 'Oral';
    if (hintEl) {
        hintEl.textContent = `${match.brand ? match.brand + ' · ' : ''}${match.category || ''}${match.uses ? ` · Used for: ${match.uses}` : ''}${match.rxStatus ? ` · ${match.rxStatus}` : ''}`;
        hintEl.hidden = false;
    }
}

window.onMedicineNameInput = function (inputEl, skipSuggestions = false) {
    if (!inputEl) return;
    const row = inputEl.closest('.medicine-entry');
    if (!row) return;
    const match = lookupTabletInfo(inputEl.value);
    const hintEl = row.querySelector('.med-meta-hint');

    if (match) {
        applyMedicineMatchToRow(row, match);
    } else if (hintEl) {
        hintEl.hidden = true;
    }

    const menu = row.querySelector('.med-suggest-menu');
    if (!menu) return;
    if (skipSuggestions || document.activeElement !== inputEl) {
        menu.hidden = true;
        return;
    }

    const suggestions = getMedicineSuggestions(inputEl.value);
    if (!suggestions.length) {
        menu.hidden = true;
        row._medSuggestions = [];
        return;
    }

    row._medSuggestions = suggestions;
    menu.dataset.activeIndex = '0';
    menu.innerHTML = suggestions.map((item, idx) => `
        <button type="button" class="med-suggest-item ${idx === 0 ? 'is-highlighted' : ''}" data-suggest-index="${idx}" onmousedown="event.preventDefault(); selectMedicineSuggestion(this, ${idx});">
            <span class="med-suggest-main">
                <strong>${escapeHtml(item.name)}</strong>
                <small>${escapeHtml(item.composition || item.generic || '')}</small>
            </span>
            ${item.category ? `<span class="med-suggest-tag">${escapeHtml(item.category)}</span>` : ''}
        </button>
    `).join('');
    const rect = inputEl.getBoundingClientRect();
    const menuWidth = Math.max(rect.width, 320);
    menu.style.width = `${Math.min(menuWidth, window.innerWidth - 24)}px`;
    menu.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - menuWidth - 12))}px`;
    if (window.innerHeight - rect.bottom < 190 && rect.top > 200) {
        menu.style.top = 'auto';
        menu.style.bottom = `${window.innerHeight - rect.top + 4}px`;
    } else {
        menu.style.bottom = 'auto';
        menu.style.top = `${rect.bottom + 4}px`;
    }
    menu.hidden = false;
};

window.selectMedicineSuggestion = function (el, idx) {
    const row = el.closest('.medicine-entry');
    if (!row) return;
    const list = row._medSuggestions || [];
    const item = list[idx];
    if (!item) return;

    const nameInput = row.querySelector('.med-name');
    const menu = row.querySelector('.med-suggest-menu');
    if (nameInput) nameInput.value = item.name;
    applyMedicineMatchToRow(row, item);
    if (menu) menu.hidden = true;

    const doseEl = row.querySelector('.med-dosage');
    const freqEl = row.querySelector('.med-frequency');
    if (doseEl && !doseEl.value.trim()) {
        doseEl.value = '1 tablet';
        if (freqEl) freqEl.focus();
    } else if (freqEl) {
        freqEl.focus();
    }
};

window.onMedicineNameKeydown = function (event, inputEl) {
    const row = inputEl.closest('.medicine-entry');
    if (!row) return;
    const menu = row.querySelector('.med-suggest-menu');
    const suggestions = row._medSuggestions || [];
    const menuOpen = menu && !menu.hidden && suggestions.length > 0;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (!menuOpen) {
            if (inputEl.value.trim()) window.onMedicineNameInput(inputEl, false);
            return;
        }
        event.preventDefault();
        const cur = Number(menu.dataset.activeIndex || 0);
        const next = event.key === 'ArrowDown'
            ? (cur + 1) % suggestions.length
            : (cur - 1 + suggestions.length) % suggestions.length;
        menu.dataset.activeIndex = String(next);
        menu.querySelectorAll('.med-suggest-item').forEach((btn, i) => {
            const active = i === next;
            btn.classList.toggle('is-highlighted', active);
            if (active) btn.scrollIntoView({ block: 'nearest' });
        });
        return;
    }

    if (event.key === 'Escape' && menu) {
        menu.hidden = true;
        return;
    }

    if (event.key === 'Enter') {
        event.preventDefault();
        if (menuOpen) {
            const idx = Math.min(Math.max(Number(menu.dataset.activeIndex || 0), 0), suggestions.length - 1);
            window.selectMedicineSuggestion(inputEl, idx);
        } else {
            const freqEl = row.querySelector('.med-frequency');
            if (freqEl) freqEl.focus();
        }
        return;
    }

    if (event.key === 'Tab' && !event.shiftKey && menuOpen) {
        const curVal = inputEl.value.trim().toLowerCase();
        const idx = Math.min(Math.max(Number(menu.dataset.activeIndex || 0), 0), suggestions.length - 1);
        const picked = suggestions[idx];
        if (picked && picked.name.toLowerCase() !== curVal) {
            event.preventDefault();
            window.selectMedicineSuggestion(inputEl, idx);
        } else {
            menu.hidden = true;
        }
    }
};

window.hideMedicineSuggestionsDeferred = function (inputEl) {
    const row = inputEl?.closest('.medicine-entry');
    const menu = row?.querySelector('.med-suggest-menu');
    if (!menu) return;
    window.setTimeout(() => {
        menu.hidden = true;
    }, 140);
};

function normalizeWhatsAppPhone(rawPhone) {
    const digits = String(rawPhone || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.length === 10) return `91${digits}`;
    if (digits.startsWith('0') && digits.length === 11) return `91${digits.slice(1)}`;
    return digits.length >= 11 ? digits : '';
}

window.sharePrescriptionWhatsApp = async function (recordId, shareOpts = {}) {
    const preWin = shareOpts?.preOpenedWindow || null;
    const record = cachedRecords.find(r => r.id === recordId);
    if (!record) {
        if (preWin && !preWin.closed) preWin.close();
        showToast('Record Not Found', 'Refresh and try again.', 'warning');
        return;
    }

    const linkedAppt = record.appointmentId
        ? cachedAppointments.find(a => a.id === record.appointmentId)
        : null;
    let rawPhone = record.patientPhone || '';
    if (!rawPhone && record.patientUid && window.db) {
        try {
            const pDoc = await window.db.collection('users').doc(record.patientUid).get();
            if (pDoc.exists && pDoc.data()?.phone) rawPhone = pDoc.data().phone;
        } catch (_) { /* ignore */ }
    }
    if (!rawPhone) {
        const fallbackAppt = cachedAppointments.find(a =>
            a.phone && ((record.patientUid && a.patientUid === record.patientUid) || (record.patientName && a.patientName === record.patientName))
        );
        rawPhone = linkedAppt?.phone || fallbackAppt?.phone || (record.patientUid === currentPatientContextUid ? currentPatientContextData?.phone : '') || '';
    }
    const waPhone = normalizeWhatsAppPhone(rawPhone);

    const meds = (Array.isArray(record.medicines) ? record.medicines : []).map((m, i) =>
        `${i + 1}. ${m.name}${m.strength ? ` ${m.strength}` : ''} — ${[m.dosage, m.frequency, m.timing, m.days ? `${m.days} days` : ''].filter(Boolean).join(', ')}`
    );
    const baseLines = [
        `*${record.clinicName || 'Ayuker Clinic'} — Digital Prescription*`,
        `Patient: ${record.patientName || 'Patient'}`,
        `Doctor: Dr. ${record.doctorName || 'Doctor'}`,
        `Date: ${record.date || ''}`,
        `Diagnosis: ${record.diagnosis || 'Consultation'}`,
        meds.length ? `\n*Medicines:*\n${meds.join('\n')}` : '',
        record.tests ? `\n*Recommended Tests:* ${record.tests}` : '',
        record.followUpDate ? `\n*Next Follow-up:* ${formatDateDDMMYYYY(record.followUpDate)}` : '',
        record.notes ? `\n*Notes:* ${record.notes}` : ''
    ].filter(Boolean);

    if (!window.jspdf?.jsPDF) {
        const waUrl = `https://wa.me/${waPhone}?text=${encodeURIComponent(baseLines.join('\n'))}`;
        if (preWin && !preWin.closed) {
            preWin.location.href = waUrl;
        } else {
            window.open(waUrl, '_blank', 'noopener');
        }
        return;
    }

    const { doc, filename } = buildPrescriptionPdfDoc(record);
    const pdfBlob = doc.output('blob');
    const pdfFile = typeof File !== 'undefined' ? new File([pdfBlob], filename, { type: 'application/pdf' }) : null;

    // 1. If Meta WhatsApp Cloud API is configured on Cloudflare, send silently with ZERO clicks first
    let pdfUrl = '';
    let whatsappCloudDelivered = false;
    const captionSummary = `${record.clinicName || 'Ayuker Clinic'} — Rx for ${record.patientName || 'Patient'} (${record.diagnosis || 'Consultation'}) by Dr. ${record.doctorName || 'Doctor'}`;

    const useMobileShareDirectly = !window.__ayukerWhatsAppCloudReady && pdfFile && navigator.share && navigator.canShare?.({ files: [pdfFile] });
    if (useMobileShareDirectly) {
        try {
            if (preWin && !preWin.closed) preWin.close();
            await navigator.share({
                files: [pdfFile],
                title: filename,
                text: captionSummary
            });
            showToast('PDF Shared', 'Prescription PDF sent cleanly to share sheet / WhatsApp.', 'success');
            return;
        } catch (err) {
            if (err?.name === 'AbortError') return;
        }
    }

    const waWin = preWin && !preWin.closed
        ? preWin
        : (!window.__ayukerWhatsAppCloudReady ? window.open('about:blank', '_blank') : null);
    if (waWin) waWin.opener = null;

    let whatsappCloudError = '';
    showLoader(window.__ayukerWhatsAppCloudReady && waPhone ? 'Auto-sending PDF to WhatsApp...' : 'Preparing Rx PDF for WhatsApp...');
    try {
        const token = await auth.currentUser?.getIdToken().catch(() => '');
        const dataUri = doc.output('datauristring');
        const pdfBase64 = String(dataUri || '').split(',')[1] || '';
        if (token && pdfBase64) {
            const resp = await fetch('/api/rx-pdf', {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'authorization': `Bearer ${token}`
                },
                body: JSON.stringify({
                    filename,
                    pdfBase64,
                    patientName: record.patientName || 'Patient',
                    autoSendPhone: waPhone,
                    caption: captionSummary,
                    fullMessage: baseLines.join('\n')
                })
            });
            if (resp.ok) {
                const payload = await resp.json().catch(() => null);
                if (payload?.ok && payload?.url) {
                    pdfUrl = payload.url;
                    whatsappCloudDelivered = Boolean(payload.whatsappSent);
                    whatsappCloudError = payload.whatsappError || '';
                } else if (payload?.error || payload?.reason) {
                    whatsappCloudError = payload.error || payload.reason;
                }
            } else {
                const errPayload = await resp.json().catch(() => null);
                whatsappCloudError = errPayload?.error || `Cloudflare API HTTP ${resp.status}`;
            }
        }
    } catch (err) {
        whatsappCloudError = err?.message || 'Network error calling /api/rx-pdf';
        console.warn('Cloudflare Rx PDF upload fallback:', err);
    } finally {
        hideLoader();
    }

    if (whatsappCloudDelivered) {
        if (waWin && !waWin.closed) waWin.close();
        showToast('📲 Sent Automatically on WhatsApp!', `Rx PDF delivered directly to +${waPhone}.`, 'success');
        return;
    }

    if (pdfUrl) {
        baseLines.push('', `📄 *Download Official Rx PDF:*`, pdfUrl, '_(Valid for 7 days)_');
        if (whatsappCloudError && shareOpts?.isAutoSend && window.__ayukerWhatsAppCloudReady) {
            if (waWin && !waWin.closed) waWin.close();
            showToast('Background WhatsApp Blocked', `${whatsappCloudError} (PDF saved at ${pdfUrl})`, 'error');
            return;
        }
        if (whatsappCloudError) {
            showToast('WhatsApp Auto-Send Info', `${whatsappCloudError} — opening WhatsApp chat with PDF link.`, 'warning');
        } else if (!waPhone) {
            showToast('Patient Phone Missing', 'No registered phone found on patient profile. Select contact in WhatsApp.', 'warning');
        } else {
            showToast('WhatsApp Ready', `Opening +${waPhone} with Rx PDF link ready to send.`, 'success');
        }
    } else {
        doc.save(filename);
        baseLines.push('', `_(Please check attached PDF: ${filename})_`);
        showToast('PDF Downloaded', `${whatsappCloudError ? `${whatsappCloudError}. ` : ''}${filename} saved locally.`, 'info');
    }

    const waUrl = `https://wa.me/${waPhone}?text=${encodeURIComponent(baseLines.join('\n'))}`;
    if (waWin && !waWin.closed) {
        waWin.location.href = waUrl;
    } else {
        window.open(waUrl, '_blank', 'noopener');
    }
};

window.checkWhatsAppSetupStatus = async function () {
    try {
        const res = await fetch('/api/rx-pdf?status=1');
        if (!res.ok) {
            showToast('Endpoint Error', `/api/rx-pdf returned HTTP ${res.status}. Deploy via Cloudflare Pages.`, 'error');
            return;
        }
        const st = await res.json();
        window.__ayukerWhatsAppCloudReady = Boolean(st?.whatsappCloudReady);
        if (!st.kvReady) {
            showToast('KV Not Bound', 'Bind RX_PDF_STORE in Cloudflare Pages → Settings → Functions → Bindings & Retry deploy.', 'warning');
            return;
        }
        if (!st.whatsappCloudReady) {
            showToast('API Keys Not Active', 'KV is Ready! Add Meta (WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID) or Twilio keys in Cloudflare Settings → Retry deploy.', 'warning');
            return;
        }
        if (st.provider === 'twilio' && !st.twilioTemplateReady) {
            showToast('⚠️ Twilio Trial Needs Template', 'Twilio connected, but TWILIO_CONTENT_SID is not set. Free Trial blocks custom messages without ContentSid or switching to Meta Free Test API.', 'warning');
            return;
        }
        showToast('✅ WhatsApp Ready', `Connected: KV (${st.kvReady}) + Provider: ${String(st.provider || '').toUpperCase()}.`, 'success');
    } catch (err) {
        showToast('Check Failed', err?.message || 'Could not reach /api/rx-pdf.', 'error');
    }
};

window.downloadInvoicePdf = function (invoiceId) {
    const inv = cachedInvoices.find(i => i.id === invoiceId);
    if (!inv) {
        showToast('Invoice Not Found', 'Refresh and try again.', 'warning');
        return;
    }
    if (!window.jspdf?.jsPDF) {
        showToast('PDF Unavailable', 'jsPDF could not load; check internet connection.', 'warning');
        return;
    }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();

    doc.setFillColor(15, 47, 38);
    doc.rect(0, 0, pageW, 84, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(18);
    doc.text(String(inv.clinicName || 'Ayuker Clinic'), 42, 40);
    doc.setFontSize(10);
    doc.text(`INVOICE: ${inv.invoiceNumber || inv.id}`, 42, 60);
    doc.text(`Date: ${inv.date || ''}`, pageW - 140, 60);

    let y = 114;
    doc.setTextColor(20, 30, 35);
    doc.setFontSize(11);
    doc.text(`Patient: ${inv.patientName || 'Patient'}`, 42, y);
    doc.text(`Status: ${String(inv.paymentStatus || 'unpaid').toUpperCase()}`, 340, y);
    y += 18;
    doc.text(`Doctor: Dr. ${inv.doctorName || 'Doctor'}`, 42, y);
    if (inv.paymentMethod) doc.text(`Method: ${String(inv.paymentMethod).toUpperCase()}`, 340, y);

    y += 28;
    doc.setFontSize(10);
    doc.text('Description', 42, y);
    doc.text('Qty', 340, y);
    doc.text('Rate', 400, y);
    doc.text('Amount', 480, y);
    y += 8;
    doc.line(42, y, pageW - 42, y);
    y += 16;

    (inv.items || []).forEach(it => {
        doc.text(String(it.label || 'Service'), 42, y);
        doc.text(String(it.qty || 1), 340, y);
        doc.text(`Rs.${Number(it.unitPrice || 0).toFixed(2)}`, 400, y);
        doc.text(`Rs.${Number(it.total || 0).toFixed(2)}`, 480, y);
        y += 18;
    });

    y += 10;
    doc.line(320, y, pageW - 42, y);
    y += 18;
    doc.text(`Subtotal: Rs.${Number(inv.subtotal || 0).toFixed(2)}`, 360, y);
    y += 15;
    if (Number(inv.discount) > 0) {
        doc.text(`Discount: -Rs.${Number(inv.discount).toFixed(2)}`, 360, y);
        y += 15;
    }
    if (Number(inv.taxAmount) > 0) {
        doc.text(`Tax (${inv.taxPercent || 0}%): Rs.${Number(inv.taxAmount).toFixed(2)}`, 360, y);
        y += 15;
    }
    doc.setFontSize(12);
    doc.text(`Grand Total: Rs.${Number(inv.totalAmount || 0).toFixed(2)}`, 360, y);

    doc.save(`${inv.invoiceNumber || 'Invoice'}.pdf`);
    showToast('Receipt Downloaded', 'Invoice PDF saved to your device.', 'success');
};

window.openRescheduleModal = function (apptId) {
    const appt = cachedAppointments.find(a => a.id === apptId);
    if (!appt) {
        showToast('Not Found', 'Appointment details could not be loaded.', 'error');
        return;
    }
    const idEl = document.getElementById('reschedApptId');
    const docEl = document.getElementById('reschedDoctor');
    const dateEl = document.getElementById('reschedDate');
    const timeEl = document.getElementById('reschedTime');
    if (idEl) idEl.value = appt.id;
    if (docEl) {
        const activeDocs = (cachedDoctors || []).filter(d => d.status !== 'inactive' && d.roleVerified === true);
        docEl.innerHTML = activeDocs.map(d =>
            `<option value="${escapeHtml(d.id)}">Dr. ${escapeHtml(d.name)} (${escapeHtml(d.specialty || d.specialization || 'General')})</option>`
        ).join('');
        if (appt.doctorId) docEl.value = appt.doctorId;
    }
    if (dateEl) {
        dateEl.min = getLocalDateString();
        dateEl.value = appt.date || getLocalDateString();
    }
    if (timeEl) timeEl.value = appt.time || '10:00';
    openModal('rescheduleModal');
};

window.saveReschedule = async function () {
    const apptId = document.getElementById('reschedApptId')?.value;
    const date = document.getElementById('reschedDate')?.value;
    const time = document.getElementById('reschedTime')?.value;
    const docSelect = document.getElementById('reschedDoctor');
    if (!apptId || !date || !time || !window.db) {
        showToast('Missing Details', 'Please choose both date and time.', 'warning');
        return;
    }

    const appt = cachedAppointments.find(a => a.id === apptId);
    if (!appt) return;
    const today = getLocalDateString();
    if (date < today || new Date(`${date}T${time}`) <= new Date()) {
        showToast('Invalid Time', 'Choose a future date and time.', 'warning');
        return;
    }

    const canChangeDoctor = docSelect && (currentAccountRole === 'admin' || currentRole === 'receptionist') && docSelect.value;
    const newDoctorId = canChangeDoctor ? docSelect.value : appt.doctorId;
    const newDoctorObj = (cachedDoctors || []).find(d => d.id === newDoctorId);
    const newSlotId = `${newDoctorId}_${date}_${time}`;

    try {
        await window.db.runTransaction(async transaction => {
            const apptRef = window.db.collection('appointments').doc(apptId);
            const apptSnap = await transaction.get(apptRef);
            if (!apptSnap.exists) throw new Error('missing-appt');
            const oldData = apptSnap.data() || {};
            const oldSlotId = oldData.slotId;

            if (newSlotId !== oldSlotId) {
                const newSlotRef = window.db.collection('appointment_slots').doc(newSlotId);
                const newSlotSnap = await transaction.get(newSlotRef);
                if (newSlotSnap.exists) throw new Error('appointment-slot-taken');
                if (oldSlotId) {
                    transaction.delete(window.db.collection('appointment_slots').doc(oldSlotId));
                }
                transaction.set(newSlotRef, {
                    doctorId: newDoctorId,
                    date,
                    time,
                    appointmentId: apptId,
                    createdAt: firebase.firestore.FieldValue.serverTimestamp()
                });
            }

            const patch = {
                date,
                time,
                slotId: newSlotId,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            };
            if (canChangeDoctor && newDoctorObj) {
                patch.doctorId = newDoctorId;
                patch.doctorName = newDoctorObj.name || oldData.doctorName || '';
                patch.department = newDoctorObj.specialty || newDoctorObj.specialization || oldData.department || '';
            }
            transaction.update(apptRef, patch);
        });

        if (bookPhone && userUid && !bookingProfile?.phone) {
            window.db.collection('users').doc(userUid).update({
                phone: bookPhone,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            }).catch(() => {});
        }

        await window.createNotification({
            patientUid: appt.patientUid || '',
            doctorId: newDoctorId || '',
            targetRole: 'admin',
            title: '📅 Appointment Rescheduled',
            message: `${appt.patientName || 'Patient'} rescheduled with Dr. ${newDoctorObj?.name || appt.doctorName || 'Doctor'} to ${date} at ${time}.`,
            type: 'booking'
        });
        logActivity(currentUserData?.uid, `RESCHEDULE_APPOINTMENT: ${apptId} -> ${date} ${time}`, currentAccountRole || currentRole);
        showToast('Rescheduled', `Appointment moved to ${date} at ${time}.`, 'success');
        closeModal('rescheduleModal');
    } catch (e) {
        if (e.message === 'appointment-slot-taken') {
            showToast('Slot Taken', 'That doctor slot is already booked. Pick another time.', 'warning');
        } else {
            showToast('Error', e.message || 'Could not reschedule appointment.', 'error');
        }
    }
};

window.updateDoctorAvailabilityStatus = async function (status) {
    ['doctorStatusToggle', 'overviewDoctorStatusToggle'].forEach(selId => {
        const el = document.getElementById(selId);
        if (el) el.value = status;
    });
    if (!window.db || !currentUserData?.uid) return;
    try {
        await window.db.collection('doctors_info').doc(currentUserData.uid).update({
            availabilityStatus: status,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        const label = status === 'busy' ? 'In Session / Busy' : status === 'break' ? 'On Break' : 'Available';
        showToast('Status Updated', `Your live status is now ${label}.`, 'success');
    } catch (e) {
        showToast('Update Failed', e.message || 'Could not update status.', 'error');
    }
};

window.applyConsultationTemplate = function (key) {
    const templates = {
        viral_fever: {
            diagnosis: 'Acute Viral Fever',
            tests: 'CBC, Malaria / Dengue NS1 (if fever persists > 3 days)',
            followUpDays: 3,
            notes: 'Maintain plenty of oral fluids / ORS. Tepid sponging if fever > 101°F. Take adequate rest.',
            meds: [
                { name: 'Dolo 650', strength: '650 mg', dosage: '1 tablet', frequency: '1-0-1 / SOS', timing: 'After food', days: '3', instructions: 'Take for fever > 100°F' },
                { name: 'Pan-D', strength: '40 mg + 30 mg', dosage: '1 capsule', frequency: '1-0-0 / OD', timing: 'Before food', days: '5', instructions: 'Before breakfast' }
            ]
        },
        urti: {
            diagnosis: 'Upper Respiratory Tract Infection (URTI)',
            tests: 'None required initially unless symptoms worsen',
            followUpDays: 5,
            notes: 'Warm saline gargles twice daily. Steam inhalation. Avoid chilled drinks.',
            meds: [
                { name: 'Montair LC', strength: '10 mg + 5 mg', dosage: '1 tablet', frequency: '0-0-1 / HS', timing: 'After food', days: '5', instructions: 'At bedtime' },
                { name: 'Dolo 650', strength: '650 mg', dosage: '1 tablet', frequency: '1-0-1 / SOS', timing: 'After food', days: '3', instructions: 'For body ache or fever' }
            ]
        },
        gastritis: {
            diagnosis: 'Acute Gastritis / GERD',
            tests: 'LFT / Ultrasound Abdomen (if persistent)',
            followUpDays: 7,
            notes: 'Avoid spicy, oily foods, tea/coffee on empty stomach. Eat small frequent meals and avoid lying down for 2 hours after dinner.',
            meds: [
                { name: 'Pan 40', strength: '40 mg', dosage: '1 tablet', frequency: '1-0-0 / OD', timing: 'Before food', days: '14', instructions: '30 mins before breakfast' },
                { name: 'Digene', strength: '10 ml', dosage: '2 tsp', frequency: '0-1-1', timing: 'After food', days: '7', instructions: 'After lunch and dinner if bloated' }
            ]
        },
        htn: {
            diagnosis: 'Essential Hypertension — Routine Review',
            tests: 'Serum Creatinine, Electrolytes, Lipid Profile, ECG',
            followUpDays: 30,
            notes: 'Low salt diet (< 5g/day). Daily 30-min brisk walk. Monitor home BP twice weekly and maintain log.',
            meds: [
                { name: 'Telma 40', strength: '40 mg', dosage: '1 tablet', frequency: '1-0-0 / OD', timing: 'After food', days: '30', instructions: 'Continue morning dose daily' }
            ]
        }
    };

    const tpl = templates[key];
    if (!tpl) return;
    const diagEl = document.getElementById('prescDiagnosis');
    const testsEl = document.getElementById('prescTests');
    const followEl = document.getElementById('prescFollowUp');
    const notesEl = document.getElementById('prescNotes');
    if (diagEl) diagEl.value = tpl.diagnosis;
    if (testsEl) testsEl.value = tpl.tests;
    if (notesEl) notesEl.value = tpl.notes;
    if (followEl) {
        const dt = new Date();
        dt.setDate(dt.getDate() + tpl.followUpDays);
        followEl.value = getLocalDateString(dt);
    }

    const medList = document.getElementById('medicinesList');
    if (medList) {
        medList.innerHTML = '';
        tpl.meds.forEach(m => {
            medList.insertAdjacentHTML('beforeend', createMedicineEntryMarkup());
            const row = medList.lastElementChild;
            if (!row) return;
            const nameInput = row.querySelector('.med-name');
            if (nameInput) {
                nameInput.value = m.name;
                window.onMedicineNameInput(nameInput, true);
            }
            const strEl = row.querySelector('.med-strength');
            const dosEl = row.querySelector('.med-dosage');
            const frqEl = row.querySelector('.med-frequency');
            const timEl = row.querySelector('.med-timing');
            const dayEl = row.querySelector('.med-days');
            const insEl = row.querySelector('.med-instructions');
            if (strEl && !strEl.value) strEl.value = m.strength;
            if (dosEl) dosEl.value = m.dosage;
            if (frqEl) frqEl.value = m.frequency;
            if (timEl) timEl.value = m.timing;
            if (dayEl) dayEl.value = m.days;
            if (insEl) insEl.value = m.instructions;
        });
    }
    showToast('Template Loaded', `${tpl.diagnosis} template applied. Adjust doses as needed.`, 'success');
};

let activeSpeechRecognition = null;
window.toggleVoiceDictation = function () {
    const btn = document.getElementById('voiceDictateBtn');
    const notesEl = document.getElementById('prescNotes');
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
        showToast('Not Supported', 'Browser voice dictation requires Chrome or Edge.', 'warning');
        return;
    }

    if (activeSpeechRecognition) {
        activeSpeechRecognition.stop();
        activeSpeechRecognition = null;
        if (btn) btn.textContent = '🎙️ Voice Dictate';
        return;
    }

    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = event => {
        if (!notesEl) return;
        let transcript = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
            if (event.results[i].isFinal) transcript += event.results[i][0].transcript + ' ';
        }
        if (transcript.trim()) {
            notesEl.value = (notesEl.value ? notesEl.value.trim() + ' ' : '') + transcript.trim();
        }
    };
    rec.onerror = () => {
        activeSpeechRecognition = null;
        if (btn) btn.textContent = '🎙️ Voice Dictate';
    };
    rec.onend = () => {
        activeSpeechRecognition = null;
        if (btn) btn.textContent = '🎙️ Voice Dictate';
    };
    activeSpeechRecognition = rec;
    rec.start();
    if (btn) btn.textContent = '⏹️ Stop Dictating...';
    showToast('Listening', 'Speak clinical advice or diet notes clearly into your mic.', 'info');
};

window.filterPatientDoctors = function () {
    const query = (document.getElementById('patDocSearch')?.value || '').trim().toLowerCase();
    const spec = (document.getElementById('patDocSpecFilter')?.value || '').trim().toLowerCase();
    document.querySelectorAll('#specialtyChipRow .specialty-chip').forEach(btn => {
        const btnSpec = (btn.getAttribute('onclick') || '').match(/'([^']*)'/)?.[1] || '';
        btn.classList.toggle('is-active', btnSpec === spec);
    });
    document.querySelectorAll('#doctorsList .doc-card').forEach(card => {
        const text = card.textContent.toLowerCase();
        const cardSpec = (card.dataset.specialty || '').toLowerCase();
        const matchesQuery = !query || text.includes(query);
        const matchesSpec = !spec || cardSpec === spec;
        card.style.display = matchesQuery && matchesSpec ? '' : 'none';
    });
};

window.selectSpecialtyChip = function (specLower) {
    const select = document.getElementById('patDocSpecFilter');
    if (select) select.value = specLower || '';
    document.querySelectorAll('#specialtyChipRow .specialty-chip').forEach(btn => {
        const btnSpec = (btn.getAttribute('onclick') || '').match(/'([^']*)'/)?.[1] || '';
        btn.classList.toggle('is-active', btnSpec === (specLower || ''));
    });
    window.filterPatientDoctors();
};

window.filterPatientRecords = function () {
    const query = (document.getElementById('patRxSearch')?.value || '').trim().toLowerCase();
    document.querySelectorAll('#myRecordsList .rx-pad').forEach(pad => {
        pad.style.display = !query || pad.textContent.toLowerCase().includes(query) ? '' : 'none';
    });
};

window.printLatestPatientRx = function () {
    const latest = sortRecordsNewestFirst(cachedRecords)[0];
    if (!latest) {
        showToast('No Prescription Yet', 'Your doctor has not issued a prescription yet.', 'info');
        return;
    }
    if (!document.getElementById(`prescription-${latest.id}`)) {
        switchTab('myRecords');
        window.setTimeout(() => printPatientPrescription(latest.id), 150);
    } else {
        printPatientPrescription(latest.id);
    }
};

window.printPrescriptionByApptId = async function (apptId) {
    let rec = cachedRecords.find(r => r.appointmentId === apptId);
    if (!rec && window.db) {
        try {
            const snap = await window.db.collection('medical_records').where('appointmentId', '==', apptId).limit(1).get();
            if (!snap.empty) {
                rec = { id: snap.docs[0].id, ...snap.docs[0].data() };
                cachedRecords = [rec, ...cachedRecords.filter(r => r.id !== rec.id)];
                renderDoctorPrescriptionsList(cachedRecords);
            }
        } catch (e) {
            console.warn('Could not load prescription by appointment:', e);
        }
    }
    if (!rec) {
        showToast('No Rx Found', 'No prescription has been saved for this appointment yet.', 'warning');
        return;
    }
    if (!document.getElementById(`prescription-${rec.id}`)) {
        switchTab('prescriptions');
        window.setTimeout(() => printPatientPrescription(rec.id), 180);
    } else {
        printPatientPrescription(rec.id);
    }
};

window.openQuickRxModal = function () {
    const activeAppt =
        cachedAppointments.find(a => a.status === 'in-consultation' || a.status === 'in-progress') ||
        cachedAppointments.find(a => a.status === 'waiting') ||
        cachedAppointments.find(a => a.status === 'pending');

    if (activeAppt) {
        window.openPrescriptionModalById(activeAppt.id);
        return;
    }
    if (currentRole === 'receptionist' || currentAccountRole === 'admin') {
        showToast('Queue Empty', 'Register a walk-in or select an appointment first to write an Rx.', 'info');
        switchTab('walkIn');
    } else {
        showToast('Queue Empty', 'No waiting patient in queue. Select a patient from My Appointments or wait for check-in.', 'info');
        switchTab('myAppointments');
    }
};

// =============================================
// 11. FLOATING INFO POPOVER FOR AI FEATURES
// =============================================
(function bindAiInfoPopovers() {
    if (window.__ayukerAiTipBound) return;
    window.__ayukerAiTipBound = true;

    let pinnedTrigger = null;

    function getPopover() {
        let box = document.getElementById('aiInfoPopover');
        if (!box) {
            box = document.createElement('div');
            box.id = 'aiInfoPopover';
            box.className = 'ai-info-popover';
            box.setAttribute('role', 'tooltip');
            box.hidden = true;
            document.body.appendChild(box);
        }
        return box;
    }

    function hidePopover() {
        const box = document.getElementById('aiInfoPopover');
        if (box) box.hidden = true;
        if (pinnedTrigger) {
            pinnedTrigger.classList.remove('is-open');
            pinnedTrigger = null;
        }
    }

    function showPopoverFor(trigger) {
        const tip = trigger?.getAttribute('data-ai-tip');
        if (!tip) return;
        const title = trigger.getAttribute('data-ai-title') || 'How it helps';
        const box = getPopover();
        box.innerHTML = `<strong>${escapeHtml(title)}</strong>${escapeHtml(tip)}`;
        box.hidden = false;

        const rect = trigger.getBoundingClientRect();
        const boxRect = box.getBoundingClientRect();
        const pad = 10;

        let left = rect.left + (rect.width / 2) - (boxRect.width / 2);
        left = Math.max(pad, Math.min(left, window.innerWidth - boxRect.width - pad));

        let top = rect.top - boxRect.height - 8;
        if (top < pad) {
            top = Math.min(window.innerHeight - boxRect.height - pad, rect.bottom + 8);
        }
        box.style.left = `${Math.round(left)}px`;
        box.style.top = `${Math.round(top)}px`;
    }

    document.addEventListener('mouseover', (e) => {
        const trigger = e.target.closest?.('.ai-info-tip');
        if (trigger) showPopoverFor(trigger);
    });

    document.addEventListener('mouseout', (e) => {
        const trigger = e.target.closest?.('.ai-info-tip');
        if (trigger && trigger !== pinnedTrigger) hidePopover();
    });

    document.addEventListener('focusin', (e) => {
        const trigger = e.target.closest?.('.ai-info-tip');
        if (trigger) showPopoverFor(trigger);
    });

    document.addEventListener('focusout', (e) => {
        const trigger = e.target.closest?.('.ai-info-tip');
        if (trigger && trigger !== pinnedTrigger) hidePopover();
    });

    document.addEventListener('click', (e) => {
        const trigger = e.target.closest?.('.ai-info-tip');
        if (trigger) {
            e.preventDefault();
            e.stopPropagation();
            if (pinnedTrigger === trigger) {
                hidePopover();
            } else {
                hidePopover();
                pinnedTrigger = trigger;
                trigger.classList.add('is-open');
                showPopoverFor(trigger);
            }
            return;
        }
        if (pinnedTrigger) hidePopover();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') hidePopover();
    });
})();