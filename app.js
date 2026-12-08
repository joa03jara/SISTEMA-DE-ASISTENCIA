const STORAGE_KEY = "registro_curso_v1"; // se usa solo para migrar datos viejos una vez
function academicSettings() {
  return { parciales: 1, recuperatorios: true, integrador: true, minima: 6, asistencia: true, faltas: 5, ...currentCourse().academicSettings };
}
function attendanceLimitLabel() {
  const c = academicSettings();
  return c.asistencia ? `Límite: ${c.faltas} faltas` : "Asistencia no obligatoria";
}

const firebaseConfig = {
  apiKey: "AIzaSyD5epR2sf2Zw78330fCPOgDGTzeHi5KJVI",
  authDomain: "registro-de-curso.firebaseapp.com",
  projectId: "registro-de-curso",
  storageBucket: "registro-de-curso.firebasestorage.app",
  messagingSenderId: "539537852895",
  appId: "1:539537852895:web:b75bc84abf04ff7c719c6a",
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

// Permite que seguir funcionando sin señal (guarda una copia local para consultar/editar offline)
db.enablePersistence({ synchronizeTabs: true }).catch(() => { /* ya estaba habilitado o el navegador no lo soporta */ });

function emptyCourseData() {
  return { students: [], groups: [], attendance: {}, tps: [], submissions: {}, maxGroupSize: 4, grades: {} };
}

function defaultData() {
  const firstCourseId = 1;
  return {
    version: 2,
    nextId: 2,
    currentCourseId: firstCourseId,
    courses: [{ id: firstCourseId, name: "Mi curso" }],
    courseData: { [firstCourseId]: emptyCourseData() },
  };
}

// Migracion: si en este dispositivo habia datos guardados de la version vieja (antes de Firebase),
// los convertimos al formato con cursos para no perderlos.
function migrateLegacyLocalData() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  let parsed;
  try { parsed = JSON.parse(raw); } catch (e) { return null; }
  if (!parsed) return null;

  if (parsed.version === 2) return parsed;

  const firstCourseId = parsed.nextId ? parsed.nextId + 1 : 1;
  return {
    version: 2,
    nextId: firstCourseId + 1,
    currentCourseId: firstCourseId,
    courses: [{ id: firstCourseId, name: "Mi curso" }],
    courseData: {
      [firstCourseId]: {
        students: parsed.students || [],
        groups: parsed.groups || [],
        attendance: parsed.attendance || {},
        tps: parsed.tps || [],
        submissions: parsed.submissions || {},
        maxGroupSize: parsed.maxGroupSize || 4,
      },
    },
  };
}

let data = null;
let currentUser = null;
let view = "alumnos";
let selectedPick = [];
window.getSelectedPick = () => selectedPick; // util interno, no afecta la app

function currentCourse() {
  return data.courseData[data.currentCourseId];
}
window.currentCourse = currentCourse;

function newId() { return data.nextId++; }

function docRef(uid) {
  return db.collection("users").doc(uid).collection("appData").doc("main");
}

async function saveData() {
  window.data = data;
  if (!currentUser) return;
  try {
    await docRef(currentUser.uid).set(data);
  } catch (e) {
    showToast("No se pudo guardar (revisa la conexion). Se reintentara solo.", "error");
  }
}

async function loadDataForUser(user) {
  currentUser = user;
  const ref = docRef(user.uid);
  try {
    const snap = await ref.get();
    if (snap.exists) {
      data = snap.data();
    } else {
      // Primera vez que este usuario entra: intenta traer datos viejos de este dispositivo, si habia
      data = migrateLegacyLocalData() || defaultData();
      await ref.set(data);
    }
  } catch (e) {
    // Sin conexion la primera vez que se abre en un dispositivo nuevo: no hay nada que mostrar todavia
    data = migrateLegacyLocalData() || defaultData();
  }
  window.data = data;
  document.getElementById("user-email-note").textContent = user.email;
  showApp();
}

function showApp() {
  document.getElementById("loading-screen").classList.add("hidden");
  document.getElementById("login-screen").classList.add("hidden");
  document.getElementById("app-root").classList.remove("hidden");
  renderCourseSelect();
  switchView("alumnos");
}

function showLogin() {
  document.getElementById("loading-screen").classList.add("hidden");
  document.getElementById("app-root").classList.add("hidden");
  document.getElementById("login-screen").classList.remove("hidden");
}

document.getElementById("btn-login").addEventListener("click", debounceClick(async () => {
  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value;
  const errorEl = document.getElementById("login-error");
  errorEl.textContent = "";
  if (!email || !password) { errorEl.textContent = "Completa el email y la contrasena."; return; }
  try {
    await auth.signInWithEmailAndPassword(email, password);
  } catch (e) {
    errorEl.textContent = "Email o contrasena incorrectos.";
  }
}));

document.getElementById("login-password").addEventListener("keydown", e => {
  if (e.key === "Enter") document.getElementById("btn-login").click();
});

document.getElementById("btn-logout").addEventListener("click", async () => {
  const ok = await showConfirm("Cerrar sesion?");
  if (!ok) return;
  await auth.signOut();
});

auth.onAuthStateChanged(user => {
  if (user) {
    loadDataForUser(user);
  } else {
    currentUser = null;
    data = null;
    showLogin();
  }
});

function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map(w => w[0].toUpperCase()).join("");
}

function statusLabel(status) {
  if (status === "al_dia") return "Al dia";
  if (status === "riesgo") return "En riesgo";
  return "Libre";
}

function faltasFor(studentId) {
  let count = 0;
  Object.values(currentCourse().attendance).forEach(day => {
    if (day[studentId] === false) count++;
  });
  return count;
}

function statusFor(faltas) {
  const c = academicSettings();
  if (c.asistencia && faltas >= c.faltas) return "libre";
  return "al_dia";
}

// Estado de TP con conteo: "4/4 al dia", "Debe 1 (3/4)", "Sin entregas (0/4)"
function tpStatusLabel(s) {
  if (s.tpTotal === 0) return "Sin TPs";
  if (s.tpStatus === "al_dia") return `Al dia ${s.tpDone}/${s.tpTotal}`;
  if (s.tpStatus === "parcial") return `Debe ${s.tpTotal - s.tpDone} (${s.tpDone}/${s.tpTotal})`;
  return `Sin entregas 0/${s.tpTotal}`;
}

function tpPillClass(s) {
  if (s.tpStatus === "al_dia") return "al_dia";
  if (s.tpStatus === "parcial") return "riesgo";
  return "libre";
}

function tpPill(s) {
  return `<span class="status-pill ${tpPillClass(s)}" title="Entrego ${s.tpDone} de ${s.tpTotal} TP">${tpStatusLabel(s)}</span>`;
}

function groupNameFor(student) {
  const g = currentCourse().groups.find(g => g.id === student.groupId);
  return g ? g.name : null;
}

function studentsWithInfo() {
  return currentCourse().students
    .map(s => {
      const faltas = faltasFor(s.id);
      const tps = currentCourse().tps.map(tp => ({
        tp_id: tp.id,
        tp_name: tp.name,
        submitted: !!(currentCourse().submissions[tp.id] && currentCourse().submissions[tp.id][s.id]),
      }));
      const tpDone = tps.filter(t => t.submitted).length;
      const tpTotal = tps.length;
      const tpStatus = (tpTotal === 0 || tpDone === tpTotal) ? "al_dia" : tpDone > 0 ? "parcial" : "sin_entregas";
      return {
        ...s,
        faltas,
        status: statusFor(faltas),
        tpStatus,
        tpDone,
        tpTotal,
        group_name: groupNameFor(s),
        tps,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

// Escapa texto del usuario antes de meterlo en el HTML (nombres con <, & o comillas)
function esc(str) {
  return String(str ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function emptyState(msg) { return `<div class="empty-state">${msg}</div>`; }

// Evita que un doble toque / doble clic dispare la accion dos veces
function debounceClick(fn, delay = 500) {
  let last = 0;
  return function (...args) {
    const now = Date.now();
    if (now - last < delay) return;
    last = now;
    fn.apply(this, args);
  };
}

function nameTaken(list, name, excludeId = null) {
  const n = name.trim().toLowerCase();
  return list.some(item => item.id !== excludeId && item.name.trim().toLowerCase() === n);
}

// ---------- Iconos SVG (inline, sin depender de internet) ----------

const ICON_CHECK = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="4.5 12.5 9.5 17.5 19.5 6.5"/></svg>';
const ICON_X = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>';
const ICON_TRASH = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 7 20 7"/><path d="M6.5 7V5a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 17.5 5v2"/><path d="M6.5 7l1 12.5A1.5 1.5 0 0 0 9 21h6a1.5 1.5 0 0 0 1.5-1.5L17.5 7"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>';

const ICON_PENCIL = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>';

// ---------- Notificaciones propias (reemplazan alert / confirm) ----------

function showToast(message, type = "success") {
  const container = document.getElementById("toast-container");
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  (window.requestAnimationFrame || function (cb) { setTimeout(cb, 16); })(() => toast.classList.add("show"));
  setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.remove(), 250);
  }, 3200);
}

function showConfirm(message, okLabel = "Eliminar") {
  return new Promise(resolve => {
    const overlay = document.getElementById("confirm-overlay");
    document.getElementById("confirm-message").textContent = message;
    const okBtn = document.getElementById("confirm-ok");
    const cancelBtn = document.getElementById("confirm-cancel");
    okBtn.textContent = okLabel;
    overlay.classList.remove("hidden");

    function cleanup(result) {
      overlay.classList.add("hidden");
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      overlay.removeEventListener("click", onOverlay);
      resolve(result);
    }
    function onOk() { cleanup(true); }
    function onCancel() { cleanup(false); }
    function onOverlay(e) { if (e.target === overlay) cleanup(false); }

    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
    overlay.addEventListener("click", onOverlay);
  });
}



// ---------- Navigation ----------

document.querySelectorAll(".nav-item[data-view]").forEach(btn => {
  btn.addEventListener("click", () => {
    switchView(btn.dataset.view);
    closeMobileMenu();
  });
});

function openMobileMenu() {
  document.getElementById("app-root").classList.add("menu-open");
}
function closeMobileMenu() {
  document.getElementById("app-root").classList.remove("menu-open");
}
document.getElementById("hamburger-btn").addEventListener("click", openMobileMenu);
document.getElementById("sidebar-backdrop").addEventListener("click", closeMobileMenu);

const titles = {
  panel: ["Resumen del curso", "A quien tenes que prestarle atencion hoy"],
  alumnos: ["Alumnos", "Registro, calificaciones y seguimiento del curso"],
  asistencia: ["Asistencia", "Tomar lista por fecha y ver el historial"],
  tps: ["Actividades", "Marca entregas por grupo o individuales"],
  notas: ["Notas", "Cargar parciales y proyecto integrador"],
  grupos: ["Actividades", "Arma y edita los grupos del curso"],
};

function switchView(v) {
  if (v === "panel" || v === "notas") v = "alumnos";
  view = v;
  window.scrollTo(0, 0);
  document.querySelectorAll(".nav-item").forEach(b => b.classList.toggle("active", b.dataset.view === (v === "grupos" ? "tps" : v)));
  document.querySelectorAll(".view").forEach(el => el.classList.add("hidden"));
  document.getElementById(`view-${v}`).classList.remove("hidden");
  document.getElementById("view-title").textContent = titles[v][0];
  document.getElementById("view-sub").textContent = titles[v][1];

  if (v === "panel") renderPanel();
  if (v === "alumnos") renderStudentsTable();
  if (v === "asistencia") renderAttendance();
  if (v === "tps") renderTpList();
  if (v === "notas") renderNotas();
  if (v === "grupos") { selectedPick = []; syncGroupSizeUI(); renderGroupPicker(); renderGroupList(); }
}

function syncGroupSizeUI() {
  const select = document.getElementById("max-group-size");
  select.value = String(currentCourse().maxGroupSize);
  document.getElementById("group-size-hint").textContent = `Elegi hasta ${currentCourse().maxGroupSize} integrante${currentCourse().maxGroupSize === 1 ? "" : "s"} para el nuevo grupo.`;
}

document.getElementById("max-group-size").addEventListener("change", e => {
  currentCourse().maxGroupSize = Number(e.target.value);
  selectedPick = selectedPick.slice(0, currentCourse().maxGroupSize);
  saveData();
  document.getElementById("group-size-hint").textContent = `Elegi hasta ${currentCourse().maxGroupSize} integrante${currentCourse().maxGroupSize === 1 ? "" : "s"} para el nuevo grupo.`;
  renderGroupPicker();
});

// ---------- Panel ----------

function renderPanel() {
  const students = studentsWithInfo();
  const total = students.length;
  const conditions = students.map(gradeInfo);
  const al_dia = conditions.filter(s => s.cat === "regular").length;
  const libre = conditions.filter(s => s.cat === "libre").length;

  const ICON_USERS = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><circle cx="16.5" cy="9" r="2.3"/><path d="M3.5 20c0-3.3 2.5-6 6-6s6 2.7 6 6"/><path d="M14.5 14.3c2.2.3 3.9 2.3 3.9 4.7"/></svg>';
  const ICON_CHECK_CIRCLE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M8 12.3l2.6 2.6L16.2 9"/></svg>';
  const ICON_CLOCK = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>';
  const ICON_X_CIRCLE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><line x1="9.2" y1="9.2" x2="14.8" y2="14.8"/><line x1="14.8" y1="9.2" x2="9.2" y2="14.8"/></svg>';

  document.getElementById("stat-grid").innerHTML = `
    <div class="stat-card" data-idx="01"><div class="stat-icon">${ICON_USERS}</div><div><p class="stat-label">Alumnos</p><p class="stat-value">${total}</p></div></div>
    <div class="stat-card success" data-idx="02"><div class="stat-icon">${ICON_CHECK_CIRCLE}</div><div><p class="stat-label">Regulares</p><p class="stat-value">${al_dia}</p></div></div>
    <div class="stat-card danger" data-idx="04"><div class="stat-icon">${ICON_X_CIRCLE}</div><div><p class="stat-label">Libres</p><p class="stat-value">${libre}</p></div></div>
  `;
  renderPanelTable(students);
}

// El Panel es solo un resumen: muestra a quien hay que mirar hoy. El detalle vive en cada seccion.
const ATTENTION_MAX = 8;

function attentionCard(title, hint, items, rowHtml) {
  return `<div class="card attention-card">
    <div class="card-head attention-head"><h2>${title}</h2><span class="attention-count ${items.length ? "" : "ok"}">${items.length ? items.length : "Todo en orden"}</span></div>
    <p class="muted small" style="padding: 10px 20px 0;">${hint}</p>
    <div class="attention-list">${items.length ? items.slice(0, ATTENTION_MAX).map(rowHtml).join("") : '<p class="muted small" style="padding: 10px 2px;">Nada para revisar.</p>'}
      ${items.length > ATTENTION_MAX ? `<p class="muted small" style="padding: 10px 8px 2px;">y ${items.length - ATTENTION_MAX} mas...</p>` : ""}</div>
  </div>`;
}

// Cuantas clases del curso tiene registradas cada alumno. Los que se sumaron despues arrancan con registro tarde.
function attendanceCoverage(studentId) {
  const att = currentCourse().attendance;
  const dates = Object.keys(att).sort();
  const registered = dates.filter(d => Object.prototype.hasOwnProperty.call(att[d], studentId));
  const first = registered[0] || null;
  const missingBefore = first ? dates.filter(d => d < first).length : dates.length;
  const missingAfter = first ? dates.filter(d => d > first && !registered.includes(d)).length : 0;
  return { total: dates.length, registered: registered.length, first, missingBefore, missingAfter, missing: dates.length - registered.length };
}

function renderPanelTable(students) {
  const box = document.getElementById("panel-attention");
  if (!students.length) { box.innerHTML = emptyState("Todavia no cargaste alumnos. Anda a la seccion Alumnos para empezar."); return; }

  const row = (s, right) => `<div class="attention-row" onclick="openProfile(${s.id})">
    <div class="name-cell"><div class="avatar ${s.status}">${initials(s.name)}</div>${esc(s.name)}</div>
    <div>${right}</div></div>`;

  const porFaltas = students.filter(s => s.status !== "al_dia").sort((x, y) => y.faltas - x.faltas);
  const conAlerta = students.map(s => ({ s, gi: gradeInfo(s) })).filter(x => x.gi.alerta);
  const allDates = Object.keys(currentCourse().attendance).sort();
  const dates = pageSlice("dates", allDates, renderAttendanceHistory, 0);
  const sinRegistro = students.map(s => ({ s, cov: attendanceCoverage(s.id) })).filter(x => x.cov.missing > 0).sort((x, y) => y.cov.missing - x.cov.missing);
  const tpsPend = students.filter(s => s.tpTotal > 0 && s.tpStatus !== "al_dia").sort((x, y) => (x.tpDone - x.tpTotal) - (y.tpDone - y.tpTotal));

  box.innerHTML = `<div class="attention-grid">
    ${attentionCard("Faltas", `${attendanceLimitLabel()}. Se cargan en Asistencia.`, porFaltas,
      s => row(s, `<span class="status-pill ${s.status}">${s.faltas} falta${s.faltas === 1 ? "" : "s"} &middot; ${statusLabel(s.status)}</span>`))}
    ${attentionCard("Notas a revisar", "Alumnos libres por asistencia obligatoria.", conAlerta,
      ({ s, gi }) => row(s, `<span class="status-pill libre">${esc(gi.alerta)}</span>`))}
    ${attentionCard("Asistencia incompleta", dates.length ? `Primera clase registrada: ${formatDateShort(dates[0])} (${dates.length} clases en total). Estos alumnos no tienen asistencia en todas; seguramente los agregaste despues.` : "Todavia no tomaste asistencia.", sinRegistro,
      ({ s, cov }) => row(s, cov.first && cov.missingAfter === 0
        ? `<span class="status-pill riesgo" title="No tiene registro de las ${cov.missingBefore} clases anteriores">Desde ${formatDateShort(cov.first)} &middot; ${cov.registered}/${cov.total}</span>`
        : `<span class="status-pill riesgo">Sin marcar ${cov.missing} de ${cov.total}</span>`))}
    ${attentionCard("Trabajos practicos", "Alumnos que deben algun TP. Se marcan en Trabajos practicos.", tpsPend,
      s => row(s, tpPill(s)))}
  </div>`;
}

// ---------- Alumnos ----------

function renderStudentsTable() {
  renderNotasSummary();
  renderNotasTable();
}

document.getElementById("btn-add-student").addEventListener("click", debounceClick(() => {
  const input = document.getElementById("new-student-name");
  const name = input.value.trim();
  if (!name) { showToast("Escribi el nombre del alumno", "error"); return; }
  if (nameTaken(currentCourse().students, name)) { showToast("Ya existe un alumno cargado con ese nombre.", "error"); return; }
  currentCourse().students.push({ id: newId(), name, groupId: null, notes: "" });
  saveData();
  input.value = "";
  renderStudentsTable();
}));

document.getElementById("new-student-name").addEventListener("keydown", e => {
  if (e.key === "Enter") document.getElementById("btn-add-student").click();
});

function cleanBulkLine(line) {
  // Quita numeracion tipo "1." "2-" "3_" "12)" al inicio de la linea
  return line.replace(/^\s*\d+\s*[\.\-_\):]\s*/, "").trim();
}

document.getElementById("btn-bulk-add").addEventListener("click", debounceClick(() => {
  const textarea = document.getElementById("bulk-students");
  const lines = textarea.value.split("\n").map(cleanBulkLine).filter(l => l.length > 0);
  if (!lines.length) { showToast("Pega al menos un nombre, uno por linea", "error"); return; }

  const existing = new Set(currentCourse().students.map(s => s.name.toLowerCase()));
  let added = 0;
  let skipped = 0;
  lines.forEach(name => {
    if (existing.has(name.toLowerCase())) { skipped++; return; }
    currentCourse().students.push({ id: newId(), name, groupId: null, notes: "" });
    existing.add(name.toLowerCase());
    added++;
  });
  saveData();
  textarea.value = "";
  renderStudentsTable();
  showToast(`Se agregaron ${added} alumnos.` + (skipped ? ` (${skipped} ya estaban cargados y se omitieron)` : ""), "success");
}));

async function deleteStudent(id) {
  const ok = await showConfirm("Eliminar este alumno y todo su historial?");
  if (!ok) return;
  currentCourse().students = currentCourse().students.filter(s => s.id !== id);
  Object.values(currentCourse().attendance).forEach(day => { delete day[id]; });
  Object.values(currentCourse().submissions).forEach(sub => { delete sub[id]; });
  Object.values(currentCourse().grades || {}).forEach(g => { delete g[id]; });
  saveData();
  renderStudentsTable();
}

// ---------- Asistencia ----------

// Fecha local (toISOString usa UTC y de noche devolvia el dia siguiente)
function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function renderAttendance() {
  const dateInput = document.getElementById("attendance-date");
  if (!dateInput.value) dateInput.value = todayStr();
  dateInput.onchange = renderAttendanceList;
  renderAttendanceList();
}

// ---------- Pestañas: Tomar asistencia / Historial ----------

document.getElementById("tab-tomar").addEventListener("click", () => switchAttendanceTab("tomar"));
document.getElementById("tab-historial").addEventListener("click", () => switchAttendanceTab("historial"));

function switchAttendanceTab(tab) {
  document.getElementById("tab-tomar").classList.toggle("active", tab === "tomar");
  document.getElementById("tab-historial").classList.toggle("active", tab === "historial");
  document.getElementById("asistencia-tomar-panel").classList.toggle("hidden", tab !== "tomar");
  document.getElementById("asistencia-historial-panel").classList.toggle("hidden", tab !== "historial");
  if (tab === "historial") renderAttendanceHistory();
}

function goToDate(date) {
  switchAttendanceTab("tomar");
  document.getElementById("attendance-date").value = date;
  renderAttendanceList();
}

function formatDateShort(dateStr) {
  const [y, m, d] = dateStr.split("-");
  return `${d}/${m}`;
}

function weekdayOf(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d).getDay(); // 0 domingo ... 6 sabado
}


function dayShort(dateStr) {
  return ["Dom", "Lun", "Mar", "Mie", "Jue", "Vie", "Sab"][weekdayOf(dateStr)];
}

function renderAttendanceHistory() {
  const query = (document.getElementById("search-historial").value || "").toLowerCase();
  const dates = Object.keys(currentCourse().attendance).sort();
  const container = document.getElementById("table-historial");

  if (!currentCourse().students.length) { container.innerHTML = emptyState("Todavia no hay alumnos cargados."); return; }
  if (!dates.length) { container.innerHTML = emptyState("Todavia no tomaste asistencia ningun dia."); return; }

  const students = currentCourse().students
    .filter(s => s.name.toLowerCase().includes(query))
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, "es"));

  if (!students.length) { container.innerHTML = emptyState("No se encontraron alumnos con ese nombre."); return; }

  let html = '<div class="history-table-wrap"><table class="history-table"><thead><tr>';
  html += '<th class="sticky-col">Alumno</th>';
  dates.forEach(date => {
    const odd = false;
    html += `<th class="date-col text-center ${odd ? "odd-day" : ""}" title="${odd ? "No es miercoles ni viernes: tocá el lapiz para corregir la fecha. " : ""}Toca la fecha para editar ese dia">
      <span onclick="goToDate('${date}')">${dayShort(date)}<br>${formatDateShort(date)}</span>
      <button class="hist-date-del edit" title="Cambiar la fecha de este dia" onclick="event.stopPropagation(); openMoveDate('${date}')">${ICON_PENCIL}</button>
      <button class="hist-date-del del" title="Eliminar la asistencia de este dia" onclick="event.stopPropagation(); deleteAttendanceDate('${date}')">${ICON_TRASH}</button>
    </th>`;
  });
  html += '<th class="text-center">Faltas</th></tr></thead><tbody>';

  pageSlice("history", students, renderAttendanceHistory, 42).forEach(s => {
    html += `<tr><td class="sticky-col"><div class="name-cell" onclick="openProfile(${s.id})"><div class="avatar al_dia">${initials(s.name)}</div>${esc(s.name)}</div></td>`;
    let faltas = allDates.filter(d => currentCourse().attendance[d][s.id] === false).length;
    dates.forEach(date => {
      const dayRecord = currentCourse().attendance[date];
      const hasRecord = Object.prototype.hasOwnProperty.call(dayRecord, s.id);
      let mark;
      if (!hasRecord) {
        mark = `<span class="hist-mark" style="background:var(--surface-2); color:var(--text-muted);" title="Sin marcar: toca para marcar">&mdash;</span>`;
      } else if (dayRecord[s.id] === false) {
        mark = `<span class="hist-mark absent">${ICON_X}</span>`;
      } else {
        mark = `<span class="hist-mark present">${ICON_CHECK}</span>`;
      }
      html += `<td class="text-center hist-cell" onclick="cycleMark(${s.id}, '${date}')">${mark}</td>`;
    });
    html += `<td class="text-center faltas-count">${faltas}</td></tr>`;
  });

  html += '</tbody></table></div>';
  container.innerHTML = html;
}

document.getElementById("search-historial").addEventListener("input", renderAttendanceHistory);

// Corregir la fecha de un dia de asistencia (por ejemplo, si quedo guardado un dia despues)
function openMoveDate(date) {
  document.getElementById("modal-content").innerHTML = `
    <button class="modal-close" onclick="closeModal()">Cerrar</button>
    <p style="font-family: var(--font-display); font-weight:700; font-size:16px; margin:0 0 4px;">Cambiar fecha de la clase</p>
    <p class="muted small" style="margin:0 0 14px;">La asistencia del ${dayShort(date)} ${formatDateShort(date)} se pasa a la fecha que elijas. No se pierde ninguna marca.</p>
    <input type="date" id="move-date-input" class="input-inline" style="width:100%;" value="${date}">
    <div class="confirm-actions" style="margin-top:18px;">
      <button class="btn" onclick="closeModal()">Cancelar</button>
      <button class="btn btn-accent" onclick="moveAttendanceDate('${date}')">Guardar fecha</button>
    </div>`;
  document.getElementById("modal-overlay").classList.remove("hidden");
}

function moveAttendanceDate(oldDate) {
  const newDate = document.getElementById("move-date-input").value;
  if (!newDate) { showToast("Elegi una fecha", "error"); return; }
  if (newDate === oldDate) { closeModal(); return; }
  const att = currentCourse().attendance;
  if (att[newDate]) { showToast("Ya hay asistencia cargada ese dia. Elegi otra fecha o eliminala primero.", "error"); return; }
  att[newDate] = att[oldDate];
  delete att[oldDate];
  delete attendanceDrafts()[oldDate]; delete attendanceDrafts()[newDate];
  saveData();
  closeModal();
  showToast(`Asistencia pasada al ${dayShort(newDate)} ${formatDateShort(newDate)}`, "success");
}

async function deleteAttendanceDate(date) {
  const ok = await showConfirm(`Eliminar toda la asistencia del ${formatDateShort(date)}? Esto no se puede deshacer.`);
  if (!ok) return;
  delete currentCourse().attendance[date];
  delete attendanceDrafts()[date];
  saveData();
  renderAttendanceHistory();
  showToast("Se elimino la asistencia de ese dia", "success");
}

const pendingAttendance = Object.create(null);
function attendanceDrafts() {
  const key = `${currentUser?.uid || "local"}:${data.currentCourseId}`;
  return pendingAttendance[key] ||= Object.create(null);
}
function attendanceSelection(date) {
  return attendanceDrafts()[date] || currentCourse().attendance[date] || {};
}
function renderAttendanceList() {
  const date = document.getElementById("attendance-date").value;
  const selected = attendanceSelection(date);
  const saved = !!currentCourse().attendance[date] && !attendanceDrafts()[date];
  const students = currentCourse().students.slice().sort((a,b)=>a.name.localeCompare(b.name,"es"));
  const count = students.filter(s=>selected[s.id]===true).length;
  const absent = students.filter(s=>selected[s.id]===false).length;
  document.getElementById("attendance-summary").innerHTML = `<div><small>Alumnos</small><strong>${students.length}</strong></div><div class="att-green"><small>Presentes</small><strong>${count}</strong></div><div><small>${saved ? "Ausentes" : "Sin marcar / ausentes"}</small><strong>${saved ? absent : students.length-count}</strong></div>`;
  document.getElementById("attendance-hint").textContent = saved ? "Registro guardado. Podés corregirlo y volver a guardar." : "Marcá solo a quienes están presentes. Al guardar, los demás quedarán ausentes.";
  document.getElementById("attendance-list").innerHTML = students.length ? pageSlice("attendance", students, renderAttendanceList, 44).map((s,i)=>{
    const v=selected[s.id], state=v===true?"present":v===false?"absent":"unset";
    return `<div class="attendance-row" data-id="${s.id}" data-state="${state}"><div class="attendance-name"><span class="att-number">${pageOffset("attendance")+i+1}</span><div class="avatar al_dia">${initials(s.name)}</div>${esc(s.name)}</div><button class="toggle-btn present ${v===true?'active':''} ${saved&&v===false?'att-absent':''}" aria-pressed="${v===true}" onclick="toggleAttendance(${s.id})">${v===true?ICON_CHECK+' Presente':saved&&v===false?'Ausente · marcar presente':'Marcar presente'}</button></div>`;
  }).join("") : emptyState("Todavía no hay alumnos cargados.");
}
function toggleAttendance(id) {
  const date=document.getElementById("attendance-date").value;
  if(!date) return;
  const old=attendanceSelection(date);
  attendanceDrafts()[date]={...old,[id]:old[id]!==true};
  renderAttendanceList();
}
function markAllAttendance(present) {
  const date=document.getElementById("attendance-date").value;
  if(!date) return;
  attendanceDrafts()[date]=Object.fromEntries(currentCourse().students.map(s=>[s.id,present]));
  renderAttendanceList();
}
function setMark(studentId,date,value) {
  if(typeof value!=="boolean") return;
  const att=currentCourse().attendance;
  if(!att[date]) return;
  att[date][studentId]=value;
  delete attendanceDrafts()[date];
  saveData();
}
function cycleMark(studentId,date) {
  const cur=(currentCourse().attendance[date]||{})[studentId];
  setMark(studentId,date,cur!==true);
  renderAttendanceHistory();
}
let attendanceSaving=false;
document.getElementById("btn-save-attendance").addEventListener("click", async ()=>{
  if(attendanceSaving) return;
  const date=document.getElementById("attendance-date").value;
  if(!date || !currentCourse().students.length) {showToast("Elegí una fecha y cargá alumnos.","error");return;}
  const course=currentCourse(), selected=attendanceSelection(date);
  const record=Object.fromEntries(course.students.map(s=>[s.id,selected[s.id]===true]));
  const count=Object.values(record).filter(Boolean).length;
  attendanceSaving=true;
  try {
    if(!await showConfirm(`Guardar ${formatDateShort(date)}: ${count} presentes y ${Object.keys(record).length-count} ausentes?`,"Guardar asistencia")) return;
    if(!data || currentCourse()!==course) return;
    course.attendance[date]={...course.attendance[date],...record};
    delete attendanceDrafts()[date];
    saveData();
    renderAttendanceList();
    showToast("Asistencia registrada", "success");
  } finally {attendanceSaving=false;}
});

// ---------- TPs ----------

const openTps = new Set(); // TPs expandidos (acordeon). Arrancan todos cerrados.
const ICON_CHEVRON = '<svg class="tp-chevron" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';

function isSubmitted(tpId, studentId) {
  return !!(currentCourse().submissions[tpId] && currentCourse().submissions[tpId][studentId]);
}

function renderTpList() {
  const container = document.getElementById("tp-list");
  if (!currentCourse().tps.length) { container.innerHTML = emptyState("Todavia no cargaste ningun TP."); return; }

  const individuals = currentCourse().students.filter(s => !s.groupId).sort((a, b) => a.name.localeCompare(b.name, "es"));
  const groups = currentCourse().groups.slice().sort((a, b) => a.name.localeCompare(b.name, "es"));
  const groupsWithMembers = groups
    .map(g => ({ g, members: currentCourse().students.filter(s => s.groupId === g.id) }))
    .filter(x => x.members.length);

  const toolbar = false ? `
    <div class="tp-toolbar">
      <button class="tp-toolbar-btn" onclick="setAllTps(true)">Expandir todos</button>
      <button class="tp-toolbar-btn" onclick="setAllTps(false)">Contraer todos</button>
    </div>` : "";

  container.innerHTML = toolbar + pageSlice("tps", currentCourse().tps, renderTpList, 55, openTps.size ? 1 : undefined).map(tp => {
    const isOpen = openTps.has(tp.id);
    // Resumen para el encabezado: cuantas "entregas" (grupos + individuales) estan completas
    const units = groupsWithMembers.length + individuals.length;
    const doneUnits = groupsWithMembers.filter(x => x.members.every(m => isSubmitted(tp.id, m.id))).length
      + individuals.filter(s => isSubmitted(tp.id, s.id)).length;
    const summaryClass = units > 0 && doneUnits === units ? "done" : doneUnits > 0 ? "partial" : "none";

    return `
    <div class="tp-block ${isOpen ? "open" : ""}">
      <div class="tp-block-head" onclick="toggleTpOpen(${tp.id})" role="button" aria-expanded="${isOpen}">
        <div class="tp-block-head-left">
          ${ICON_CHEVRON}
          <p class="tp-block-title">${esc(tp.name)}</p>
          <span class="tp-summary ${summaryClass}">${doneUnits}/${units} entregados</span>
        </div>
        <div class="tp-block-head-right">
          <span class="tp-block-date">${tp.date || ""}</span>
          <button class="tp-del" onclick="event.stopPropagation(); deleteTp(${tp.id})">${ICON_TRASH} Eliminar</button>
        </div>
      </div>
      <div class="tp-members ${isOpen ? "" : "hidden"}">
        ${groupsWithMembers.map(({ g, members }) => {
          const doneCount = members.filter(m => isSubmitted(tp.id, m.id)).length;
          const state = doneCount === members.length ? "submitted" : doneCount > 0 ? "partial" : "";
          const label = state === "submitted" ? "Entregado" : state === "partial" ? `Parcial (${doneCount}/${members.length})` : "Pendiente";
          return `<div class="tp-row group-row ${state}" onclick="toggleTpSubmission(${tp.id}, ${members[0].id})">
            <div class="tp-row-info">
              <div class="avatar al_dia">${initials(g.name)}</div>
              <div class="tp-row-text">
                <p class="tp-row-name">${esc(g.name)}</p>
                <p class="tp-row-sub">${esc(members.map(m => m.name).join(", "))}</p>
              </div>
            </div>
            <div class="tp-status"><span class="tp-status-dot"></span>${label}</div>
          </div>`;
        }).join("")}
        ${individuals.map(s => {
          const submitted = isSubmitted(tp.id, s.id);
          return `<div class="tp-row ${submitted ? "submitted" : ""}" onclick="toggleTpSubmission(${tp.id}, ${s.id})">
            <div class="tp-row-info">
              <div class="avatar al_dia">${initials(s.name)}</div>
              <div class="tp-row-text"><p class="tp-row-name">${esc(s.name)}</p></div>
            </div>
            <div class="tp-status"><span class="tp-status-dot"></span>${submitted ? "Entregado" : "Pendiente"}</div>
          </div>`;
        }).join("")}
        ${(!groupsWithMembers.length && !individuals.length) ? emptyState("Todavia no hay alumnos cargados.") : ""}
      </div>
    </div>`;
  }).join("");
  const memberBox=container.querySelector(".tp-block.open .tp-members");
  if(memberBox){const nodes=Array.from(memberBox.children);const shown=pageSlice("deliveries",nodes,renderTpList,54,Math.max(1,Math.floor((innerHeight-container.getBoundingClientRect().top-150)/54)));nodes.forEach(n=>{n.hidden=!shown.includes(n);});}
  else document.getElementById("pager-deliveries")?.remove();
}

function toggleTpOpen(tpId) {
  if (openTps.has(tpId)) openTps.delete(tpId); else { openTps.clear(); openTps.add(tpId); const idx=currentCourse().tps.findIndex(t=>t.id===tpId); pages.tps={page:idx,size:1}; }
  renderTpList();
}

function setAllTps(open) {
  openTps.clear();
  if (open) currentCourse().tps.forEach(t => openTps.add(t.id));
  renderTpList();
}

function toggleTpSubmission(tpId, studentId) {
  if (!currentCourse().submissions[tpId]) currentCourse().submissions[tpId] = {};
  const student = currentCourse().students.find(s => s.id === studentId);
  let ids = [studentId];
  if (student.groupId) {
    ids = currentCourse().students.filter(s => s.groupId === student.groupId).map(s => s.id);
  }
  // Si todos ya lo tenian entregado, se desmarca; si faltaba alguno (pendiente o parcial), se marca a todos
  const allDone = ids.every(id => !!currentCourse().submissions[tpId][id]);
  ids.forEach(id => { currentCourse().submissions[tpId][id] = !allDone; });
  saveData();
  renderTpList();
}

async function deleteTp(id) {
  const ok = await showConfirm("Eliminar este TP?");
  if (!ok) return;
  currentCourse().tps = currentCourse().tps.filter(t => t.id !== id);
  delete currentCourse().submissions[id];
  saveData();
  renderTpList();
}

document.getElementById("btn-add-tp").addEventListener("click", debounceClick(() => {
  const input = document.getElementById("new-tp-name");
  const name = input.value.trim();
  if (!name) { showToast("Escribi el nombre del TP", "error"); return; }
  if (nameTaken(currentCourse().tps, name)) { showToast("Ya existe un TP cargado con ese nombre.", "error"); return; }
  currentCourse().tps.push({ id: newId(), name, date: todayStr() });
  saveData();
  input.value = "";
  renderTpList();
}));

document.getElementById("new-tp-name").addEventListener("keydown", e => {
  if (e.key === "Enter") document.getElementById("btn-add-tp").click();
});

// ---------- Grupos ----------

function renderGroupPicker() {
  const grouped = new Set(currentCourse().students.filter(s => s.groupId).map(s => s.id));
  const available = currentCourse().students.filter(s => !grouped.has(s.id));
  const picker = document.getElementById("group-picker");
  if (!available.length) { picker.innerHTML = emptyState("Todos los alumnos ya estan en un grupo, o todavia no cargaste alumnos."); return; }
  picker.innerHTML = pageSlice("picker", available, renderGroupPicker, 0, 6).map(s => `
    <div class="pick-chip ${selectedPick.includes(s.id) ? "selected" : ""}" onclick="togglePick(${s.id})">
      <span class="pick-chip-box">&#10003;</span>${esc(s.name)}
    </div>
  `).join("");
}

function togglePick(id) {
  if (selectedPick.includes(id)) {
    selectedPick = selectedPick.filter(x => x !== id);
  } else {
    if (selectedPick.length >= currentCourse().maxGroupSize) { showToast(`Un grupo puede tener hasta ${currentCourse().maxGroupSize} integrante${currentCourse().maxGroupSize === 1 ? "" : "s"}`, "error"); return; }
    selectedPick.push(id);
  }
  renderGroupPicker();
}

function renderGroupList() {
  const list = document.getElementById("group-list");
  if (!currentCourse().groups.length) { list.innerHTML = emptyState("Todavia no armaste grupos."); return; }
  list.innerHTML = pageSlice("groups", currentCourse().groups, renderGroupList, 90, Math.max(1,Math.floor((innerHeight-400)/100))).map(g => {
    const members = currentCourse().students.filter(s => s.groupId === g.id);
    return `
    <div class="group-card">
      <div class="group-card-head">
        <div class="group-card-icon">${initials(g.name)}</div>
        <div>
          <p class="group-card-name">${esc(g.name)} <span class="group-card-count">${members.length} integrante${members.length === 1 ? "" : "s"}</span></p>
          <p class="group-card-members">${esc(members.map(m => m.name).join(", ")) || "Sin integrantes"}</p>
        </div>
      </div>
      <div class="group-card-actions">
        <button class="btn btn-small" onclick="openGroupEditor(${g.id})">${ICON_PENCIL} Editar</button>
        <button class="link-btn" onclick="deleteGroup(${g.id})">${ICON_TRASH} Eliminar</button>
      </div>
    </div>`;
  }).join("");
}

document.getElementById("btn-add-group").addEventListener("click", debounceClick(() => {
  const input = document.getElementById("new-group-name");
  const name = input.value.trim();
  if (!name) { showToast("Escribi el nombre del grupo", "error"); return; }
  if (nameTaken(currentCourse().groups, name)) { showToast("Ya existe un grupo con ese nombre.", "error"); return; }
  if (!selectedPick.length) { showToast("Elegi al menos un integrante", "error"); return; }
  const groupId = newId();
  currentCourse().groups.push({ id: groupId, name });
  selectedPick.forEach(sid => {
    const student = currentCourse().students.find(s => s.id === sid);
    if (student) student.groupId = groupId;
  });
  saveData();
  input.value = "";
  selectedPick = [];
  renderGroupPicker();
  renderGroupList();
}));

async function deleteGroup(id) {
  const ok = await showConfirm("Eliminar este grupo? Los alumnos quedan como individuales.");
  if (!ok) return;
  currentCourse().students.forEach(s => { if (s.groupId === id) s.groupId = null; });
  currentCourse().groups = currentCourse().groups.filter(g => g.id !== id);
  saveData();
  renderGroupPicker();
  renderGroupList();
}

// ---------- Editar grupo ----------

let groupEdit = null; // { groupId, members: [ids] } copia de trabajo, se aplica al guardar

function openGroupEditor(groupId) {
  const g = currentCourse().groups.find(x => x.id === groupId);
  if (!g) return;
  groupEdit = {
    groupId,
    name: g.name,
    members: currentCourse().students.filter(s => s.groupId === groupId).map(s => s.id),
    search: "",
  };
  renderGroupEditor();
  document.getElementById("modal-overlay").classList.remove("hidden");
}

function renderGroupEditor() {
  const g = currentCourse().groups.find(x => x.id === groupEdit.groupId);
  const byName = (a, b) => a.name.localeCompare(b.name, "es");
  const members = groupEdit.members.map(id => currentCourse().students.find(s => s.id === id)).filter(Boolean).sort(byName);
  const q = groupEdit.search.trim().toLowerCase();
  const candidates = currentCourse().students
    .filter(s => !groupEdit.members.includes(s.id))
    .filter(s => !q || s.name.toLowerCase().includes(q))
    .sort((a, b) => {
      // primero los que estan solos (individuales), despues los de otros grupos
      if (!a.groupId !== !b.groupId) return a.groupId ? 1 : -1;
      return byName(a, b);
    });
  const max = currentCourse().maxGroupSize;
  const over = members.length > max;

  document.getElementById("modal-content").innerHTML = `
    <button class="modal-close" onclick="closeModal()">Cerrar</button>
    <p class="ge-title">Editar grupo</p>
    <p class="muted small" style="margin:0 0 16px;">Podes cambiar el nombre, sacar integrantes o sumar a alguien (aunque el grupo pase el limite de ${max}).</p>

    <p class="ge-label">Nombre</p>
    <input type="text" id="ge-name" class="input-inline" style="width:100%; margin-bottom:18px;" value="${esc(groupEdit.name)}">

    <p class="ge-label">Integrantes (${members.length})</p>
    <div class="ge-list">
      ${members.length ? members.map(s => `
        <div class="ge-row">
          <div class="ge-row-name"><div class="avatar al_dia">${initials(s.name)}</div>${esc(s.name)}</div>
          <button class="link-btn" onclick="groupEditRemove(${s.id})">${ICON_X} Quitar</button>
        </div>`).join("") : '<p class="muted small" style="padding:10px 2px;">El grupo no tiene integrantes.</p>'}
    </div>
    ${over ? `<p class="ge-note">Este grupo va a quedar con ${members.length} integrantes (el limite general es ${max}). Se permite igual.</p>` : ""}

    <p class="ge-label" style="margin-top:18px;">Sumar integrante</p>
    <input type="text" id="ge-search" class="input-inline" style="width:100%; margin-bottom:8px;" placeholder="Buscar alumno..." value="${esc(groupEdit.search)}">
    <div class="ge-list ge-candidates">
      ${candidates.length ? candidates.map(s => {
        const gName = groupNameFor(s);
        return `
        <div class="ge-row">
          <div class="ge-row-name">
            <div class="avatar al_dia">${initials(s.name)}</div>
            <div><div>${esc(s.name)}</div><div class="ge-row-sub">${gName ? `Esta en ${esc(gName)}` : "Sin grupo (individual)"}</div></div>
          </div>
          <button class="btn btn-small" onclick="groupEditAdd(${s.id})">+ ${gName ? "Mover aca" : "Agregar"}</button>
        </div>`;
      }).join("") : '<p class="muted small" style="padding:10px 2px;">No hay alumnos para sumar.</p>'}
    </div>

    <div class="confirm-actions" style="margin-top:20px;">
      <button class="btn" onclick="closeModal()">Cancelar</button>
      <button class="btn btn-accent" onclick="saveGroupEdit()">Guardar cambios</button>
    </div>
  `;

  const nameInput = document.getElementById("ge-name");
  nameInput.addEventListener("input", e => { groupEdit.name = e.target.value; });
  const search = document.getElementById("ge-search");
  search.addEventListener("input", e => {
    groupEdit.search = e.target.value;
    const pos = e.target.selectionStart;
    renderGroupEditor();
    const again = document.getElementById("ge-search");
    again.focus();
    again.setSelectionRange(pos, pos);
  });
}

function groupEditRemove(id) {
  groupEdit.members = groupEdit.members.filter(x => x !== id);
  renderGroupEditor();
}

function groupEditAdd(id) {
  if (!groupEdit.members.includes(id)) groupEdit.members.push(id);
  renderGroupEditor();
}

function saveGroupEdit() {
  const g = currentCourse().groups.find(x => x.id === groupEdit.groupId);
  if (!g) { closeModal(); return; }
  const name = groupEdit.name.trim();
  if (!name) { showToast("El nombre del grupo no puede quedar vacio", "error"); return; }
  if (nameTaken(currentCourse().groups, name, g.id)) { showToast("Ya existe otro grupo con ese nombre.", "error"); return; }
  if (!groupEdit.members.length) { showToast("El grupo necesita al menos un integrante. Si ya no sirve, eliminalo.", "error"); return; }

  g.name = name;
  const newSet = new Set(groupEdit.members);
  const emptied = new Set();
  currentCourse().students.forEach(s => {
    if (s.groupId === g.id && !newSet.has(s.id)) s.groupId = null; // sale del grupo -> queda individual
    if (newSet.has(s.id) && s.groupId !== g.id) {
      if (s.groupId) emptied.add(s.groupId);
      s.groupId = g.id; // entra al grupo (si venia de otro, se mueve)
    }
  });
  saveData();
  closeModal();
  groupEdit = null;
  selectedPick = selectedPick.filter(id => !newSet.has(id));
  renderGroupPicker();
  renderGroupList();

  const leftEmpty = [...emptied].map(id => currentCourse().groups.find(x => x.id === id))
    .filter(x => x && !currentCourse().students.some(s => s.groupId === x.id));
  showToast(leftEmpty.length ? `Grupo actualizado. ${leftEmpty.map(x => x.name).join(", ")} quedo sin integrantes.` : "Grupo actualizado", "success");
}

// ---------- Student profile modal ----------

function profileAttendanceHtml(s) {
  const att = currentCourse().attendance;
  const dates = Object.keys(att).sort().reverse();
  if (!dates.length) return "";
  const dayName = d => { const [y, m, dd] = d.split("-").map(Number); return new Date(y, m - 1, dd).toLocaleDateString("es", { weekday: "short" }); };
  const rows = dates.map(d => {
    const v = att[d][s.id];
    return `<div class="mark-row">
      <span>${dayName(d)} ${formatDateShort(d)}</span>
      <div class="mark-btns">
        <button class="mark-btn present ${v === true ? "active" : ""}" onclick="profileSetMark(${s.id}, '${d}', true)">${ICON_CHECK} Fue</button>
        <button class="mark-btn absent ${v === false ? "active" : ""}" onclick="profileSetMark(${s.id}, '${d}', false)">${ICON_X} No fue</button>

      </div>
    </div>`;
  }).join("");
  return `<p style="font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; color:var(--text-secondary); margin: 0 0 6px;">Asistencia por clase</p>
    <p class="muted small" style="margin:0 0 8px;">Corregí la presencia o ausencia de cada clase registrada.</p>
    <div class="mark-list">${rows}</div>
    <div style="height:18px;"></div>`;
}

function profileSetMark(studentId, date, value) {
  const box = document.getElementById("modal-content");
  const top = box.scrollTop;
  setMark(studentId, date, value);
  openProfile(studentId);
  box.scrollTop = top;
}

function openProfile(id) {
  const s = studentsWithInfo().find(x => x.id === id);
  if (!s) return;
  const overlay = document.getElementById("modal-overlay");
  document.getElementById("modal-content").innerHTML = `
    <button class="modal-close" onclick="closeModal()">Cerrar</button>
    <div style="display:flex; align-items:center; gap:13px; margin-bottom:18px;">
      <div class="avatar ${s.status}" style="width:46px;height:46px;font-size:15px;">${initials(s.name)}</div>
      <div>
        <p style="font-family: var(--font-display); font-weight:700; font-size:17px; margin:0;">${esc(s.name)}</p>
        <p class="muted" style="margin:2px 0 0;">${esc(s.group_name || "Individual")}</p>
      </div>
    </div>
    <div class="mini-stats">
      <div class="mini-stat"><p class="mini-stat-label">Faltas</p><p class="mini-stat-value">${s.faltas}${academicSettings().asistencia ? ` de ${academicSettings().faltas}` : ""}</p></div>
      <div class="mini-stat"><p class="mini-stat-label">Estado</p><p class="mini-stat-value"><span class="status-pill ${s.status}">${statusLabel(s.status)}</span></p></div>
      <div class="mini-stat"><p class="mini-stat-label">Estado TP</p><p class="mini-stat-value"><span class="status-pill ${tpPillClass(s)}">${esc(tpStatusLabel(s))}</span></p></div>
    </div>
    ${profileGradesHtml(s)}
    ${profileAttendanceHtml(s)}
    <p style="font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; color:var(--text-secondary); margin: 0 0 9px;">Trabajos practicos</p>
    <div style="display:flex; flex-direction:column; gap:6px; margin-bottom:20px;">
      ${s.tps.length ? s.tps.map(t => `
        <div style="display:flex; justify-content:space-between; font-size:13.5px; padding:7px 0; border-bottom:1px solid var(--line);">
          <span>${esc(t.tp_name)}</span>
          <span class="${t.submitted ? "check-yes" : "check-no"}">${t.submitted ? "Entregado" : "Pendiente"}</span>
        </div>`).join("") : '<p class="muted small">Todavia no hay TPs cargados.</p>'}
    </div>
    <p style="font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; color:var(--text-secondary); margin: 0 0 9px;">Observaciones</p>
    <textarea id="notes-field" style="width:100%; min-height:76px; border:1px solid var(--line); border-radius:9px; padding:9px 11px; font-family: var(--font-body); font-size:13.5px; resize:vertical;">${esc(s.notes)}</textarea>
    <div style="display:flex; justify-content:flex-end; margin-top:11px;">
      <button class="btn btn-accent" onclick="saveNotes(${s.id})">Guardar</button>
    </div>
  `;
  overlay.classList.remove("hidden");
}

function closeModal() {
  document.getElementById("modal-overlay").classList.add("hidden");
  // la ficha puede haber cambiado asistencia: refresca la pantalla de atras
  if (view === "panel") renderPanel();
  if (view === "alumnos") renderStudentsTable();
  if (view === "notas") renderNotas();
  if (view === "asistencia") { renderAttendanceList(); renderAttendanceHistory(); }
}

function saveNotes(id) {
  const notes = document.getElementById("notes-field").value;
  const student = currentCourse().students.find(s => s.id === id);
  if (student) student.notes = notes;
  saveData();
  closeModal();
  if (view === "panel") renderPanel();
  if (view === "alumnos") renderStudentsTable();
}

document.getElementById("modal-overlay").addEventListener("click", e => {
  if (e.target.id === "modal-overlay") closeModal();
});

// ---------- Notas ----------

function exams() {
  const c = academicSettings(), result = [];
  for (let i = 1; i <= c.parciales; i++) {
    result.push({key: `p${i}`, label: c.parciales === 1 ? "Parcial" : `Parcial ${i}`, short: c.parciales === 1 ? "Parcial" : `Parcial ${i}`});
    if (c.recuperatorios) result.push({key: `r${i}`, label: c.parciales === 1 ? "Recuperatorio" : `Recuperatorio ${i}`, short: c.parciales === 1 ? "Recuperatorio" : `Recup. ${i}`});
  }
  if (c.integrador) result.push({key: "pi", label: "Integrador final", short: "Integrador final"});
  return result;
}

function getGrade(exam, studentId) {
  const g = currentCourse().grades && currentCourse().grades[exam];
  return (g && g[studentId]) || null;
}

function setGrade(exam, studentId, patch) {
  const course = currentCourse();
  if (!course.grades) course.grades = {};
  if (!course.grades[exam]) course.grades[exam] = {};
  const merged = { ...(course.grades[exam][studentId] || {}), ...patch };
  if (merged.nota == null && !merged.tema) delete course.grades[exam][studentId];
  else course.grades[exam][studentId] = merged;
}

// null = vacia, undefined = invalida
function parseNota(text) {
  const t = String(text).trim().replace(",", ".");
  if (t === "") return null;
  if (t.toLowerCase() === "ausente") return "ausente";
  const n = Number(t);
  return Number.isFinite(n) && n >= 1 && n <= 10 ? n : undefined;
}

function fmtNota(n) {
  if (n == null) return "";
  if (n === "ausente") return "Ausente";
  return (Math.round(n * 100) / 100).toString().replace(".", ",");
}

function notaClass(n) {
  if (n == null) return "";
  return typeof n === "number" && n >= academicSettings().minima ? "hi" : "low"; // mismos cortes de colores que la planilla
}

function notaClassOf(text) {
  const n = parseNota(text);
  return n == null ? "" : notaClass(n);
}

// Cruza notas con asistencia: una nota de alguien que nunca vino (o esta libre) no deberia promocionar.
function gradeInfo(s) {
  let clases = 0, presentes = 0;
  Object.values(currentCourse().attendance).forEach(day => {
    if (Object.prototype.hasOwnProperty.call(day, s.id)) {
      clases++;
      if (day[s.id] === true) presentes++;
    }
  });
  const c = academicSettings(), notas = {}, efectiva = {};
  exams().forEach(e => { notas[e.key] = getGrade(e.key, s.id)?.nota ?? null; });
  for (let i = 1; i <= c.parciales; i++) {
    const r = notas[`r${i}`];
    efectiva[`p${i}`] = c.recuperatorios && typeof r === "number" ? r : c.recuperatorios && r === "ausente" && notas[`p${i}`] == null ? "ausente" : notas[`p${i}`];
  }
  if (c.integrador && c.parciales === 0) efectiva.pi = notas.pi;
  const values = Object.values(efectiva);
  const alerta = c.asistencia && s.faltas >= c.faltas ? `Libre por faltas (${s.faltas})` : null;
  const cat = alerta || values.some(n => n === "ausente" || (typeof n === "number" && n < c.minima)) ? "libre"
    : values.length && values.every(n => typeof n === "number" && n >= c.minima) ? "regular" : "libre";
  return { clases, presentes, notas, efectiva, cat, alerta, situacion: cat === "regular" ? "Regular" : cat === "libre" ? "Libre" : "—", pill: cat === "regular" ? "al_dia" : cat === "libre" ? "libre" : "" };
}

function gradeSituationCells(gi) {
  return {
    sit: `<span class="status-pill ${gi.pill}" ${gi.pill ? "" : 'style="background:var(--surface-2); color:var(--text-muted);"'}>${esc(gi.situacion)}</span>`,
  };
}

function notasRows() {
  const q = document.getElementById("search-notas").value.toLowerCase();
  const filter = document.getElementById("notas-filter").value;
  return studentsWithInfo()
    .map(s => ({ s, gi: gradeInfo(s) }))
    .filter(({ s }) => s.name.toLowerCase().includes(q))
    .filter(({ gi }) => {
      if (filter === "alerta") return !!gi.alerta;
      if (filter === "todos") return true;
      return gi.cat === filter;
    });
}

function renderNotas() {
  renderNotasSummary();
  renderNotasTable();
}

// Alertas y tarjetas de arriba (se refrescan al cargar una nota sin repintar la tabla, para no perder el foco)
function renderNotasSummary() {
  const all = studentsWithInfo().map(s => ({ s, gi: gradeInfo(s) }));
  document.getElementById("notas-alertas").innerHTML = "";
  const count = c => all.filter(x => x.gi.cat === c).length;
  document.getElementById("student-stats").innerHTML = `
    <div class="stat-card success"><div><p class="stat-label">Regulares</p><p class="stat-value">${count("regular")}</p></div></div>
    <div class="stat-card danger"><div><p class="stat-label">Libres</p><p class="stat-value">${count("libre")}</p></div></div>
    <div class="stat-card"><div><p class="stat-label">Alumnos</p><p class="stat-value">${all.length}</p></div></div>`;
}

function gradeInputHtml(s, exam) {
  const nota = getGrade(exam.key, s.id)?.nota ?? null;
  return `<div class="nota-cell"><input class="nota-input ${notaClass(nota)}" value="${fmtNota(nota)}" placeholder="&mdash;" title="Nota de 1 a 10 o Ausente" aria-label="${esc(exam.label)} de ${esc(s.name)}" onchange="onNotaChange('${exam.key}', ${s.id}, this)" oninput="this.className='nota-input ' + notaClassOf(this.value)"></div>`;
}

function gradeCellHtml(s, exam, withTema = true) {
  return `<td class="text-center">${gradeInputHtml(s, exam, withTema)}</td>`;
}

// En tablet y celular cada alumno es una tarjeta (la tabla no entra); en PC sigue la tabla
const notasCompact = window.matchMedia("(max-width: 900px)");
notasCompact.addEventListener("change", () => { if (view === "alumnos") renderNotasTable(); });

function notaCardHtml(s, gi) {
  const cells = gradeSituationCells(gi);
  return `<div class="nota-card ${gi.alerta ? "row-alerta" : ""}" id="nota-row-${s.id}">
    <div class="nota-card-head">
      <div class="name-cell" onclick="openProfile(${s.id})"><div class="avatar ${s.status}">${initials(s.name)}</div>${esc(s.name)}</div>
      <span data-role="sit">${cells.sit}</span>
    </div>
    <p class="nota-card-sub">TP: ${s.tpDone}/${s.tpTotal} · <span class="asist-mini">Vino ${gi.presentes}/${gi.clases}</span> <span class="status-pill ${s.status}">${s.faltas} falta${s.faltas === 1 ? "" : "s"}</span></p>
    <div class="roster-card-actions"><button class="link-btn" onclick="editRosterName(${s.id})">Editar</button><button class="link-btn" onclick="deleteStudent(${s.id})">Eliminar</button></div>
    <div class="nota-card-grid">
      ${exams().map(e => `<div class="nota-card-exam ${e.key === "pi" ? "solo" : ""}"><p class="nota-card-label">${e.short}</p>${gradeInputHtml(s, e)}</div>`).join("")}
    </div>
  </div>`;
}

function renderNotasTable() {
  const container = document.getElementById("table-alumnos");
  if (!currentCourse().students.length) { container.innerHTML = emptyState("Todavia no cargaste alumnos. Anda a la seccion Alumnos para empezar."); return; }
  const allRows = notasRows();
  const rows = pageSlice("roster", allRows, renderNotasTable, notasCompact.matches?250:43);
  if (!rows.length) { container.innerHTML = emptyState("No hay alumnos que coincidan con el filtro."); return; }

  if (notasCompact.matches) {
    container.innerHTML = `<div class="nota-cards">${rows.map(({ s, gi }) => notaCardHtml(s, gi)).join("")}</div>`;
    return;
  }

  let html = `<table><thead><tr>
    <th>N.º</th><th>Alumno</th><th class="text-center">Faltas</th><th class="text-center">TP</th>
    ${exams().map(e => `<th class="text-center">${e.short}</th>`).join("")}
    <th class="text-center">Condición</th><th>Acciones</th>
  </tr></thead><tbody>`;
  rows.forEach(({ s, gi }, index) => {
    const cells = gradeSituationCells(gi);
    html += `<tr id="nota-row-${s.id}" class="${gi.alerta ? "row-alerta" : ""}">
      <td>${pageOffset("roster")+index+1}</td><td><div class="name-cell" onclick="openProfile(${s.id})"><div class="avatar ${s.status}">${initials(s.name)}</div>${esc(s.name)}</div></td>
      <td class="text-center">${s.faltas}</td><td class="text-center">${s.tpDone}/${s.tpTotal}</td>
      ${exams().map(e => gradeCellHtml(s, e)).join("")}
      <td class="text-center" data-role="sit">${cells.sit}</td><td><button class="link-btn" onclick="editRosterName(${s.id})">Editar</button> <button class="link-btn" onclick="deleteStudent(${s.id})">${ICON_TRASH} Eliminar</button></td>
    </tr>`;
  });
  html += "</tbody></table>";
  container.innerHTML = html;
}

// Refresca solo promedio/situacion de una fila (asi no se pierde el foco mientras se cargan notas)
function refreshNotaRow(studentId) {
  const s = studentsWithInfo().find(x => x.id === studentId);
  const row = document.getElementById(`nota-row-${studentId}`);
  if (!s || !row) return;
  const gi = gradeInfo(s);
  const cells = gradeSituationCells(gi);
  const sit = row.querySelector('[data-role="sit"]');
  if (sit) sit.innerHTML = cells.sit;
  row.classList.toggle("row-alerta", !!gi.alerta);
}

function onNotaChange(exam, studentId, el) {
  const nota = parseNota(el.value);
  if (nota === undefined) {
    showToast("Ingresá una nota de 1 a 10 o Ausente", "error");
    const g = getGrade(exam, studentId);
    const prev = g ? g.nota : null;
    el.value = fmtNota(prev);
    el.className = "nota-input " + notaClass(prev);
    return;
  }
  setGrade(exam, studentId, { nota });
  saveData();
  el.value = fmtNota(nota);
  refreshNotaRow(studentId);
  if (view === "alumnos") renderNotasSummary();
}

function onTemaChange(exam, studentId, tema) {
  setGrade(exam, studentId, { tema: tema || null });
  saveData();
}

document.getElementById("search-notas").addEventListener("input", renderNotasTable);
document.getElementById("notas-filter").addEventListener("change", renderNotasTable);

// Bloque de notas para la ficha del alumno
function profileGradesHtml(s) {
  const gi = gradeInfo(s);
  const lines = exams().map(e => {
    const g = getGrade(e.key, s.id);
  
    return `<div class="grade-line"><span>${e.label}</span><strong>${gi.notas[e.key] == null ? '<span class="muted">sin cargar</span>' : fmtNota(gi.notas[e.key])}</strong></div>`;
  }).join("");
  return `
    <p style="font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; color:var(--text-secondary); margin: 0 0 9px;">Notas</p>
    <div style="margin-bottom:8px;">${lines}
      <div class="grade-line"><span>Asistio a</span><strong>${gi.presentes} de ${gi.clases} clases</strong></div>
      <div class="grade-line" style="border-bottom:none;"><span>Situacion</span><span class="status-pill ${gi.pill}" ${gi.pill ? "" : 'style="background:var(--surface-2); color:var(--text-muted);"'}>${esc(gi.situacion)}</span></div>
    </div>
    <div style="height:14px;"></div>`;
}

// ---------- Cursos ----------

function renderCourseSelect() {
  const current = data.courses.find(c => c.id === data.currentCourseId);
  document.getElementById("course-current-name").textContent = current ? current.name : "Curso";
  renderCourseDropdownList();
  document.querySelector(".limit-badge").textContent = attendanceLimitLabel();
}

function renderCourseDropdownList() {
  const dropdown = document.getElementById("course-dropdown");
  dropdown.innerHTML = data.courses.map(c => `
    <div class="course-dropdown-item ${c.id === data.currentCourseId ? "active" : ""}" onclick="selectCourseFromDropdown(${c.id})">
      ${esc(c.name)}
      ${c.id === data.currentCourseId ? ICON_CHECK : ""}
    </div>
  `).join("");
}

function selectCourseFromDropdown(id) {
  data.currentCourseId = id;
  saveData();
  selectedPick = [];
  renderCourseSelect();
  closeCourseDropdown();
  switchView(view);
}

function toggleCourseDropdown() {
  const dropdown = document.getElementById("course-dropdown");
  const willOpen = dropdown.classList.contains("hidden");
  if (willOpen) positionCourseDropdown();
  dropdown.classList.toggle("hidden");
}

function positionCourseDropdown() {
  const btn = document.getElementById("course-current-btn");
  const dropdown = document.getElementById("course-dropdown");
  const rect = btn.getBoundingClientRect();
  const dropdownWidth = 236;
  let left = rect.left;
  if (left + dropdownWidth > window.innerWidth - 8) {
    left = window.innerWidth - dropdownWidth - 8;
  }
  if (left < 8) left = 8;
  dropdown.style.top = `${rect.bottom + 6}px`;
  dropdown.style.left = `${left}px`;
}

function closeCourseDropdown() {
  document.getElementById("course-dropdown").classList.add("hidden");
}

document.getElementById("course-current-btn").addEventListener("click", (e) => {
  e.stopPropagation();
  toggleCourseDropdown();
});

document.addEventListener("click", (e) => {
  const dropdown = document.getElementById("course-dropdown");
  if (!dropdown.classList.contains("hidden") && !dropdown.contains(e.target) && e.target.id !== "course-current-btn") {
    closeCourseDropdown();
  }
});

document.getElementById("btn-manage-courses").addEventListener("click", openCourseManager);

function openCourseManager() {
  closeMobileMenu();
  renderCourseManagerContent();
  document.getElementById("modal-overlay").classList.remove("hidden");
}

function renderCourseManagerContent() {
  document.getElementById("modal-content").innerHTML = `
    <button class="modal-close" onclick="closeModal()">Cerrar</button>
    <p style="font-family: var(--font-display); font-weight:700; font-size:16px; margin:0 0 4px;">Mis cursos</p>
    <p class="muted small" style="margin:0 0 16px;">Cada curso tiene sus propios alumnos, grupos, asistencia y TPs.</p>

    <button class="btn btn-accent" style="margin-bottom:16px" onclick="openAcademicSettings()">Configuración académica del curso actual</button>
    <div id="course-manager-list" style="display:flex; flex-direction:column; gap:9px; margin-bottom:20px;"></div>

    <p style="font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; color:var(--text-secondary); margin: 0 0 9px;">Agregar curso nuevo</p>
    <div style="display:flex; gap:8px;">
      <input type="text" id="new-course-name" placeholder="Ej: 4to año - Turno tarde" class="input-inline" style="flex:1;">
      <button class="btn btn-accent" id="btn-add-course">Crear</button>
    </div>
  `;
  renderCourseManagerList();
  document.getElementById("btn-add-course").addEventListener("click", debounceClick(addCourse));
  document.getElementById("new-course-name").addEventListener("keydown", e => {
    if (e.key === "Enter") document.getElementById("btn-add-course").click();
  });
}


function renderCourseManagerList() {
  const list = document.getElementById("course-manager-list");
  list.innerHTML = data.courses.map(c => `
    <div class="course-card">
      <div class="course-card-name-wrap">
        <p class="course-card-name" id="course-name-display-${c.id}">${esc(c.name)}</p>
        <input type="text" class="input-inline course-rename-input hidden" id="course-name-input-${c.id}" value="${esc(c.name)}" data-course-id="${c.id}">
      </div>
      <div class="course-card-actions">
        <button class="icon-btn" title="Renombrar curso" onclick="startRenameCourse(${c.id})">${ICON_PENCIL}</button>
        ${c.id === data.currentCourseId ? '<span class="status-pill al_dia">Actual</span>' : `<button class="btn" onclick="switchToCourse(${c.id})">Usar</button>`}
        <button class="link-btn" onclick="deleteCourse(${c.id})">${ICON_TRASH}</button>
      </div>
    </div>
  `).join("");

  list.querySelectorAll(".course-rename-input").forEach(input => {
    input.addEventListener("keydown", e => { if (e.key === "Enter") input.blur(); });
    input.addEventListener("blur", () => renameCourse(Number(input.dataset.courseId), input.value));
  });
}

function startRenameCourse(id) {
  document.getElementById(`course-name-display-${id}`).classList.add("hidden");
  const input = document.getElementById(`course-name-input-${id}`);
  input.classList.remove("hidden");
  input.focus();
  input.select();
}

function switchToCourse(id) {
  data.currentCourseId = id;
  saveData();
  selectedPick = [];
  renderCourseSelect();
  renderCourseManagerList();
  switchView(view);
}

async function renameCourse(id, newName) {
  const name = newName.trim();
  if (!name) { showToast("El nombre del curso no puede quedar vacio", "error"); renderCourseManagerList(); return; }
  if (data.courses.some(c => c.id !== id && c.name.trim().toLowerCase() === name.toLowerCase())) {
    showToast("Ya existe un curso con ese nombre", "error");
    renderCourseManagerList();
    return;
  }
  const course = data.courses.find(c => c.id === id);
  course.name = name;
  saveData();
  renderCourseSelect();
  renderCourseManagerList();
}

const addCourse = () => {
  const input = document.getElementById("new-course-name");
  const name = input.value.trim();
  if (!name) { showToast("Escribi el nombre del curso", "error"); return; }
  if (nameTaken(data.courses, name)) { showToast("Ya existe un curso con ese nombre", "error"); return; }
  const id = newId();
  data.courses.push({ id, name });
  data.courseData[id] = emptyCourseData();
  saveData();
  input.value = "";
  renderCourseSelect();
  renderCourseManagerList();
  showToast(`Curso "${name}" creado`, "success");
};

async function deleteCourse(id) {
  if (data.courses.length <= 1) {
    showToast("Tiene que quedar al menos un curso.", "error");
    return;
  }
  const course = data.courses.find(c => c.id === id);
  const ok = await showConfirm(`Eliminar el curso "${course.name}"? Se borran todos sus alumnos, asistencias, grupos y TPs. Esto no se puede deshacer.`);
  if (!ok) return;

  data.courses = data.courses.filter(c => c.id !== id);
  delete data.courseData[id];
  if (data.currentCourseId === id) {
    data.currentCourseId = data.courses[0].id;
  }
  saveData();
  renderCourseSelect();
  renderCourseManagerList();
  switchView(view);
  showToast("Curso eliminado", "success");
}

// ---------- Init ----------
// El arranque real pasa por auth.onAuthStateChanged (ver arriba):
// muestra el login o carga los datos y recien ahi pinta el panel.
function openAcademicSettings() {
  closeMobileMenu();
  const c = academicSettings();
  document.getElementById("modal-content").innerHTML = `<div class="academic-panel">
    <header class="academic-header"><span class="academic-kicker">AJUSTES DEL CURSO</span><button type="button" class="academic-close" aria-label="Cerrar configuración" onclick="closeModal()">×</button><h2>Configuración académica</h2><p>${esc(data.courses.find(x=>x.id===data.currentCourseId).name)}</p></header>
    <div class="academic-body">
      <section class="academic-section"><h3>Evaluaciones</h3><p class="academic-description">Definí cómo se evalúa la materia.</p>
      <label class="academic-field" for="cfg-p"><span>Cantidad de parciales<small>De 0 a 10 evaluaciones</small></span><input id="cfg-p" type="number" inputmode="numeric" min="0" max="10" value="${c.parciales}"></label>
      <label class="academic-field"><span>Recuperatorios<small>Una instancia por parcial</small></span><input class="academic-switch" id="cfg-r" type="checkbox" ${c.recuperatorios?'checked':''}></label>
      <label class="academic-field"><span>Proyecto integrador</span><input class="academic-switch" id="cfg-i" type="checkbox" ${c.integrador?'checked':''}></label>
      <label class="academic-field" for="cfg-n"><span>Nota mínima<small>Para regularizar la materia</small></span><input id="cfg-n" type="number" inputmode="decimal" min="1" max="10" step="0.1" value="${c.minima}"></label></section>
      <section class="academic-section"><h3>Asistencia</h3><label class="academic-field"><span>Asistencia obligatoria<small>Validar faltas para regularizar</small></span><input class="academic-switch" id="cfg-a" type="checkbox" ${c.asistencia?'checked':''}></label>
      <label class="academic-field" id="cfg-f-row" for="cfg-f" ${c.asistencia?'':'hidden'}><span>Límite de faltas<small>Queda libre al alcanzar este número</small></span><input id="cfg-f" type="number" inputmode="numeric" min="1" value="${c.faltas}"></label></section>
      <p class="academic-note">Las evaluaciones desactivadas se ocultan sin borrar sus notas.</p>
    </div><footer class="academic-footer"><button class="btn" onclick="closeModal()">Cancelar</button><button class="btn btn-accent" onclick="saveAcademicSettings()">Guardar configuración</button></footer></div>`;
  document.getElementById("cfg-a").addEventListener("change", e => { document.getElementById("cfg-f-row").hidden = !e.target.checked; });
  document.getElementById("modal-overlay").classList.remove("hidden");
}
async function saveAcademicSettings() {
  const el = id => document.getElementById(id);
  const p = Number(el("cfg-p").value), n = Number(el("cfg-n").value), f = Number(el("cfg-f").value);
  if (!el("cfg-p").value || !Number.isInteger(p) || p<0 || p>10 || !Number.isFinite(n) || n<1 || n>10 || !Number.isInteger(f) || f<1) { showToast("Revisá los valores de configuración", "error"); return; }
  currentCourse().academicSettings = {parciales:p, minima:n, faltas:f, recuperatorios:el("cfg-r").checked, integrador:el("cfg-i").checked, asistencia:el("cfg-a").checked};
  const button = document.querySelector('#modal-content button[onclick="saveAcademicSettings()"]');
  if (button) button.disabled = true;
  try {
    if (!currentUser) throw new Error("Sin sesión");
    await docRef(currentUser.uid).set(data);
    closeModal(); renderCourseSelect(); switchView(view); showToast("Configuración guardada", "success");
  } catch (error) {
    showToast("No se pudo confirmar el guardado. Revisá la conexión e intentá nuevamente.", "error");
  } finally { if (button) button.disabled = false; }
}

function editRosterName(id) {
  const student = currentCourse().students.find(s => s.id === id);
  if (!student) return;
  openForm("Editar alumno", "Modificá el apellido y nombre completo.", student.name, false, value => {
    const name=value.trim();
    if(currentCourse().students.some(s=>s.id!==id && s.name.toLowerCase()===name.toLowerCase())) {showToast("Ya existe un alumno con ese nombre", "error");return false;}
    student.name=name;saveData();renderStudentsTable();return true;
  });
}

// V9: paginación por vista, independiente de los datos académicos.
const pages = Object.create(null);
function pageOffset(key){const p=pages[key];return p?p.page*p.size:0;}
function pageSlice(key, items, render, rowHeight, fixed){
  const ids={roster:'table-alumnos',attendance:'attendance-list',history:'table-historial',dates:'table-historial',tps:'tp-list',deliveries:'tp-list',picker:'group-picker',groups:'group-list'};
  const host=document.getElementById(ids[key]);
  const old=pages[key]||{page:0,size:1};
  const top=host.getBoundingClientRect().top;
  const size=fixed|| (key==='dates'?Math.max(1,Math.floor((innerWidth-330)/75)):Math.max(1,Math.floor((innerHeight-(top>0?top:300)-(key==='attendance'?110:key==='history'?125:65))/rowHeight)));
  const total=Math.max(1,Math.ceil(items.length/size));
  const page=Math.min(old.page,total-1);pages[key]={page,size};
  let bar=document.getElementById('pager-'+key);
  if(!bar){bar=document.createElement('div');bar.id='pager-'+key;bar.className='v9-pager';host.after(bar);}
  bar.replaceChildren();
  const label=document.createElement('span');label.textContent=`${key==='dates'?'Fechas · ':''}${items.length?page*size+1:0} a ${Math.min((page+1)*size,items.length)} de ${items.length}`;bar.append(label);
  const add=(label,n,disabled=false)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.disabled=disabled;b.className='btn '+(n===page?'btn-accent':'');b.onclick=()=>{pages[key].page=n;render();};bar.append(b);};
  add('‹',page-1,page===0);for(let n=Math.max(0,Math.min(page-2,total-5));n<Math.min(total,Math.max(5,page+3));n++)add(String(n+1),n);add('›',page+1,page===total-1);
  bar.hidden=items.length===0;
  return items.slice(page*size,(page+1)*size);
}
function openForm(title,description,value,multi,submit){
  const box=document.getElementById('modal-content');
  box.innerHTML=`<div class="v9-form"><button class="modal-close" onclick="closeModal()" aria-label="Cerrar">×</button><h2>${esc(title)}</h2><p class="muted">${esc(description)}</p><form><label for="v9-field">${multi?'Lista de alumnos':'Apellido y nombre'}</label>${multi?'<textarea id="v9-field" rows="5" class="bulk-textarea" required></textarea>':'<input id="v9-field" class="input-inline" required>'}<div class="confirm-actions"><button type="button" class="btn" onclick="closeModal()">Cancelar</button><button class="btn btn-accent" type="submit">Guardar cambios</button></div></form></div>`;
  const field=box.querySelector('#v9-field');field.value=value;box.querySelector('form').onsubmit=e=>{e.preventDefault();if(field.value.trim()&&submit(field.value)!==false)closeModal();};document.getElementById('modal-overlay').classList.remove('hidden');field.focus();
}
function addRosterModal(multi){openForm(multi?'Importar lista':'Agregar alumno',multi?'Pegá un alumno por línea.':'Ingresá el apellido y nombre completo.','',multi,value=>{const input=document.getElementById(multi?'bulk-students':'new-student-name');input.value=value;document.getElementById(multi?'btn-bulk-add':'btn-add-student').click();return true;});}

let resizeV9;window.addEventListener('resize',()=>{clearTimeout(resizeV9);resizeV9=setTimeout(()=>{if(!data||document.getElementById('app-root').classList.contains('hidden'))return;if(view==='alumnos')renderStudentsTable();if(view==='asistencia'){renderAttendanceList();renderAttendanceHistory();}if(view==='tps')renderTpList();if(view==='grupos'){renderGroupPicker();renderGroupList();}},150);});
