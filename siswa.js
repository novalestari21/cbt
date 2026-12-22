// siswa.js — 100% Firebase Realtime Database & Auth
// Fitur: Token Dinamis, Jadwal Otomatis, Deteksi Login Ganda, Broadcast Realtime,
//        Keyboard & Swipe, Toast Sisa Waktu, Penghitung Kata Esai, Review Pembahasan,
//        Live Monitoring, Force Submit, Hybrid Auto-Save, Audio Listening, Esai, Bobot Otomatis/Manual, Dark Mode & Bukti PDF
import { db, auth } from "./firebase-config.js";
import {
  ref,
  get,
  set,
  remove,
  onValue,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import {
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const STORAGE_KEY_EXAM = "CBT_EXAM_SESSION_FB_V1";
const STORAGE_KEY_FONT = "CBT_FONT_SIZE_V1";
const STORAGE_KEY_DARK = "CBT_DARK_MODE_V1";
const STORAGE_KEY_DEVICE = "CBT_DEVICE_ID_V1";

function getDeviceId() {
  let id = localStorage.getItem(STORAGE_KEY_DEVICE);
  if (!id) {
    id = `DEV_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    localStorage.setItem(STORAGE_KEY_DEVICE, id);
  }
  return id;
}

const EXAM_QUOTES = [
  { text: "Kesuksesan dimulai dari keberanian untuk mencoba dan kejujuran dalam setiap langkah.", author: "Semangat Ujian" },
  { text: "Belajar hari ini adalah investasi terbaik untuk masa depan yang gemilang.", author: "Generasi Berprestasi" },
  { text: "Fokus, tenang, dan percaya pada usaha yang telah kamu persiapkan.", author: "Motivasi Belajar" },
  { text: "Nilai tertinggi sejati adalah ketika kamu berhasil dengan usaha sendiri.", author: "Integritas Pelajar" },
  { text: "Setiap soal yang sulit adalah kesempatan untuk menunjukkan kemampuan terbaikmu.", author: "Pantang Menyerah" }
];

let masterState = {
  isAktif: true,
  config: {
    durasi: 60,
    kkm: 75,
    acakSoal: true,
    acakJawaban: true,
    hanyaSatuKali: true,
    tampilHasil: true,
    tampilPembahasan: false,
    toleransiTab: 3,
    tokenAktif: false,
    tokenUjian: "",
    jadwalStart: "",
    jadwalEnd: "",
    bobotOtomatisAktif: true,
    multiJenjangAktif: true,
    daftarJenjang: ["Kelas 7", "Kelas 8", "Kelas 9"],
    statusPerJenjang: {},
    durasiPerJenjang: {}
  },
  allSoal: [],
  soalAktif: []
};

let examSession = {
  active: false,
  submissionId: "",
  participantKey: "",
  deviceId: getDeviceId(),
  nama: "",
  kelas: "",
  jenjang: "",
  soalOrder: [],
  opsiOrder: {},
  jawaban: {},      // PG: { itemId: [0] } | Esai: { itemId: "teks jawaban" }
  ragu: {},
  audioPlays: {},   // { itemId: jumlah_telah_diputar }
  currentIdx: 0,
  endTime: 0,
  pelanggaran: 0,
  maxPelanggaran: 3,
  timerInterval: null,
  isSubmitting: false,
  warned10: false,
  warned5: false
};

let lastRincianFinal = [];
let currentFontSize = Number(localStorage.getItem(STORAGE_KEY_FONT)) || 1.05;
let guruModuleLoaded = false;
let liveSyncTimeout = null;
let liveForceUnsub = null;
let liveBroadcastUnsub = null;
let lastBroadcastTs = 0;

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatTeksSoalAman(raw) {
  const str = String(raw ?? "");
  if (/<(p|div|br|b|strong|i|em|u|s|strike|ul|ol|li|blockquote|span|font|sub|sup)\b/i.test(str)) {
    return str;
  }
  return escapeHtml(str);
}

function normalizeFbArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter(Boolean);
  if (typeof val === "object") {
    return Object.keys(val)
      .sort((a, b) => Number(a) - Number(b))
      .map((k) => val[k])
      .filter(Boolean);
  }
  return [];
}

function shuffleArray(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function makeParticipantKey(nama, kelas, jenjang) {
  const clean = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "_");
  return `${clean(jenjang)}__${clean(kelas)}__${clean(nama)}`;
}

function isSoalTerjawab(itemId) {
  const val = examSession.jawaban[itemId];
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === "string") return val.trim().length > 0;
  return false;
}

function updateEsaiWordCount(text) {
  const el = $("esaiWordCount");
  if (!el) return;
  const trimmed = String(text || "").trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const chars = String(text || "").length;
  el.textContent = `${words} kata • ${chars} karakter`;
}

function applyFontSize() {
  document.documentElement.style.setProperty("--soal-font-size", `${currentFontSize.toFixed(2)}rem`);
  localStorage.setItem(STORAGE_KEY_FONT, currentFontSize.toFixed(2));
}

function applyDarkMode(isDark) {
  document.body.classList.toggle("dark-mode", isDark);
  const icon = $("iconDark");
  if (icon) icon.className = isDark ? "bi bi-sun-fill text-warning" : "bi bi-moon-stars-fill";
  localStorage.setItem(STORAGE_KEY_DARK, isDark ? "1" : "0");
}

function startAutoQuotes() {
  const qText = $("quoteText");
  const qAuthor = $("quoteAuthor");
  if (!qText || !qAuthor) return;
  let idx = 0;
  setInterval(() => {
    idx = (idx + 1) % EXAM_QUOTES.length;
    qText.parentElement.style.opacity = "0";
    setTimeout(() => {
      qText.textContent = `"${EXAM_QUOTES[idx].text}"`;
      qAuthor.textContent = `— ${EXAM_QUOTES[idx].author}`;
      qText.parentElement.style.opacity = "1";
    }, 350);
  }, 6000);
}

window.addEventListener("DOMContentLoaded", () => {
  applyFontSize();
  applyDarkMode(localStorage.getItem(STORAGE_KEY_DARK) === "1");
  startAutoQuotes();
  bindUIEvents();
  bindSwipeNavigation();
  listenNetworkStatus();
  listenMasterFirebase();
  listenBroadcastGuru();
  cekResumeUjianLokal();

  onAuthStateChanged(auth, (user) => {
    if (user && !$("section-guru").classList.contains("d-none")) {
      loadAndStartGuruPanel();
    }
  });
});

function bindUIEvents() {
  $("formIdentitas").addEventListener("submit", mulaiUjian);
  $("selectJenjangSiswa").addEventListener("change", onChangeJenjangSiswa);

  $("btnToggleDark").addEventListener("click", () => {
    applyDarkMode(!document.body.classList.contains("dark-mode"));
  });

  if ($("btnCloseBroadcast")) {
    $("btnCloseBroadcast").addEventListener("click", () => {
      $("broadcastBanner").classList.add("d-none");
    });
  }

  $("btnPrev").addEventListener("click", () => {
    if (examSession.currentIdx > 0) renderSoal(examSession.currentIdx - 1);
  });
  $("btnNext").addEventListener("click", () => {
    if (examSession.currentIdx < examSession.soalOrder.length - 1) {
      renderSoal(examSession.currentIdx + 1);
    }
  });
  $("btnRagu").addEventListener("click", toggleRaguSoal);
  $("btnSelesaiUjian").addEventListener("click", konfirmasiSelesai);
  $("btnKembaliUjian").addEventListener("click", kembaliKeUjianFullscreen);
  $("btnKembaliAwal").addEventListener("click", () => location.reload());
  $("btnCetakBukti").addEventListener("click", () => {
    document.body.classList.remove("printing-doc");
    window.print();
  });

  if ($("btnToggleReview")) {
    $("btnToggleReview").addEventListener("click", () => {
      const box = $("reviewJawabanContainer");
      const hidden = box.classList.toggle("d-none");
      $("btnToggleReview").innerHTML = hidden
        ? `<i class="bi bi-journal-check me-1"></i> Lihat Pembahasan`
        : `<i class="bi bi-eye-slash me-1"></i> Sembunyikan Pembahasan`;
    });
  }

  // Input Esai + Penghitung Kata
  $("inputJawabanEsai").addEventListener("input", (e) => {
    const itemId = examSession.soalOrder[examSession.currentIdx];
    const val = e.target.value;
    updateEsaiWordCount(val);
    if (val.trim()) examSession.jawaban[itemId] = val;
    else delete examSession.jawaban[itemId];
    renderNavigasiSoal();
    simpanExamStateLokal();
  });

  // Audio Stimulus Player
  $("btnPlayAudio").addEventListener("click", () => {
    const itemId = examSession.soalOrder[examSession.currentIdx];
    const soal = getSoalById(itemId);
    const maxPlay = Number(soal?.maxAudioPlay || 2);
    const used = Number(examSession.audioPlays[itemId] || 0);
    const player = $("soalAudioPlayer");
    if (!player.paused) return;
    if (used >= maxPlay) {
      Swal.fire("Batas Tercapai", `Audio ini hanya dapat diputar maksimal ${maxPlay} kali.`, "warning");
      return;
    }
    examSession.audioPlays[itemId] = used + 1;
    simpanExamStateLokal();
    updateAudioUI(soal, itemId);
    player.currentTime = 0;
    player.play().catch(() => {
      $("lblStatusAudio").textContent = "Gagal memutar URL audio.";
    });
  });

  $("soalAudioPlayer").addEventListener("ended", () => {
    const itemId = examSession.soalOrder[examSession.currentIdx];
    const soal = getSoalById(itemId);
    updateAudioUI(soal, itemId);
  });

  $("btnFontDec").addEventListener("click", () => {
    currentFontSize = Math.max(0.85, currentFontSize - 0.1);
    applyFontSize();
  });
  $("btnFontInc").addEventListener("click", () => {
    currentFontSize = Math.min(1.6, currentFontSize + 0.1);
    applyFontSize();
  });

  $("soalImg").addEventListener("click", () => {
    const src = $("soalImg").src;
    if (!src || !window.Swal) return;
    Swal.fire({
      imageUrl: src,
      imageAlt: "Gambar Soal",
      showConfirmButton: false,
      showCloseButton: true,
      width: "auto",
      padding: "0.5rem"
    });
  });

  $("btnModeGuru").addEventListener("click", () => {
    if (window.bootstrap && window.bootstrap.Modal) {
      window.bootstrap.Modal.getOrCreateInstance($("modalLogin")).show();
    } else {
      alert("Halaman sedang memuat komponen, silakan tunggu 1-2 detik lalu klik lagi.");
    }
  });
  $("formLoginGuru").addEventListener("submit", prosesLoginGuru);
  $("btnModeSiswa").addEventListener("click", async () => {
    await signOut(auth);
    $("section-guru").classList.add("d-none");
    $("section-identitas").classList.remove("d-none");
    $("btnModeGuru").classList.remove("d-none");
    $("btnModeSiswa").classList.add("d-none");
    $("btnToggleSidebar").classList.add("d-none");
  });
}

// --- GESTUR SWIPE (MOBILE/TABLET) ---
function bindSwipeNavigation() {
  const area = $("soalSwipeArea");
  if (!area) return;
  let startX = 0;
  let startY = 0;
  area.addEventListener("touchstart", (e) => {
    if (!examSession.active) return;
    startX = e.changedTouches[0].clientX;
    startY = e.changedTouches[0].clientY;
  }, { passive: true });
  area.addEventListener("touchend", (e) => {
    if (!examSession.active) return;
    const dx = e.changedTouches[0].clientX - startX;
    const dy = e.changedTouches[0].clientY - startY;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 50) {
      if (dx < 0 && examSession.currentIdx < examSession.soalOrder.length - 1) {
        renderSoal(examSession.currentIdx + 1);
      } else if (dx > 0 && examSession.currentIdx > 0) {
        renderSoal(examSession.currentIdx - 1);
      }
    }
  }, { passive: true });
}

// --- BROADCAST REALTIME DARI GURU ---
function listenBroadcastGuru() {
  if (liveBroadcastUnsub) liveBroadcastUnsub();
  liveBroadcastUnsub = onValue(ref(db, "cbt_broadcast"), (snap) => {
    const data = snap.val();
    if (!data || !data.pesan || !data.timestamp) return;
    if (data.timestamp <= lastBroadcastTs) return;
    lastBroadcastTs = data.timestamp;
    if (!examSession.active) return;
    const banner = $("broadcastBanner");
    const txt = $("broadcastText");
    if (banner && txt) {
      txt.textContent = data.pesan;
      banner.classList.remove("d-none");
    }
  });
}

function listenNetworkStatus() {
  const update = () => {
    const el = $("badgeNetStatus");
    if (!el) return;
    el.innerHTML = navigator.onLine
      ? `<span class="net-status-dot net-online"></span> Online`
      : `<span class="net-status-dot net-offline"></span> Offline`;
  };
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  update();
}

function listenMasterFirebase() {
  onValue(
    ref(db, "cbt_master"),
    (snapshot) => {
      const data = snapshot.val();
      if (data && typeof data === "object") {
        const normAll = normalizeFbArray(data.allSoal);
        masterState.isAktif = data.isAktif !== false;
        masterState.config = { ...masterState.config, ...(data.config || {}) };
        masterState.allSoal = normAll;
        masterState.soalAktif = normAll.filter((s) => s && s.isNonaktif !== true);
      }
      applyConfigToIdentitasUI();
    },
    (err) => {
      console.warn("Firebase listen error:", err.message);
      const badge = $("badgePreloadStatus");
      if (badge) {
        badge.className = "badge bg-danger-subtle text-danger";
        badge.textContent = "Koneksi Terputus";
      }
    }
  );
}

function cekJadwalStatus(cfg) {
  const now = Date.now();
  const start = cfg.jadwalStart ? new Date(cfg.jadwalStart).getTime() : null;
  const end = cfg.jadwalEnd ? new Date(cfg.jadwalEnd).getTime() : null;
  if (start && now < start) {
    return { allowed: false, text: `Ujian dibuka pada ${new Date(start).toLocaleString("id-ID")}` };
  }
  if (end && now > end) {
    return { allowed: false, text: `Jadwal ujian telah berakhir (${new Date(end).toLocaleString("id-ID")})` };
  }
  if (start || end) {
    const sTxt = start ? new Date(start).toLocaleString("id-ID") : "Sekarang";
    const eTxt = end ? new Date(end).toLocaleString("id-ID") : "Tanpa Batas";
    return { allowed: true, text: `Jadwal: ${sTxt} s/d ${eTxt}` };
  }
  return { allowed: true, text: "" };
}

function applyConfigToIdentitasUI() {
  const cfg = masterState.config || {};
  const boxJenjang = $("boxPilihJenjangSiswa");
  const selJenjang = $("selectJenjangSiswa");
  const daftar =
    Array.isArray(cfg.daftarJenjang) && cfg.daftarJenjang.length > 0
      ? cfg.daftarJenjang
      : ["Kelas 7", "Kelas 8", "Kelas 9"];

  if (cfg.multiJenjangAktif === false) {
    boxJenjang.classList.add("d-none");
  } else {
    boxJenjang.classList.remove("d-none");
    const prev = selJenjang.value;
    selJenjang.innerHTML = daftar
      .map((j) => `<option value="${escapeHtml(j)}">${escapeHtml(j)}</option>`)
      .join("");
    if (daftar.includes(prev)) selJenjang.value = prev;
  }

  const boxToken = $("boxTokenUjian");
  if (boxToken) boxToken.classList.toggle("d-none", !cfg.tokenAktif);

  const jadwal = cekJadwalStatus(cfg);
  const boxJadwal = $("boxJadwalInfo");
  if (boxJadwal && $("textJadwalInfo")) {
    if (jadwal.text) {
      $("textJadwalInfo").textContent = jadwal.text;
      boxJadwal.classList.remove("d-none");
      boxJadwal.className = jadwal.allowed
        ? "alert alert-secondary py-2 px-3 small mb-2 rounded-3"
        : "alert alert-danger py-2 px-3 small mb-2 rounded-3";
    } else {
      boxJadwal.classList.add("d-none");
    }
  }

  onChangeJenjangSiswa();
}

function onChangeJenjangSiswa() {
  const cfg = masterState.config || {};
  const jenjang = cfg.multiJenjangAktif === false ? "" : $("selectJenjangSiswa").value;
  const durasi =
    jenjang && cfg.durasiPerJenjang && cfg.durasiPerJenjang[jenjang]
      ? Number(cfg.durasiPerJenjang[jenjang])
      : Number(cfg.durasi || 60);
  $("textDurasiInformasi").textContent = durasi;

  const badge = $("badgePreloadStatus");
  if (!badge) return;
  const filtered = jenjang
    ? masterState.soalAktif.filter((s) => !s.jenjang || s.jenjang === "Semua" || s.jenjang === jenjang)
    : masterState.soalAktif;

  const jadwal = cekJadwalStatus(cfg);
  if (!masterState.isAktif || !jadwal.allowed) {
    badge.className = "badge bg-danger-subtle text-danger";
    badge.textContent = "Ujian Ditutup";
  } else if (filtered.length > 0) {
    badge.className = "badge bg-success-subtle text-success";
    badge.innerHTML = `<i class="bi bi-check-circle-fill me-1"></i>Siap (${filtered.length} Soal)`;
  } else {
    badge.className = "badge bg-warning-subtle text-warning-emphasis";
    badge.textContent = "Menunggu Soal";
  }
}

async function mulaiUjian(e) {
  e.preventDefault();
  unlockAlarmAudio();

  const nama = $("namaSiswa").value.trim();
  const kelas = $("kelasSiswa").value.trim();
  const cfg = masterState.config || {};
  const jenjang = cfg.multiJenjangAktif === false ? "" : $("selectJenjangSiswa").value;

  if (!nama || !kelas) {
    Swal.fire("Lengkapi Data", "Nama lengkap dan rombel kelas wajib diisi.", "warning");
    return;
  }

  if (!masterState.isAktif) {
    Swal.fire("Ujian Belum Dibuka", "Saat ini guru sedang menutup akses ujian.", "warning");
    return;
  }

  const jadwal = cekJadwalStatus(cfg);
  if (!jadwal.allowed) {
    Swal.fire("Di Luar Jadwal", jadwal.text, "warning");
    return;
  }

  if (cfg.tokenAktif && String(cfg.tokenUjian || "").trim() !== "") {
    const tokenInput = ($("inputTokenSiswa")?.value || "").trim().toUpperCase();
    const tokenBenar = String(cfg.tokenUjian).trim().toUpperCase();
    if (!tokenInput || tokenInput !== tokenBenar) {
      Swal.fire("Token Salah", "Token ujian yang Anda masukkan tidak sesuai atau kosong.", "error");
      return;
    }
  }

  if (jenjang && cfg.statusPerJenjang && cfg.statusPerJenjang[jenjang] === false) {
    Swal.fire("Ujian Ditutup", `Ujian untuk ${jenjang} sedang dinonaktifkan oleh guru.`, "warning");
    return;
  }

  const poolSoal = masterState.soalAktif.filter(
    (s) => !jenjang || !s.jenjang || s.jenjang === "Semua" || s.jenjang === jenjang
  );

  if (poolSoal.length === 0) {
    Swal.fire("Soal Belum Tersedia", `Belum ada soal aktif untuk ${jenjang || "ujian ini"}.`, "warning");
    return;
  }

  const btn = $("btnMulai");
  const origText = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner-border spinner-border-sm me-2"></span>Menyiapkan Ujian...`;

  try {
    const pKey = makeParticipantKey(nama, kelas, jenjang);
    if (cfg.hanyaSatuKali !== false) {
      const doneSnap = await get(ref(db, `cbt_done_locks/${pKey}`));
      if (doneSnap.exists()) {
        Swal.fire("Akses Ditolak", "Anda sudah pernah menyelesaikan ujian ini.", "error");
        btn.disabled = false;
        btn.innerHTML = origText;
        return;
      }
    }

    const myDeviceId = getDeviceId();
    const liveSnap = await get(ref(db, `cbt_live_sessions/${pKey}`));
    if (liveSnap.exists()) {
      const savedLive = liveSnap.val();
      if (savedLive && Array.isArray(savedLive.soalOrder) && savedLive.endTime > Date.now() && !savedLive.forceSubmit) {
        // Deteksi Login Ganda (Perangkat Berbeda)
        if (savedLive.deviceId && savedLive.deviceId !== myDeviceId) {
          Swal.fire(
            "Login Ganda Terdeteksi",
            "Akun siswa ini sedang aktif mengerjakan ujian di perangkat lain. Hubungi pengawas jika Anda pindah perangkat.",
            "error"
          );
          btn.disabled = false;
          btn.innerHTML = origText;
          return;
        }
        examSession = {
          ...examSession,
          ...savedLive,
          deviceId: myDeviceId,
          jawaban: savedLive.jawaban || {},
          ragu: savedLive.ragu || {},
          audioPlays: savedLive.audioPlays || {},
          timerInterval: null,
          isSubmitting: false
        };
        simpanExamStateLokal();
        masukLayarUjian();
        return;
      }
    }

    const orderedSoal = cfg.acakSoal ? shuffleArray(poolSoal) : poolSoal;
    const soalOrder = orderedSoal.map((s) => String(s.itemId));
    const opsiOrder = {};

    orderedSoal.forEach((s) => {
      if (s.tipe === "esai") return;
      const idxs = (s.pilihan || []).map((_, i) => i);
      opsiOrder[String(s.itemId)] = cfg.acakJawaban ? shuffleArray(idxs) : idxs;
    });

    const durasiMenit =
      jenjang && cfg.durasiPerJenjang && cfg.durasiPerJenjang[jenjang]
        ? Number(cfg.durasiPerJenjang[jenjang])
        : Number(cfg.durasi || 60);

    examSession = {
      active: true,
      submissionId: `SUB_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      participantKey: pKey,
      deviceId: myDeviceId,
      nama,
      kelas,
      jenjang,
      soalOrder,
      opsiOrder,
      jawaban: {},
      ragu: {},
      audioPlays: {},
      currentIdx: 0,
      endTime: Date.now() + durasiMenit * 60 * 1000,
      pelanggaran: 0,
      maxPelanggaran: Number(cfg.toleransiTab || 3),
      timerInterval: null,
      isSubmitting: false,
      warned10: false,
      warned5: false
    };

    simpanExamStateLokal();
    syncLiveSessionToFirebase();
    masukLayarUjian();
  } catch (err) {
    Swal.fire("Gagal Memulai", "Terjadi kendala koneksi: " + err.message, "error");
  } finally {
    btn.disabled = false;
    btn.innerHTML = origText;
  }
}

function getSoalById(itemId) {
  return masterState.allSoal.find((s) => String(s.itemId) === String(itemId));
}

function masukLayarUjian() {
  document.body.classList.add("exam-mode-active");
  $("section-identitas").classList.add("d-none");
  $("section-hasil").classList.add("d-none");
  $("section-guru").classList.add("d-none");
  $("section-ujian").classList.remove("d-none");

  $("btnModeGuru").classList.add("d-none");
  $("headerInfoSiswa").classList.remove("d-none");
  $("headerTimer").classList.remove("d-none");
  $("examProgressWrap").classList.remove("d-none");

  $("hNama").textContent = examSession.nama;
  $("hKelas").textContent = examSession.jenjang
    ? `${examSession.jenjang} • ${examSession.kelas}`
    : `Kelas: ${examSession.kelas}`;

  requestFullscreenSafe();
  aktifkanAntiCurang();
  mulaiTimerUjian();
  renderSoal(examSession.currentIdx);
  listenForceSubmitDariGuru();
}

function syncLiveSessionToFirebase() {
  if (!examSession.active || !examSession.participantKey || examSession.isSubmitting) return;
  clearTimeout(liveSyncTimeout);
  liveSyncTimeout = setTimeout(() => {
    const dijawabCount = examSession.soalOrder.filter((id) => isSoalTerjawab(id)).length;
    set(ref(db, `cbt_live_sessions/${examSession.participantKey}`), {
      participantKey: examSession.participantKey,
      submissionId: examSession.submissionId,
      deviceId: examSession.deviceId || getDeviceId(),
      nama: examSession.nama,
      kelas: examSession.kelas,
      jenjang: examSession.jenjang || "Umum",
      currentIdx: examSession.currentIdx,
      totalSoal: examSession.soalOrder.length,
      dijawabCount,
      pelanggaran: examSession.pelanggaran,
      soalOrder: examSession.soalOrder,
      opsiOrder: examSession.opsiOrder,
      jawaban: examSession.jawaban,
      ragu: examSession.ragu,
      audioPlays: examSession.audioPlays || {},
      endTime: examSession.endTime,
      lastActive: serverTimestamp(),
      forceSubmit: false
    }).catch(() => {});
  }, 500);
}

function listenForceSubmitDariGuru() {
  if (!examSession.participantKey) return;
  if (liveForceUnsub) liveForceUnsub();
  liveForceUnsub = onValue(ref(db, `cbt_live_sessions/${examSession.participantKey}/forceSubmit`), (snap) => {
    if (snap.val() === true && examSession.active && !examSession.isSubmitting) {
      kirimJawabanFinal(true);
    }
  });
}

function cekResumeUjianLokal() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_EXAM);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved && saved.active && Array.isArray(saved.soalOrder) && saved.endTime > Date.now()) {
      examSession = {
        ...examSession,
        ...saved,
        deviceId: getDeviceId(),
        audioPlays: saved.audioPlays || {},
        timerInterval: null,
        isSubmitting: false
      };
      const checkReady = setInterval(() => {
        if (masterState.allSoal.length > 0) {
          clearInterval(checkReady);
          masukLayarUjian();
        }
      }, 200);
      setTimeout(() => clearInterval(checkReady), 10000);
    }
  } catch (e) {}
}

function simpanExamStateLokal() {
  try {
    const toSave = { ...examSession, timerInterval: null };
    localStorage.setItem(STORAGE_KEY_EXAM, JSON.stringify(toSave));
  } catch (e) {}
  syncLiveSessionToFirebase();
}

function hapusExamStateLokal() {
  try {
    localStorage.removeItem(STORAGE_KEY_EXAM);
  } catch (e) {}
}

function updateAudioUI(soal, itemId) {
  const maxPlay = Number(soal?.maxAudioPlay || 2);
  const used = Number(examSession.audioPlays[itemId] || 0);
  const sisa = Math.max(0, maxPlay - used);
  $("lblSisaPutarAudio").textContent = `Sisa putar: ${sisa}x`;
  $("btnPlayAudio").disabled = sisa <= 0;
  $("lblStatusAudio").textContent = sisa <= 0 ? "Batas putar audio telah habis." : `Sudah diputar ${used} dari ${maxPlay} kali.`;
}

function renderSoal(idx) {
  if (idx < 0 || idx >= examSession.soalOrder.length) return;
  examSession.currentIdx = idx;

  const itemId = examSession.soalOrder[idx];
  const soal = getSoalById(itemId);
  if (!soal) return;

  $("noSoalTitle").textContent = `${idx + 1} / ${examSession.soalOrder.length}`;

  // Gambar stimulus
  const imgBox = $("soalImgContainer");
  const imgEl = $("soalImg");
  if (soal.imageUrl) {
    imgEl.src = soal.imageUrl;
    imgBox.classList.remove("d-none");
  } else {
    imgEl.src = "";
    imgBox.classList.add("d-none");
  }

  // Audio stimulus
  const audioBox = $("soalAudioContainer");
  const player = $("soalAudioPlayer");
  player.pause();
  if (soal.audioUrl) {
    player.src = soal.audioUrl;
    audioBox.classList.remove("d-none");
    updateAudioUI(soal, itemId);
  } else {
    player.src = "";
    audioBox.classList.add("d-none");
  }

  $("soalContainer").innerHTML = formatTeksSoalAman(soal.pertanyaan || soal.soal || "");

  const isEsai = soal.tipe === "esai";
  $("pilihanContainer").classList.toggle("d-none", isEsai);
  $("esaiContainer").classList.toggle("d-none", !isEsai);

  if (isEsai) {
    $("multiSelectHint").classList.add("d-none");
    const valEsai = typeof examSession.jawaban[itemId] === "string" ? examSession.jawaban[itemId] : "";
    $("inputJawabanEsai").value = valEsai;
    updateEsaiWordCount(valEsai);
  } else {
    const kunciArr = Array.isArray(soal.jawabanBenar) ? soal.jawabanBenar : Array.isArray(soal.kunci) ? soal.kunci : [];
    const isMulti = Boolean(soal.isMultiple || kunciArr.length > 1);
    $("multiSelectHint").classList.toggle("d-none", !isMulti);

    const selectedArr = Array.isArray(examSession.jawaban[itemId]) ? examSession.jawaban[itemId] : [];
    const orderOpsi = examSession.opsiOrder[itemId] || (soal.pilihan || []).map((_, i) => i);
    const hurufs = ["A", "B", "C", "D", "E", "F"];
    const pilImgs = soal.pilihanImages || soal.pilihanGambar || [];

    $("pilihanContainer").innerHTML = orderOpsi
      .map((origIdx, dispIdx) => {
        const teks = (soal.pilihan || [])[origIdx] ?? "";
        const img = pilImgs[origIdx] || null;
        const isSelected = selectedArr.includes(origIdx);
        const huruf = hurufs[dispIdx] || String(dispIdx + 1);
        const imgHtml = img
          ? `<img src="${escapeHtml(img)}" class="img-fluid rounded border mt-2 d-block" style="max-height:140px;">`
          : "";
        return `
          <div class="option-card ${isSelected ? "selected" : ""}" data-orig="${origIdx}" data-multi="${isMulti}">
            <div class="d-flex align-items-start gap-3">
              <span class="opsi-huruf">${huruf}</span>
              <div class="opsi-unified-text flex-grow-1">${formatTeksSoalAman(teks)}${imgHtml}</div>
            </div>
          </div>
        `;
      })
      .join("");

    $("pilihanContainer").querySelectorAll(".option-card").forEach((el) => {
      el.addEventListener("click", () => {
        pilihJawaban(Number(el.dataset.orig), el.dataset.multi === "true");
      });
    });
  }

  const isRagu = Boolean(examSession.ragu[itemId]);
  const btnRagu = $("btnRagu");
  btnRagu.className = isRagu
    ? "btn btn-warning px-3 px-md-4 rounded-3 fw-bold text-dark shadow-sm"
    : "btn btn-outline-warning px-3 px-md-4 rounded-3 fw-bold text-dark";
  btnRagu.innerHTML = isRagu
    ? `<i class="bi bi-flag-fill me-1"></i> Ragu (Aktif)`
    : `<i class="bi bi-flag me-1"></i> Ragu-Ragu`;

  $("btnPrev").disabled = idx === 0;
  $("btnNext").disabled = idx === examSession.soalOrder.length - 1;

  renderNavigasiSoal();
  simpanExamStateLokal();
}

function pilihJawaban(origIdx, isMulti) {
  const itemId = examSession.soalOrder[examSession.currentIdx];
  let current = Array.isArray(examSession.jawaban[itemId]) ? [...examSession.jawaban[itemId]] : [];

  if (isMulti) {
    if (current.includes(origIdx)) current = current.filter((x) => x !== origIdx);
    else current.push(origIdx);
  } else {
    current = [origIdx];
  }

  if (current.length > 0) examSession.jawaban[itemId] = current.sort((a, b) => a - b);
  else delete examSession.jawaban[itemId];

  const ind = $("saveStatusIndicator");
  ind.innerHTML = `<i class="bi bi-arrow-repeat me-1"></i> Menyimpan...`;
  setTimeout(() => {
    ind.innerHTML = `<i class="bi bi-check-circle-fill me-1"></i> Tersimpan`;
  }, 200);

  renderSoal(examSession.currentIdx);
}

function toggleRaguSoal() {
  const itemId = examSession.soalOrder[examSession.currentIdx];
  if (examSession.ragu[itemId]) delete examSession.ragu[itemId];
  else examSession.ragu[itemId] = true;
  renderSoal(examSession.currentIdx);
}

function renderNavigasiSoal() {
  const total = examSession.soalOrder.length;
  let dijawab = 0;

  $("navigasiSoal").innerHTML = examSession.soalOrder
    .map((itemId, idx) => {
      const terjawab = isSoalTerjawab(itemId);
      if (terjawab) dijawab++;
      const ragu = Boolean(examSession.ragu[itemId]);
      const active = idx === examSession.currentIdx;
      const cls = ["box-nomor", active ? "active" : ragu ? "ragu" : terjawab ? "terjawab" : ""].join(" ");
      return `<div class="${cls}" data-idx="${idx}">${idx + 1}</div>`;
    })
    .join("");

  $("navigasiSoal").querySelectorAll(".box-nomor").forEach((el) => {
    el.addEventListener("click", () => renderSoal(Number(el.dataset.idx)));
  });

  $("lblProgressCount").textContent = `${dijawab} / ${total}`;
  const pct = total > 0 ? Math.round((dijawab / total) * 100) : 0;
  $("examProgressBar").style.width = `${pct}%`;
}

function mulaiTimerUjian() {
  if (examSession.timerInterval) clearInterval(examSession.timerInterval);
  updateTimerDisplay();
  examSession.timerInterval = setInterval(() => {
    const sisaDetik = Math.floor((examSession.endTime - Date.now()) / 1000);
    updateTimerDisplay(sisaDetik);
    if (sisaDetik <= 0) {
      clearInterval(examSession.timerInterval);
      kirimJawabanFinal(true);
    }
  }, 1000);
}

function updateTimerDisplay(sisaDetikParam) {
  const s = Math.max(0, sisaDetikParam !== undefined ? sisaDetikParam : Math.floor((examSession.endTime - Date.now()) / 1000));
  const m = Math.floor(s / 60);
  const d = s % 60;
  $("timer").textContent = `${String(m).padStart(2, "0")} : ${String(d).padStart(2, "0")}`;
  $("headerTimer").classList.toggle("timer-danger", s > 0 && s <= 300);

  // Toast Peringatan Sisa Waktu Kritis (10 menit & 5 menit)
  if (examSession.active && window.Swal) {
    if (s <= 600 && s > 300 && !examSession.warned10) {
      examSession.warned10 = true;
      Swal.fire({ toast: true, position: "top-end", icon: "warning", title: "Sisa waktu 10 menit!", showConfirmButton: false, timer: 4000 });
    }
    if (s <= 300 && s > 0 && !examSession.warned5) {
      examSession.warned5 = true;
      Swal.fire({ toast: true, position: "top-end", icon: "error", title: "Perhatian: Sisa waktu 5 menit lagi!", showConfirmButton: false, timer: 5000 });
    }
  }
}

function konfirmasiSelesai() {
  const total = examSession.soalOrder.length;
  const dijawab = examSession.soalOrder.filter((id) => isSoalTerjawab(id)).length;
  const belum = total - dijawab;
  const jmlRagu = Object.keys(examSession.ragu).length;

  Swal.fire({
    title: "Kirim Jawaban Ujian?",
    html: `Terjawab: <b>${dijawab}</b> dari <b>${total}</b> soal.` +
      (belum > 0 ? `<br><span class="text-danger fw-bold">Masih ada ${belum} soal belum dijawab!</span>` : "") +
      (jmlRagu > 0 ? `<br><span class="text-warning fw-bold">Ada ${jmlRagu} soal ditandai Ragu-Ragu.</span>` : ""),
    icon: "question",
    showCancelButton: true,
    confirmButtonColor: "#16a34a",
    confirmButtonText: "Ya, Selesai & Kirim",
    cancelButtonText: "Periksa Lagi"
  }).then((r) => {
    if (r.isConfirmed) kirimJawabanFinal(false);
  });
}

function renderReviewPembahasan(rincian) {
  const box = $("listReviewJawaban");
  const btn = $("btnToggleReview");
  if (!box || !btn) return;
  if (!masterState.config.tampilPembahasan) {
    btn.classList.add("d-none");
    return;
  }
  btn.classList.remove("d-none");
  box.innerHTML = rincian.map((r) => {
    const cls = r.tipe === "esai" ? "border-start border-4 border-info bg-light" : (r.isBenar ? "review-item-ok" : "review-item-err");
    const statusBadge = r.tipe === "esai"
      ? `<span class="badge bg-info text-dark">Esai</span>`
      : (r.isBenar ? `<span class="badge bg-success">Benar</span>` : `<span class="badge bg-danger">Salah</span>`);
    const soalObj = getSoalById(r.itemId) || {};
    const pembahasanHtml = soalObj.pembahasan
      ? `<div class="mt-2 pt-2 border-top small"><b>Pembahasan:</b> ${formatTeksSoalAman(soalObj.pembahasan)}</div>`
      : "";
    return `
      <div class="p-3 rounded-3 mb-2 border ${cls}">
        <div class="d-flex justify-content-between align-items-center mb-1">
          <span class="fw-bold small">Soal No. ${r.no}</span>
          ${statusBadge}
        </div>
        <div class="small mb-2">${formatTeksSoalAman(r.pertanyaan)}</div>
        <div class="small">
          <span class="me-3">Jawaban Anda: <b>${escapeHtml(r.jawabanSiswa)}</b></span>
          <span>Kunci: <b class="text-success">${escapeHtml(r.kunciBenar)}</b></span>
        </div>
        ${pembahasanHtml}
      </div>`;
  }).join("");
}

async function kirimJawabanFinal(isAuto) {
  if (examSession.isSubmitting) return;
  examSession.isSubmitting = true;
  examSession.active = false;
  stopAlarmSiren();
  if (examSession.timerInterval) clearInterval(examSession.timerInterval);

  Swal.fire({
    title: isAuto ? "Waktu Habis / Batas Pelanggaran!" : "Mengirim Jawaban...",
    text: "Menyimpan hasil ujian ke Firebase...",
    allowOutsideClick: false,
    didOpen: () => Swal.showLoading()
  });

  const hurufs = ["A", "B", "C", "D", "E", "F"];
  let jumlahBenar = 0;
  let totalPG = 0;
  let totalBobotPG = 0;
  let skorBobotPG = 0;
  let adaEsai = false;

  const rincian = examSession.soalOrder.map((itemId, idx) => {
    const soal = getSoalById(itemId) || {};
    const bobot = Math.max(0.1, Number(soal.bobot) || 1);

    if (soal.tipe === "esai") {
      adaEsai = true;
      const teksJwb = typeof examSession.jawaban[itemId] === "string" ? examSession.jawaban[itemId] : "";
      return {
        no: idx + 1,
        itemId,
        tipe: "esai",
        bobot,
        pertanyaan: soal.pertanyaan || soal.soal || "",
        jawabanSiswa: teksJwb || "-",
        kunciBenar: "Koreksi Manual",
        isBenar: false,
        skorEsai: null
      };
    }

    totalPG++;
    totalBobotPG += bobot;
    const kunciArr = (Array.isArray(soal.jawabanBenar) ? soal.jawabanBenar : Array.isArray(soal.kunci) ? soal.kunci : [0]).map(Number).sort((a, b) => a - b);
    const jwbArr = (Array.isArray(examSession.jawaban[itemId]) ? examSession.jawaban[itemId] : []).map(Number).sort((a, b) => a - b);
    const isBenar = kunciArr.length === jwbArr.length && kunciArr.every((v, i) => v === jwbArr[i]);
    if (isBenar) {
      jumlahBenar++;
      skorBobotPG += bobot;
    }

    return {
      no: idx + 1,
      itemId,
      tipe: "pg",
      bobot,
      pertanyaan: soal.pertanyaan || soal.soal || "",
      jawabanSiswa: jwbArr.length ? jwbArr.map((i) => hurufs[i] || i).join(", ") : "-",
      kunciBenar: kunciArr.map((i) => hurufs[i] || i).join(", "),
      isBenar
    };
  });

  lastRincianFinal = rincian;
  const jumlahSalah = totalPG - jumlahBenar;
  const useBobotOtomatis = masterState.config.bobotOtomatisAktif === true;
  const nilaiPG = useBobotOtomatis
    ? (totalPG > 0 ? Math.round((jumlahBenar / totalPG) * 100) : 0)
    : (totalBobotPG > 0 ? Math.round((skorBobotPG / totalBobotPG) * 100) : 0);
  const waktuSelesai = new Date().toLocaleString("id-ID");

  const payload = {
    submissionId: examSession.submissionId,
    nama: examSession.nama,
    kelas: examSession.kelas,
    jenjang: examSession.jenjang || "Umum",
    nilai: nilaiPG,
    nilaiPG,
    nilaiEsai: 0,
    statusKoreksi: adaEsai ? "menunggu" : "selesai",
    benar: jumlahBenar,
    salah: jumlahSalah,
    totalPG,
    totalSoal: examSession.soalOrder.length || 1,
    pelanggaran: examSession.pelanggaran,
    waktu: waktuSelesai,
    createdAt: serverTimestamp(),
    rincian
  };

  try {
    await set(ref(db, `cbt_submissions/${examSession.submissionId}`), payload);
    if (masterState.config.hanyaSatuKali !== false && examSession.participantKey) {
      await set(ref(db, `cbt_done_locks/${examSession.participantKey}`), { done: true, at: serverTimestamp() });
    }

    hapusExamStateLokal();
    if (examSession.participantKey) remove(ref(db, `cbt_live_sessions/${examSession.participantKey}`)).catch(() => {});
    if (liveForceUnsub) { liveForceUnsub(); liveForceUnsub = null; }

    nonaktifkanAntiCurang();
    exitFullscreenSafe();
    Swal.close();

    $("section-ujian").classList.add("d-none");
    $("headerTimer").classList.add("d-none");
    $("examProgressWrap").classList.add("d-none");
    $("broadcastBanner").classList.add("d-none");
    $("section-hasil").classList.remove("d-none");
    $("btnModeGuru").classList.remove("d-none");

    $("buktiNama").textContent = examSession.nama;
    $("buktiKelas").textContent = examSession.jenjang ? `${examSession.jenjang} • ${examSession.kelas}` : examSession.kelas;
    $("buktiWaktu").textContent = waktuSelesai;
    $("buktiKode").textContent = examSession.submissionId;

    if (masterState.config.tampilHasil !== false) {
      $("detailNilaiContainer").classList.remove("d-none");
      $("lblJenisNilai").textContent = adaEsai ? "Nilai Sementara (PG)" : "Nilai Akhir";
      $("detailNilai").textContent = nilaiPG;
      $("detailBenar").textContent = jumlahBenar;
      $("detailSalah").textContent = jumlahSalah;
      $("lblInfoEsaiMenunggu").classList.toggle("d-none", !adaEsai);
    }

    renderReviewPembahasan(lastRincianFinal);
  } catch (err) {
    examSession.isSubmitting = false;
    Swal.fire("Gagal Mengirim", "Koneksi bermasalah. Jawaban Anda masih aman di perangkat ini—silakan klik Selesai & Kirim lagi saat online.", "error");
  }
}

// --- ANTI CURANG, SIRINE & FULLSCREEN ---
let alarmAudioCtx = null;
let alarmInterval = null;
let isEnteringFullscreen = false;
let lastViolationTime = 0;

function unlockAlarmAudio() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!alarmAudioCtx) alarmAudioCtx = new AudioCtx();
    if (alarmAudioCtx.state === "suspended") alarmAudioCtx.resume();
  } catch (e) {}
}

function startAlarmSiren() {
  unlockAlarmAudio();
  if (alarmInterval) return;
  const beep = () => {
    try {
      if (!alarmAudioCtx) return;
      if (alarmAudioCtx.state === "suspended") alarmAudioCtx.resume();
      const now = alarmAudioCtx.currentTime;
      const osc = alarmAudioCtx.createOscillator();
      const gain = alarmAudioCtx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.linearRampToValueAtTime(1320, now + 0.25);
      osc.frequency.linearRampToValueAtTime(880, now + 0.5);
      gain.gain.setValueAtTime(0.45, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.52);
      osc.connect(gain);
      gain.connect(alarmAudioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.53);
    } catch (e) {}
  };
  beep();
  alarmInterval = setInterval(beep, 600);
}

function stopAlarmSiren() {
  if (alarmInterval) { clearInterval(alarmInterval); alarmInterval = null; }
}

function requestFullscreenSafe() {
  isEnteringFullscreen = true;
  setTimeout(() => { isEnteringFullscreen = false; }, 900);
  try {
    const el = document.documentElement;
    if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
  } catch (e) {}
}

function exitFullscreenSafe() {
  try {
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  } catch (e) {}
}

function handleViolationTrigger() {
  if (!examSession.active || examSession.isSubmitting) return;
  const now = Date.now();
  if (now - lastViolationTime < 1000) return;
  lastViolationTime = now;
  examSession.pelanggaran++;
  simpanExamStateLokal();
  const sisa = examSession.maxPelanggaran - examSession.pelanggaran;
  if (sisa <= 0) {
    stopAlarmSiren();
    $("cheatOverlay").classList.add("d-none");
    kirimJawabanFinal(true);
    return;
  }
  $("lblSisaKesempatan").textContent = sisa;
  $("cheatOverlay").classList.remove("d-none");
  startAlarmSiren();
}

function kembaliKeUjianFullscreen() {
  stopAlarmSiren();
  $("cheatOverlay").classList.add("d-none");
  requestFullscreenSafe();
}

const onVisibilityChange = () => { if (document.hidden) handleViolationTrigger(); };
const onBlur = () => handleViolationTrigger();
const onFullscreenChange = () => {
  if (isEnteringFullscreen) return;
  const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  if (!isFs && examSession.active && !examSession.isSubmitting) handleViolationTrigger();
};
const onContextMenu = (e) => { if (examSession.active) e.preventDefault(); };

// Anti-Curang + Navigasi Keyboard (Panah Kiri/Kanan, A-E, R)
const onKeydown = (e) => {
  if (!examSession.active) return;
  if ((e.ctrlKey || e.metaKey) && ["c", "v", "x", "u", "p", "s", "a"].includes(e.key.toLowerCase())) e.preventDefault();
  if (e.key === "F12" || e.key === "PrintScreen") e.preventDefault();

  const tag = (document.activeElement?.tagName || "").toLowerCase();
  if (tag === "textarea" || tag === "input") return;

  const key = e.key.toLowerCase();
  if (e.key === "ArrowRight" && examSession.currentIdx < examSession.soalOrder.length - 1) {
    renderSoal(examSession.currentIdx + 1);
  } else if (e.key === "ArrowLeft" && examSession.currentIdx > 0) {
    renderSoal(examSession.currentIdx - 1);
  } else if (key === "r") {
    toggleRaguSoal();
  } else if (["a", "b", "c", "d", "e"].includes(key)) {
    const idxMap = { a: 0, b: 1, c: 2, d: 3, e: 4 };
    const cards = $("pilihanContainer")?.querySelectorAll(".option-card");
    if (cards && cards[idxMap[key]]) cards[idxMap[key]].click();
  }
};

function aktifkanAntiCurang() {
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("blur", onBlur);
  document.addEventListener("fullscreenchange", onFullscreenChange);
  document.addEventListener("webkitfullscreenchange", onFullscreenChange);
  document.addEventListener("contextmenu", onContextMenu);
  document.addEventListener("keydown", onKeydown);
  document.addEventListener("pointerdown", unlockAlarmAudio, { once: true });
}

function nonaktifkanAntiCurang() {
  stopAlarmSiren();
  document.body.classList.remove("exam-mode-active");
  document.removeEventListener("visibilitychange", onVisibilityChange);
  window.removeEventListener("blur", onBlur);
  document.removeEventListener("fullscreenchange", onFullscreenChange);
  document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
  document.removeEventListener("contextmenu", onContextMenu);
  document.removeEventListener("keydown", onKeydown);
  $("cheatOverlay").classList.add("d-none");
}

async function prosesLoginGuru(e) {
  e.preventDefault();
  const email = $("loginUser").value.trim();
  const pass = $("loginPass").value;
  const btn = $("btnSubmitLogin");
  btn.disabled = true;
  btn.textContent = "Memeriksa...";
  try {
    await signInWithEmailAndPassword(auth, email, pass);
    bootstrap.Modal.getInstance($("modalLogin")).hide();
    await loadAndStartGuruPanel();
  } catch (err) {
    Swal.fire("Login Gagal", "Email atau password salah.", "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Masuk Panel";
  }
}

async function loadAndStartGuruPanel() {
  $("section-identitas").classList.add("d-none");
  $("section-ujian").classList.add("d-none");
  $("section-hasil").classList.add("d-none");
  $("section-guru").classList.remove("d-none");
  $("btnModeGuru").classList.add("d-none");
  $("btnModeSiswa").classList.remove("d-none");
  $("btnToggleSidebar").classList.remove("d-none");
  if (!guruModuleLoaded) {
    const guruMod = await import("./guru.js");
    guruModuleLoaded = true;
    window.__CBT_GURU__ = guruMod;
  }
  window.__CBT_GURU__.initGuruPanel(masterState);
}
