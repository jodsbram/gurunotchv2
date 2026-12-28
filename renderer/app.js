(() => {
  const api = window.guruNotchAPI;

  const DEFAULT_PRAYER_FALLBACK = {
    Subuh: '04:20',
    Dzuhur: '11:55',
    Ashar: '15:20',
    Maghrib: '18:05',
    Isya: '19:18',
    hijri: ''
  };

  const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const MONTH_NAMES = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  const DEFAULT_STATE = {
    settings: {
      size: 'normal',
      windowMode: 'transparent',
      aggressiveTopmost: true,
      customPos: null,
      lockPosition: false,
      blinkStyle: 'elegant',
      showSeconds: false,
      leadMinutes: 10,
      todoAudioInterval: 30,
      volume: 65,
      prayerOffsetMin: 0
    },
    prayer: {
      city: 'Tangerang Selatan',
      monthKey: '',
      fetchedAt: '',
      days: {}
    },
    schedules: {
      1: [],
      2: [],
      3: [],
      4: [],
      5: [],
      6: []
    },
    todos: [
      {
        id: 'welcome-1',
        title: 'Klik kapsul untuk isi jadwal mengajar & sinkron sholat',
        color: 'amber',
        time: '',
        blink: true,
        done: false
      }
    ]
  };

  let state = structuredClone(DEFAULT_STATE);
  let isExpanded = false;
  let lastIgnoreMouse = true;
  let selectedDay = new Date().getDay();
  if (selectedDay === 0) selectedDay = 1;
  let selectedSchedColor = 'sky';
  let selectedTodoColor = 'amber';

  let todoRotateIndex = 0;
  let snoozeUntil = 0;
  let testBlinkUntil = 0;
  let lastPeriodicTodoSound = Date.now();
  let lastAlertDayKey = '';
  const firedAlerts = new Set();

  // DOM References
  const notchWrapper = document.getElementById('notch-wrapper');
  const detailPanel = document.getElementById('detail-panel');
  const panelHeader = document.getElementById('panel-header');
  const pillTime = document.getElementById('pill-time');
  const pillPrayer = document.getElementById('pill-prayer');
  const pillPrayerText = document.getElementById('pill-prayer-text');
  const pillClass = document.getElementById('pill-class');
  const pillClassIcon = document.getElementById('pill-class-icon');
  const pillClassText = document.getElementById('pill-class-text');
  const pillTodo = document.getElementById('pill-todo');
  const pillTodoText = document.getElementById('pill-todo-text');

  const heroTime = document.getElementById('hero-time');
  const heroDate = document.getElementById('hero-date');
  const heroHijri = document.getElementById('hero-hijri');
  const summaryTopmostBadge = document.getElementById('summary-topmost-badge');
  const summaryPrayerName = document.getElementById('summary-prayer-name');
  const summaryPrayerSub = document.getElementById('summary-prayer-sub');
  const summaryClassName = document.getElementById('summary-class-name');
  const summaryClassSub = document.getElementById('summary-class-sub');
  const summaryTodoCount = document.getElementById('summary-todo-count');
  const summaryTodoList = document.getElementById('summary-todo-list');

  const btnSnooze = document.getElementById('btn-snooze');
  const btnCollapse = document.getElementById('btn-collapse');
  const toastEl = document.getElementById('toast');

  // ==================== AUDIO ENGINE (WEB AUDIO API OFFLINE) ====================
  let audioCtx = null;
  function getAudioCtx() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playChime(type = 'todo') {
    const vol = (state.settings.volume ?? 65) / 100;
    if (vol <= 0.01) return;
    const ctx = getAudioCtx();
    if (!ctx) return;

    const now = ctx.currentTime;
    const patterns = {
      todo: [
        { freq: 880, start: 0, dur: 0.22 },
        { freq: 1108.73, start: 0.11, dur: 0.24 },
        { freq: 1318.51, start: 0.22, dur: 0.42 }
      ],
      class: [
        { freq: 659.25, start: 0, dur: 0.28 },
        { freq: 830.61, start: 0.16, dur: 0.28 },
        { freq: 987.77, start: 0.32, dur: 0.30 },
        { freq: 1318.51, start: 0.48, dur: 0.55 }
      ],
      prayer: [
        { freq: 587.33, start: 0, dur: 0.45 },
        { freq: 739.99, start: 0.20, dur: 0.45 },
        { freq: 880.00, start: 0.40, dur: 0.65 },
        { freq: 1174.66, start: 0.62, dur: 0.85 }
      ]
    };

    const notes = patterns[type] || patterns.todo;
    notes.forEach((n) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type === 'prayer' ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(n.freq, now + n.start);

      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(0.22 * vol, now + n.start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.03);
    });
  }

  // ==================== UTILITIES ====================
  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2300);
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function getDateKey(d = new Date()) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function parseHMToMinutes(hm) {
    if (!hm || !hm.includes(':')) return 0;
    const [h, m] = hm.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  }

  function minutesToHM(totalMin) {
    const m = ((totalMin % 1440) + 1440) % 1440;
    return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
  }

  function formatCountdown(diffMin) {
    if (diffMin <= 0) return 'Sekarang';
    const h = Math.floor(diffMin / 60);
    const m = diffMin % 60;
    if (h > 0) return `${h}j ${m}m`;
    return `${m}m`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function setSegmentedActive(containerId, value) {
    const box = document.getElementById(containerId);
    if (!box) return;
    box.querySelectorAll('[data-value]').forEach((btn) => {
      btn.classList.toggle('active', String(btn.dataset.value) === String(value));
    });
  }

  function bindSegmented(containerId, onSelect) {
    const box = document.getElementById(containerId);
    if (!box) return;
    box.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-value]');
      if (!btn) return;
      const val = btn.dataset.value;
      setSegmentedActive(containerId, val);
      onSelect(val);
    });
  }

  // ==================== PERSISTENCE ====================
  function persist() {
    try {
      localStorage.setItem('guru_notch_v2', JSON.stringify(state));
    } catch (_) {}
    if (api && api.saveData) {
      api.saveData(state).catch(() => {});
    }
  }

  function mergeDeep(defaultObj, loadedObj) {
    if (!loadedObj || typeof loadedObj !== 'object') return structuredClone(defaultObj);
    const result = structuredClone(defaultObj);
    if (loadedObj.settings) result.settings = { ...result.settings, ...loadedObj.settings };
    if (loadedObj.prayer) result.prayer = { ...result.prayer, ...loadedObj.prayer };
    if (loadedObj.schedules && typeof loadedObj.schedules === 'object') {
      result.schedules = { ...result.schedules, ...loadedObj.schedules };
    }
    if (Array.isArray(loadedObj.todos)) result.todos = loadedObj.todos;
    return result;
  }

  async function initData() {
    let loaded = null;
    if (api && api.loadData) {
      try { loaded = await api.loadData(); } catch (_) {}
    }
    if (!loaded) {
      try {
        const raw = localStorage.getItem('guru_notch_v2');
        if (raw) loaded = JSON.parse(raw);
      } catch (_) {}
    }
    state = mergeDeep(DEFAULT_STATE, loaded);

    if (api && api.getWindowMode) {
      try {
        const actualMode = await api.getWindowMode();
        if (actualMode === 'solid' || actualMode === 'transparent') {
          state.settings.windowMode = actualMode;
        }
      } catch (_) {}
    }

    applySettingsToUI();
    renderAllLists();
    tick();

    // Sinkron otomatis diam-diam saat bulan berganti atau belum ada cache
    const now = new Date();
    const curMonthKey = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
    if (state.prayer.monthKey !== curMonthKey) {
      syncPrayerTimes(true);
    }

    if (api && api.getAutoStart) {
      try {
        const autoStart = await api.getAutoStart();
        document.getElementById('set-autostart').checked = !!autoStart;
      } catch (_) {}
    }
  }

  // ==================== SMART CLICK-THROUGH & EXPAND ====================
  function setExpandState(expand) {
    isExpanded = !!expand;
    if (isExpanded) {
      detailPanel.classList.remove('hidden');
      renderAllLists();
      lastIgnoreMouse = false;
    } else {
      detailPanel.classList.add('hidden');
      lastIgnoreMouse = state.settings.windowMode === 'transparent';
    }
    if (api && api.setExpanded) {
      api.setExpanded(isExpanded);
    }
  }

  // ==================== DRAG & PINDAH POSISI ====================
  let isPointerDown = false;
  let hasDragged = false;
  let activeDragEl = null;
  let activePointerId = null;
  let dragStartClientX = 0;
  let dragStartClientY = 0;
  let suppressNextClickUntil = 0;
  const DRAG_THRESHOLD_PX = 5;

  function finishDrag(sendEnd = true) {
    if (!isPointerDown && !hasDragged) return;
    const wasDragging = hasDragged;
    const el = activeDragEl;
    const pid = activePointerId;
    isPointerDown = false;
    hasDragged = false;
    activeDragEl = null;
    activePointerId = null;

    if (el) {
      el.classList.remove('dragging');
      if (pid !== null) {
        try { el.releasePointerCapture(pid); } catch (_) {}
      }
    }
    if (wasDragging) {
      suppressNextClickUntil = Date.now() + 300;
      if (!isExpanded && state.settings.windowMode === 'transparent') {
        lastIgnoreMouse = true;
      }
      if (sendEnd && api && api.endDrag) api.endDrag();
    }
  }

  function handleDragMove(e) {
    if (!isPointerDown || !activeDragEl) return;
    if ((e.buttons & 1) === 0) {
      finishDrag(true);
      return;
    }
    if (!hasDragged) {
      const dist = Math.hypot(e.clientX - dragStartClientX, e.clientY - dragStartClientY);
      if (dist >= DRAG_THRESHOLD_PX) {
        hasDragged = true;
        activeDragEl.classList.add('dragging');
        if (api && api.startDrag) api.startDrag();
        if (activePointerId !== null) {
          try { activeDragEl.setPointerCapture(activePointerId); } catch (_) {}
        }
      }
    } else if (api && api.updateDrag) {
      api.updateDrag();
    }
  }

  function attachDragHandle(el, ignoreSelector = '') {
    if (!el) return;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (state.settings.lockPosition) return;
      if (ignoreSelector && e.target.closest(ignoreSelector)) return;

      isPointerDown = true;
      hasDragged = false;
      activeDragEl = el;
      activePointerId = e.pointerId;
      dragStartClientX = e.clientX;
      dragStartClientY = e.clientY;
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
    });
  }

  attachDragHandle(notchWrapper);
  attachDragHandle(panelHeader, 'button, input, a');
  window.addEventListener('pointermove', handleDragMove);
  window.addEventListener('pointerup', () => finishDrag(true));
  window.addEventListener('mouseup', () => finishDrag(true));
  window.addEventListener('pointercancel', () => finishDrag(true));

  window.addEventListener('mousemove', (e) => {
    if (!api || !api.setIgnoreMouse) return;
    if (isExpanded || isPointerDown || hasDragged || state.settings.windowMode === 'solid') {
      if (lastIgnoreMouse) {
        lastIgnoreMouse = false;
        api.setIgnoreMouse(false);
      }
      return;
    }
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const overInteractive = !!(el && el.closest('.interactive-zone'));
    const shouldIgnore = !overInteractive;
    if (shouldIgnore !== lastIgnoreMouse) {
      lastIgnoreMouse = shouldIgnore;
      api.setIgnoreMouse(shouldIgnore);
    }
  });

  document.documentElement.addEventListener('mouseleave', () => {
    if (!api || !api.setIgnoreMouse) return;
    if (!isExpanded && !isPointerDown && !hasDragged && state.settings.windowMode === 'transparent' && !lastIgnoreMouse) {
      lastIgnoreMouse = true;
      api.setIgnoreMouse(true);
    }
  });

  notchWrapper.addEventListener('click', (e) => {
    e.stopPropagation();
    if (Date.now() < suppressNextClickUntil) return;
    getAudioCtx();
    setExpandState(!isExpanded);
  });

  btnCollapse.addEventListener('click', () => setExpandState(false));

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (isPointerDown || hasDragged) finishDrag(true);
      else if (isExpanded) setExpandState(false);
    }
  });

  if (api) {
    api.onToggleExpand(() => setExpandState(!isExpanded));
    api.onForceCollapse(() => {
      isExpanded = false;
      detailPanel.classList.add('hidden');
      lastIgnoreMouse = state.settings.windowMode === 'transparent';
    });
    api.onTopmostChanged((val) => {
      state.settings.aggressiveTopmost = !!val;
      document.getElementById('set-topmost').checked = !!val;
      updateTopmostBadge();
      persist();
    });
    api.onAutoStartChanged((val) => {
      document.getElementById('set-autostart').checked = !!val;
    });
    api.onWindowModeChanged((mode) => {
      state.settings.windowMode = mode;
      document.body.classList.toggle('window-solid', mode === 'solid');
      setSegmentedActive('seg-window-mode', mode);
    });
    api.onPositionChanged((pos) => {
      state.settings.customPos = pos;
      try { localStorage.setItem('guru_notch_v2', JSON.stringify(state)); } catch (_) {}
    });
    api.onLockPositionChanged((val) => {
      state.settings.lockPosition = !!val;
      document.getElementById('set-lock-pos').checked = !!val;
      document.body.classList.toggle('pos-locked', !!val);
      try { localStorage.setItem('guru_notch_v2', JSON.stringify(state)); } catch (_) {}
    });
    api.onDragCancelled(() => {
      finishDrag(false);
    });
    api.onPingVisible(() => {
      testBlinkUntil = Date.now() + 3500;
      tick();
      showToast('Guru Notch sudah aktif!');
    });
  }

  // ==================== PRAYER TIMES LOGIC (OFFLINE CACHE) ====================
  function getTodayPrayerTimes() {
    const todayKey = getDateKey();
    const days = state.prayer.days || {};
    let base = days[todayKey];
    let sourceMode = 'cached';

    if (!base) {
      const keys = Object.keys(days).sort();
      if (keys.length > 0) {
        base = days[keys[keys.length - 1]];
        sourceMode = 'stale-cache';
      } else {
        base = DEFAULT_PRAYER_FALLBACK;
        sourceMode = 'default';
      }
    }

    const offset = Number(state.settings.prayerOffsetMin || 0);
    const applyOffset = (hm) => minutesToHM(parseHMToMinutes(hm) + offset);

    return {
      sourceMode,
      hijri: base.hijri || '',
      times: {
        Subuh: applyOffset(base.Subuh),
        Dzuhur: applyOffset(base.Dzuhur),
        Ashar: applyOffset(base.Ashar),
        Maghrib: applyOffset(base.Maghrib),
        Isya: applyOffset(base.Isya)
      }
    };
  }

  function getNextPrayerInfo(now) {
    const data = getTodayPrayerTimes();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const order = ['Subuh', 'Dzuhur', 'Ashar', 'Maghrib', 'Isya'];

    for (const name of order) {
      const pMin = parseHMToMinutes(data.times[name]);
      if (pMin >= nowMin) {
        return {
          name,
          time: data.times[name],
          diffMin: pMin - nowMin,
          allTimes: data.times,
          hijri: data.hijri,
          sourceMode: data.sourceMode
        };
      }
    }

    const subuhMin = parseHMToMinutes(data.times.Subuh);
    return {
      name: 'Subuh',
      time: data.times.Subuh,
      diffMin: (1440 - nowMin) + subuhMin,
      allTimes: data.times,
      hijri: data.hijri,
      sourceMode: data.sourceMode
    };
  }

  async function syncPrayerTimes(silent = false) {
    const cityInput = document.getElementById('prayer-city');
    const syncBtn = document.getElementById('prayer-sync-btn');
    const city = (cityInput.value || state.prayer.city || 'Tangerang Selatan').trim();

    if (!api || !api.fetchPrayerMonth) return;

    syncBtn.disabled = true;
    syncBtn.textContent = '⏳ Mengambil...';

    const now = new Date();
    const res = await api.fetchPrayerMonth(city, now.getFullYear(), now.getMonth() + 1);

    syncBtn.disabled = false;
    syncBtn.textContent = '🔄 Ambil 1 Bulan';

    if (res && res.ok) {
      state.prayer = {
        city: res.city,
        monthKey: res.monthKey,
        fetchedAt: res.fetchedAt,
        days: res.days
      };
      persist();
      renderPrayerTab();
      tick();
      if (!silent) showToast(`Jadwal sholat ${res.city} tersimpan offline!`);
    } else if (!silent) {
      showToast(res && res.error ? res.error : 'Gagal ambil jadwal (mode offline)');
    }
  }

  // ==================== SCHEDULE LOGIC ====================
  function getTodayClassStatus(now) {
    const dow = now.getDay();
    const list = (state.schedules[dow] || [])
      .slice()
      .sort((a, b) => parseHMToMinutes(a.start) - parseHMToMinutes(b.start));
    if (list.length === 0) return null;

    const nowMin = now.getHours() * 60 + now.getMinutes();

    for (const item of list) {
      const s = parseHMToMinutes(item.start);
      const e = parseHMToMinutes(item.end);
      if (nowMin >= s && nowMin < e) {
        return { status: 'ongoing', item, remainMin: e - nowMin };
      }
    }

    for (const item of list) {
      const s = parseHMToMinutes(item.start);
      if (s > nowMin) {
        return { status: 'upcoming', item, diffMin: s - nowMin };
      }
    }

    return { status: 'done', total: list.length };
  }

  // ==================== MAIN CLOCK & ALERT TICK ====================
  function triggerAlertOnce(key, audioType) {
    if (Date.now() < snoozeUntil) return;
    if (firedAlerts.has(key)) return;
    firedAlerts.add(key);
    playChime(audioType);
  }

  function tick() {
    const now = new Date();
    const hh = pad2(now.getHours());
    const mm = pad2(now.getMinutes());
    const ss = pad2(now.getSeconds());
    const todayKey = getDateKey(now);
    const nowHM = `${hh}:${mm}`;

    if (lastAlertDayKey && lastAlertDayKey !== todayKey) {
      firedAlerts.clear();
      const curMonthKey = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
      if (state.prayer.monthKey !== curMonthKey) syncPrayerTimes(true);
    }
    lastAlertDayKey = todayKey;

    pillTime.textContent = state.settings.showSeconds ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`;
    heroTime.textContent = `${hh}:${mm}:${ss}`;
    heroDate.textContent = `${DAY_NAMES[now.getDay()]}, ${now.getDate()} ${MONTH_NAMES[now.getMonth()]} ${now.getFullYear()}`;

    const isSnoozed = Date.now() < snoozeUntil;
    if (isSnoozed) {
      const rem = Math.ceil((snoozeUntil - Date.now()) / 60000);
      btnSnooze.textContent = `🔕 Tunda (${rem}m)`;
      btnSnooze.classList.add('snooze-active');
    } else {
      btnSnooze.textContent = '🔕 Tunda 15m';
      btnSnooze.classList.remove('snooze-active');
    }

    const lead = Number(state.settings.leadMinutes || 10);
    let shouldBlinkRainbow = Date.now() < testBlinkUntil;

    // 1. Waktu Sholat
    const prayerInfo = getNextPrayerInfo(now);
    heroHijri.textContent = prayerInfo.hijri
      ? `🌙 ${prayerInfo.hijri} · ${state.prayer.city}`
      : `📍 ${state.prayer.city}`;
    pillPrayerText.textContent = `${prayerInfo.name} ${formatCountdown(prayerInfo.diffMin)}`;
    summaryPrayerName.textContent = `${prayerInfo.name} · ${prayerInfo.time}`;
    summaryPrayerSub.textContent = prayerInfo.diffMin === 0
      ? 'Telah masuk waktu sholat'
      : `${formatCountdown(prayerInfo.diffMin)} lagi`;

    if (prayerInfo.diffMin <= lead) {
      pillPrayer.classList.add('urgent');
      if (!isSnoozed) shouldBlinkRainbow = true;
      if (prayerInfo.diffMin > 0 && prayerInfo.diffMin <= lead) {
        triggerAlertOnce(`prayer-pre-${todayKey}-${prayerInfo.name}`, 'prayer');
      }
      if (prayerInfo.diffMin === 0) {
        triggerAlertOnce(`prayer-now-${todayKey}-${prayerInfo.name}`, 'prayer');
      }
    } else {
      pillPrayer.classList.remove('urgent');
    }

    // 2. Jadwal Mengajar
    const classStatus = getTodayClassStatus(now);
    pillClass.classList.remove('urgent', 'ongoing');

    if (!classStatus) {
      pillClass.classList.add('hidden');
      summaryClassName.textContent = 'Tidak ada jadwal';
      summaryClassSub.textContent = 'Isi di tab Jadwal';
    } else if (classStatus.status === 'ongoing') {
      pillClass.classList.remove('hidden');
      pillClass.classList.add('ongoing');
      pillClassIcon.textContent = '🟢';
      pillClassText.textContent = `${classStatus.item.cls} · ${classStatus.remainMin}m`;
      summaryClassName.textContent = `Mengajar ${classStatus.item.cls}`;
      summaryClassSub.textContent = `${classStatus.item.subject || 'Kelas'} · Sisa ${classStatus.remainMin}m (${classStatus.item.end})`;
      if (classStatus.remainMin > 0 && classStatus.remainMin <= 5) {
        triggerAlertOnce(`class-end-${todayKey}-${classStatus.item.id}`, 'todo');
      }
    } else if (classStatus.status === 'upcoming') {
      pillClass.classList.remove('hidden');
      pillClassIcon.textContent = '📘';
      pillClassText.textContent = `${classStatus.item.cls} · ${formatCountdown(classStatus.diffMin)}`;
      summaryClassName.textContent = `Berikutnya: ${classStatus.item.cls}`;
      summaryClassSub.textContent = `${classStatus.item.start}–${classStatus.item.end} (${formatCountdown(classStatus.diffMin)} lagi)`;

      if (classStatus.diffMin <= lead) {
        pillClass.classList.add('urgent');
        if (!isSnoozed) shouldBlinkRainbow = true;
        triggerAlertOnce(`class-pre-${todayKey}-${classStatus.item.id}`, 'class');
      }
    } else {
      pillClass.classList.add('hidden');
      summaryClassName.textContent = 'Selesai Hari Ini ✓';
      summaryClassSub.textContent = `${classStatus.total} sesi selesai`;
    }

    // 3. To-Do List Reminder
    const activeTodos = state.todos.filter((t) => !t.done);
    const blinkingTodos = activeTodos.filter((t) => t.blink);

    for (const t of activeTodos) {
      if (t.time && t.time === nowHM) {
        triggerAlertOnce(`todo-time-${todayKey}-${t.id}-${t.time}`, 'todo');
      }
    }

    const todoIntervalMin = Number(state.settings.todoAudioInterval || 0);
    if (todoIntervalMin > 0 && blinkingTodos.length > 0 && !isSnoozed) {
      if (Date.now() - lastPeriodicTodoSound >= todoIntervalMin * 60 * 1000) {
        lastPeriodicTodoSound = Date.now();
        playChime('todo');
      }
    }

    if (activeTodos.length > 0) {
      const pool = blinkingTodos.length > 0 ? blinkingTodos : activeTodos;
      const currentTodo = pool[todoRotateIndex % pool.length];
      pillTodo.classList.remove('hidden', 'color-rose', 'color-violet', 'color-cyan', 'blinking');
      if (currentTodo.color && currentTodo.color !== 'amber') {
        pillTodo.classList.add(`color-${currentTodo.color}`);
      }
      pillTodoText.textContent = currentTodo.title;

      if (currentTodo.blink && !isSnoozed) {
        pillTodo.classList.add('blinking');
        shouldBlinkRainbow = true;
      }
    } else {
      pillTodo.classList.add('hidden');
    }

    // 4. Efek Kedip Warna-Warni Border Kapsul
    notchWrapper.classList.remove('alert-blink', 'alert-bright', 'alert-off');
    if (state.settings.blinkStyle === 'bright') notchWrapper.classList.add('alert-bright');
    if (state.settings.blinkStyle === 'off') notchWrapper.classList.add('alert-off');
    if (shouldBlinkRainbow && state.settings.blinkStyle !== 'off') {
      notchWrapper.classList.add('alert-blink');
    }
  }

  setInterval(() => { todoRotateIndex++; tick(); }, 6000);
  setInterval(tick, 1000);

  // ==================== RENDERING TABS & LISTS ====================
  function updateTopmostBadge() {
    if (state.settings.aggressiveTopmost) {
      summaryTopmostBadge.textContent = '🟢 On-Top Game';
      summaryTopmostBadge.classList.remove('warn');
    } else {
      summaryTopmostBadge.textContent = '🟡 On-Top Standar';
      summaryTopmostBadge.classList.add('warn');
    }
  }

  function applySettingsToUI() {
    document.body.classList.remove('size-mini', 'size-normal', 'size-comfy');
    document.body.classList.add(`size-${state.settings.size || 'normal'}`);
    document.body.classList.toggle('window-solid', state.settings.windowMode === 'solid');

    setSegmentedActive('seg-size', state.settings.size || 'normal');
    setSegmentedActive('seg-window-mode', state.settings.windowMode || 'transparent');
    setSegmentedActive('seg-blink-style', state.settings.blinkStyle || 'elegant');
    setSegmentedActive('seg-lead-min', String(state.settings.leadMinutes || 10));
    setSegmentedActive('seg-todo-audio', String(state.settings.todoAudioInterval ?? 30));

    document.getElementById('set-topmost').checked = !!state.settings.aggressiveTopmost;
    document.getElementById('set-lock-pos').checked = !!state.settings.lockPosition;
    document.body.classList.toggle('pos-locked', !!state.settings.lockPosition);
    document.getElementById('set-seconds').checked = !!state.settings.showSeconds;
    document.getElementById('set-volume').value = String(state.settings.volume ?? 65);
    document.getElementById('prayer-city').value = state.prayer.city || 'Tangerang Selatan';
    document.getElementById('offset-val').textContent =
      `${state.settings.prayerOffsetMin >= 0 ? '+' : ''}${state.settings.prayerOffsetMin || 0}m`;

    updateTopmostBadge();
  }

  function renderTodoLists() {
    const activeCount = state.todos.filter((t) => !t.done).length;
    summaryTodoCount.textContent = `${activeCount} aktif`;

    const activeItems = state.todos.filter((t) => !t.done).slice(0, 4);
    if (activeItems.length === 0) {
      summaryTodoList.innerHTML = '<div class="empty-state">Semua tugas selesai! Santai sejenak 🎉</div>';
    } else {
      summaryTodoList.innerHTML = activeItems.map((t) => `
        <div class="list-item">
          <div class="item-left">
            <input type="checkbox" class="checkbox" data-action="toggle-todo" data-id="${escapeHtml(t.id)}" />
            <span class="color-bar bar-${escapeHtml(t.color || 'amber')}"></span>
            <div style="min-width:0">
              <div class="item-title">${escapeHtml(t.title)}</div>
              <div class="item-meta">${t.blink ? '✨ Berkedip di Notch' : 'Tampil normal'}${t.time ? ` · ⏰ ${escapeHtml(t.time)}` : ''}</div>
            </div>
          </div>
        </div>
      `).join('');
    }

    const todoListEl = document.getElementById('todo-list');
    if (state.todos.length === 0) {
      todoListEl.innerHTML = '<div class="empty-state">Belum ada To-Do List. Tambahkan di atas!</div>';
    } else {
      todoListEl.innerHTML = state.todos.map((t) => `
        <div class="list-item ${t.done ? 'done' : ''}">
          <div class="item-left">
            <input type="checkbox" class="checkbox" ${t.done ? 'checked' : ''} data-action="toggle-todo" data-id="${escapeHtml(t.id)}" />
            <span class="color-bar bar-${escapeHtml(t.color || 'amber')}"></span>
            <div style="min-width:0">
              <div class="item-title">${escapeHtml(t.title)}</div>
              <div class="item-meta">${t.blink ? '✨ Berkedip' : 'Tenang'}${t.time ? ` · ⏰ ${escapeHtml(t.time)}` : ''}</div>
            </div>
          </div>
          <div class="form-row">
            <button class="btn btn-ghost btn-sm" data-action="blink-todo" data-id="${escapeHtml(t.id)}" title="Aktifkan/Matikan kedip">${t.blink ? '✨' : '💤'}</button>
            <button class="btn btn-danger btn-sm" data-action="del-todo" data-id="${escapeHtml(t.id)}">✕</button>
          </div>
        </div>
      `).join('');
    }
  }

  function renderScheduleList() {
    document.querySelectorAll('.day-pill').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.day) === selectedDay);
    });

    const listEl = document.getElementById('schedule-list');
    const list = (state.schedules[selectedDay] || [])
      .slice()
      .sort((a, b) => parseHMToMinutes(a.start) - parseHMToMinutes(b.start));

    if (list.length === 0) {
      listEl.innerHTML = `<div class="empty-state">Belum ada jadwal mengajar di hari <b>${DAY_NAMES[selectedDay]}</b>.<br/>Masukkan jam & kelas di form atas.</div>`;
      return;
    }

    listEl.innerHTML = list.map((item) => `
      <div class="list-item">
        <div class="item-left">
          <span class="color-bar bar-${escapeHtml(item.color || 'sky')}"></span>
          <div style="min-width:0">
            <div class="item-title">${escapeHtml(item.cls)} ${item.subject ? '· ' + escapeHtml(item.subject) : ''}</div>
            <div class="item-meta">🕒 ${escapeHtml(item.start)} – ${escapeHtml(item.end)}</div>
          </div>
        </div>
        <button class="btn btn-danger btn-sm" data-action="del-sched" data-id="${escapeHtml(item.id)}">Hapus</button>
      </div>
    `).join('');
  }

  function renderPrayerTab() {
    const info = getNextPrayerInfo(new Date());
    const grid = document.getElementById('prayer-grid');
    const order = ['Subuh', 'Dzuhur', 'Ashar', 'Maghrib', 'Isya'];

    grid.innerHTML = order.map((name) => `
      <div class="prayer-box ${info.name === name ? 'next' : ''}">
        <div class="prayer-name">${name}</div>
        <div class="prayer-time">${escapeHtml(info.allTimes[name])}</div>
      </div>
    `).join('');

    const statusEl = document.getElementById('prayer-cache-status');
    const daysCount = Object.keys(state.prayer.days || {}).length;
    if (daysCount > 0 && info.sourceMode === 'cached') {
      statusEl.textContent = `✅ Offline (${daysCount} hari · ${state.prayer.monthKey})`;
      statusEl.classList.remove('warn');
    } else if (daysCount > 0) {
      statusEl.textContent = `📦 Cache lama (${state.prayer.monthKey})`;
      statusEl.classList.add('warn');
    } else {
      statusEl.textContent = '⚠️ Default (klik Ambil 1 Bulan)';
      statusEl.classList.add('warn');
    }
  }

  function renderAllLists() {
    renderTodoLists();
    renderScheduleList();
    renderPrayerTab();
  }

  // ==================== EVENT LISTENERS ====================
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.id === `tab-${target}`));
      renderAllLists();
    });
  });

  btnSnooze.addEventListener('click', () => {
    if (Date.now() < snoozeUntil) {
      snoozeUntil = 0;
      showToast('Pengingat diaktifkan kembali');
    } else {
      snoozeUntil = Date.now() + 15 * 60 * 1000;
      showToast('Kedip & bunyi ditunda 15 menit');
    }
    tick();
  });

  function addTodo(title, color = 'amber', time = '', blink = true) {
    const clean = (title || '').trim();
    if (!clean) return;
    state.todos.unshift({
      id: 'td-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      title: clean,
      color,
      time,
      blink,
      done: false
    });
    persist();
    renderTodoLists();
    tick();
    showToast('To-Do ditambahkan');
  }

  const quickTodoInput = document.getElementById('quick-todo-input');
  document.getElementById('quick-todo-add').addEventListener('click', () => {
    addTodo(quickTodoInput.value, 'amber', '', true);
    quickTodoInput.value = '';
  });
  quickTodoInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      addTodo(quickTodoInput.value, 'amber', '', true);
      quickTodoInput.value = '';
    }
  });

  bindSegmented('sched-color-dots', (val) => { selectedSchedColor = val; });
  bindSegmented('todo-color-dots', (val) => { selectedTodoColor = val; });

  document.getElementById('todo-add-btn').addEventListener('click', () => {
    const titleEl = document.getElementById('todo-title');
    const timeEl = document.getElementById('todo-time');
    const blinkEl = document.getElementById('todo-blink');
    addTodo(titleEl.value, selectedTodoColor, timeEl.value, blinkEl.checked);
    titleEl.value = '';
    timeEl.value = '';
  });

  document.getElementById('todo-title').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') document.getElementById('todo-add-btn').click();
  });

  document.getElementById('todo-clear-done').addEventListener('click', () => {
    state.todos = state.todos.filter((t) => !t.done);
    persist();
    renderTodoLists();
    tick();
    showToast('Tugas selesai dibersihkan');
  });

  document.getElementById('day-pills').addEventListener('click', (e) => {
    const btn = e.target.closest('.day-pill');
    if (!btn) return;
    selectedDay = Number(btn.dataset.day);
    renderScheduleList();
  });

  document.getElementById('sched-add-btn').addEventListener('click', () => {
    const start = document.getElementById('sched-start').value;
    const end = document.getElementById('sched-end').value;
    const cls = document.getElementById('sched-class').value.trim();
    const subject = document.getElementById('sched-subject').value.trim();

    if (!start || !end || !cls) {
      showToast('Isi jam mulai, selesai, dan nama kelas');
      return;
    }
    if (parseHMToMinutes(end) <= parseHMToMinutes(start)) {
      showToast('Jam selesai harus lebih besar dari jam mulai');
      return;
    }

    if (!Array.isArray(state.schedules[selectedDay])) state.schedules[selectedDay] = [];
    state.schedules[selectedDay].push({
      id: 'sc-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
      start,
      end,
      cls,
      subject,
      color: selectedSchedColor
    });

    document.getElementById('sched-class').value = '';
    document.getElementById('sched-subject').value = '';
    persist();
    renderScheduleList();
    tick();
    showToast(`Jadwal ${cls} (${DAY_NAMES[selectedDay]}) tersimpan`);
  });

  document.querySelector('.panel-body').addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    const id = target.dataset.id;

    if (action === 'toggle-todo') {
      const item = state.todos.find((t) => t.id === id);
      if (item) {
        item.done = !item.done;
        persist();
        renderTodoLists();
        tick();
      }
    } else if (action === 'blink-todo') {
      const item = state.todos.find((t) => t.id === id);
      if (item) {
        item.blink = !item.blink;
        persist();
        renderTodoLists();
        tick();
      }
    } else if (action === 'del-todo') {
      state.todos = state.todos.filter((t) => t.id !== id);
      persist();
      renderTodoLists();
      tick();
    } else if (action === 'del-sched') {
      state.schedules[selectedDay] = (state.schedules[selectedDay] || []).filter((s) => s.id !== id);
      persist();
      renderScheduleList();
      tick();
      showToast('Jadwal dihapus');
    }
  });

  document.getElementById('prayer-sync-btn').addEventListener('click', () => syncPrayerTimes(false));

  document.getElementById('offset-minus').addEventListener('click', () => {
    state.settings.prayerOffsetMin = (state.settings.prayerOffsetMin || 0) - 1;
    applySettingsToUI();
    persist();
    renderPrayerTab();
    tick();
  });

  document.getElementById('offset-plus').addEventListener('click', () => {
    state.settings.prayerOffsetMin = (state.settings.prayerOffsetMin || 0) + 1;
    applySettingsToUI();
    persist();
    renderPrayerTab();
    tick();
  });

  // Segmented Settings
  bindSegmented('seg-size', (val) => {
    state.settings.size = val;
    applySettingsToUI();
    persist();
  });

  bindSegmented('seg-window-mode', async (val) => {
    if (state.settings.windowMode === val) return;
    state.settings.windowMode = val;
    try { localStorage.setItem('guru_notch_v2', JSON.stringify(state)); } catch (_) {}
    if (api && api.saveData) {
      try { await api.saveData(state); } catch (_) {}
    }
    if (api && api.setWindowMode) api.setWindowMode(val);
  });

  bindSegmented('seg-blink-style', (val) => {
    state.settings.blinkStyle = val;
    persist();
    tick();
  });

  bindSegmented('seg-lead-min', (val) => {
    state.settings.leadMinutes = Number(val);
    persist();
    tick();
  });

  bindSegmented('seg-todo-audio', (val) => {
    state.settings.todoAudioInterval = Number(val);
    persist();
  });

  document.getElementById('set-topmost').addEventListener('change', (e) => {
    state.settings.aggressiveTopmost = e.target.checked;
    updateTopmostBadge();
    if (api && api.setTopmostAggressive) api.setTopmostAggressive(e.target.checked);
    persist();
  });

  document.getElementById('set-lock-pos').addEventListener('change', (e) => {
    state.settings.lockPosition = e.target.checked;
    document.body.classList.toggle('pos-locked', e.target.checked);
    try { localStorage.setItem('guru_notch_v2', JSON.stringify(state)); } catch (_) {}
    if (api && api.setLockPosition) api.setLockPosition(e.target.checked);
    showToast(e.target.checked ? 'Posisi Notch dikunci' : 'Notch bisa digeser bebas');
  });

  document.getElementById('set-seconds').addEventListener('change', (e) => {
    state.settings.showSeconds = e.target.checked;
    persist();
    tick();
  });

  document.getElementById('set-volume').addEventListener('input', (e) => {
    state.settings.volume = Number(e.target.value);
    persist();
  });

  document.getElementById('btn-test-alert').addEventListener('click', () => {
    testBlinkUntil = Date.now() + 6000;
    playChime('class');
    tick();
    showToast('Tes kedip warna-warni & bunyi!');
  });

  document.getElementById('set-autostart').addEventListener('change', async (e) => {
    if (api && api.setAutoStart) {
      const ok = await api.setAutoStart(e.target.checked);
      e.target.checked = !!ok;
      showToast(ok ? 'Auto-start Windows aktif' : 'Auto-start Windows nonaktif');
    }
  });

  document.getElementById('btn-open-log').addEventListener('click', () => {
    if (api && api.openLog) api.openLog();
  });

  document.getElementById('btn-reset-pos').addEventListener('click', () => {
    if (api && api.resetPosition) api.resetPosition();
    showToast('Posisi di-reset ke tengah atas');
  });

  document.getElementById('btn-hide-tray').addEventListener('click', () => {
    if (api && api.hideApp) api.hideApp();
  });

  document.getElementById('btn-quit').addEventListener('click', () => {
    if (api && api.quitApp) api.quitApp();
  });

  initData();
})();
