// guru.js — Panel Guru 100% Firebase Realtime Database (Lazy-loaded dari siswa.js)
// Fitur: Bobot Otomatis 100, Multi-Jenjang/Umum, Editor & Toggle Dokumen Opsional (PDF),
//        Deteksi Soal Duplikat, Geser Soal Atas/Bawah & Drag-and-Drop, Ceklist Hapus Massal,
//        KKM & Status Tuntas/Remedial, Broadcast Realtime, Jadwal Otomatis, Pembahasan Soal,
//        Multi-Sesi Paket Soal, Token Dinamis, Live Monitoring, Force Submit, Audio Listening,
//        Esai, Import Word/Excel/CSV, Export/Import JSON, Analisis Distraktor A-E & Excel Multi-Sheet
import { db } from "./firebase-config.js";
import {
  ref,
  get,
  set,
  remove,
  onValue,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

let state = {
  master: null,
  nilai: [],
  liveSessions: [],
  arsipNilai: [],
  arsipSoal: [],
  paketSoal: [],
  activeJenjang: "Kelas 7",
  selectedKelas: {
    rekap: null,
    koreksi: null,
    live: null,
    analisis: null,
    arsip: null
  },
  selectedSoalIds: new Set(),
  dragSourceItemId: null,
  parsedWordSoal: [],
  parsedExcelSoal: [],
  initialized: false,
  mammothLoaded: false,
  xlsxLoaded: false,
  searchQuery: { rekap: "", analisis: "", banksoal: "", arsipNilai: "", arsipSoal: "" },
  page: { rekap: 1, analisis: 1, arsipNilai: 1, arsipSoal: 1 },
  pageSize: { rekap: 10, analisis: 10, arsipNilai: 10, arsipSoal: 10 }
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getKKM() {
  return Number(state.master?.config?.kkm ?? 75);
}

function getDaftarJenjang() {
  const d = state.master?.config?.daftarJenjang;
  return Array.isArray(d) && d.length > 0 ? d : ["Kelas 7", "Kelas 8", "Kelas 9"];
}

function getDokumenConfig() {
  const d = state.master?.config?.dokumenUjian || {};
  return {
    tampilBeritaAcara: d.tampilBeritaAcara !== false,
    tampilDaftarHadir: d.tampilDaftarHadir !== false,
    tampilKartuPeserta: d.tampilKartuPeserta !== false,
    namaInstansi: d.namaInstansi || "DINAS PENDIDIKAN — CBT SEKOLAH",
    judulUjian: d.judulUjian || "PENILAIAN SUMATIF / UJIAN CBT",
    mapel: d.mapel || "Bahasa Indonesia",
    tahunPelajaran: d.tahunPelajaran || "2026/2027",
    ruangUjian: d.ruangUjian || "Ruang 01",
    namaPengawas: d.namaPengawas || "______________________"
  };
}

// --- HELPER: NORMALISASI & DETEKSI SOAL DUPLIKAT ---
function normalizeQuestionText(raw) {
  return String(raw || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

function getDuplicateItemIdSet(allSoal = []) {
  const seen = new Map();
  const dupIds = new Set();
  allSoal.forEach((s) => {
    const key = normalizeQuestionText(s.pertanyaan || s.soal || "");
    if (!key) return;
    if (seen.has(key)) {
      dupIds.add(String(seen.get(key)));
      dupIds.add(String(s.itemId));
    } else {
      seen.set(key, s.itemId);
    }
  });
  return dupIds;
}

function isDuplicateQuestion(allSoal, rawText, excludeItemId = null) {
  const target = normalizeQuestionText(rawText);
  if (!target) return false;
  return allSoal.some(
    (s) =>
      String(s.itemId) !== String(excludeItemId || "") &&
      normalizeQuestionText(s.pertanyaan || s.soal || "") === target
  );
}

function getJenjangCardMeta(idx) {
  const palettes = [
    { bg: "bg-primary-subtle", text: "text-primary", icon: "bi-mortarboard-fill" },
    { bg: "bg-success-subtle", text: "text-success", icon: "bi-journal-richtext" },
    { bg: "bg-warning-subtle", text: "text-warning-emphasis", icon: "bi-award-fill" },
    { bg: "bg-info-subtle", text: "text-info-emphasis", icon: "bi-layers-fill" }
  ];
  return palettes[idx % palettes.length];
}

function renderJenjangGridHTML(sectionKey, countFn, subtitleFn) {
  const multi = state.master?.config?.multiJenjangAktif !== false;
  const daftar = multi ? [...getDaftarJenjang(), "ALL"] : ["ALL"];
  return `
    <div class="row g-3">
      ${daftar.map((j, idx) => {
        const isAll = j === "ALL";
        const label = isAll ? (multi ? "Semua Kelas" : "Semua Peserta (Umum)") : j;
        const meta = isAll
          ? { bg: "bg-secondary-subtle", text: "text-secondary", icon: "bi-grid-fill" }
          : getJenjangCardMeta(idx);
        const count = countFn(j);
        const subtitle = subtitleFn(j, count);
        return `
          <div class="col-12 col-sm-6 col-lg-3">
            <div class="jenjang-grid-card btn-pick-jenjang" data-section="${sectionKey}" data-jenjang="${escapeHtml(j)}">
              <div class="d-flex justify-content-between align-items-start mb-3">
                <div class="jenjang-grid-icon ${meta.bg} ${meta.text}">
                  <i class="bi ${meta.icon}"></i>
                </div>
                <span class="badge ${meta.bg} ${meta.text} rounded-pill px-2 py-1">${count}</span>
              </div>
              <div>
                <h6 class="fw-bold mb-1">${escapeHtml(label)}</h6>
                <small class="text-muted">${subtitle}</small>
              </div>
              <div class="mt-3 pt-2 border-top d-flex justify-content-between align-items-center small fw-semibold ${meta.text}">
                <span>Buka Data</span>
                <i class="bi bi-arrow-right-circle"></i>
              </div>
            </div>
          </div>`;
      }).join("")}
    </div>`;
}

function bindPickJenjangGrid(containerId, sectionKey, onPick) {
  const el = $(containerId);
  if (!el) return;
  el.querySelectorAll(`.btn-pick-jenjang[data-section="${sectionKey}"]`).forEach((card) => {
    card.addEventListener("click", () => {
      state.selectedKelas[sectionKey] = card.dataset.jenjang;
      if (state.page[sectionKey] !== undefined) state.page[sectionKey] = 1;
      onPick(card.dataset.jenjang);
    });
  });
}

function compressImageToWebP(file, maxWidth = 900, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let { width, height } = img;
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/webp", quality));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function ensureMammothLoaded() {
  if (state.mammothLoaded && window.mammoth) return;
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js";
    script.onload = () => { state.mammothLoaded = true; resolve(); };
    script.onerror = () => reject(new Error("Gagal memuat library pembaca Word."));
    document.head.appendChild(script);
  });
}

async function ensureXLSXLoaded() {
  if (state.xlsxLoaded && window.XLSX) return;
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
    script.onload = () => { state.xlsxLoaded = true; resolve(); };
    script.onerror = () => reject(new Error("Gagal memuat library Excel (SheetJS)."));
    document.head.appendChild(script);
  });
}

function richToolbarHTML(targetId) {
  return `
    <div class="rich-tb" data-target="${targetId}">
      <button type="button" data-cmd="bold" title="Bold"><b>B</b></button>
      <button type="button" data-cmd="italic" title="Italic"><i>I</i></button>
      <button type="button" data-cmd="underline" title="Underline"><u>U</u></button>
      <button type="button" data-cmd="strikeThrough" title="Coret"><s>S</s></button>
      <button type="button" data-cmd="superscript" title="Kuadrat / Pangkat">X<sup>2</sup></button>
      <button type="button" data-cmd="subscript" title="Subscript">X<sub>2</sub></button>
      <button type="button" data-cmd="justifyLeft" title="Rata Kiri"><i class="bi bi-text-left"></i></button>
      <button type="button" data-cmd="justifyCenter" title="Rata Tengah"><i class="bi bi-text-center"></i></button>
      <button type="button" data-cmd="justifyRight" title="Rata Kanan"><i class="bi bi-text-right"></i></button>
      <button type="button" data-cmd="justifyFull" title="Justify"><i class="bi bi-justify"></i></button>
      <button type="button" data-cmd="insertUnorderedList" title="Daftar Poin"><i class="bi bi-list-ul"></i></button>
      <button type="button" data-cmd="insertOrderedList" title="Daftar Angka"><i class="bi bi-list-ol"></i></button>
      <button type="button" data-cmd="removeFormat" title="Hapus Format"><i class="bi bi-eraser"></i></button>
    </div>`;
}

function bindRichToolbars(container) {
  container.querySelectorAll(".rich-tb button").forEach((btn) => {
    btn.onmousedown = (e) => e.preventDefault();
    btn.onclick = () => {
      const target = $(btn.closest(".rich-tb").dataset.target);
      if (!target) return;
      target.focus();
      document.execCommand(btn.dataset.cmd, false, null);
    };
  });
}

function tableControlBarHTML(key, withPageSize = true) {
  const sizeSel = withPageSize
    ? `<div class="d-flex align-items-center gap-2">
         <small class="fw-bold text-muted">Tampil:</small>
         <select class="form-select form-select-sm fw-bold tbl-pagesize" data-key="${key}" style="width:auto;">
           <option value="10" selected>10</option>
           <option value="25">25</option>
           <option value="50">50</option>
           <option value="100">100</option>
         </select>
       </div>`
    : `<div></div>`;

  return `
    <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3 bg-light p-2 rounded-3 border">
      ${sizeSel}
      <div class="d-flex align-items-center gap-2 ms-auto">
        <div class="expand-search-wrap" data-key="${key}">
          <button type="button" class="expand-search-btn" title="Cari data"><i class="bi bi-search"></i></button>
          <input type="text" class="expand-search-input" data-key="${key}" placeholder="Cari...">
        </div>
        ${withPageSize ? `
          <small id="pageInfo_${key}" class="fw-bold text-muted px-1">1/1</small>
          <div class="btn-group btn-group-sm">
            <button type="button" class="btn btn-outline-secondary btn-prev-page" data-key="${key}"><i class="bi bi-chevron-left"></i></button>
            <button type="button" class="btn btn-outline-secondary btn-next-page" data-key="${key}"><i class="bi bi-chevron-right"></i></button>
          </div>` : ""}
      </div>
    </div>`;
}

export function initGuruPanel(masterStateFromSiswa) {
  state.master = masterStateFromSiswa;
  const daftar = getDaftarJenjang();
  if (!daftar.includes(state.activeJenjang)) state.activeJenjang = daftar[0];

  if (!state.initialized) {
    injectGuruHTML();
    bindGuruEvents();
    listenGuruDataRealtime();
    state.initialized = true;
  }
  renderAllGuruViews();
}

function listenGuruDataRealtime() {
  onValue(ref(db, "cbt_submissions"), (snap) => {
    const val = snap.val() || {};
    state.nilai = Object.values(val).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    renderTabelRekap();
    renderKoreksiEsai();
    renderAnalisisSoal();
  });
  onValue(ref(db, "cbt_live_sessions"), (snap) => {
    const val = snap.val() || {};
    state.liveSessions = Object.values(val).sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0));
    renderLiveMonitor();
  });
  onValue(ref(db, "cbt_arsip_nilai"), (snap) => {
    const val = snap.val() || {};
    state.arsipNilai = Object.entries(val).map(([id, item]) => ({ id, ...item }));
    renderArsipView();
  });
  onValue(ref(db, "cbt_arsip_soal"), (snap) => {
    const val = snap.val() || {};
    state.arsipSoal = Object.entries(val).map(([id, item]) => ({ id, ...item }));
    renderArsipView();
  });
  onValue(ref(db, "cbt_paket_soal"), (snap) => {
    const val = snap.val() || {};
    state.paketSoal = Object.entries(val).map(([id, item]) => ({ id, ...item }));
    renderPaketSoalBar();
  });
}

function renderAllGuruViews() {
  renderTabelRekap();
  renderKoreksiEsai();
  renderLiveMonitor();
  renderAnalisisSoal();
  renderSettingUjian();
  renderPaketSoalBar();
  renderBankSoal();
  renderArsipView();
}

function injectGuruHTML() {
  $("guruContainer").innerHTML = `
    <aside id="guruSidebar" class="guru-sidebar">
      <div class="sidebar-header">
        <div class="d-flex align-items-center gap-2 sidebar-header-title">
          <i class="bi bi-speedometer2 fs-5 text-warning"></i><span class="fw-bold text-white">Panel Guru</span>
        </div>
        <button id="btnCollapseSidebar" class="btn btn-sm text-white-50 p-0 border-0"><i class="bi bi-chevron-left fs-5"></i></button>
      </div>
      <div class="py-2">
        <button class="sidebar-menu-btn active" data-tab="rekap"><i class="bi bi-bar-chart fs-5"></i><span class="menu-text">Rekap Nilai</span></button>
        <button class="sidebar-menu-btn" data-tab="koreksi"><i class="bi bi-pencil-square text-warning fs-5"></i><span class="menu-text">Koreksi Esai</span></button>
        <button class="sidebar-menu-btn" data-tab="live"><i class="bi bi-broadcast text-success fs-5"></i><span class="menu-text">Live Monitor</span></button>
        <button class="sidebar-menu-btn" data-tab="analisis"><i class="bi bi-pie-chart-fill fs-5"></i><span class="menu-text">Analisis Soal</span></button>
        <button class="sidebar-menu-btn" data-tab="banksoal"><i class="bi bi-journal-text fs-5"></i><span class="menu-text">Bank Soal</span></button>
        <button class="sidebar-menu-btn" data-tab="setting"><i class="bi bi-sliders fs-5"></i><span class="menu-text">Setting Ujian</span></button>
        <button class="sidebar-menu-btn" data-tab="arsip"><i class="bi bi-archive fs-5"></i><span class="menu-text">Arsip Data</span></button>
      </div>
    </aside>

    <div class="guru-content">
      <!-- TAB REKAP -->
      <div id="tabGuruRekap">
        <div class="row g-3 mb-4">
          <div class="col-12 col-sm-3">
            <div class="stat-card d-flex justify-content-between align-items-center">
              <div>
                <span class="text-muted small fw-bold">TOTAL PESERTA</span>
                <h3 id="statTotal" class="fw-bold mb-0 mt-1 text-primary">0</h3>
              </div>
              <div class="stat-icon-box bg-primary-subtle text-primary"><i class="bi bi-people-fill"></i></div>
            </div>
          </div>
          <div class="col-12 col-sm-3">
            <div class="stat-card d-flex justify-content-between align-items-center" style="border-left-color:#16a34a">
              <div>
                <span class="text-muted small fw-bold">RATA-RATA</span>
                <h3 id="statAvg" class="fw-bold mb-0 mt-1 text-success">0</h3>
              </div>
              <div class="stat-icon-box bg-success-subtle text-success"><i class="bi bi-graph-up-arrow"></i></div>
            </div>
          </div>
          <div class="col-12 col-sm-3">
            <div class="stat-card d-flex justify-content-between align-items-center" style="border-left-color:#f59e0b">
              <div>
                <span class="text-muted small fw-bold">TERTINGGI</span>
                <h3 id="statMax" class="fw-bold mb-0 mt-1 text-warning">0</h3>
              </div>
              <div class="stat-icon-box bg-warning-subtle text-warning-emphasis"><i class="bi bi-trophy-fill"></i></div>
            </div>
          </div>
          <div class="col-12 col-sm-3">
            <div class="stat-card d-flex justify-content-between align-items-center" style="border-left-color:#0ea5e9">
              <div>
                <span class="text-muted small fw-bold">TUNTAS (≥ KKM <span id="lblStatKKM">75</span>)</span>
                <h3 id="statTuntasPct" class="fw-bold mb-0 mt-1 text-info">0%</h3>
              </div>
              <div class="stat-icon-box bg-info-subtle text-info-emphasis"><i class="bi bi-patch-check-fill"></i></div>
            </div>
          </div>
        </div>

        <!-- GRID PILIH KELAS REKAP -->
        <div id="rekapGridWrap" class="card card-cbt p-3 p-md-4 mb-3">
          <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
            <div>
              <h6 class="fw-bold mb-0"><i class="bi bi-grid-fill text-primary me-2"></i>Pilih Kelas — Rekap Nilai</h6>
              <small class="text-muted">Klik salah satu kelas untuk membuka daftar nilai peserta.</small>
            </div>
            <div id="groupBtnDokumen" class="btn-group btn-group-sm flex-wrap">
              <button type="button" class="btn btn-outline-dark fw-bold" id="btnPrintBeritaAcara"><i class="bi bi-file-text me-1"></i>Berita Acara</button>
              <button type="button" class="btn btn-outline-dark fw-bold" id="btnPrintDaftarHadir"><i class="bi bi-card-checklist me-1"></i>Daftar Hadir</button>
              <button type="button" class="btn btn-outline-dark fw-bold" id="btnPrintKartuPeserta"><i class="bi bi-person-badge me-1"></i>Kartu Peserta</button>
            </div>
          </div>
          <div id="gridKelasRekap"></div>
        </div>

        <!-- TABEL REKAP DETAIL -->
        <div id="rekapDetailWrap" class="card card-cbt p-3 p-md-4 d-none">
          <div class="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
            <div class="d-flex align-items-center gap-2 flex-wrap">
              <button type="button" class="btn btn-outline-secondary btn-sm fw-bold btn-back-grid" data-section="rekap">
                <i class="bi bi-arrow-left me-1"></i>Daftar Kelas
              </button>
              <h6 class="fw-bold mb-0">Daftar Nilai Peserta — <span id="lblKelasRekap" class="text-primary">Semua Kelas</span></h6>
            </div>
            <div class="d-flex gap-2 flex-wrap align-items-center">
              <button id="btnArsipNilai" class="btn btn-warning btn-sm fw-bold text-dark"><i class="bi bi-archive me-1"></i>Arsipkan</button>
              <button id="btnExportXLSX" class="btn btn-success btn-sm fw-bold"><i class="bi bi-file-earmark-excel me-1"></i>Excel Multi-Sheet</button>
              <button id="btnExportCSV" class="btn btn-outline-success btn-sm fw-bold"><i class="bi bi-download me-1"></i>CSV</button>
              <button id="btnResetNilai" class="btn btn-danger btn-sm fw-bold"><i class="bi bi-trash me-1"></i>Reset</button>
            </div>
          </div>
          ${tableControlBarHTML("rekap")}
          <div class="table-responsive">
            <table class="table table-hover align-middle small" id="tabelNilaiGuru">
              <thead class="table-light">
                <tr><th>NO</th><th>NAMA</th><th>JENJANG &amp; KELAS</th><th>WAKTU</th><th>BENAR PG</th><th>SALAH PG</th><th>ESAI</th><th>PELANGGARAN</th><th>NILAI</th><th>STATUS</th><th>AKSI</th></tr>
              </thead>
              <tbody id="bodyNilaiGuru"></tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- TAB KOREKSI ESAI -->
      <div id="tabGuruKoreksi" class="d-none">
        <div id="koreksiGridWrap" class="card card-cbt p-3 p-md-4">
          <div class="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
            <div>
              <h6 class="fw-bold mb-0"><i class="bi bi-pencil-square text-warning me-2"></i>Pilih Kelas — Koreksi Esai</h6>
              <small class="text-muted">Pilih kelas untuk menampilkan antrean jawaban esai yang perlu dikoreksi.</small>
            </div>
            <span class="badge bg-warning-subtle text-warning-emphasis fs-6 px-3 py-2 rounded-pill">
              Menunggu: <b id="statKoreksiCountGrid">0</b>
            </span>
          </div>
          <div id="gridKelasKoreksi"></div>
        </div>

        <div id="koreksiDetailWrap" class="card card-cbt p-3 p-md-4 d-none">
          <div class="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
            <div class="d-flex align-items-center gap-2 flex-wrap">
              <button type="button" class="btn btn-outline-secondary btn-sm fw-bold btn-back-grid" data-section="koreksi">
                <i class="bi bi-arrow-left me-1"></i>Daftar Kelas
              </button>
              <div>
                <h6 class="fw-bold mb-0">Koreksi Manual Esai — <span id="lblKelasKoreksi" class="text-warning-emphasis">Semua Kelas</span></h6>
                <small class="text-muted">Nilai akhir otomatis dihitung setelah skor esai disimpan.</small>
              </div>
            </div>
            <span class="badge bg-warning-subtle text-warning-emphasis fs-6 px-3 py-2 rounded-pill">
              Menunggu: <b id="statKoreksiCount">0</b>
            </span>
          </div>
          <div id="listKoreksiEsai"></div>
        </div>
      </div>

      <!-- TAB LIVE MONITOR -->
      <div id="tabGuruLive" class="d-none">
        <div class="card card-cbt p-3 mb-3 border-primary">
          <div class="d-flex align-items-center gap-2 flex-wrap">
            <i class="bi bi-megaphone-fill text-primary fs-5"></i>
            <input type="text" id="inputBroadcastPesan" class="form-control form-control-sm flex-grow-1" placeholder="Kirim pengumuman realtime ke layar semua siswa (misal: Ada ralat di soal No. 12)..." style="min-width:220px;">
            <button type="button" id="btnKirimBroadcast" class="btn btn-primary btn-sm fw-bold px-3">
              <i class="bi bi-send-fill me-1"></i>Kirim Broadcast
            </button>
          </div>
        </div>

        <div id="liveGridWrap" class="card card-cbt p-3 p-md-4">
          <div class="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
            <div>
              <h6 class="fw-bold mb-0"><i class="bi bi-broadcast text-success me-2"></i>Pilih Kelas — Monitoring Peserta Aktif</h6>
              <small class="text-muted">Pantau siswa yang sedang mengerjakan ujian per kelas secara realtime.</small>
            </div>
            <span class="badge bg-success-subtle text-success fs-6 px-3 py-2 rounded-pill">
              Total Aktif: <b id="statLiveCountGrid">0</b>
            </span>
          </div>
          <div id="gridKelasLive"></div>
        </div>

        <div id="liveDetailWrap" class="card card-cbt p-3 p-md-4 d-none">
          <div class="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
            <div class="d-flex align-items-center gap-2 flex-wrap">
              <button type="button" class="btn btn-outline-secondary btn-sm fw-bold btn-back-grid" data-section="live">
                <i class="bi bi-arrow-left me-1"></i>Daftar Kelas
              </button>
              <div>
                <h6 class="fw-bold mb-0">Monitoring Peserta Aktif — <span id="lblKelasLive" class="text-success">Semua Kelas</span></h6>
                <small class="text-muted">Progres jawaban dan pelanggaran tab terupdate otomatis.</small>
              </div>
            </div>
            <span class="badge bg-success-subtle text-success fs-6 px-3 py-2 rounded-pill">
              Aktif: <b id="statLiveCount">0</b>
            </span>
          </div>
          <div class="table-responsive">
            <table class="table table-hover align-middle small">
              <thead class="table-light">
                <tr><th>NO</th><th>NAMA</th><th>JENJANG &amp; KELAS</th><th>PROGRES</th><th>PELANGGARAN</th><th>AKSI</th></tr>
              </thead>
              <tbody id="bodyLiveMonitor"></tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- TAB ANALISIS -->
      <div id="tabGuruAnalisis" class="d-none">
        <div id="analisisGridWrap" class="card card-cbt p-3 p-md-4">
          <div class="mb-3">
            <h6 class="fw-bold mb-0"><i class="bi bi-bar-chart-line-fill text-primary me-2"></i>Pilih Kelas — Analisis Butir Soal &amp; Distraktor</h6>
            <small class="text-muted">Pilih kelas untuk mengevaluasi ketuntasan soal dan sebaran jawaban (A–E).</small>
          </div>
          <div id="gridKelasAnalisis"></div>
        </div>

        <div id="analisisDetailWrap" class="card card-cbt p-3 p-md-4 d-none">
          <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
            <div class="d-flex align-items-center gap-2 flex-wrap">
              <button type="button" class="btn btn-outline-secondary btn-sm fw-bold btn-back-grid" data-section="analisis">
                <i class="bi bi-arrow-left me-1"></i>Daftar Kelas
              </button>
              <div>
                <h6 class="fw-bold mb-0">Analisis Butir Soal &amp; Distraktor — <span id="lblKelasAnalisis" class="text-primary">Semua Kelas</span></h6>
                <small class="text-muted">Persentase sebaran pilihan siswa memudahkan evaluasi efektivitas pengecoh.</small>
              </div>
            </div>
          </div>
          ${tableControlBarHTML("analisis")}
          <div class="table-responsive">
            <table class="table table-bordered table-hover align-middle small text-center">
              <thead class="table-light">
                <tr>
                  <th>NO SOAL</th><th>BENAR</th><th>SALAH</th><th>KETUNTASAN</th>
                  <th>A</th><th>B</th><th>C</th><th>D</th><th>E</th><th>KATEGORI</th>
                </tr>
              </thead>
              <tbody id="bodyStatAnalisis"></tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- TAB BANK SOAL -->
      <div id="tabGuruBankSoal" class="d-none">
        <div class="card card-cbt p-3 mb-3 bg-light border">
          <div class="d-flex justify-content-between align-items-center flex-wrap gap-2">
            <div>
              <h6 class="fw-bold mb-0 small text-primary"><i class="bi bi-collection-fill me-1"></i>Paket Soal Multi-Sesi</h6>
              <small class="text-muted">Simpan banyak paket ujian (PTS, PAS, Try Out) dan aktifkan kapan saja.</small>
            </div>
            <div class="d-flex gap-2 flex-wrap align-items-center">
              <select id="selectPaketSoal" class="form-select form-select-sm fw-bold" style="width:auto; min-width:170px;">
                <option value="">-- Pilih Paket --</option>
              </select>
              <button id="btnAktifkanPaket" class="btn btn-primary btn-sm fw-bold"><i class="bi bi-lightning-fill me-1"></i>Aktifkan</button>
              <button id="btnSimpanSebagaiPaket" class="btn btn-outline-primary btn-sm fw-bold"><i class="bi bi-save me-1"></i>Simpan Paket Baru</button>
              <button id="btnHapusPaket" class="btn btn-outline-danger btn-sm"><i class="bi bi-trash"></i></button>
            </div>
          </div>
        </div>

        <div class="card card-cbt p-3 p-md-4 mb-3">
          <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
            <div>
              <h6 class="fw-bold mb-0"><i class="bi bi-journal-text text-primary me-2"></i>Manajemen Bank Soal (Firebase Realtime)</h6>
              <small class="text-muted">Mendukung Drag &amp; Drop, Geser Urutan, Ceklist Hapus Massal, Deteksi Duplikat, Word, Excel &amp; JSON.</small>
            </div>
            <div class="d-flex gap-2 flex-wrap">
              <button id="btnBukaTambahSoal" class="btn btn-success btn-sm fw-bold"><i class="bi bi-plus-circle me-1"></i>Tambah Soal</button>
              <button id="btnBukaImportWord" class="btn btn-primary btn-sm fw-bold"><i class="bi bi-file-earmark-word me-1"></i>Import Word</button>
              <button id="btnBukaImportExcel" class="btn btn-outline-success btn-sm fw-bold"><i class="bi bi-file-earmark-excel me-1"></i>Import Excel/CSV</button>
              <button id="btnExportJSON" class="btn btn-outline-dark btn-sm fw-bold"><i class="bi bi-filetype-json me-1"></i>Export JSON</button>
              <button id="btnImportJSON" class="btn btn-outline-primary btn-sm fw-bold"><i class="bi bi-upload me-1"></i>Import JSON</button>
              <input type="file" id="inputImportJSONFile" accept=".json" class="d-none">
              <button id="btnArsipBankSoal" class="btn btn-warning btn-sm fw-bold text-dark"><i class="bi bi-archive me-1"></i>Arsipkan</button>
            </div>
          </div>
          <div class="d-flex justify-content-between align-items-center flex-wrap gap-2">
            <div id="tabJenjangContainer" class="d-flex flex-wrap gap-2"></div>
            <div class="d-flex align-items-center gap-2">
              <span id="badgeDupSummary" class="badge bg-warning text-dark d-none"></span>
              <div class="expand-search-wrap" data-key="banksoal">
                <button type="button" class="expand-search-btn" title="Cari soal"><i class="bi bi-search"></i></button>
                <input type="text" class="expand-search-input" data-key="banksoal" placeholder="Cari teks soal...">
              </div>
            </div>
          </div>
        </div>

        <!-- STICKY BULK ACTION BAR -->
        <div id="bulkSoalActionBar" class="bulk-action-bar d-none mb-3 d-flex justify-content-between align-items-center flex-wrap gap-2">
          <div class="small fw-semibold">
            <i class="bi bi-check2-square text-primary me-1"></i>
            <b id="bulkSelectedCount">0</b> soal dipilih
          </div>
          <div class="d-flex gap-2">
            <button type="button" id="btnBulkSelectAll" class="btn btn-outline-secondary btn-sm">Pilih Semua</button>
            <button type="button" id="btnBulkClear" class="btn btn-outline-secondary btn-sm">Batal</button>
            <button type="button" id="btnBulkDelete" class="btn btn-danger btn-sm fw-bold">
              <i class="bi bi-trash me-1"></i> Hapus Terpilih
            </button>
          </div>
        </div>

        <div id="listSoalGuru"></div>
      </div>

      <!-- TAB SETTING -->
      <div id="tabGuruSetting" class="d-none">
        <div class="card card-cbt p-3 p-md-4" style="max-width:780px;">
          <h6 class="fw-bold text-primary mb-3"><i class="bi bi-sliders me-2"></i>Pengaturan Ujian, Jadwal, Penilaian &amp; Dokumen</h6>
          <form id="formSettingUjian">
            <div class="form-check form-switch mb-3 p-3 border rounded bg-light d-flex justify-content-between ps-3">
              <label class="form-check-label fw-bold small" for="cfgGlobalAktif">Status Ujian Global (Buka Akses Ujian)</label>
              <input class="form-check-input" type="checkbox" id="cfgGlobalAktif">
            </div>

            <!-- BOBOT OTOMATIS 100 & MULTI-JENJANG -->
            <div class="p-3 border rounded bg-light mb-3">
              <div class="form-check form-switch d-flex justify-content-between ps-0 mb-2">
                <label class="form-check-label fw-bold small" for="cfgBobotOtomatis">
                  <i class="bi bi-calculator text-primary me-1"></i>Bobot Nilai PG Otomatis (Total Skor Selalu 100)
                </label>
                <input class="form-check-input" type="checkbox" id="cfgBobotOtomatis">
              </div>
              <div class="form-text mt-0 mb-3">Jika aktif, berapapun jumlah soal (30, 50, 100), skor PG dihitung otomatis: <code>(Benar / Total PG) × 100</code>.</div>

              <div class="form-check form-switch d-flex justify-content-between ps-0 mb-2">
                <label class="form-check-label fw-bold small" for="cfgMultiJenjang">
                  <i class="bi bi-layers text-primary me-1"></i>Aktifkan Mode Multi-Jenjang / Kelas
                </label>
                <input class="form-check-input" type="checkbox" id="cfgMultiJenjang">
              </div>
              <div class="form-text mt-0 mb-2">Matikan jika ujian bersifat <b>Umum</b> (tanpa pilihan jenjang di halaman siswa).</div>
              <div id="wrapCfgDaftarJenjang">
                <label class="form-label small fw-bold mb-1">Daftar Jenjang (Pisahkan dengan koma)</label>
                <input type="text" id="cfgDaftarJenjang" class="form-control form-control-sm">
              </div>
            </div>

            <div class="p-3 border rounded bg-light mb-3">
              <div class="form-check form-switch d-flex justify-content-between ps-0 mb-2">
                <label class="form-check-label fw-bold small" for="cfgTokenAktif"><i class="bi bi-key-fill text-primary me-1"></i>Wajibkan Token Ujian</label>
                <input class="form-check-input" type="checkbox" id="cfgTokenAktif">
              </div>
              <div class="input-group input-group-sm">
                <input type="text" id="cfgTokenUjian" class="form-control fw-bold text-uppercase" placeholder="Misal: A7K9P2">
                <button type="button" id="btnGenerateToken" class="btn btn-outline-primary fw-bold"><i class="bi bi-arrow-clockwise me-1"></i>Acak Token</button>
              </div>
            </div>

            <div class="row g-3 mb-3">
              <div class="col-sm-6">
                <label class="form-label small fw-bold"><i class="bi bi-calendar-check me-1"></i>Jadwal Mulai (Opsional)</label>
                <input type="datetime-local" id="cfgJadwalStart" class="form-control form-control-sm">
              </div>
              <div class="col-sm-6">
                <label class="form-label small fw-bold"><i class="bi bi-calendar-x me-1"></i>Jadwal Berakhir (Opsional)</label>
                <input type="datetime-local" id="cfgJadwalEnd" class="form-control form-control-sm">
              </div>
            </div>
            <div class="row g-3 mb-3">
              <div class="col-sm-4"><label class="form-label small fw-bold">Durasi Default (Menit)</label><input type="number" id="cfgDurasi" class="form-control" min="1" required></div>
              <div class="col-sm-4"><label class="form-label small fw-bold">KKM Kelulusan</label><input type="number" id="cfgKKM" class="form-control" min="0" max="100" required></div>
              <div class="col-sm-4"><label class="form-label small fw-bold">Toleransi Tab</label><input type="number" id="cfgToleransi" class="form-control" min="1" max="10" required></div>
            </div>

            <div class="d-flex flex-column gap-2 mb-4">
              <label class="form-check"><input class="form-check-input" type="checkbox" id="cfgTampilHasil"><span class="form-check-label small fw-semibold">Tampilkan nilai langsung ke siswa</span></label>
              <label class="form-check"><input class="form-check-input" type="checkbox" id="cfgTampilPembahasan"><span class="form-check-label small fw-semibold">Tampilkan pembahasan / review jawaban ke siswa setelah selesai</span></label>
              <label class="form-check"><input class="form-check-input" type="checkbox" id="cfgAcakSoal"><span class="form-check-label small fw-semibold">Acak urutan soal</span></label>
              <label class="form-check"><input class="form-check-input" type="checkbox" id="cfgAcakJawaban"><span class="form-check-label small fw-semibold">Acak pilihan jawaban</span></label>
              <label class="form-check"><input class="form-check-input" type="checkbox" id="cfgHanyaSatuKali"><span class="form-check-label small fw-semibold">Batasi 1 kali mengerjakan</span></label>
            </div>

            <!-- EDITOR & TOGGLE DOKUMEN UJIAN OPSIONAL -->
            <div class="p-3 border rounded bg-light mb-4">
              <h6 class="fw-bold small text-primary mb-2"><i class="bi bi-file-earmark-text me-1"></i>Dokumen Ujian (Opsional &amp; Dapat Diedit)</h6>
              <div class="d-flex flex-wrap gap-3 mb-3">
                <div class="form-check form-switch">
                  <input class="form-check-input" type="checkbox" id="dokToggleBA">
                  <label class="form-check-label small fw-semibold" for="dokToggleBA">Berita Acara</label>
                </div>
                <div class="form-check form-switch">
                  <input class="form-check-input" type="checkbox" id="dokToggleDH">
                  <label class="form-check-label small fw-semibold" for="dokToggleDH">Daftar Hadir</label>
                </div>
                <div class="form-check form-switch">
                  <input class="form-check-input" type="checkbox" id="dokToggleKP">
                  <label class="form-check-label small fw-semibold" for="dokToggleKP">Kartu Peserta</label>
                </div>
              </div>
              <div class="row g-2">
                <div class="col-md-6">
                  <label class="form-label small mb-1">Nama Sekolah / Instansi</label>
                  <input type="text" id="dokInstansi" class="form-control form-control-sm">
                </div>
                <div class="col-md-6">
                  <label class="form-label small mb-1">Judul Ujian</label>
                  <input type="text" id="dokJudul" class="form-control form-control-sm">
                </div>
                <div class="col-md-4">
                  <label class="form-label small mb-1">Mata Pelajaran / Tema</label>
                  <input type="text" id="dokMapel" class="form-control form-control-sm">
                </div>
                <div class="col-md-4">
                  <label class="form-label small mb-1">Tahun Pelajaran</label>
                  <input type="text" id="dokTahun" class="form-control form-control-sm">
                </div>
                <div class="col-md-4">
                  <label class="form-label small mb-1">Ruang Ujian</label>
                  <input type="text" id="dokRuang" class="form-control form-control-sm">
                </div>
                <div class="col-12">
                  <label class="form-label small mb-1">Nama Guru / Pengawas</label>
                  <input type="text" id="dokPengawas" class="form-control form-control-sm">
                </div>
              </div>
            </div>

            <button type="submit" class="btn btn-primary fw-bold px-4" style="background:var(--primary-color)">Simpan Semua Pengaturan</button>
          </form>
        </div>
      </div>

      <!-- TAB ARSIP -->
      <div id="tabGuruArsip" class="d-none">
        <div id="arsipGridWrap" class="card card-cbt p-3 p-md-4">
          <div class="mb-3">
            <h6 class="fw-bold mb-0"><i class="bi bi-archive-fill text-warning me-2"></i>Pilih Kelas — Arsip Data Ujian</h6>
            <small class="text-muted">Pilih kelas untuk melihat arsip nilai ujian dan paket bank soal terkait.</small>
          </div>
          <div id="gridKelasArsip"></div>
        </div>

        <div id="arsipDetailWrap" class="d-none">
          <div class="card card-cbt p-3 p-md-4 mb-4">
            <div class="d-flex align-items-center gap-2 mb-3 flex-wrap">
              <button type="button" class="btn btn-outline-secondary btn-sm fw-bold btn-back-grid" data-section="arsip">
                <i class="bi bi-arrow-left me-1"></i>Daftar Kelas
              </button>
              <h6 class="fw-bold mb-0"><i class="bi bi-archive-fill text-warning me-2"></i>Arsip Nilai Ujian — <span id="lblKelasArsip" class="text-primary">Semua Kelas</span></h6>
            </div>
            ${tableControlBarHTML("arsipNilai")}
            <div class="table-responsive">
              <table class="table table-bordered table-sm small"><thead class="table-light"><tr><th>NO</th><th>LABEL</th><th>TANGGAL</th><th>PESERTA</th><th>AKSI</th></tr></thead><tbody id="bodyArsipNilai"></tbody></table>
            </div>
          </div>
          <div class="card card-cbt p-3 p-md-4">
            <h6 class="fw-bold mb-3"><i class="bi bi-folder-symlink-fill text-primary me-2"></i>Arsip Paket Bank Soal</h6>
            ${tableControlBarHTML("arsipSoal")}
            <div class="table-responsive">
              <table class="table table-bordered table-sm small"><thead class="table-light"><tr><th>NO</th><th>NAMA PAKET</th><th>JUMLAH SOAL</th><th>TANGGAL</th><th>AKSI</th></tr></thead><tbody id="bodyArsipSoal"></tbody></table>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- MODAL TAMBAH / EDIT SOAL -->
    <div class="modal fade" id="modalSoalForm" tabindex="-1">
      <div class="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
        <div class="modal-content border-0 shadow rounded-4">
          <div class="modal-header text-white" style="background:var(--primary-color)">
            <h6 class="modal-title fw-bold" id="modalSoalTitle">Tambah Soal</h6>
            <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body p-4">
            <form id="formSoalEditor">
              <input type="hidden" id="editSoalId">
              <div class="row g-2 mb-3">
                <div class="col-sm-5">
                  <label class="form-label small fw-bold">Jenjang</label>
                  <select id="soalJenjangSelect" class="form-select form-select-sm fw-bold"></select>
                </div>
                <div class="col-sm-4">
                  <label class="form-label small fw-bold">Tipe Soal</label>
                  <select id="soalTipeSelect" class="form-select form-select-sm fw-bold">
                    <option value="pg">Pilihan Ganda / PG Kompleks</option>
                    <option value="esai">Uraian / Esai Singkat</option>
                  </select>
                </div>
                <div class="col-sm-3">
                  <label class="form-label small fw-bold">Bobot Nilai</label>
                  <input type="number" id="soalBobotInput" class="form-control form-control-sm fw-bold" min="0.5" step="0.5" value="1">
                </div>
              </div>
              <div class="mb-3">
                <label class="form-label small fw-bold">Pertanyaan</label>
                <div class="rich-wrap">
                  ${richToolbarHTML("soalTeksInput")}
                  <div id="soalTeksInput" class="rich-area" contenteditable="true" data-placeholder="Tuliskan pertanyaan soal..."></div>
                </div>
              </div>
              <div class="row g-2 mb-3">
                <div class="col-sm-8">
                  <label class="form-label small fw-bold"><i class="bi bi-headphones me-1"></i>URL Audio Stimulus (Opsional, MP3)</label>
                  <input type="url" id="soalAudioUrlInput" class="form-control form-control-sm" placeholder="https://.../audio.mp3">
                </div>
                <div class="col-sm-4">
                  <label class="form-label small fw-bold">Batas Putar Audio</label>
                  <input type="number" id="soalMaxAudioInput" class="form-control form-control-sm" min="1" max="10" value="2">
                </div>
              </div>
              <div class="mb-3">
                <label class="form-label small fw-bold">Gambar Stimulus Soal (Otomatis kompres WebP)</label>
                <input type="file" id="soalImgInput" class="form-control form-control-sm" accept="image/*">
                <input type="hidden" id="soalImgExisting">
              </div>
              <div id="boxOpsiSoalWrap">
                <div class="mb-2 d-flex justify-content-between align-items-center">
                  <label class="form-label small fw-bold mb-0">Pilihan Jawaban, Gambar Opsi &amp; Centang Kunci</label>
                  <button type="button" id="btnTambahOpsiBaris" class="btn btn-outline-primary btn-sm py-0">+ Opsi</button>
                </div>
                <div id="opsiEditorContainer"></div>
              </div>
              <div class="mt-3">
                <label class="form-label small fw-bold text-success"><i class="bi bi-lightbulb me-1"></i>Pembahasan Soal (Opsional, tampil jika diaktifkan di Setting)</label>
                <textarea id="soalPembahasanInput" class="form-control form-control-sm" rows="2" placeholder="Tuliskan penjelasan mengapa jawaban tersebut benar..."></textarea>
              </div>
              <div class="text-end mt-4">
                <button type="button" class="btn btn-light me-2" data-bs-dismiss="modal">Batal</button>
                <button type="submit" id="btnSimpanSoalFB" class="btn btn-primary fw-bold px-4" style="background:var(--primary-color)">Simpan ke Firebase</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>

    <!-- MODAL IMPORT WORD -->
    <div class="modal fade" id="modalImportWord" tabindex="-1">
      <div class="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
        <div class="modal-content border-0 shadow rounded-4">
          <div class="modal-header text-white" style="background:var(--primary-color)">
            <h6 class="modal-title fw-bold"><i class="bi bi-file-earmark-word me-1"></i>Import Soal dari Word (.docx)</h6>
            <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body p-4">
            <div class="alert alert-info small py-2 d-flex justify-content-between align-items-center flex-wrap gap-2">
              <span>Format: <code>1. Pertanyaan</code>, opsi <code>A. ...</code> s/d <code>E. ...</code>, kunci <code>Kunci: A</code></span>
              <button type="button" id="btnDownloadTplWord" class="btn btn-sm btn-light border fw-bold"><i class="bi bi-download me-1"></i>Template (.txt)</button>
            </div>
            <div class="row g-2 mb-3">
              <div class="col-sm-6"><input type="file" id="fileWordInput" class="form-control form-control-sm" accept=".docx"></div>
              <div class="col-sm-6"><select id="importWordJenjang" class="form-select form-select-sm fw-bold"></select></div>
            </div>
            <div id="previewWordBox" class="small text-muted">Pilih file .docx untuk melihat pratinjau.</div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-light btn-sm" data-bs-dismiss="modal">Batal</button>
            <button type="button" id="btnProsesUploadWord" class="btn btn-success btn-sm fw-bold d-none">Unggah ke Firebase</button>
          </div>
        </div>
      </div>
    </div>

    <!-- MODAL IMPORT EXCEL / CSV -->
    <div class="modal fade" id="modalImportExcel" tabindex="-1">
      <div class="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
        <div class="modal-content border-0 shadow rounded-4">
          <div class="modal-header bg-success text-white">
            <h6 class="modal-title fw-bold"><i class="bi bi-file-earmark-excel me-1"></i>Import Soal dari Excel (.xlsx) / CSV</h6>
            <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body p-4">
            <div class="alert alert-success small py-2 d-flex justify-content-between align-items-center flex-wrap gap-2">
              <span>Kolom: <code>Jenjang, Tipe, Pertanyaan, OpsiA..OpsiE, Kunci, Bobot</code></span>
              <button type="button" id="btnDownloadTplExcel" class="btn btn-sm btn-light border fw-bold"><i class="bi bi-download me-1"></i>Template Excel</button>
            </div>
            <div class="mb-3">
              <input type="file" id="fileExcelInput" class="form-control form-control-sm" accept=".xlsx,.xls,.csv">
            </div>
            <div id="previewExcelBox" class="small text-muted">Pilih file .xlsx / .csv untuk melihat pratinjau.</div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-light btn-sm" data-bs-dismiss="modal">Batal</button>
            <button type="button" id="btnProsesUploadExcel" class="btn btn-success btn-sm fw-bold d-none">Unggah ke Firebase</button>
          </div>
        </div>
      </div>
    </div>
  `;
  bindRichToolbars($("modalSoalForm"));
}

function bindGuruEvents() {
  const toggleSidebar = () => {
    const sb = $("guruSidebar");
    const ov = $("sidebarOverlay");
    if (window.innerWidth < 992) { sb.classList.toggle("mobile-open"); ov.classList.toggle("mobile-open"); }
    else sb.classList.toggle("collapsed");
  };
  $("btnToggleSidebar").addEventListener("click", toggleSidebar);
  $("btnCollapseSidebar").addEventListener("click", toggleSidebar);
  $("sidebarOverlay").addEventListener("click", toggleSidebar);

  document.querySelectorAll(".sidebar-menu-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".sidebar-menu-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      ["tabGuruRekap", "tabGuruKoreksi", "tabGuruLive", "tabGuruAnalisis", "tabGuruBankSoal", "tabGuruSetting", "tabGuruArsip"].forEach((id) =>
        $(id).classList.add("d-none")
      );
      const map = { rekap: "tabGuruRekap", koreksi: "tabGuruKoreksi", live: "tabGuruLive", analisis: "tabGuruAnalisis", banksoal: "tabGuruBankSoal", setting: "tabGuruSetting", arsip: "tabGuruArsip" };
      $(map[btn.dataset.tab]).classList.remove("d-none");
      if (window.innerWidth < 992) toggleSidebar();
    });
  });

  document.querySelectorAll(".btn-back-grid").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sec = btn.dataset.section;
      state.selectedKelas[sec] = null;
      if (sec === "rekap") renderTabelRekap();
      if (sec === "koreksi") renderKoreksiEsai();
      if (sec === "live") renderLiveMonitor();
      if (sec === "analisis") renderAnalisisSoal();
      if (sec === "arsip") renderArsipView();
    });
  });

  $("soalTipeSelect").addEventListener("change", () => {
    $("boxOpsiSoalWrap").classList.toggle("d-none", $("soalTipeSelect").value === "esai");
  });

  $("cfgMultiJenjang").addEventListener("change", (e) => {
    $("wrapCfgDaftarJenjang").classList.toggle("d-none", !e.target.checked);
  });

  // Bulk Action Bar Events
  $("btnBulkSelectAll").addEventListener("click", () => {
    getCurrentFilteredSoalPool().forEach((s) => state.selectedSoalIds.add(String(s.itemId)));
    renderBankSoal();
  });
  $("btnBulkClear").addEventListener("click", () => {
    state.selectedSoalIds.clear();
    renderBankSoal();
  });
  $("btnBulkDelete").addEventListener("click", async () => {
    if (state.selectedSoalIds.size === 0) return;
    const count = state.selectedSoalIds.size;
    const ok = await Swal.fire({
      title: `Hapus ${count} soal terpilih?`,
      text: "Tindakan ini tidak dapat dibatalkan.",
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#dc2626",
      confirmButtonText: `Ya, Hapus (${count})`
    });
    if (!ok.isConfirmed) return;
    const sisa = state.master.allSoal.filter((s) => !state.selectedSoalIds.has(String(s.itemId)));
    state.selectedSoalIds.clear();
    await set(ref(db, "cbt_master/allSoal"), sisa);
    renderBankSoal();
    Swal.fire("Terhapus", `${count} soal berhasil dihapus.`, "success");
  });

  // Broadcast Realtime
  $("btnKirimBroadcast").addEventListener("click", async () => {
    const pesan = ($("inputBroadcastPesan").value || "").trim();
    if (!pesan) return Swal.fire("Kosong", "Tuliskan pesan pengumuman terlebih dahulu.", "info");
    await set(ref(db, "cbt_broadcast"), { pesan, timestamp: Date.now(), at: serverTimestamp() });
    $("inputBroadcastPesan").value = "";
    Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Broadcast terkirim ke siswa!", showConfirmButton: false, timer: 2500 });
  });

  // Cetak Dokumen Resmi (PDF)
  $("btnPrintBeritaAcara").addEventListener("click", () => cetakDokumenResmi("berita_acara"));
  $("btnPrintDaftarHadir").addEventListener("click", () => cetakDokumenResmi("daftar_hadir"));
  $("btnPrintKartuPeserta").addEventListener("click", () => cetakDokumenResmi("kartu_peserta"));

  // Paket Soal Multi-Sesi
  $("btnSimpanSebagaiPaket").addEventListener("click", simpanSebagaiPaket);
  $("btnAktifkanPaket").addEventListener("click", aktifkanPaketTerpilih);
  $("btnHapusPaket").addEventListener("click", hapusPaketTerpilih);

  document.querySelectorAll(".expand-search-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const wrap = btn.closest(".expand-search-wrap");
      wrap.classList.toggle("expanded");
      if (wrap.classList.contains("expanded")) wrap.querySelector("input").focus();
    });
  });
  document.querySelectorAll(".expand-search-input").forEach((inp) => {
    inp.addEventListener("click", (e) => e.stopPropagation());
    inp.addEventListener("input", () => {
      const k = inp.dataset.key;
      state.searchQuery[k] = inp.value.trim().toLowerCase();
      if (state.page[k] !== undefined) state.page[k] = 1;
      renderByKey(k);
    });
  });
  document.addEventListener("click", () => {
    document.querySelectorAll(".expand-search-wrap.expanded").forEach((wrap) => {
      const inp = wrap.querySelector("input");
      if (!inp.value.trim()) wrap.classList.remove("expanded");
    });
  });

  document.querySelectorAll(".tbl-pagesize").forEach((sel) => {
    sel.addEventListener("change", () => {
      const k = sel.dataset.key;
      state.pageSize[k] = Number(sel.value) || 10;
      state.page[k] = 1;
      renderByKey(k);
    });
  });
  document.querySelectorAll(".btn-prev-page").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.key;
      if (state.page[k] > 1) { state.page[k]--; renderByKey(k); }
    });
  });
  document.querySelectorAll(".btn-next-page").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.page[btn.dataset.key]++;
      renderByKey(btn.dataset.key);
    });
  });

  $("btnGenerateToken").addEventListener("click", () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let tok = "";
    for (let i = 0; i < 6; i++) tok += chars[Math.floor(Math.random() * chars.length)];
    $("cfgTokenUjian").value = tok;
  });

  $("btnExportXLSX").addEventListener("click", exportRekapXLSX);
  $("btnExportCSV").addEventListener("click", exportRekapCSV);
  $("btnResetNilai").addEventListener("click", resetNilaiAktif);
  $("btnArsipNilai").addEventListener("click", arsipkanNilaiAktif);
  $("btnArsipBankSoal").addEventListener("click", arsipkanBankSoal);
  $("formSettingUjian").addEventListener("submit", simpanSettingUjian);
  $("btnBukaTambahSoal").addEventListener("click", () => bukaModalSoal(null));
  $("btnTambahOpsiBaris").addEventListener("click", () => tambahBarisOpsi("", false, ""));
  $("formSoalEditor").addEventListener("submit", simpanSoalKeFirebase);

  $("btnBukaImportWord").addEventListener("click", bukaModalImportWord);
  $("fileWordInput").addEventListener("change", handleFileWordChange);
  $("btnProsesUploadWord").addEventListener("click", uploadWordKeFirebase);
  $("btnDownloadTplWord").addEventListener("click", downloadTemplateWord);

  $("btnBukaImportExcel").addEventListener("click", () => {
    $("fileExcelInput").value = "";
    $("previewExcelBox").textContent = "Pilih file .xlsx / .csv untuk melihat pratinjau.";
    $("btnProsesUploadExcel").classList.add("d-none");
    state.parsedExcelSoal = [];
    new bootstrap.Modal($("modalImportExcel")).show();
  });
  $("fileExcelInput").addEventListener("change", handleFileExcelChange);
  $("btnProsesUploadExcel").addEventListener("click", uploadExcelKeFirebase);
  $("btnDownloadTplExcel").addEventListener("click", downloadTemplateExcel);

  $("btnExportJSON").addEventListener("click", exportBankSoalJSON);
  $("btnImportJSON").addEventListener("click", () => $("inputImportJSONFile").click());
  $("inputImportJSONFile").addEventListener("change", importBankSoalJSON);
}

// --- CETAK DOKUMEN RESMI (BERITA ACARA, DAFTAR HADIR, KARTU PESERTA) ---
function updateDokumenButtonsVisibility() {
  const dok = getDokumenConfig();
  if ($("btnPrintBeritaAcara")) $("btnPrintBeritaAcara").classList.toggle("d-none", !dok.tampilBeritaAcara);
  if ($("btnPrintDaftarHadir")) $("btnPrintDaftarHadir").classList.toggle("d-none", !dok.tampilDaftarHadir);
  if ($("btnPrintKartuPeserta")) $("btnPrintKartuPeserta").classList.toggle("d-none", !dok.tampilKartuPeserta);
}

function cetakDokumenResmi(jenis) {
  const area = $("printDocArea");
  if (!area) return;
  const dok = getDokumenConfig();
  const tgl = new Date().toLocaleDateString("id-ID", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  const kop = `
    <div style="text-align:center; border-bottom:3px double #000; padding-bottom:8px; margin-bottom:16px;">
      <h4 style="margin:0; font-weight:bold;">${escapeHtml(dok.namaInstansi)}</h4>
      <h3 style="margin:2px 0; font-weight:bold;">${escapeHtml(dok.judulUjian)}</h3>
      <small>Mapel/Tema: ${escapeHtml(dok.mapel)} • Tahun: ${escapeHtml(dok.tahunPelajaran)} • Ruang: ${escapeHtml(dok.ruangUjian)}</small>
    </div>`;

  const list = state.nilai;
  if (jenis === "berita_acara") {
    const tuntas = list.filter((n) => Number(n.nilai || 0) >= getKKM()).length;
    area.innerHTML = `${kop}
      <h5 style="text-align:center; text-decoration:underline; margin-bottom:18px;">BERITA ACARA PELAKSANAAN UJIAN CBT</h5>
      <p>Pada hari ini, <b>${tgl}</b>, telah dilaksanakan Ujian Berbasis Komputer (CBT) <b>${escapeHtml(dok.mapel)}</b> di <b>${escapeHtml(dok.ruangUjian)}</b> dengan rincian sebagai berikut:</p>
      <table style="width:100%; margin:14px 0; font-size:14px;">
        <tr><td style="width:240px;">Total Peserta Mengumpulkan</td><td>: <b>${list.length} peserta</b></td></tr>
        <tr><td>KKM Kelulusan</td><td>: <b>${getKKM()}</b></td></tr>
        <tr><td>Peserta Tuntas / Remedial</td><td>: <b>${tuntas} Tuntas / ${list.length - tuntas} Remedial</b></td></tr>
        <tr><td>Catatan Pengawas</td><td>: Pelaksanaan ujian berjalan tertib dan lancar.</td></tr>
      </table>
      <div style="display:flex; justify-content:space-between; margin-top:48px; text-align:center;">
        <div>Proktor / Teknisi<br><br><br><br>( __________________ )</div>
        <div>Guru / Pengawas Ujian<br><br><br><br>( ${escapeHtml(dok.namaPengawas)} )</div>
      </div>`;
  } else if (jenis === "daftar_hadir") {
    area.innerHTML = `${kop}
      <h5 style="text-align:center; text-decoration:underline; margin-bottom:14px;">DAFTAR HADIR PESERTA UJIAN CBT</h5>
      <p style="font-size:13px;">Tanggal: <b>${tgl}</b> • Ruang: <b>${escapeHtml(dok.ruangUjian)}</b></p>
      <table border="1" cellspacing="0" cellpadding="6" style="width:100%; border-collapse:collapse; font-size:12px;">
        <thead><tr><th>No</th><th>Nama Peserta</th><th>Jenjang &amp; Kelas</th><th>Waktu Selesai</th><th>Nilai</th><th>Tanda Tangan</th></tr></thead>
        <tbody>
          ${list.length ? list.map((s, i) => `<tr><td align="center">${i + 1}</td><td>${escapeHtml(s.nama)}</td><td>${escapeHtml(s.jenjang)} • ${escapeHtml(s.kelas)}</td><td>${escapeHtml(s.waktu)}</td><td align="center">${s.nilai}</td><td>${i + 1}. ..........</td></tr>`).join("") : `<tr><td colspan="6" align="center">Belum ada data peserta.</td></tr>`}
        </tbody>
      </table>`;
  } else if (jenis === "kartu_peserta") {
    const token = state.master?.config?.tokenUjian || "-";
    area.innerHTML = `${kop}
      <h5 style="text-align:center; margin-bottom:14px;">KARTU PESERTA UJIAN CBT</h5>
      <div class="kartu-grid">
        ${(list.length ? list : [{ nama: "Nama Peserta", jenjang: "Umum", kelas: "-" }]).map((s) => `
          <div class="kartu-peserta-box">
            <div style="font-weight:bold; border-bottom:1px solid #000; padding-bottom:4px; margin-bottom:6px; text-align:center;">KARTU PESERTA CBT</div>
            <div><b>Nama:</b> ${escapeHtml(s.nama)}</div>
            <div><b>Jenjang/Kelas:</b> ${escapeHtml(s.jenjang)} / ${escapeHtml(s.kelas)}</div>
            <div><b>Mapel:</b> ${escapeHtml(dok.mapel)}</div>
            <div><b>Ruang:</b> ${escapeHtml(dok.ruangUjian)}</div>
            <div><b>Token Aktif:</b> ${escapeHtml(token)}</div>
          </div>`).join("")}
      </div>`;
  }

  document.body.classList.add("printing-doc");
  window.print();
  setTimeout(() => document.body.classList.remove("printing-doc"), 500);
}

// --- PAKET SOAL MULTI-SESI ---
function renderPaketSoalBar() {
  const sel = $("selectPaketSoal");
  if (!sel) return;
  const val = sel.value;
  sel.innerHTML = `<option value="">-- Pilih Paket (${state.paketSoal.length}) --</option>` +
    state.paketSoal.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.nama)} (${p.jumlah || 0} soal)</option>`).join("");
  if (val) sel.value = val;
}

async function simpanSebagaiPaket() {
  if (!state.master.allSoal.length) return Swal.fire("Kosong", "Bank soal saat ini kosong.", "info");
  const { value: nama } = await Swal.fire({
    title: "Simpan Sebagai Paket Ujian",
    input: "text",
    inputPlaceholder: "Misal: PTS Ganjil / PAS Ganjil / Try Out 1",
    showCancelButton: true
  });
  if (!nama) return;
  await set(ref(db, `cbt_paket_soal/PKG_${Date.now()}`), {
    nama,
    jumlah: state.master.allSoal.length,
    tgl: new Date().toLocaleString("id-ID"),
    soal: state.master.allSoal
  });
  Swal.fire("Tersimpan", `Paket "${nama}" berhasil disimpan.`, "success");
}

async function aktifkanPaketTerpilih() {
  const id = $("selectPaketSoal").value;
  if (!id) return Swal.fire("Pilih Paket", "Pilih paket soal dari daftar terlebih dahulu.", "info");
  const ok = await Swal.fire({ title: "Aktifkan paket ini?", text: "Bank soal aktif saat ini akan diganti dengan paket yang dipilih.", icon: "question", showCancelButton: true });
  if (!ok.isConfirmed) return;
  const snap = await get(ref(db, `cbt_paket_soal/${id}/soal`));
  if (snap.exists()) {
    state.selectedSoalIds.clear();
    await set(ref(db, "cbt_master/allSoal"), snap.val());
    renderBankSoal();
    Swal.fire("Aktif", "Paket soal berhasil diaktifkan.", "success");
  }
}

async function hapusPaketTerpilih() {
  const id = $("selectPaketSoal").value;
  if (!id) return;
  const ok = await Swal.fire({ title: "Hapus paket ini?", icon: "warning", showCancelButton: true });
  if (ok.isConfirmed) await remove(ref(db, `cbt_paket_soal/${id}`));
}

function renderByKey(k) {
  if (k === "rekap") renderTabelRekap();
  if (k === "analisis") renderAnalisisSoal();
  if (k === "banksoal") renderBankSoal();
  if (k === "arsipNilai") renderArsipNilai();
  if (k === "arsipSoal") renderArsipSoal();
}

function paginateSlice(list, key) {
  const size = state.pageSize[key] || 10;
  const totalPages = Math.max(1, Math.ceil(list.length / size));
  if (state.page[key] > totalPages) state.page[key] = totalPages;
  const info = $(`pageInfo_${key}`);
  if (info) info.textContent = `${state.page[key]}/${totalPages}`;
  const start = (state.page[key] - 1) * size;
  return { start, items: list.slice(start, start + size) };
}

function renderKoreksiEsai() {
  const gridWrap = $("koreksiGridWrap");
  const detailWrap = $("koreksiDetailWrap");
  const gridBox = $("gridKelasKoreksi");
  const box = $("listKoreksiEsai");
  if (!gridWrap || !detailWrap || !gridBox || !box) return;

  const isEsaiSub = (n) => n.statusKoreksi === "menunggu" || (n.rincian || []).some((r) => r.tipe === "esai");
  $("statKoreksiCountGrid").textContent = state.nilai.filter((n) => n.statusKoreksi === "menunggu").length;

  const selected = state.selectedKelas.koreksi;
  if (!selected) {
    gridWrap.classList.remove("d-none");
    detailWrap.classList.add("d-none");
    gridBox.innerHTML = renderJenjangGridHTML(
      "koreksi",
      (j) => state.nilai.filter((n) => (j === "ALL" || n.jenjang === j) && isEsaiSub(n)).length,
      (j) => `${state.nilai.filter((n) => (j === "ALL" || n.jenjang === j) && n.statusKoreksi === "menunggu").length} menunggu koreksi`
    );
    bindPickJenjangGrid("gridKelasKoreksi", "koreksi", () => renderKoreksiEsai());
    return;
  }

  gridWrap.classList.add("d-none");
  detailWrap.classList.remove("d-none");
  $("lblKelasKoreksi").textContent = selected === "ALL" ? "Semua Kelas" : selected;

  const pending = state.nilai.filter((n) => (selected === "ALL" || n.jenjang === selected) && isEsaiSub(n));
  $("statKoreksiCount").textContent = pending.filter((n) => n.statusKoreksi === "menunggu").length;

  if (!pending.length) {
    box.innerHTML = `<div class="text-center text-muted py-4">Tidak ada jawaban esai untuk kelas ini.</div>`;
    return;
  }

  box.innerHTML = pending.map((sub) => {
    const esaiItems = (sub.rincian || []).filter((r) => r.tipe === "esai");
    return `
      <div class="card border rounded-3 p-3 mb-3 bg-light">
        <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
          <div>
            <b>${escapeHtml(sub.nama)}</b> <span class="text-muted small">(${escapeHtml(sub.jenjang)} • ${escapeHtml(sub.kelas)})</span>
            <span class="badge ${sub.statusKoreksi === "menunggu" ? "bg-warning text-dark" : "bg-success"} ms-2">${sub.statusKoreksi === "menunggu" ? "Menunggu Koreksi" : "Selesai"}</span>
          </div>
          <small class="text-muted">Nilai PG: <b>${sub.nilaiPG ?? sub.nilai}</b></small>
        </div>
        ${esaiItems.map((r) => `
          <div class="p-2 bg-white border rounded mb-2 small">
            <div class="fw-bold text-primary mb-1">Soal Esai No. ${r.no}:</div>
            <div class="mb-1">${r.pertanyaan}</div>
            <div class="p-2 bg-light rounded border fst-italic">${escapeHtml(r.jawabanSiswa)}</div>
          </div>`).join("")}
        <div class="d-flex align-items-center gap-2 mt-2 flex-wrap">
          <label class="small fw-bold mb-0">Total Nilai Esai (0–100):</label>
          <input type="number" class="form-control form-control-sm input-skor-esai" data-id="${escapeHtml(sub.submissionId)}" min="0" max="100" value="${sub.nilaiEsai || 0}" style="width:90px;">
          <button type="button" class="btn btn-success btn-sm fw-bold btn-simpan-esai" data-id="${escapeHtml(sub.submissionId)}" data-pg="${sub.nilaiPG ?? sub.nilai}">
            <i class="bi bi-check2-circle me-1"></i> Simpan Nilai Akhir
          </button>
        </div>
      </div>`;
  }).join("");

  box.querySelectorAll(".btn-simpan-esai").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      const nilaiPG = Number(btn.dataset.pg || 0);
      const inp = box.querySelector(`.input-skor-esai[data-id="${id}"]`);
      const nilaiEsai = Math.max(0, Math.min(100, Number(inp.value || 0)));
      const nilaiAkhir = Math.round((nilaiPG + nilaiEsai) / 2);
      await set(ref(db, `cbt_submissions/${id}/nilaiEsai`), nilaiEsai);
      await set(ref(db, `cbt_submissions/${id}/nilai`), nilaiAkhir);
      await set(ref(db, `cbt_submissions/${id}/statusKoreksi`), "selesai");
      Swal.fire("Tersimpan", `Nilai akhir diperbarui menjadi ${nilaiAkhir}.`, "success");
    });
  });
}

function renderLiveMonitor() {
  const gridWrap = $("liveGridWrap");
  const detailWrap = $("liveDetailWrap");
  const gridBox = $("gridKelasLive");
  const tb = $("bodyLiveMonitor");
  if (!gridWrap || !detailWrap || !gridBox || !tb) return;

  const allList = state.liveSessions || [];
  $("statLiveCountGrid").textContent = allList.length;

  const selected = state.selectedKelas.live;
  if (!selected) {
    gridWrap.classList.remove("d-none");
    detailWrap.classList.add("d-none");
    gridBox.innerHTML = renderJenjangGridHTML(
      "live",
      (j) => allList.filter((s) => j === "ALL" || s.jenjang === j).length,
      (_, cnt) => `${cnt} peserta sedang ujian`
    );
    bindPickJenjangGrid("gridKelasLive", "live", () => renderLiveMonitor());
    return;
  }

  gridWrap.classList.add("d-none");
  detailWrap.classList.remove("d-none");
  $("lblKelasLive").textContent = selected === "ALL" ? "Semua Kelas" : selected;

  const list = allList.filter((s) => selected === "ALL" || s.jenjang === selected);
  $("statLiveCount").textContent = list.length;

  if (!list.length) {
    tb.innerHTML = `<tr><td colspan="6" class="text-center text-muted py-3">Belum ada siswa yang sedang mengerjakan ujian di kelas ini.</td></tr>`;
    return;
  }

  tb.innerHTML = list.map((s, i) => `
    <tr>
      <td>${i + 1}</td>
      <td class="fw-bold">${escapeHtml(s.nama)}</td>
      <td>${escapeHtml(s.jenjang)} • ${escapeHtml(s.kelas)}</td>
      <td><span class="badge bg-primary-subtle text-primary">${s.dijawabCount || 0} / ${s.totalSoal || 0} terjawab</span> <small class="text-muted">(No. ${(s.currentIdx || 0) + 1})</small></td>
      <td><span class="badge ${(s.pelanggaran || 0) > 0 ? "bg-danger" : "bg-success"}">${s.pelanggaran || 0}x</span></td>
      <td class="d-flex gap-1">
        <button class="btn btn-warning btn-sm py-0 px-2 fw-bold btn-force-submit" data-key="${escapeHtml(s.participantKey)}" title="Paksa Kumpulkan"><i class="bi bi-send-check"></i> Paksa</button>
        <button class="btn btn-outline-danger btn-sm py-0 px-2 btn-reset-live" data-key="${escapeHtml(s.participantKey)}" title="Reset Sesi & Kunci"><i class="bi bi-arrow-counterclockwise"></i> Reset</button>
      </td>
    </tr>`).join("");

  tb.querySelectorAll(".btn-force-submit").forEach((b) => {
    b.addEventListener("click", async () => {
      const ok = await Swal.fire({ title: "Paksa kumpulkan jawaban siswa ini?", icon: "warning", showCancelButton: true, confirmButtonText: "Ya, Paksa" });
      if (ok.isConfirmed) {
        await set(ref(db, `cbt_live_sessions/${b.dataset.key}/forceSubmit`), true);
        Swal.fire("Perintah Terkirim", "Ujian siswa akan otomatis dikumpulkan.", "success");
      }
    });
  });

  tb.querySelectorAll(".btn-reset-live").forEach((b) => {
    b.addEventListener("click", async () => {
      const ok = await Swal.fire({ title: "Reset sesi & kunci peserta ini?", text: "Siswa dapat login ulang dari awal.", icon: "warning", showCancelButton: true });
      if (ok.isConfirmed) {
        await remove(ref(db, `cbt_live_sessions/${b.dataset.key}`));
        await remove(ref(db, `cbt_done_locks/${b.dataset.key}`));
        Swal.fire("Berhasil", "Sesi dan kunci peserta telah direset.", "success");
      }
    });
  });
}

function renderTabelRekap() {
  const gridWrap = $("rekapGridWrap");
  const detailWrap = $("rekapDetailWrap");
  const gridBox = $("gridKelasRekap");
  if (!gridWrap || !detailWrap || !gridBox) return;

  updateDokumenButtonsVisibility();

  const kkm = getKKM();
  if ($("lblStatKKM")) $("lblStatKKM").textContent = kkm;

  const selected = state.selectedKelas.rekap;
  const statList = selected
    ? state.nilai.filter((n) => selected === "ALL" || n.jenjang === selected)
    : state.nilai;

  $("statTotal").textContent = statList.length;
  $("statAvg").textContent = statList.length ? Math.round(statList.reduce((a, b) => a + Number(b.nilai || 0), 0) / statList.length) : 0;
  $("statMax").textContent = statList.length ? Math.max(...statList.map((b) => Number(b.nilai || 0))) : 0;
  const tuntasCnt = statList.filter((n) => Number(n.nilai || 0) >= kkm).length;
  if ($("statTuntasPct")) $("statTuntasPct").textContent = statList.length ? `${Math.round((tuntasCnt / statList.length) * 100)}%` : "0%";

  if (!selected) {
    gridWrap.classList.remove("d-none");
    detailWrap.classList.add("d-none");
    gridBox.innerHTML = renderJenjangGridHTML(
      "rekap",
      (j) => state.nilai.filter((n) => j === "ALL" || n.jenjang === j).length,
      (j, cnt) => {
        const sub = state.nilai.filter((n) => j === "ALL" || n.jenjang === j);
        const avg = cnt ? Math.round(sub.reduce((a, b) => a + Number(b.nilai || 0), 0) / cnt) : 0;
        const pct = cnt ? Math.round((sub.filter((x) => Number(x.nilai || 0) >= kkm).length / cnt) * 100) : 0;
        return `Rata-rata: ${avg} • Tuntas: ${pct}%`;
      }
    );
    bindPickJenjangGrid("gridKelasRekap", "rekap", () => renderTabelRekap());
    return;
  }

  gridWrap.classList.add("d-none");
  detailWrap.classList.remove("d-none");
  $("lblKelasRekap").textContent = selected === "ALL" ? "Semua Kelas" : selected;

  const q = state.searchQuery.rekap;
  const filtered = statList.filter((n) => !q || `${n.nama} ${n.kelas} ${n.jenjang}`.toLowerCase().includes(q));

  const { start, items } = paginateSlice(filtered, "rekap");
  const tbody = $("bodyNilaiGuru");
  if (!items.length) {
    tbody.innerHTML = `<tr><td colspan="11" class="text-center text-muted py-3">Belum ada data nilai untuk kelas ini.</td></tr>`;
    return;
  }

  tbody.innerHTML = items.map((s, i) => {
    const isTuntas = Number(s.nilai || 0) >= kkm;
    return `
    <tr>
      <td>${start + i + 1}</td>
      <td class="fw-bold">${escapeHtml(s.nama)}</td>
      <td>${escapeHtml(s.jenjang)} • ${escapeHtml(s.kelas)}</td>
      <td>${escapeHtml(s.waktu)}</td>
      <td><span class="badge bg-success">${s.benar}</span></td>
      <td><span class="badge bg-danger">${s.salah}</span></td>
      <td>${s.statusKoreksi === "menunggu" ? `<span class="badge bg-warning text-dark">Pending</span>` : (s.nilaiEsai ? `<span class="badge bg-info text-dark">${s.nilaiEsai}</span>` : "-")}</td>
      <td><span class="badge bg-warning text-dark">${s.pelanggaran || 0}</span></td>
      <td class="fw-bold text-primary fs-6">${s.nilai}</td>
      <td><span class="badge ${isTuntas ? "bg-success" : "bg-danger"}">${isTuntas ? "Tuntas" : "Remedial"}</span></td>
      <td><button class="btn btn-outline-danger btn-sm py-0 px-2 btn-del-nilai" data-id="${escapeHtml(s.submissionId)}"><i class="bi bi-trash"></i></button></td>
    </tr>`;
  }).join("");

  tbody.querySelectorAll(".btn-del-nilai").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ok = await Swal.fire({ title: "Hapus nilai ini?", icon: "warning", showCancelButton: true });
      if (ok.isConfirmed) await remove(ref(db, `cbt_submissions/${btn.dataset.id}`));
    });
  });
}

// --- ANALISIS BUTIR SOAL & DISTRAKTOR (A-E) ---
function renderAnalisisSoal() {
  const gridWrap = $("analisisGridWrap");
  const detailWrap = $("analisisDetailWrap");
  const gridBox = $("gridKelasAnalisis");
  const tbody = $("bodyStatAnalisis");
  if (!gridWrap || !detailWrap || !gridBox || !tbody) return;

  const selected = state.selectedKelas.analisis;
  if (!selected) {
    gridWrap.classList.remove("d-none");
    detailWrap.classList.add("d-none");
    gridBox.innerHTML = renderJenjangGridHTML(
      "analisis",
      (j) => state.nilai.filter((n) => j === "ALL" || n.jenjang === j).length,
      (_, cnt) => `${cnt} lembar jawaban`
    );
    bindPickJenjangGrid("gridKelasAnalisis", "analisis", () => renderAnalisisSoal());
    return;
  }

  gridWrap.classList.add("d-none");
  detailWrap.classList.remove("d-none");
  $("lblKelasAnalisis").textContent = selected === "ALL" ? "Semua Kelas" : selected;

  const list = state.nilai.filter((n) => selected === "ALL" || n.jenjang === selected);
  const maxSoal = list.reduce((m, s) => Math.max(m, (s.rincian || []).length), 0);
  if (!list.length || !maxSoal) {
    tbody.innerHTML = `<tr><td colspan="10" class="text-center text-muted py-3">Belum ada data pengerjaan untuk kelas ini.</td></tr>`;
    return;
  }

  const benarArr = Array(maxSoal).fill(0);
  const distArr = Array.from({ length: maxSoal }, () => ({ A: 0, B: 0, C: 0, D: 0, E: 0 }));

  list.forEach((s) => (s.rincian || []).forEach((r, idx) => {
    if (r.isBenar) benarArr[idx]++;
    if (r.tipe !== "esai" && r.jawabanSiswa && r.jawabanSiswa !== "-") {
      String(r.jawabanSiswa).split(/[\s,]+/).forEach((h) => {
        if (distArr[idx][h] !== undefined) distArr[idx][h]++;
      });
    }
  }));

  const q = state.searchQuery.analisis;
  const total = list.length;
  const rows = benarArr.map((b, idx) => {
    const s = total - b;
    const pct = Math.round((b / total) * 100);
    const katLabel = pct >= 70 ? "Mudah" : pct >= 30 ? "Sedang" : "Sukar";
    const kat = pct >= 70 ? `<span class="badge bg-success">Mudah</span>` : pct >= 30 ? `<span class="badge bg-warning text-dark">Sedang</span>` : `<span class="badge bg-danger">Sukar</span>`;
    const d = distArr[idx];
    const fmt = (cnt) => `${Math.round((cnt / total) * 100)}%`;
    return { label: `Soal ${idx + 1}`, b, s, pct, kat, katLabel, A: fmt(d.A), B: fmt(d.B), C: fmt(d.C), D: fmt(d.D), E: fmt(d.E) };
  }).filter((r) => !q || `${r.label} ${r.katLabel}`.toLowerCase().includes(q));

  const { items } = paginateSlice(rows, "analisis");
  tbody.innerHTML = items.map((r) => `
    <tr>
      <td class="fw-bold">${r.label}</td>
      <td class="text-success fw-bold">${r.b}</td>
      <td class="text-danger fw-bold">${r.s}</td>
      <td class="fw-bold">${r.pct}%</td>
      <td>${r.A}</td><td>${r.B}</td><td>${r.C}</td><td>${r.D}</td><td>${r.E}</td>
      <td>${r.kat}</td>
    </tr>`).join("");
}

// --- EXPORT EXCEL MULTI-SHEET (.xlsx) ---
async function exportRekapXLSX() {
  if (!state.nilai.length) return Swal.fire("Kosong", "Belum ada data nilai untuk diekspor.", "info");
  try {
    await ensureXLSXLoaded();
    const filterJ = state.selectedKelas.rekap || "ALL";
    const kkm = getKKM();
    const target = state.nilai.filter((n) => filterJ === "ALL" || n.jenjang === filterJ);

    const dataRekap = target.map((s, i) => ({
      No: i + 1,
      Nama: s.nama,
      Jenjang: s.jenjang,
      Kelas: s.kelas,
      Waktu: s.waktu,
      "Benar PG": s.benar,
      "Salah PG": s.salah,
      "Nilai PG": s.nilaiPG ?? s.nilai,
      "Nilai Esai": s.nilaiEsai || 0,
      Pelanggaran: s.pelanggaran || 0,
      "Nilai Akhir": s.nilai,
      Status: Number(s.nilai || 0) >= kkm ? "Tuntas" : "Remedial"
    }));
    const ws1 = window.XLSX.utils.json_to_sheet(dataRekap);
    ws1["!cols"] = [
      { wch: 5 }, { wch: 26 }, { wch: 12 }, { wch: 10 }, { wch: 20 },
      { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 12 }
    ];

    const maxSoal = target.reduce((m, s) => Math.max(m, (s.rincian || []).length), 0);
    const dataDetail = target.map((s, i) => {
      const row = { No: i + 1, Nama: s.nama, Kelas: s.kelas };
      for (let k = 0; k < maxSoal; k++) {
        const r = (s.rincian || [])[k];
        row[`S${k + 1}`] = r ? (r.tipe === "esai" ? r.jawabanSiswa : `${r.jawabanSiswa} (${r.isBenar ? "B" : "S"})`) : "-";
      }
      return row;
    });
    const ws2 = window.XLSX.utils.json_to_sheet(dataDetail);

    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws1, "Rekap Nilai CBT");
    window.XLSX.utils.book_append_sheet(wb, ws2, "Detail Jawaban");
    window.XLSX.writeFile(wb, `Rekap_CBT_${filterJ}_MultiSheet.xlsx`);
  } catch (err) {
    Swal.fire("Gagal Export", err.message, "error");
  }
}

function exportRekapCSV() {
  const rows = [...$("tabelNilaiGuru").querySelectorAll("tr")];
  const csv = rows.map((r) => [...r.querySelectorAll("th,td")].map((c) => `"${c.innerText.replace(/"/g, '""')}"`).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
  a.download = "Rekap_Nilai_CBT.csv";
  a.click();
}

async function resetNilaiAktif() {
  const ok = await Swal.fire({ title: "Reset Semua Nilai & Kunci Peserta?", icon: "warning", showCancelButton: true, confirmButtonColor: "#dc2626", confirmButtonText: "Ya, Reset" });
  if (!ok.isConfirmed) return;
  await remove(ref(db, "cbt_submissions"));
  await remove(ref(db, "cbt_done_locks"));
  Swal.fire("Berhasil", "Nilai aktif telah direset.", "success");
}

async function arsipkanNilaiAktif() {
  const filterJ = state.selectedKelas.rekap || "ALL";
  const targetItems = state.nilai.filter((n) => filterJ === "ALL" || n.jenjang === filterJ);
  if (!targetItems.length) return Swal.fire("Kosong", "Belum ada nilai untuk diarsipkan.", "info");
  const { value: label } = await Swal.fire({
    title: "Arsipkan Nilai Ujian",
    input: "text",
    inputPlaceholder: filterJ === "ALL" ? "Contoh: UTS Ganjil Semua Kelas" : `Contoh: UTS Ganjil ${filterJ}`,
    showCancelButton: true
  });
  if (!label) return;
  await set(ref(db, `cbt_arsip_nilai/ARS_${Date.now()}`), {
    label,
    jenjang: filterJ,
    tgl: new Date().toLocaleString("id-ID"),
    items: targetItems
  });
  Swal.fire("Tersimpan", "Nilai berhasil diarsipkan.", "success");
}

// --- EXPORT & IMPORT BANK SOAL (JSON) ---
function exportBankSoalJSON() {
  if (!state.master.allSoal.length) return Swal.fire("Kosong", "Belum ada soal untuk diekspor.", "info");
  const blob = new Blob([JSON.stringify(state.master.allSoal, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `Bank_Soal_CBT_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
}

async function importBankSoalJSON(e) {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!Array.isArray(parsed) || !parsed.length) throw new Error("Format JSON tidak valid atau kosong.");
    const dupCount = parsed.filter((s) => isDuplicateQuestion(state.master.allSoal, s.pertanyaan || s.soal || "")).length;
    const ok = await Swal.fire({
      title: `Import ${parsed.length} soal dari JSON?`,
      html: dupCount > 0
        ? `Soal akan ditambahkan ke bank soal.<br><b class="text-warning">Terdeteksi ${dupCount} soal yang mungkin duplikat!</b>`
        : "Soal akan ditambahkan ke bank soal yang ada.",
      icon: "question",
      showCancelButton: true,
      confirmButtonText: "Ya, Import"
    });
    if (!ok.isConfirmed) return;
    await set(ref(db, "cbt_master/allSoal"), [...state.master.allSoal, ...parsed]);
    renderBankSoal();
    Swal.fire("Berhasil", `${parsed.length} soal berhasil diimpor.`, "success");
  } catch (err) {
    Swal.fire("Gagal Import JSON", err.message, "error");
  }
}

function getCurrentFilteredSoalPool() {
  const q = state.searchQuery.banksoal;
  return state.master.allSoal.filter((s) => {
    const matchJ = state.activeJenjang === "Semua" || s.jenjang === state.activeJenjang || !s.jenjang || s.jenjang === "Semua";
    const matchQ = !q || `${s.pertanyaan || ""} ${(s.pilihan || []).join(" ")}`.toLowerCase().includes(q);
    return matchJ && matchQ;
  });
}

function updateBulkActionBarUI() {
  const bar = $("bulkSoalActionBar");
  const cntEl = $("bulkSelectedCount");
  if (!bar || !cntEl) return;
  const n = state.selectedSoalIds.size;
  cntEl.textContent = n;
  bar.classList.toggle("d-none", n === 0);
}

function renderBankSoal() {
  const daftar = getDaftarJenjang();
  const tabBox = $("tabJenjangContainer");
  if (!tabBox) return;

  tabBox.innerHTML = [...daftar, "Semua"].map((j) => {
    const cnt = j === "Semua" ? state.master.allSoal.length : state.master.allSoal.filter((s) => s.jenjang === j || !s.jenjang || s.jenjang === "Semua").length;
    const active = state.activeJenjang === j ? "btn-primary" : "btn-outline-primary";
    return `<button class="btn btn-sm fw-bold ${active} btn-tab-jenjang" data-j="${escapeHtml(j)}">${escapeHtml(j)} <span class="badge bg-light text-dark ms-1">${cnt}</span></button>`;
  }).join("");
  tabBox.querySelectorAll(".btn-tab-jenjang").forEach((b) => b.addEventListener("click", () => { state.activeJenjang = b.dataset.j; renderBankSoal(); }));

  const dupIds = getDuplicateItemIdSet(state.master.allSoal);
  const dupBadge = $("badgeDupSummary");
  if (dupBadge) {
    if (dupIds.size > 0) {
      dupBadge.textContent = `${dupIds.size} Soal Terindikasi Duplikat`;
      dupBadge.classList.remove("d-none");
    } else {
      dupBadge.classList.add("d-none");
    }
  }

  const pool = getCurrentFilteredSoalPool();
  const listBox = $("listSoalGuru");
  if (!pool.length) {
    listBox.innerHTML = `<div class="card card-cbt p-5 text-center text-muted">Belum ada soal yang cocok.</div>`;
    updateBulkActionBarUI();
    return;
  }

  const hurufs = ["A", "B", "C", "D", "E", "F"];
  listBox.innerHTML = pool.map((s, idx) => {
    const isEsai = s.tipe === "esai";
    const kunci = Array.isArray(s.jawabanBenar) ? s.jawabanBenar : Array.isArray(s.kunci) ? s.kunci : [0];
    const pilImgs = s.pilihanImages || [];
    const bobot = Number(s.bobot) || 1;
    const isDup = dupIds.has(String(s.itemId));
    const isChecked = state.selectedSoalIds.has(String(s.itemId));

    return `
      <div class="card card-cbt soal-item-card p-3 mb-3 ${isDup ? "soal-dup-warning" : ""}" draggable="true" data-itemid="${escapeHtml(s.itemId)}">
        <div class="d-flex justify-content-between align-items-center border-bottom pb-2 mb-2 flex-wrap gap-2">
          <div class="d-flex align-items-center gap-2 flex-wrap">
            <span class="drag-handle" title="Seret untuk mengatur urutan">☰</span>
            <input type="checkbox" class="form-check-input mt-0 chk-soal-item" data-itemid="${escapeHtml(s.itemId)}" ${isChecked ? "checked" : ""}>
            <span class="fw-bold text-primary">Soal No. ${idx + 1}</span>
            <span class="badge bg-info-subtle text-info-emphasis">${escapeHtml(s.jenjang || "Semua")}</span>
            <span class="badge bg-secondary-subtle text-secondary">Bobot: ${bobot}</span>
            ${isEsai ? `<span class="badge bg-warning text-dark">Esai</span>` : ""}
            ${isDup ? `<span class="badge bg-warning text-dark"><i class="bi bi-exclamation-triangle-fill me-1"></i>Duplikat</span>` : ""}
            ${s.pembahasan ? `<span class="badge bg-success-subtle text-success"><i class="bi bi-lightbulb"></i> Pembahasan</span>` : ""}
            ${s.audioUrl ? `<span class="badge bg-primary-subtle text-primary"><i class="bi bi-headphones"></i> Audio (${s.maxAudioPlay || 2}x)</span>` : ""}
          </div>
          <div class="d-flex gap-1 align-items-center">
            <button class="btn btn-outline-secondary btn-sm py-0 px-2 btn-move-up" data-itemid="${escapeHtml(s.itemId)}" title="Geser ke atas"><i class="bi bi-arrow-up"></i></button>
            <button class="btn btn-outline-secondary btn-sm py-0 px-2 btn-move-down" data-itemid="${escapeHtml(s.itemId)}" title="Geser ke bawah"><i class="bi bi-arrow-down"></i></button>
            <button class="btn btn-outline-primary btn-sm btn-edit-soal" data-id="${escapeHtml(s.itemId)}"><i class="bi bi-pencil"></i> Edit</button>
            <button class="btn btn-outline-danger btn-sm btn-del-soal" data-id="${escapeHtml(s.itemId)}"><i class="bi bi-trash"></i></button>
          </div>
        </div>
        ${s.imageUrl ? `<img src="${escapeHtml(s.imageUrl)}" class="img-fluid rounded border mb-2" style="max-height:140px;">` : ""}
        <div class="mb-2 small">${s.pertanyaan || ""}</div>
        ${isEsai ? `<div class="small text-muted fst-italic">Jawaban berupa uraian (koreksi manual oleh guru).</div>` : `
        <div class="small text-muted">
          ${(s.pilihan || []).map((p, i) => `
            <div class="${kunci.includes(i) ? "text-success fw-bold" : ""} mb-1">
              <span>${hurufs[i]}.</span> ${p} ${kunci.includes(i) ? "✓" : ""}
              ${pilImgs[i] ? `<div><img src="${escapeHtml(pilImgs[i])}" class="opsi-img-preview"></div>` : ""}
            </div>`).join("")}
        </div>`}
      </div>`;
  }).join("");

  // Bind Edit & Hapus
  listBox.querySelectorAll(".btn-edit-soal").forEach((b) => b.addEventListener("click", () => bukaModalSoal(b.dataset.id)));
  listBox.querySelectorAll(".btn-del-soal").forEach((b) => b.addEventListener("click", () => hapusSoal(b.dataset.id)));

  // Bind Checkbox Massal
  listBox.querySelectorAll(".chk-soal-item").forEach((chk) => {
    chk.addEventListener("change", () => {
      const id = String(chk.dataset.itemid);
      if (chk.checked) state.selectedSoalIds.add(id);
      else state.selectedSoalIds.delete(id);
      updateBulkActionBarUI();
    });
  });

  // Bind Geser Atas / Bawah
  listBox.querySelectorAll(".btn-move-up").forEach((btn) => {
    btn.addEventListener("click", () => reorderSoalById(btn.dataset.itemid, -1));
  });
  listBox.querySelectorAll(".btn-move-down").forEach((btn) => {
    btn.addEventListener("click", () => reorderSoalById(btn.dataset.itemid, 1));
  });

  // Bind Drag & Drop
  listBox.querySelectorAll(".soal-item-card").forEach((card) => {
    card.addEventListener("dragstart", (e) => {
      state.dragSourceItemId = String(card.dataset.itemid);
      card.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
    });
    card.addEventListener("dragend", () => {
      card.classList.remove("dragging");
      listBox.querySelectorAll(".soal-item-card").forEach((c) => c.classList.remove("drag-over"));
    });
    card.addEventListener("dragover", (e) => {
      e.preventDefault();
      card.classList.add("drag-over");
    });
    card.addEventListener("dragleave", () => {
      card.classList.remove("drag-over");
    });
    card.addEventListener("drop", async (e) => {
      e.preventDefault();
      card.classList.remove("drag-over");
      const targetId = String(card.dataset.itemid);
      const sourceId = state.dragSourceItemId;
      state.dragSourceItemId = null;
      if (!sourceId || sourceId === targetId) return;

      const copy = [...state.master.allSoal];
      const srcIdx = copy.findIndex((s) => String(s.itemId) === sourceId);
      const tgtIdx = copy.findIndex((s) => String(s.itemId) === targetId);
      if (srcIdx < 0 || tgtIdx < 0) return;
      const [moved] = copy.splice(srcIdx, 1);
      copy.splice(tgtIdx, 0, moved);
      await set(ref(db, "cbt_master/allSoal"), copy);
      renderBankSoal();
    });
  });

  updateBulkActionBarUI();
}

async function reorderSoalById(itemId, direction) {
  const copy = [...state.master.allSoal];
  const idx = copy.findIndex((s) => String(s.itemId) === String(itemId));
  const targetIdx = idx + direction;
  if (idx < 0 || targetIdx < 0 || targetIdx >= copy.length) return;
  [copy[idx], copy[targetIdx]] = [copy[targetIdx], copy[idx]];
  await set(ref(db, "cbt_master/allSoal"), copy);
  renderBankSoal();
}

function bukaModalSoal(itemId) {
  const daftar = getDaftarJenjang();
  $("soalJenjangSelect").innerHTML = `<option value="Semua">Semua Jenjang</option>` + daftar.map((j) => `<option value="${escapeHtml(j)}">${escapeHtml(j)}</option>`).join("");
  $("soalImgInput").value = "";
  const container = $("opsiEditorContainer");
  container.innerHTML = "";

  if (itemId) {
    const s = state.master.allSoal.find((x) => String(x.itemId) === String(itemId));
    if (!s) return;
    $("modalSoalTitle").textContent = "Edit Soal";
    $("editSoalId").value = s.itemId;
    $("soalJenjangSelect").value = s.jenjang || "Semua";
    $("soalTipeSelect").value = s.tipe === "esai" ? "esai" : "pg";
    $("soalBobotInput").value = Number(s.bobot) || 1;
    $("soalTeksInput").innerHTML = s.pertanyaan || "";
    $("soalAudioUrlInput").value = s.audioUrl || "";
    $("soalMaxAudioInput").value = s.maxAudioPlay || 2;
    $("soalImgExisting").value = s.imageUrl || "";
    $("soalPembahasanInput").value = s.pembahasan || "";
    const kunci = Array.isArray(s.jawabanBenar) ? s.jawabanBenar : Array.isArray(s.kunci) ? s.kunci : [0];
    const pilImgs = s.pilihanImages || [];
    (s.pilihan || []).forEach((p, i) => tambahBarisOpsi(p, kunci.includes(i), pilImgs[i] || ""));
  } else {
    $("modalSoalTitle").textContent = "Tambah Soal Baru";
    $("editSoalId").value = "";
    $("soalJenjangSelect").value = daftar.includes(state.activeJenjang) ? state.activeJenjang : "Semua";
    $("soalTipeSelect").value = "pg";
    $("soalBobotInput").value = 1;
    $("soalTeksInput").innerHTML = "";
    $("soalAudioUrlInput").value = "";
    $("soalMaxAudioInput").value = 2;
    $("soalImgExisting").value = "";
    $("soalPembahasanInput").value = "";
    [0, 1, 2, 3].forEach((i) => tambahBarisOpsi("", i === 0, ""));
  }
  $("boxOpsiSoalWrap").classList.toggle("d-none", $("soalTipeSelect").value === "esai");
  new bootstrap.Modal($("modalSoalForm")).show();
}

function tambahBarisOpsi(htmlTeks = "", isChecked = false, existingImg = "") {
  const c = $("opsiEditorContainer");
  const idx = c.children.length;
  if (idx >= 6) return;
  const huruf = ["A", "B", "C", "D", "E", "F"][idx];
  const editorId = `opsiRich_${Date.now()}_${idx}`;
  const preview = existingImg ? `<img src="${escapeHtml(existingImg)}" class="opsi-img-preview d-block">` : "";

  c.insertAdjacentHTML("beforeend", `
    <div class="card p-2 mb-2 bg-light border opsi-row">
      <div class="d-flex align-items-start gap-2">
        <div class="pt-1 d-flex flex-column align-items-center gap-1">
          <span class="badge bg-primary">${huruf}</span>
          <input type="checkbox" class="form-check-input opsi-chk" ${isChecked ? "checked" : ""} title="Centang jika kunci benar">
        </div>
        <div class="flex-grow-1">
          <div class="rich-wrap">
            ${richToolbarHTML(editorId)}
            <div id="${editorId}" class="rich-area rich-opsi opsi-rich-input" contenteditable="true" data-placeholder="Teks opsi ${huruf}...">${htmlTeks}</div>
          </div>
          <div class="mt-1 d-flex align-items-center gap-2 flex-wrap">
            <input type="file" class="form-control form-control-sm opsi-img-file" accept="image/*" style="max-width:240px;">
            <input type="hidden" class="opsi-img-existing" value="${escapeHtml(existingImg)}">
          </div>
          ${preview}
        </div>
      </div>
    </div>`);
  bindRichToolbars(c.lastElementChild);
}

async function simpanSoalKeFirebase(e) {
  e.preventDefault();
  const btn = $("btnSimpanSoalFB");
  btn.disabled = true;

  try {
    const id = $("editSoalId").value || `Q_${Date.now()}`;
    const tipe = $("soalTipeSelect").value;
    const pertanyaan = $("soalTeksInput").innerHTML.trim();

    if (isDuplicateQuestion(state.master.allSoal, pertanyaan, $("editSoalId").value || null)) {
      const lanjut = await Swal.fire({
        title: "Soal Terindikasi Duplikat!",
        text: "Teks pertanyaan ini mirip/sama dengan soal yang sudah ada di Bank Soal. Tetap simpan?",
        icon: "warning",
        showCancelButton: true,
        confirmButtonText: "Tetap Simpan",
        cancelButtonText: "Periksa Lagi"
      });
      if (!lanjut.isConfirmed) {
        btn.disabled = false;
        return;
      }
    }

    const bobot = Math.max(0.5, Number($("soalBobotInput").value) || 1);
    const file = $("soalImgInput").files[0];
    const imageUrl = file ? await compressImageToWebP(file) : $("soalImgExisting").value || "";
    const audioUrl = ($("soalAudioUrlInput").value || "").trim();
    const maxAudioPlay = Math.max(1, Number($("soalMaxAudioInput").value) || 2);
    const pembahasan = ($("soalPembahasanInput").value || "").trim();

    const pilihan = [];
    const pilihanImages = [];
    const kunci = [];

    if (tipe !== "esai") {
      const rows = [...document.querySelectorAll(".opsi-row")];
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        pilihan.push(r.querySelector(".opsi-rich-input").innerHTML.trim());
        const f = r.querySelector(".opsi-img-file").files[0];
        pilihanImages.push(f ? await compressImageToWebP(f, 600, 0.78) : r.querySelector(".opsi-img-existing").value || "");
        if (r.querySelector(".opsi-chk").checked) kunci.push(i);
      }
      if (!kunci.length) throw new Error("Centang minimal 1 jawaban benar.");
    }

    const objSoal = {
      itemId: id,
      jenjang: $("soalJenjangSelect").value,
      tipe,
      bobot,
      pertanyaan,
      pembahasan,
      audioUrl,
      maxAudioPlay,
      pilihan,
      pilihanImages,
      jawabanBenar: kunci,
      isMultiple: kunci.length > 1,
      imageUrl
    };

    const list = [...state.master.allSoal];
    const existIdx = list.findIndex((s) => String(s.itemId) === String(id));
    if (existIdx >= 0) list[existIdx] = objSoal;
    else list.push(objSoal);

    await set(ref(db, "cbt_master/allSoal"), list);
    bootstrap.Modal.getInstance($("modalSoalForm")).hide();
    renderBankSoal();
    Swal.fire("Tersimpan", "Soal berhasil disimpan ke Firebase.", "success");
  } catch (err) {
    Swal.fire("Gagal", err.message, "error");
  } finally {
    btn.disabled = false;
  }
}

async function hapusSoal(itemId) {
  const ok = await Swal.fire({ title: "Hapus soal ini?", icon: "warning", showCancelButton: true });
  if (!ok.isConfirmed) return;
  state.selectedSoalIds.delete(String(itemId));
  await set(ref(db, "cbt_master/allSoal"), state.master.allSoal.filter((s) => String(s.itemId) !== String(itemId)));
  renderBankSoal();
}

async function arsipkanBankSoal() {
  if (!state.master.allSoal.length) return Swal.fire("Kosong", "Belum ada soal.", "info");
  const { value: nama } = await Swal.fire({ title: "Nama Paket Arsip Soal", input: "text", showCancelButton: true });
  if (!nama) return;
  await set(ref(db, `cbt_arsip_soal/PKT_${Date.now()}`), { namaPaket: nama, tgl: new Date().toLocaleString("id-ID"), jumlahSoal: state.master.allSoal.length, soal: state.master.allSoal });
  state.selectedSoalIds.clear();
  await set(ref(db, "cbt_master/allSoal"), []);
  renderBankSoal();
  Swal.fire("Berhasil", "Bank soal berhasil diarsipkan.", "success");
}

function renderSettingUjian() {
  const cfg = state.master?.config || {};
  const dok = getDokumenConfig();
  $("cfgGlobalAktif").checked = state.master?.isAktif !== false;
  $("cfgBobotOtomatis").checked = cfg.bobotOtomatisAktif !== false;
  $("cfgMultiJenjang").checked = cfg.multiJenjangAktif !== false;
  $("wrapCfgDaftarJenjang").classList.toggle("d-none", cfg.multiJenjangAktif === false);
  $("cfgTokenAktif").checked = Boolean(cfg.tokenAktif);
  $("cfgTokenUjian").value = cfg.tokenUjian || "";
  $("cfgJadwalStart").value = cfg.jadwalStart || "";
  $("cfgJadwalEnd").value = cfg.jadwalEnd || "";
  $("cfgDurasi").value = cfg.durasi || 60;
  $("cfgKKM").value = cfg.kkm ?? 75;
  $("cfgToleransi").value = cfg.toleransiTab || 3;
  $("cfgDaftarJenjang").value = getDaftarJenjang().join(", ");
  $("cfgTampilHasil").checked = cfg.tampilHasil !== false;
  $("cfgTampilPembahasan").checked = Boolean(cfg.tampilPembahasan);
  $("cfgAcakSoal").checked = cfg.acakSoal !== false;
  $("cfgAcakJawaban").checked = cfg.acakJawaban !== false;
  $("cfgHanyaSatuKali").checked = cfg.hanyaSatuKali !== false;

  // Dokumen Ujian
  $("dokToggleBA").checked = dok.tampilBeritaAcara;
  $("dokToggleDH").checked = dok.tampilDaftarHadir;
  $("dokToggleKP").checked = dok.tampilKartuPeserta;
  $("dokInstansi").value = dok.namaInstansi;
  $("dokJudul").value = dok.judulUjian;
  $("dokMapel").value = dok.mapel;
  $("dokTahun").value = dok.tahunPelajaran;
  $("dokRuang").value = dok.ruangUjian;
  $("dokPengawas").value = dok.namaPengawas;
}

async function simpanSettingUjian(e) {
  e.preventDefault();
  const isAktif = $("cfgGlobalAktif").checked;
  const daftarJenjang = $("cfgDaftarJenjang").value.split(",").map((s) => s.trim()).filter(Boolean);
  await set(ref(db, "cbt_master/isAktif"), isAktif);
  await set(ref(db, "cbt_master/config"), {
    ...(state.master.config || {}),
    bobotOtomatisAktif: $("cfgBobotOtomatis").checked,
    multiJenjangAktif: $("cfgMultiJenjang").checked,
    tokenAktif: $("cfgTokenAktif").checked,
    tokenUjian: ($("cfgTokenUjian").value || "").trim().toUpperCase(),
    jadwalStart: $("cfgJadwalStart").value || "",
    jadwalEnd: $("cfgJadwalEnd").value || "",
    durasi: Number($("cfgDurasi").value) || 60,
    kkm: Number($("cfgKKM").value) || 75,
    toleransiTab: Number($("cfgToleransi").value) || 3,
    daftarJenjang: daftarJenjang.length ? daftarJenjang : ["Kelas 7"],
    tampilHasil: $("cfgTampilHasil").checked,
    tampilPembahasan: $("cfgTampilPembahasan").checked,
    acakSoal: $("cfgAcakSoal").checked,
    acakJawaban: $("cfgAcakJawaban").checked,
    hanyaSatuKali: $("cfgHanyaSatuKali").checked,
    dokumenUjian: {
      tampilBeritaAcara: $("dokToggleBA").checked,
      tampilDaftarHadir: $("dokToggleDH").checked,
      tampilKartuPeserta: $("dokToggleKP").checked,
      namaInstansi: $("dokInstansi").value.trim(),
      judulUjian: $("dokJudul").value.trim(),
      mapel: $("dokMapel").value.trim(),
      tahunPelajaran: $("dokTahun").value.trim(),
      ruangUjian: $("dokRuang").value.trim(),
      namaPengawas: $("dokPengawas").value.trim()
    }
  });
  renderTabelRekap();
  Swal.fire("Tersimpan", "Pengaturan ujian & dokumen berhasil diperbarui.", "success");
}

function matchArsipJenjang(arsip, selected) {
  if (selected === "ALL") return true;
  if (arsip.jenjang) return arsip.jenjang === selected || arsip.jenjang === "ALL";
  return (arsip.items || []).some((it) => it.jenjang === selected);
}

function renderArsipView() {
  const gridWrap = $("arsipGridWrap");
  const detailWrap = $("arsipDetailWrap");
  const gridBox = $("gridKelasArsip");
  if (!gridWrap || !detailWrap || !gridBox) return;

  const selected = state.selectedKelas.arsip;
  if (!selected) {
    gridWrap.classList.remove("d-none");
    detailWrap.classList.add("d-none");
    gridBox.innerHTML = renderJenjangGridHTML(
      "arsip",
      (j) => state.arsipNilai.filter((a) => matchArsipJenjang(a, j)).length,
      (_, cnt) => `${cnt} arsip nilai • ${state.arsipSoal.length} paket soal`
    );
    bindPickJenjangGrid("gridKelasArsip", "arsip", () => renderArsipView());
    return;
  }

  gridWrap.classList.add("d-none");
  detailWrap.classList.remove("d-none");
  $("lblKelasArsip").textContent = selected === "ALL" ? "Semua Kelas" : selected;
  renderArsipNilai();
  renderArsipSoal();
}

function renderArsipNilai() {
  const tb = $("bodyArsipNilai");
  if (!tb) return;
  const selected = state.selectedKelas.arsip || "ALL";
  const q = state.searchQuery.arsipNilai;
  const filtered = state.arsipNilai.filter((a) => matchArsipJenjang(a, selected) && (!q || `${a.label} ${a.tgl}`.toLowerCase().includes(q)));
  const { start, items } = paginateSlice(filtered, "arsipNilai");
  if (!items.length) { tb.innerHTML = `<tr><td colspan="5" class="text-center text-muted">Belum ada arsip nilai untuk kelas ini.</td></tr>`; return; }
  tb.innerHTML = items.map((a, i) => `<tr><td>${start + i + 1}</td><td class="fw-bold">${escapeHtml(a.label)}</td><td>${escapeHtml(a.tgl)}</td><td>${(a.items || []).length}</td><td><button class="btn btn-outline-danger btn-sm py-0 btn-del-arsip-n" data-id="${escapeHtml(a.id)}">Hapus</button></td></tr>`).join("");
  tb.querySelectorAll(".btn-del-arsip-n").forEach((b) => b.addEventListener("click", () => remove(ref(db, `cbt_arsip_nilai/${b.dataset.id}`))));
}

function renderArsipSoal() {
  const tb = $("bodyArsipSoal");
  if (!tb) return;
  const q = state.searchQuery.arsipSoal;
  const filtered = state.arsipSoal.filter((p) => !q || `${p.namaPaket} ${p.tgl}`.toLowerCase().includes(q));
  const { start, items } = paginateSlice(filtered, "arsipSoal");
  if (!items.length) { tb.innerHTML = `<tr><td colspan="5" class="text-center text-muted">Belum ada arsip soal.</td></tr>`; return; }
  tb.innerHTML = items.map((p, i) => `<tr><td>${start + i + 1}</td><td class="fw-bold">${escapeHtml(p.namaPaket)}</td><td>${p.jumlahSoal}</td><td>${escapeHtml(p.tgl)}</td><td><button class="btn btn-primary btn-sm py-0 btn-restore-s" data-id="${escapeHtml(p.id)}">Pulihkan</button></td></tr>`).join("");
  tb.querySelectorAll(".btn-restore-s").forEach((b) => b.addEventListener("click", async () => {
    const snap = await get(ref(db, `cbt_arsip_soal/${b.dataset.id}/soal`));
    if (snap.exists()) { await set(ref(db, "cbt_master/allSoal"), snap.val()); renderBankSoal(); Swal.fire("Dipulihkan", "Paket soal dikembalikan.", "success"); }
  }));
}

// --- TEMPLATE WORD & EXCEL ---
function downloadTemplateWord() {
  const contoh = [
    "1. Kalimat utama pada paragraf tersebut terdapat pada kalimat ke-...",
    "A. pertama",
    "B. kedua",
    "C. ketiga",
    "D. keempat",
    "Kunci: A",
    "",
    "2. Manakah yang termasuk majas personifikasi? (PG Kompleks)",
    "A. Ombak berkejar-kejaran di tepi pantai.",
    "B. Wajahnya bagaikan bulan purnama.",
    "C. Daun kelapa melambai-lambai ditiup angin.",
    "D. Suaranya menggelegar membelah angkasa.",
    "Kunci: A, C"
  ].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([contoh], { type: "text/plain;charset=utf-8" }));
  a.download = "Template_Soal_Word.txt";
  a.click();
}

async function downloadTemplateExcel() {
  try {
    await ensureXLSXLoaded();
    const rows = [
      {
        Jenjang: "Kelas 7",
        Tipe: "pg",
        Pertanyaan: "Sinonim kata 'gigih' adalah...",
        OpsiA: "Malas",
        OpsiB: "Tekun",
        OpsiC: "Ragu",
        OpsiD: "Takut",
        OpsiE: "",
        Kunci: "B",
        Bobot: 1
      },
      {
        Jenjang: "Kelas 7",
        Tipe: "esai",
        Pertanyaan: "Jelaskan pengertian teks deskripsi!",
        OpsiA: "",
        OpsiB: "",
        OpsiC: "",
        OpsiD: "",
        OpsiE: "",
        Kunci: "",
        Bobot: 2
      }
    ];
    const ws = window.XLSX.utils.json_to_sheet(rows);
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, "Template Soal");
    window.XLSX.writeFile(wb, "Template_Import_Soal_CBT.xlsx");
  } catch (err) {
    Swal.fire("Gagal", err.message, "error");
  }
}

async function handleFileExcelChange(e) {
  const file = e.target.files[0];
  if (!file) return;
  $("previewExcelBox").textContent = "Membaca file Excel/CSV...";
  try {
    await ensureXLSXLoaded();
    const wb = window.XLSX.read(await file.arrayBuffer(), { type: "array" });
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
    const map = { A: 0, B: 1, C: 2, D: 3, E: 4 };
    const list = rows.map((r, idx) => {
      const tipe = String(r.Tipe || "pg").trim().toLowerCase() === "esai" ? "esai" : "pg";
      const pilihan = tipe === "esai" ? [] : [r.OpsiA, r.OpsiB, r.OpsiC, r.OpsiD, r.OpsiE].filter((x) => x !== undefined && String(x).trim() !== "").map(String);
      const ks = String(r.Kunci || "A").toUpperCase().split(/[\s,]+/).filter((h) => map[h] !== undefined);
      const kunci = tipe === "esai" ? [] : (ks.length ? ks.map((h) => map[h]) : [0]);
      return {
        itemId: `Q_${Date.now()}_${idx}`,
        jenjang: String(r.Jenjang || "Semua").trim(),
        tipe,
        bobot: Math.max(0.5, Number(r.Bobot) || 1),
        pertanyaan: String(r.Pertanyaan || "").trim(),
        pembahasan: "",
        audioUrl: "",
        maxAudioPlay: 2,
        pilihan,
        pilihanImages: [],
        jawabanBenar: kunci,
        isMultiple: kunci.length > 1,
        imageUrl: ""
      };
    }).filter((s) => s.pertanyaan);

    state.parsedExcelSoal = list;
    const dupCount = list.filter((s) => isDuplicateQuestion(state.master.allSoal, s.pertanyaan)).length;
    $("previewExcelBox").innerHTML = `<b class="text-success">${list.length} soal terbaca siap diunggah.</b>` +
      (dupCount > 0 ? `<br><span class="text-warning fw-bold"><i class="bi bi-exclamation-triangle-fill me-1"></i>${dupCount} soal terindikasi duplikat dengan Bank Soal saat ini.</span>` : "");
    $("btnProsesUploadExcel").classList.toggle("d-none", list.length === 0);
  } catch (err) {
    $("previewExcelBox").textContent = "Gagal membaca file: " + err.message;
  }
}

async function uploadExcelKeFirebase() {
  if (!state.parsedExcelSoal.length) return;
  await set(ref(db, "cbt_master/allSoal"), [...state.master.allSoal, ...state.parsedExcelSoal]);
  bootstrap.Modal.getInstance($("modalImportExcel")).hide();
  renderBankSoal();
  Swal.fire("Berhasil", `${state.parsedExcelSoal.length} soal dari Excel/CSV berhasil diunggah.`, "success");
}

async function bukaModalImportWord() {
  const daftar = getDaftarJenjang();
  $("importWordJenjang").innerHTML = `<option value="Semua">Semua Jenjang</option>` + daftar.map((j) => `<option value="${escapeHtml(j)}">${escapeHtml(j)}</option>`).join("");
  $("importWordJenjang").value = daftar.includes(state.activeJenjang) ? state.activeJenjang : "Semua";
  $("fileWordInput").value = "";
  $("previewWordBox").textContent = "Pilih file .docx untuk melihat pratinjau.";
  $("btnProsesUploadWord").classList.add("d-none");
  state.parsedWordSoal = [];
  new bootstrap.Modal($("modalImportWord")).show();
}

async function handleFileWordChange(e) {
  const file = e.target.files[0];
  if (!file) return;
  $("previewWordBox").textContent = "Memuat pembaca Word...";
  try {
    await ensureMammothLoaded();
    const res = await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    const lines = (res.value || "").split(/\r?\n/);
    const map = { A: 0, B: 1, C: 2, D: 3, E: 4 };
    const list = [];
    let cur = null;
    lines.forEach((raw) => {
      const l = raw.trim();
      if (!l) return;
      const mS = l.match(/^(\d+)[\.\)]\s*(.+)/);
      const mO = l.match(/^([A-E])[\.\)]\s*(.+)/);
      const mK = l.match(/^Kunci\s*:\s*(.+)/i);
      if (mS) { if (cur && cur.pilihan.length >= 2) list.push(cur); cur = { pertanyaan: mS[2], pilihan: [], jawabanBenar: [0] }; }
      else if (mO && cur) cur.pilihan.push(mO[2]);
      else if (mK && cur) { const ks = mK[1].toUpperCase().split(/[\s,]+/).filter((h) => map[h] !== undefined); if (ks.length) cur.jawabanBenar = ks.map((h) => map[h]); }
      else if (cur) cur.pertanyaan += "<br>" + l;
    });
    if (cur && cur.pilihan.length >= 2) list.push(cur);
    state.parsedWordSoal = list;
    const dupCount = list.filter((s) => isDuplicateQuestion(state.master.allSoal, s.pertanyaan)).length;
    $("previewWordBox").innerHTML = `<b class="text-success">${list.length} soal terbaca siap diunggah.</b>` +
      (dupCount > 0 ? `<br><span class="text-warning fw-bold"><i class="bi bi-exclamation-triangle-fill me-1"></i>${dupCount} soal terindikasi duplikat dengan Bank Soal saat ini.</span>` : "");
    $("btnProsesUploadWord").classList.toggle("d-none", list.length === 0);
  } catch (err) { $("previewWordBox").textContent = "Gagal membaca file: " + err.message; }
}

async function uploadWordKeFirebase() {
  if (!state.parsedWordSoal.length) return;
  const jenjang = $("importWordJenjang").value;
  const tambahan = state.parsedWordSoal.map((s, idx) => ({ ...s, itemId: `Q_${Date.now()}_${idx}`, jenjang, tipe: "pg", bobot: 1, pembahasan: "", audioUrl: "", maxAudioPlay: 2, isMultiple: s.jawabanBenar.length > 1, imageUrl: "", pilihanImages: [] }));
  await set(ref(db, "cbt_master/allSoal"), [...state.master.allSoal, ...tambahan]);
  bootstrap.Modal.getInstance($("modalImportWord")).hide();
  renderBankSoal();
  Swal.fire("Berhasil", `${tambahan.length} soal berhasil diunggah.`, "success");
}
