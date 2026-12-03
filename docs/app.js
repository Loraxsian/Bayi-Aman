/**
 * BAYI-AMAN v2.1 — Dasbor Prototipe Dual-Persona & Mobile-First (Offline Edge-IoT)
 * Mahasiswa : Andrian Gilbert Tampubolon (NIM 2622006)
 * Prodi     : Teknik Komputer, ITEBA Batam
 */

(function () {
  "use strict";

  const KP_DEG_PER_PX = 0.09;
  const DEADBAND_PX = 25;
  const HOME_PAN = 90.0;
  const HOME_TILT = 60.0;
  const TEMP_ON_C = 27.5;
  const TEMP_OFF_C = 26.5;

  const canvas = document.getElementById("camCanvas");
  const ctx = canvas.getContext("2d");

  // Resolusi diselaraskan ke 640x480 agar 100% sinkron dengan zones_config.json & script Edge-CV
  const defaultPolygons = {
    danger: [
      { x: 22, y: 42 },
      { x: 618, y: 42 },
      { x: 618, y: 460 },
      { x: 22, y: 460 }
    ],
    warn: [
      { x: 96, y: 86 },
      { x: 544, y: 86 },
      { x: 544, y: 412 },
      { x: 96, y: 412 }
    ],
    safe: [
      { x: 185, y: 142 },
      { x: 455, y: 142 },
      { x: 455, y: 348 },
      { x: 185, y: 348 }
    ]
  };

  let polygons = JSON.parse(JSON.stringify(defaultPolygons));

  const state = {
    activeTab: "monitor",
    theme: "light",
    baby: { x: 320, y: 240, dragging: false },
    editPolyMode: "none",
    draggingVertex: null,
    nightMode: false,
    autoPtz: true,
    autoTemp: true,
    pan: HOME_PAN,
    tilt: HOME_TILT,
    targetPan: HOME_PAN,
    targetTilt: HOME_TILT,
    zone: "SAFE",
    prevZone: "SAFE",
    alarmActive: false,
    audioEnabled: true,
    tempC: 26.8,
    humPct: 79,
    fanOn: false,
    upsSoc: 100.0,
    upsWh: 19.24,
    faults: {
      dhtNan: false,
      camDrop: false,
      wifiDrop: false,
      plnBlackout: false
    },
    demoRunning: false,
    demoStep: 0,
    logs: []
  };

  let audioCtx = null;
  function playAlarmBeep() {
    if (!state.audioEnabled) return;
    try {
      if (!audioCtx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        audioCtx = new AudioContextClass();
      }
      if (audioCtx.state === "suspended") audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(2450, audioCtx.currentTime);
      gain.gain.setValueAtTime(0.055, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.18);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.19);
    } catch (_) {}
  }

  function nowWib() {
    return new Date().toTimeString().split(" ")[0];
  }

  function publishMqtt(topic, payloadObj) {
    const consoleEl = document.getElementById("mqttConsole");
    const line = document.createElement("div");
    line.className = "mqtt-line";
    const prefix = state.faults.wifiDrop ? "[AP-LOCAL]" : "[MQTT]";
    line.innerHTML = `<span class="ts">${nowWib()} ${prefix}</span> <span class="topic">${topic}</span> ${JSON.stringify(payloadObj)}`;
    consoleEl.prepend(line);
    while (consoleEl.children.length > 50) {
      consoleEl.removeChild(consoleEl.lastChild);
    }
  }

  function appendAlertLog(category, subsystem, detail, latencyStr) {
    state.logs.unshift({
      time: nowWib(),
      category,
      subsystem,
      detail,
      latency: latencyStr || "-"
    });
    if (state.logs.length > 60) state.logs.pop();
    renderLogs();
  }

  function renderLogs() {
    const tbody = document.getElementById("alertLogBody");
    tbody.innerHTML = state.logs
      .map(
        (r) => `<tr>
        <td><code>${r.time}</code></td>
        <td><strong>${r.category}</strong></td>
        <td>${r.subsystem}</td>
        <td>${r.detail}</td>
        <td><code>${r.latency}</code></td>
      </tr>`
      )
      .join("");

    const miniFeed = document.getElementById("miniAlertFeed");
    miniFeed.innerHTML = state.logs
      .slice(0, 3)
      .map(
        (r) => `<div class="mini-log-item">
        <div>
          <strong>${r.category} • ${r.subsystem}</strong>
          <small>${r.detail}</small>
        </div>
        <code>${r.time}</code>
      </div>`
      )
      .join("");
  }

  function updateHeroBanner() {
    const banner = document.getElementById("heroBanner");
    const icon = document.getElementById("heroIcon");
    const badge = document.getElementById("zoneStatusBadge");
    const meta = document.getElementById("heroSubMeta");
    const headline = document.getElementById("heroHeadline");
    const btnAck = document.getElementById("btnAckAlarm");

    const tempStr = state.faults.dhtNan ? "Sensor Suhu Gangguan" : `${state.tempC.toFixed(1)} °C`;
    const activeFaultCount = Object.values(state.faults).filter(Boolean).length;
    const faultBadge = document.getElementById("labFaultBadge");
    faultBadge.classList.toggle("hidden", activeFaultCount === 0);
    if (activeFaultCount > 0) faultBadge.textContent = `${activeFaultCount} FAULT`;

    btnAck.classList.toggle("hidden", !state.alarmActive);

    if (state.zone === "FAULT_CAM") {
      banner.className = "hero-status danger";
      icon.textContent = "!";
      badge.className = "zone-tag danger";
      badge.textContent = "CAMERA OFFLINE";
      meta.textContent = "Fail-Safe Aktif • Gerak PTZ dikunci aman";
      headline.textContent = "CAMERA OFFLINE: Sinyal kamera kamar terputus — periksa kabel USB atau modul daya.";
      return;
    }

    if (state.zone === "DANGER") {
      banner.className = "hero-status danger";
      icon.textContent = "!";
      badge.className = "zone-tag danger";
      badge.textContent = "ZONA BAHAYA • ALARM ON";
      meta.textContent = `Buzzer 85 dB Aktif • Digital Zoom Aktif • Suhu ${tempStr}`;
      headline.textContent = "PERINGATAN: Bayi mendekati batas bahaya (pintu/stopkontak)! Segera periksa kamar.";
    } else if (state.zone === "WARNING") {
      banner.className = "hero-status warn";
      icon.textContent = "◉";
      badge.className = "zone-tag warn";
      badge.textContent = "ZONA PANTAU (SIAGA)";
      meta.textContent = `Kamera melacak gerak bayi otomatis • Alarm Senyap • Suhu ${tempStr}`;
      headline.textContent = `Bayi bergerak ke area tepi matras; kamera mengikuti otomatis (${tempStr}).`;
    } else {
      banner.className = "hero-status safe";
      icon.textContent = "✓";
      badge.className = "zone-tag safe";
      badge.textContent = "ZONA AMAN";
      meta.textContent = `Kamera di Home View (${Math.round(state.pan)}°, ${Math.round(state.tilt)}°) • Privasi Lokal Aktif`;
      const comfortDesc = state.faults.dhtNan
        ? "sensor suhu sedang gangguan (auto-kipas OFF)"
        : state.fanOn
        ? `kipas otomatis menyala (${tempStr})`
        : `suhu kamar sejuk nyaman (${tempStr})`;
      headline.textContent = `Bayi aman di dalam area matras, ${comfortDesc}.`;
    }
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-tab") === tabName);
    });

    const workspace = document.getElementById("mainWorkspace");
    const labSection = document.querySelector('[data-panel="lab"]');
    workspace.classList.toggle("hidden", tabName === "lab");
    labSection.classList.toggle("hidden", tabName !== "lab");

    document.querySelectorAll('.side-col[data-panel], .card[data-panel]').forEach((el) => {
      const panelName = el.getAttribute("data-panel");
      if (panelName === "lab") return;
      el.classList.toggle("hidden", panelName !== tabName);
    });

    const hintEl = document.getElementById("camInstruction");
    if (tabName === "zones") {
      hintEl.textContent = "Pilih zona di kanan lalu seret lingkaran sudut putih di kanvas untuk menyesuaikan bentuk kamar.";
    } else {
      hintEl.textContent = "Seret ikon bayi ke tepi atau pintu kamar untuk menguji pelacakan PTZ & alarm <= 1,0 dtk.";
      // Kembalikan ke mode Geser Bayi secara ramah pengguna saat keluar dari tab Zona
      if (state.editPolyMode !== "none") {
        setPolyEditMode("none");
      }
    }
  }

  function setPolyEditMode(mode) {
    state.editPolyMode = mode;
    document.querySelectorAll("[data-poly]").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-poly") === mode);
    });
  }

  // Ray-casting point in polygon (ekuivalen cv2.pointPolygonTest)
  function pointInPolygon(pt, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y;
      const xj = poly[j].x, yj = poly[j].y;
      const intersect =
        yi > pt.y !== yj > pt.y &&
        pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function evaluateBabyZone() {
    if (state.faults.camDrop) return "FAULT_CAM";
    const pt = { x: state.baby.x, y: state.baby.y + 16 };
    if (pointInPolygon(pt, polygons.safe)) return "SAFE";
    if (pointInPolygon(pt, polygons.warn)) return "WARNING";
    return "DANGER";
  }

  function updateVisionAndPtz() {
    const tStart = performance.now();
    const detectedZone = evaluateBabyZone();
    state.zone = detectedZone;

    const homeNotice = document.getElementById("homeViewNotice");

    if (detectedZone === "FAULT_CAM") {
      document.getElementById("fpsBadge").textContent = "0.0 FPS • KAMERA PUTUS";
      document.getElementById("valZoneReadable").textContent = "Gangguan Sinyal";
      if (state.prevZone !== "FAULT_CAM") updateHeroBanner();
      state.prevZone = detectedZone;
      return;
    }

    const errX = Math.round(state.baby.x - canvas.width / 2);
    const errY = Math.round(state.baby.y - canvas.height / 2);
    document.getElementById("valBabyCoord").textContent = `(${Math.round(state.baby.x)}, ${Math.round(state.baby.y + 16)}) px`;
    document.getElementById("valPixelError").textContent = `Δx: ${errX} px | Δy: ${errY} px`;

    if (detectedZone === "SAFE") {
      document.getElementById("valZoneReadable").textContent = "Aman (Matras)";
      if (state.autoPtz) {
        state.targetPan = HOME_PAN;
        state.targetTilt = HOME_TILT;
      }
      if (state.prevZone !== "SAFE") {
        appendAlertLog("INFO", "Zona Aman", "Bayi berada di matras aman -> Auto-Reset Kamera ke Home View (90°, 60°).", "0.18 dtk");
        publishMqtt("bayiaman/ptz/cmd", { mode: "AUTO_RESET_HOME", pan: HOME_PAN, tilt: HOME_TILT });
        if (state.alarmActive) {
          state.alarmActive = false;
          document.getElementById("buzzerStateText").textContent = "Siaga (Senyap)";
          publishMqtt("bayiaman/alert/cmd", { danger: false });
        }
      }
    } else if (detectedZone === "WARNING") {
      document.getElementById("valZoneReadable").textContent = "Siaga (Tepi)";
      if (state.autoPtz) {
        const dPan = Math.abs(errX) > DEADBAND_PX ? errX * KP_DEG_PER_PX : 0;
        const dTilt = Math.abs(errY) > DEADBAND_PX ? -errY * KP_DEG_PER_PX : 0;
        state.targetPan = Math.max(0, Math.min(180, HOME_PAN + dPan));
        state.targetTilt = Math.max(15, Math.min(120, HOME_TILT + dTilt));
      }
      if (state.prevZone !== "WARNING") {
        appendAlertLog("SIAGA", "Zona Pantau", "Bayi memasuki area pantau -> Pelacakan PTZ aktif tanpa bunyi alarm.", "0.24 dtk");
        publishMqtt("bayiaman/ptz/cmd", {
          zone: "WARNING",
          pan: Number(state.targetPan.toFixed(1)),
          tilt: Number(state.targetTilt.toFixed(1))
        });
      }
    } else if (detectedZone === "DANGER") {
      document.getElementById("valZoneReadable").textContent = "Bahaya! (Batas)";
      if (state.autoPtz) {
        state.targetPan = Math.max(0, Math.min(180, HOME_PAN + errX * KP_DEG_PER_PX));
        state.targetTilt = Math.max(15, Math.min(120, HOME_TILT - errY * KP_DEG_PER_PX));
      }
      if (state.prevZone !== "DANGER") {
        const elapsedSim = Math.round(310 + (performance.now() - tStart) + Math.random() * 140);
        state.alarmActive = true;
        document.getElementById("valAlarmLatency").textContent = `${(elapsedSim / 1000).toFixed(2)} dtk (Lulus)`;
        document.getElementById("buzzerStateText").textContent = "Aktif 85 dB (GPIO 25)";
        playAlarmBeep();
        appendAlertLog(
          "DARURAT",
          "Zona Bahaya",
          "Bayi melintasi batas merah! Buzzer lokal GPIO 25 & Digital Zoom diaktifkan.",
          `${(elapsedSim / 1000).toFixed(2)} dtk`
        );
        publishMqtt("bayiaman/alert/cmd", {
          danger: true,
          buzzer_gpio25: true,
          zoom: "1.18x",
          latency_ms: elapsedSim
        });
      }
    }

    state.pan += (state.targetPan - state.pan) * 0.25;
    state.tilt += (state.targetTilt - state.tilt) * 0.25;

    const offHome = Math.abs(state.pan - HOME_PAN) > 3.2 || Math.abs(state.tilt - HOME_TILT) > 3.2;
    homeNotice.classList.toggle("hidden", !offHome);

    document.getElementById("valPtzAngles").textContent = `Pan ${state.pan.toFixed(1)}° | Tilt ${state.tilt.toFixed(1)}°`;
    document.getElementById("rngPan").value = Math.round(state.pan);
    document.getElementById("rngTilt").value = Math.round(state.tilt);
    document.getElementById("lblPanSlider").textContent = `${Math.round(state.pan)}°`;
    document.getElementById("lblTiltSlider").textContent = `${Math.round(state.tilt)}°`;

    if (state.prevZone !== detectedZone) {
      updateHeroBanner();
    }
    state.prevZone = detectedZone;
  }

  function updateThermalControl() {
    const valTempEl = document.getElementById("valTempC");
    const valHumEl = document.getElementById("valHumPct");
    const zoneLbl = document.getElementById("lblThermalZone");
    const fanText = document.getElementById("fanStateText");
    const fanBtn = document.getElementById("btnManualFan");
    const ptr = document.getElementById("tempPointer");

    if (state.faults.dhtNan) {
      valTempEl.textContent = "Err (NaN)";
      valHumEl.textContent = "— %";
      zoneLbl.textContent = "Sensor DHT22 Terputus";
      if (state.autoTemp && state.fanOn) {
        state.fanOn = false;
        appendAlertLog("FAIL-SAFE", "DHT22 GPIO 4", "Sensor suhu NaN -> Kipas otomatis dimatikan demi keamanan bayi.", "0.05 dtk");
        publishMqtt("bayiaman/fan/cmd", { fan_on: false, reason: "SENSOR_FAULT" });
      } else {
        publishMqtt("bayiaman/system/fault", { status: "SENSOR_FAULT", dht22_nan: true });
      }
      fanText.textContent = state.fanOn ? "Manual ON" : "Fail-Safe OFF (Sensor Error)";
      fanBtn.textContent = state.autoTemp ? "Fail-Safe" : state.fanOn ? "Matikan" : "Nyalakan";
      updateHeroBanner();
      return;
    }

    valTempEl.textContent = `${state.tempC.toFixed(1)} °C`;
    valHumEl.textContent = `${state.humPct.toFixed(0)} %`;

    const pct = Math.max(2, Math.min(98, ((state.tempC - 24.0) / (31.0 - 24.0)) * 100));
    ptr.style.left = `${pct}%`;

    if (state.autoTemp) {
      if (!state.fanOn && state.tempC >= TEMP_ON_C) {
        state.fanOn = true;
        appendAlertLog("TERMAL", "Relay Kipas", `Suhu kamar ${state.tempC.toFixed(1)} °C (>= 27,5 °C) -> Kipas dinyalakan otomatis.`, "0.12 dtk");
        publishMqtt("bayiaman/fan/cmd", { fan_on: true, temp_c: Number(state.tempC.toFixed(1)), mode: "AUTO_HYST" });
      } else if (state.fanOn && state.tempC <= TEMP_OFF_C) {
        state.fanOn = false;
        appendAlertLog("TERMAL", "Relay Kipas", `Suhu turun ke ${state.tempC.toFixed(1)} °C (<= 26,5 °C) -> Kipas dimatikan otomatis.`, "0.11 dtk");
        publishMqtt("bayiaman/fan/cmd", { fan_on: false, temp_c: Number(state.tempC.toFixed(1)), mode: "AUTO_HYST" });
      }
      fanBtn.textContent = "Otomatis";
    } else {
      fanBtn.textContent = state.fanOn ? "Matikan" : "Nyalakan";
    }

    if (state.tempC >= TEMP_ON_C) {
      zoneLbl.textContent = "Hangat (>= 27,5 °C)";
    } else if (state.tempC <= TEMP_OFF_C) {
      zoneLbl.textContent = "Sejuk (<= 26,5 °C)";
    } else {
      zoneLbl.textContent = "Nyaman (Histeresis)";
    }

    fanText.textContent = state.fanOn
      ? "Menyala — Menyejukkan kamar (GPIO 26)"
      : "Mati — Suhu sudah nyaman / hemat daya";

    updateHeroBanner();
  }

  function drawPolygon(polyName, pts, stroke, fill, label) {
    const isEditingThis = state.editPolyMode === polyName;
    const isAnyEdit = state.editPolyMode !== "none";

    ctx.save();
    ctx.beginPath();
    pts.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = isEditingThis ? 3.2 : 1.8;
    if (!isEditingThis && isAnyEdit) ctx.globalAlpha = 0.45;
    ctx.strokeStyle = stroke;
    ctx.stroke();

    ctx.fillStyle = stroke;
    ctx.font = "bold 11px sans-serif";
    ctx.fillText(label, pts[0].x + 10, pts[0].y + 18);

    // Tampilkan pegangan sudut lebih besar dan jelas terutama saat mode Edit Poligon
    if (isEditingThis || state.activeTab === "zones") {
      const r = isEditingThis ? 8 : 5;
      pts.forEach((p) => {
        if (isEditingThis) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, r + 4, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(255,255,255,0.28)";
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = stroke;
        ctx.stroke();
      });
    }
    ctx.restore();
  }

  function renderNurseryBackground() {
    // Lantai kamar kayu hangat (Siang) atau monokrom kontras lembut (Malam IR 850nm)
    ctx.fillStyle = state.nightMode ? "#121a22" : "#223047";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = state.nightMode ? "rgba(203,213,225,0.06)" : "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    for (let x = 0; x < canvas.width; x += 40) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
    }
    for (let y = 0; y < canvas.height; y += 40) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
    }

    // Jendela kamar di dinding atas (bebas benturan HUD)
    ctx.fillStyle = state.nightMode ? "#1e293b" : "#0284c7";
    ctx.beginPath();
    ctx.roundRect(274, 8, 136, 22, 6);
    ctx.fill();
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 10px sans-serif";
    ctx.fillText(state.nightMode ? "JENDELA (MALAM)" : "JENDELA KAMAR", 295, 23);

    // Matras bermain nyaman di area aman tengah
    ctx.fillStyle = state.nightMode ? "rgba(148,163,184,0.10)" : "rgba(241,245,249,0.10)";
    ctx.beginPath();
    ctx.roundRect(195, 154, 250, 182, 16);
    ctx.fill();

    // Pintu keluar kamar di sisi kanan
    ctx.fillStyle = state.nightMode ? "#334155" : "#64748b";
    ctx.beginPath();
    ctx.roundRect(574, 190, 34, 108, 5);
    ctx.fill();
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 10px sans-serif";
    ctx.fillText("PINTU", 576, 182);

    // Titik bahaya stopkontak listrik 220V di kiri bawah
    ctx.fillStyle = "#dc2626";
    ctx.beginPath();
    ctx.roundRect(30, 418, 106, 26, 6);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 10px sans-serif";
    ctx.fillText("⚡ STOPKONTAK", 40, 435);
  }

  function renderScene() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (state.faults.camDrop) {
      ctx.fillStyle = "#0b111c";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#f87171";
      ctx.font = "bold 18px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("KAMERA TIDAK TERDETEKSI (SIMULASI FAULT)", canvas.width / 2, canvas.height / 2 - 12);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "13px sans-serif";
      ctx.fillText("Fail-Safe Aktif: Sudut servo PTZ dikunci aman & pengawas diberi peringatan.", canvas.width / 2, canvas.height / 2 + 16);
      ctx.textAlign = "left";
      return;
    }

    ctx.save();
    // Perbaikan kalkulasi Digital Zoom 1.18x tepat terpusat mengikuti posisi bayi saat Zona Bahaya
    if (state.zone === "DANGER") {
      const zoom = 1.18;
      const halfW = canvas.width / (2 * zoom);
      const halfH = canvas.height / (2 * zoom);
      const focusX = Math.max(halfW, Math.min(canvas.width - halfW, state.baby.x));
      const focusY = Math.max(halfH, Math.min(canvas.height - halfH, state.baby.y));
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.scale(zoom, zoom);
      ctx.translate(-focusX, -focusY);
    }

    renderNurseryBackground();

    // Gambar 3 Poligon Zona
    drawPolygon(
      "danger",
      polygons.danger,
      "#ef4444",
      "rgba(239,68,68,0.09)",
      "ZONA BAHAYA (Alarm <= 1 dtk)"
    );
    drawPolygon(
      "warn",
      polygons.warn,
      "#f59e0b",
      "rgba(245,158,11,0.11)",
      "ZONA PANTAU (Ikuti Otomatis)"
    );
    drawPolygon(
      "safe",
      polygons.safe,
      "#10b981",
      "rgba(16,185,129,0.16)",
      "ZONA AMAN (Matras Tidur)"
    );

    // Avatar bayi + Bounding Box YOLOv8n
    const bx = state.baby.x;
    const by = state.baby.y;
    const boxColor =
      state.zone === "DANGER" ? "#ef4444" : state.zone === "WARNING" ? "#f59e0b" : "#34d399";

    ctx.strokeStyle = boxColor;
    ctx.lineWidth = 2.4;
    ctx.strokeRect(bx - 28, by - 30, 56, 56);

    ctx.fillStyle = boxColor;
    ctx.fillRect(bx - 28, by - 46, 128, 16);
    ctx.fillStyle = "#08101d";
    ctx.font = "bold 10px monospace";
    ctx.fillText(`baby 0.94 [${state.zone}]`, bx - 24, by - 34);

    // Wajah & baju bayi yang ramah dipandang
    ctx.beginPath();
    ctx.arc(bx, by - 7, 13, 0, Math.PI * 2);
    ctx.fillStyle = state.nightMode ? "#cbd5e1" : "#fde68a";
    ctx.fill();
    ctx.fillStyle = "#1e293b";
    ctx.beginPath();
    ctx.arc(bx - 4, by - 9, 1.5, 0, Math.PI * 2);
    ctx.arc(bx + 4, by - 9, 1.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.roundRect(bx - 14, by + 6, 28, 16, 8);
    ctx.fillStyle = state.nightMode ? "#94a3b8" : "#60a5fa";
    ctx.fill();

    // Titik tumpu evaluasi poligon
    ctx.beginPath();
    ctx.arc(bx, by + 16, 4, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();

    // Penanda deadband PTZ
    const cxView = canvas.width / 2 + (state.pan - HOME_PAN) * (1 / KP_DEG_PER_PX) * 0.25;
    const cyView = canvas.height / 2 - (state.tilt - HOME_TILT) * (1 / KP_DEG_PER_PX) * 0.25;
    ctx.strokeStyle = "rgba(255,255,255,0.4)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(cxView, cyView, DEADBAND_PX, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.restore();

    // Overlay HUD sudut kiri atas
    ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
    ctx.beginPath();
    ctx.roundRect(10, 8, 248, 22, 99);
    ctx.fill();
    ctx.fillStyle = state.nightMode ? "#86efac" : "#f1f5f9";
    ctx.font = "11px monospace";
    ctx.fillText(
      state.nightMode
        ? "● IR 850nm • 640x480 LOKAL"
        : "● CAM RGB • 640x480 LOKAL",
      22,
      23
    );
  }

  function getCanvasCoords(evt) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const clientX = evt.touches ? evt.touches[0].clientX : evt.clientX;
    const clientY = evt.touches ? evt.touches[0].clientY : evt.clientY;
    return {
      x: Math.max(12, Math.min(canvas.width - 12, (clientX - rect.left) * scaleX)),
      y: Math.max(12, Math.min(canvas.height - 12, (clientY - rect.top) * scaleY))
    };
  }

  function onPointerDown(evt) {
    const pos = getCanvasCoords(evt);
    if (state.editPolyMode !== "none") {
      const targetPoly = polygons[state.editPolyMode];
      let nearestIdx = -1;
      let bestDist = 32; // Area sentuh lebar & ramah jari di HP
      targetPoly.forEach((pt, idx) => {
        const d = Math.hypot(pt.x - pos.x, pt.y - pos.y);
        if (d < bestDist) {
          bestDist = d;
          nearestIdx = idx;
        }
      });
      if (nearestIdx >= 0) {
        state.draggingVertex = { polyName: state.editPolyMode, index: nearestIdx };
      }
      return;
    }

    state.baby.x = pos.x;
    state.baby.y = pos.y;
    state.baby.dragging = true;
  }

  function onPointerMove(evt) {
    if (!state.baby.dragging && !state.draggingVertex) return;
    evt.preventDefault();
    const pos = getCanvasCoords(evt);
    if (state.draggingVertex) {
      polygons[state.draggingVertex.polyName][state.draggingVertex.index] = pos;
    } else if (state.baby.dragging) {
      state.baby.x = pos.x;
      state.baby.y = pos.y;
    }
  }

  function onPointerUp() {
    state.baby.dragging = false;
    state.draggingVertex = null;
  }

  canvas.addEventListener("mousedown", onPointerDown);
  canvas.addEventListener("mousemove", onPointerMove);
  window.addEventListener("mouseup", onPointerUp);
  canvas.addEventListener("touchstart", onPointerDown, { passive: false });
  canvas.addEventListener("touchmove", onPointerMove, { passive: false });
  window.addEventListener("touchend", onPointerUp);

  // Navigasi Tab
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.getAttribute("data-tab")));
  });
  document.getElementById("btnJumpToLogs").addEventListener("click", () => switchTab("lab"));

  // Toggle Tema Terang / Gelap
  document.getElementById("btnThemeToggle").addEventListener("click", () => {
    state.theme = state.theme === "light" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    document.getElementById("themeIcon").textContent = state.theme === "light" ? "☾" : "☀";
    document.getElementById("themeLabel").textContent = state.theme === "light" ? "Mode Gelap" : "Mode Terang";
  });

  // Tombol Siang / Malam IR Kamera
  document.getElementById("btnCamDay").addEventListener("click", () => {
    state.nightMode = false;
    document.getElementById("btnCamDay").classList.add("active");
    document.getElementById("btnCamNight").classList.remove("active");
  });

  document.getElementById("btnCamNight").addEventListener("click", () => {
    state.nightMode = true;
    document.getElementById("btnCamNight").classList.add("active");
    document.getElementById("btnCamDay").classList.remove("active");
    appendAlertLog("KAMERA", "IR 850nm", "Mode penglihatan malam inframerah diaktifkan.", "0.09 dtk");
  });

  // Editor Poligon
  document.querySelectorAll("[data-poly]").forEach((btn) => {
    btn.addEventListener("click", () => setPolyEditMode(btn.getAttribute("data-poly")));
  });

  document.getElementById("btnResetPoly").addEventListener("click", () => {
    polygons = JSON.parse(JSON.stringify(defaultPolygons));
    appendAlertLog("ZONA", "Editor Poligon", "Koordinat 3 zona dikembalikan ke kalibrasi standar Home View.", "-");
  });

  // Sakelar Auto/Manual Independen
  document.getElementById("chkAutoPtz").addEventListener("change", (e) => {
    state.autoPtz = e.target.checked;
    document.getElementById("ptzModeLabelShort").textContent = state.autoPtz ? "Auto" : "Manual";
    document.getElementById("ptzModeDesc").textContent = state.autoPtz
      ? "Ikuti bayi otomatis + kembali ke Home View"
      : "Kamera dikendalikan manual oleh pengawas";
    publishMqtt("bayiaman/ptz/mode", { auto_ptz: state.autoPtz });
  });

  document.getElementById("chkAutoTemp").addEventListener("change", (e) => {
    state.autoTemp = e.target.checked;
    document.getElementById("tempModeLabelShort").textContent = state.autoTemp ? "Auto" : "Manual";
    document.getElementById("btnManualFan").disabled = state.autoTemp;
    publishMqtt("bayiaman/fan/cmd", { auto_temp: state.autoTemp });
    updateThermalControl();
  });

  function manualNudge(dPan, dTilt) {
    if (state.autoPtz) {
      state.autoPtz = false;
      document.getElementById("chkAutoPtz").checked = false;
      document.getElementById("ptzModeLabelShort").textContent = "Manual";
      document.getElementById("ptzModeDesc").textContent = "Kamera dikendalikan manual oleh pengawas";
    }
    state.targetPan = Math.max(0, Math.min(180, state.targetPan + dPan));
    state.targetTilt = Math.max(15, Math.min(120, state.targetTilt + dTilt));
    publishMqtt("bayiaman/ptz/cmd", { mode: "MANUAL", pan: Math.round(state.targetPan), tilt: Math.round(state.targetTilt) });
    updateHeroBanner();
  }

  document.getElementById("ptzUp").addEventListener("click", () => manualNudge(0, 8));
  document.getElementById("ptzDown").addEventListener("click", () => manualNudge(0, -8));
  document.getElementById("ptzLeft").addEventListener("click", () => manualNudge(-10, 0));
  document.getElementById("ptzRight").addEventListener("click", () => manualNudge(10, 0));

  function goHomeView() {
    state.targetPan = HOME_PAN;
    state.targetTilt = HOME_TILT;
    publishMqtt("bayiaman/ptz/cmd", { reset_home: true, pan: HOME_PAN, tilt: HOME_TILT });
    updateHeroBanner();
  }
  document.getElementById("ptzCenter").addEventListener("click", goHomeView);
  document.getElementById("btnGoHomeView").addEventListener("click", goHomeView);

  document.getElementById("rngPan").addEventListener("input", (e) => {
    state.autoPtz = false;
    document.getElementById("chkAutoPtz").checked = false;
    document.getElementById("ptzModeLabelShort").textContent = "Manual";
    state.targetPan = Number(e.target.value);
  });
  document.getElementById("rngTilt").addEventListener("input", (e) => {
    state.autoPtz = false;
    document.getElementById("chkAutoPtz").checked = false;
    document.getElementById("ptzModeLabelShort").textContent = "Manual";
    state.targetTilt = Number(e.target.value);
  });

  // Slider & Aktuator Termal
  document.getElementById("rngSimTemp").addEventListener("input", (e) => {
    state.tempC = Number(e.target.value);
    document.getElementById("lblSimTemp").textContent = `${state.tempC.toFixed(1)} °C`;
    updateThermalControl();
  });

  document.getElementById("rngSimHum").addEventListener("input", (e) => {
    state.humPct = Number(e.target.value);
    document.getElementById("lblSimHum").textContent = `${state.humPct} %`;
    updateThermalControl();
  });

  document.getElementById("btnManualFan").addEventListener("click", () => {
    if (state.autoTemp) return;
    state.fanOn = !state.fanOn;
    publishMqtt("bayiaman/fan/cmd", { fan_on: state.fanOn, auto_temp: false });
    updateThermalControl();
  });

  document.getElementById("btnSendIr").addEventListener("click", () => {
    document.getElementById("irStateText").textContent = `Terkirim @ ${nowWib()} • Cool 26 °C`;
    publishMqtt("bayiaman/fan/cmd", { send_ir_ac26: true, gpio: 27, carrier_khz: 38 });
    appendAlertLog("TERMAL", "IR AC Split", "Perintah IR 38 kHz (Cool 26 °C) dikirim tanpa memutus kompresor AC.", "0.08 dtk");
  });

  document.getElementById("btnAudioToggle").addEventListener("click", (e) => {
    state.audioEnabled = !state.audioEnabled;
    e.target.innerHTML = state.audioEnabled ? "&#128266; Buzzer: ON" : "&#128263; Buzzer: MUTE";
  });

  document.getElementById("btnAckAlarm").addEventListener("click", () => {
    state.alarmActive = false;
    document.getElementById("buzzerStateText").textContent = "Siaga (Di-acknowledge)";
    publishMqtt("bayiaman/alert/cmd", { danger: false, ack: true });
    appendAlertLog("TINDAKAN", "Buzzer GPIO 25", "Alarm darurat dimatikan/di-acknowledge oleh pengguna.", "-");
    updateHeroBanner();
  });

  // Uji 4 Fault Handling
  document.getElementById("btnFaultDht").addEventListener("click", (e) => {
    state.faults.dhtNan = !state.faults.dhtNan;
    e.currentTarget.classList.toggle("active", state.faults.dhtNan);
    updateThermalControl();
  });

  document.getElementById("btnFaultCam").addEventListener("click", (e) => {
    state.faults.camDrop = !state.faults.camDrop;
    e.currentTarget.classList.toggle("active", state.faults.camDrop);
    if (state.faults.camDrop) {
      playAlarmBeep();
      appendAlertLog("FAULT", "Kamera USB", "CAMERA OFFLINE! Inferensi dihentikan, PTZ dikunci, & bip peringatan pendek berbunyi.", "0.15 dtk");
      publishMqtt("bayiaman/system/fault", { fault: "CAMERA_OFFLINE" });
    } else {
      appendAlertLog("PULIH", "Kamera USB", "Aliran kamera pulih ke 640x480 px.", "-");
    }
    updateHeroBanner();
  });

  document.getElementById("btnFaultWifi").addEventListener("click", (e) => {
    state.faults.wifiDrop = !state.faults.wifiDrop;
    e.currentTarget.classList.toggle("active", state.faults.wifiDrop);
    const chip = document.getElementById("chipNetwork");
    const lbl = document.getElementById("netModeLabel");
    if (state.faults.wifiDrop) {
      chip.className = "health-chip warn";
      lbl.textContent = "AP Hotspot Lokal";
      appendAlertLog("JARINGAN", "AP Fallback", "Router terputus -> AP Lokal BAYI-AMAN aktif; alarm tetap otonom.", "0.40 dtk");
    } else {
      chip.className = "health-chip ok";
      lbl.textContent = "Wi-Fi Lokal Aktif";
      appendAlertLog("PULIH", "WLAN MQTT", "Koneksi router rumah tersambung kembali.", "-");
    }
  });

  document.getElementById("btnFaultPln").addEventListener("click", (e) => {
    state.faults.plnBlackout = !state.faults.plnBlackout;
    e.currentTarget.classList.toggle("active", state.faults.plnBlackout);
    const chip = document.getElementById("chipPower");
    const lbl = document.getElementById("pwrModeLabel");
    if (state.faults.plnBlackout) {
      chip.className = "health-chip warn";
      lbl.textContent = `Baterai UPS (${state.upsSoc.toFixed(0)}%)`;
      appendAlertLog("DAYA UPS", "BMS 2S 18650", "Listrik PLN padam -> Transisi 0 ms ke UPS DC Dual-Buck tanpa reboot.", "0.00 dtk");
    } else {
      state.upsSoc = 100;
      state.upsWh = 19.24;
      chip.className = "health-chip ok";
      lbl.textContent = "Listrik + UPS 100%";
      appendAlertLog("PULIH", "Adaptor 12V/3A", "Listrik PLN menyala -> Pengisian baterai UPS dilanjutkan.", "-");
    }
  });

  // Skenario Demo Otomatis
  document.getElementById("btnAutoDemo").addEventListener("click", (e) => {
    state.demoRunning = !state.demoRunning;
    state.demoStep = 0;
    e.target.innerHTML = state.demoRunning
      ? "&#9724; Hentikan Demo"
      : "&#9654; Demo Gerak Otomatis";
    if (state.demoRunning) {
      switchTab("monitor");
      appendAlertLog("DEMO", "Simulator", "Memulai peragaan otomatis: Zona Aman -> Pantau -> Bahaya -> Aman.", "-");
    }
  });

  document.getElementById("btnExportCsv").addEventListener("click", () => {
    const header = "waktu_wib,kategori,subsistem,rincian,latensi\n";
    const body = state.logs
      .map((r) => `"${r.time}","${r.category}","${r.subsystem}","${r.detail.replace(/"/g, '""')}","${r.latency}"`)
      .join("\n");
    const blob = new Blob([header + body], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "riwayat_peringatan_bayi_aman.csv";
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById("btnClearLog").addEventListener("click", () => {
    state.logs = [];
    renderLogs();
  });

  // Loop 2 detik (0,5 Hz DHT22 + status UPS + FPS HUD)
  setInterval(() => {
    if (!state.faults.camDrop) {
      const simFps = (13.9 + Math.random() * 1.3).toFixed(1);
      const simMs = Math.round(64 + Math.random() * 10);
      document.getElementById("fpsBadge").textContent = `${simFps} FPS • ${simMs} ms`;
    }

    if (state.zone === "DANGER" && state.alarmActive) {
      playAlarmBeep();
    }

    if (state.faults.plnBlackout) {
      state.upsSoc = Math.max(20, state.upsSoc - 0.6);
      state.upsWh = (19.24 * state.upsSoc) / 100.0;
      const minsLeft = Math.round(((state.upsWh - 3.85) / 10.1) * 60);
      document.getElementById("valUpsSoc").textContent = `${state.upsSoc.toFixed(1)}% (${state.upsWh.toFixed(2)} Wh)`;
      document.getElementById("upsProgress").style.width = `${state.upsSoc}%`;
      document.getElementById("valBackupTime").textContent = `${Math.max(0, minsLeft)} mnt tersisa`;
      document.getElementById("valUpsQuick").textContent = `${state.upsSoc.toFixed(0)}% (~${Math.max(0, minsLeft)} mnt)`;
      document.getElementById("pwrModeLabel").textContent = `Baterai UPS (${state.upsSoc.toFixed(0)}%)`;
    } else {
      document.getElementById("valUpsSoc").textContent = "100% (19.24 Wh)";
      document.getElementById("upsProgress").style.width = "100%";
      document.getElementById("valBackupTime").textContent = "77 mnt (Lulus)";
      document.getElementById("valUpsQuick").textContent = "100% (~77 mnt)";
    }

    const activeLoad = 10.1 + (state.fanOn ? 0.35 : 0) + (Math.abs(state.targetPan - state.pan) > 1 ? 2.1 : 0);
    document.getElementById("valLoadWatt").textContent = `${activeLoad.toFixed(2)} W`;

    if (!state.faults.dhtNan) {
      publishMqtt("bayiaman/env/telemetry", {
        temp_c: Number(state.tempC.toFixed(1)),
        rh_pct: state.humPct,
        fan_on: state.fanOn,
        ups_soc: Number(state.upsSoc.toFixed(1))
      });
    }
  }, 2000);

  const demoWaypoints = [
    { x: 320, y: 240, temp: 26.8 },
    { x: 500, y: 240, temp: 27.9 },
    { x: 582, y: 240, temp: 28.2 },
    { x: 320, y: 240, temp: 26.3 }
  ];

  let demoUpdateTick = 0;
  function mainLoop() {
    if (state.demoRunning && !state.baby.dragging) {
      const wp = demoWaypoints[Math.floor(state.demoStep / 150) % demoWaypoints.length];
      state.baby.x += (wp.x - state.baby.x) * 0.035;
      state.baby.y += (wp.y - state.baby.y) * 0.035;
      state.tempC += (wp.temp - state.tempC) * 0.025;
      state.demoStep++;
      demoUpdateTick++;
      if (demoUpdateTick % 6 === 0) {
        document.getElementById("rngSimTemp").value = state.tempC.toFixed(1);
        document.getElementById("lblSimTemp").textContent = `${state.tempC.toFixed(1)} °C`;
        updateThermalControl();
      }
    }

    updateVisionAndPtz();
    renderScene();
    requestAnimationFrame(mainLoop);
  }

  // Inisialisasi awal
  switchTab("monitor");
  updateThermalControl();
  updateHeroBanner();
  appendAlertLog("SISTEM", "Boot Awal", "Dasbor BAYI-AMAN siap di Home View (Pan 90°, Tilt 60°).", "0.10 dtk");
  publishMqtt("bayiaman/system/boot", { version: "2.1.0", privacy: "LOCAL_EDGE_ONLY", home_pan: 90, home_tilt: 60 });
  mainLoop();
})();
