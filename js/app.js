/* =========================================================
 * SmartCut AI — المنطق الرئيسي للواجهة
 * ========================================================= */
(() => {
  'use strict';

  /* ---------- عناصر DOM ---------- */
  const $ = (sel) => document.querySelector(sel);
  const els = {
    themeToggle: $('#theme-toggle'),
    openSettings: $('#open-settings'), closeSettings: $('#close-settings'),
    settingsModal: $('#settings-modal'),
    videoUrl: $('#video-url'), loadUrlBtn: $('#load-url-btn'),
    dropZone: $('#drop-zone'), videoFile: $('#video-file'),
    previewWrap: $('#video-preview-wrap'), preview: $('#video-preview'), videoMeta: $('#video-meta'),
    sceneDesc: $('#scene-desc'),
    processBtn: $('#process-btn'),
    steps: [...document.querySelectorAll('.step')],
    progressFill: $('#progress-fill'), progressLabel: $('#progress-label'),
    errorBox: $('#error-box'), resultBox: $('#result-box'),
    aiSummary: $('#ai-summary'), resultVideo: $('#result-video'),
    downloadBtn: $('#download-btn'), restartBtn: $('#restart-btn'),
    apiKeyInput: $('#api-key-input'), toggleKeyVis: $('#toggle-key-visibility'),
    saveKeyBtn: $('#save-key-btn'), editKeyBtn: $('#edit-key-btn'), deleteKeyBtn: $('#delete-key-btn'),
    keyStatus: $('#key-status'),
    modelSelect: $('#model-select'), customModelInput: $('#custom-model-input'), addModelBtn: $('#add-model-btn'),
    includeAudio: $('#include-audio'),
    toast: $('#toast'),
  };

  /* ---------- الحالة ---------- */
  const state = {
    videoBlob: null,     // Blob/الملف الأصلي (مطلوب للقصّ)
    videoReady: false,   // عرض معاينة ناجح
    aspect: '16:9',
    processing: false,
    resultUrl: null,
  };

  /* =====================================================
   * الوضع الليلي
   * ===================================================== */
  const applyTheme = (t) => {
    document.documentElement.dataset.theme = t;
    els.themeToggle.innerHTML = t === 'dark'
      ? '<i class="fa-solid fa-sun"></i>' : '<i class="fa-solid fa-moon"></i>';
    localStorage.setItem('smartcut_theme', t);
  };
  applyTheme(localStorage.getItem('smartcut_theme')
    || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  els.themeToggle.addEventListener('click', () =>
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));

  /* =====================================================
   * تبويبات مصدر الفيديو
   * ===================================================== */
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      $(`#tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  /* =====================================================
   * اختيار نسبة العرض
   * ===================================================== */
  document.querySelectorAll('.aspect-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.aspect-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.aspect = btn.dataset.aspect;
    });
  });

  /* =====================================================
   * تحميل فيديو من رابط
   * ===================================================== */
  const PLATFORM_HINT = /(youtube\.com|youtu\.be|tiktok\.com|facebook\.com|fb\.watch|instagram\.com|twitter\.com|x\.com)/i;

  els.loadUrlBtn.addEventListener('click', () => loadFromUrl());
  els.videoUrl.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadFromUrl(); });

  async function loadFromUrl() {
    const url = els.videoUrl.value.trim();
    if (!url) return showError('أدخل رابط الفيديو أولًا.');
    hideError();

    if (PLATFORM_HINT.test(url) && !/\.(mp4|webm|mov|m3u8)(\?|$)/i.test(url)) {
      showError(
        'هذا الرابط من منصة (YouTube / TikTok / Facebook …) تمنع الوصول المباشر لملف الفيديو من المتصفح.\n\n' +
        'الحلول المتاحة:\n' +
        '① حمّل الفيديو من المنصة بأي أداة تنزيل ثم ارفعه هنا من تبويب «رفع ملف» — المعالجة تتم محليًا 100%.\n' +
        '② أو الصق رابط ملف مباشر ينتهي بـ .mp4 / .webm من أي استضافة تسمح بالوصول (CORS).'
      );
      return;
    }

    setStep('fetch', 'active');
    els.loadUrlBtn.disabled = true;
    try {
      // محاولة جلب الملف كاملاً (مطلوب لعملية القصّ لاحقًا)
      const resp = await fetch(url, { mode: 'cors' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      if (!blob.type.startsWith('video') && !/\.(mp4|webm|mov|mkv)(\?|$)/i.test(url)) {
        throw new Error('الرابط لا يشير إلى ملف فيديو.');
      }
      await attachVideo(blob, url.split('/').pop() || 'video.mp4');
      setStep('fetch', 'done');
      toast('تم تحميل الفيديو بنجاح ✓');
    } catch (e) {
      setStep('fetch', 'failed');
      showError(
        'تعذّر جلب الفيديو من هذا الرابط — غالبًا بسبب حماية المصدر (CORS) أو أن الرابط ليس ملفًا مباشرًا.\n\n' +
        'جرّب: رفع الملف مباشرة من جهازك (تبويب «رفع ملف») — يعمل مع أي فيديو بلا قيود.'
      );
    } finally {
      els.loadUrlBtn.disabled = false;
    }
  }

  /* =====================================================
   * رفع ملف (زر + سحب وإفلات)
   * ===================================================== */
  els.videoFile.addEventListener('change', () => {
    if (els.videoFile.files[0]) attachVideo(els.videoFile.files[0], els.videoFile.files[0].name);
  });
  ['dragover', 'dragenter'].forEach(ev => els.dropZone.addEventListener(ev, (e) => {
    e.preventDefault(); els.dropZone.classList.add('drag');
  }));
  ['dragleave', 'drop'].forEach(ev => els.dropZone.addEventListener(ev, (e) => {
    e.preventDefault(); els.dropZone.classList.remove('drag');
  }));
  els.dropZone.addEventListener('drop', (e) => {
    const f = e.dataTransfer.files[0];
    if (f && (f.type.startsWith('video') || /\.(mp4|webm|mov|mkv)$/i.test(f.name))) {
      attachVideo(f, f.name);
    } else {
      showError('الملف المُسقط ليس فيديو مدعومًا.');
    }
  });

  /* ---------- ربط الفيديو بالمعاينة ---------- */
  function attachVideo(blob, name) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      els.preview.src = url;
      els.preview.onloadedmetadata = () => {
        state.videoBlob = blob;
        state.videoReady = true;
        els.previewWrap.classList.remove('hidden');
        els.videoMeta.innerHTML =
          `<span><i class="fa-solid fa-file"></i> ${name}</span>` +
          `<span><i class="fa-solid fa-clock"></i> ${formatTime(els.preview.duration)}</span>` +
          `<span><i class="fa-solid fa-expand"></i> ${els.preview.videoWidth}×${els.preview.videoHeight}</span>` +
          `<span><i class="fa-solid fa-weight-hanging"></i> ${(blob.size / 1048576).toFixed(1)} MB</span>`;
        updateProcessBtn();
        setStep('fetch', 'done');
        hideError();
        resolve();
      };
      els.preview.onerror = () => {
        state.videoReady = false;
        reject(new Error('تعذّر تشغيل الملف — الصيغة غير مدعومة من المتصفح. جرّب MP4 أو WebM.'));
        showError('تعذّر تشغيل الملف — الصيغة غير مدعومة من المتصفح. جرّب MP4 أو WebM.');
      };
    });
  }

  els.sceneDesc.addEventListener('input', updateProcessBtn);
  function updateProcessBtn() {
    els.processBtn.disabled = !(state.videoReady && els.sceneDesc.value.trim().length >= 3) || state.processing;
  }

  /* =====================================================
   * خط أنابيب المعالجة الرئيسي
   * ===================================================== */
  els.processBtn.addEventListener('click', runPipeline);

  async function runPipeline() {
    if (state.processing) return;
    state.processing = true;
    els.processBtn.disabled = true;
    els.resultBox.classList.add('hidden');
    hideError();
    resetSteps();

    const query = els.sceneDesc.value.trim();
    const duration = els.preview.duration;

    try {
      // التحقق من المفتاح قبل البدء
      if (!GeminiModule.hasKey()) {
        setStep('ai', 'failed');
        openSettings();
        throw new Error('لم يتم ضبط Gemini API Key — أدخل المفتاح في نافذة الإعدادات ثم أعد المحاولة.');
      }

      // ① جلب الفيديو (محفوظ مسبقًا)
      setStep('fetch', 'done'); setProgress(10, 'الفيديو جاهز للمعالجة');

      // ② استخراج الإطارات (+ الصوت عند الحاجة)
      setStep('frames', 'active');
      const frames = await VideoModule.extractFrames(
        els.preview, { maxFrames: 24 },
        (p) => setProgress(10 + p * 25, `استخراج الإطارات… ${Math.round(p * 100)}%`)
      );
      let transcript = '';
      if (GeminiModule.getIncludeAudio()) {
        setProgress(38, 'تحليل الصوت…');
        transcript = await VideoModule.transcribeAudio(
          els.preview, {}, (s) => setProgress(38, s)
        );
        els.preview.muted = true; // إعادة كتم المعاينة بعد الاستماع
      }
      setStep('frames', 'done');

      // ③+④ تحليل Gemini وتحديد المقاطع
      setStep('ai', 'active'); setProgress(45, 'Gemini يحلّل محتوى الفيديو…');
      const analysis = await GeminiModule.analyze({ frames, transcript, query, duration });
      setStep('ai', 'done');
      setStep('locate', 'active'); setProgress(60, 'تحديد بداية ونهاية المشهد…');

      if (!analysis.segments.length) {
        setStep('locate', 'failed');
        throw new Error(
          `لم يعثر الذكاء الاصطناعي على مشهد يطابق وصفك.\n${analysis.notes || ''}\n` +
          'جرّب وصفًا أدق (مثال: «الهدف الثاني في المباراة» أو «لقطة الاحتفال بعد الهدف»).'
        );
      }
      await sleep(400);
      setStep('locate', 'done');

      // ⑤ القصّ والترميز H.264
      setStep('cut', 'active');
      const totalDur = analysis.segments.reduce((a, s) => a + (s.end - s.start), 0);
      const outBlob = await VideoModule.cutAndExport({
        blob: state.videoBlob,
        segments: analysis.segments,
        aspect: state.aspect,
        focusTrack: analysis.focusTrack,
      }, (p) => setProgress(65 + p * 30, `قصّ وترميز H.264… ${Math.round(p * 100)}%`));
      setStep('cut', 'done');

      // ⑥ التصدير
      setStep('done', 'active');
      if (state.resultUrl) URL.revokeObjectURL(state.resultUrl);
      state.resultUrl = URL.createObjectURL(outBlob);
      els.resultVideo.src = state.resultUrl;
      els.downloadBtn.href = state.resultUrl;
      els.downloadBtn.download = `smartcut-${state.aspect.replace(':', 'x')}-${Date.now()}.mp4`;

      els.aiSummary.textContent =
        `🤖 النموذج: ${analysis.usedModel}\n` +
        analysis.segments.map((s, i) =>
          `📌 مقطع ${i + 1}: ${formatTime(s.start)} ← ${formatTime(s.end)} (${s.title || 'بدون عنوان'})`).join('\n') +
        `\n⏱️ المدة الإجمالية: ${formatTime(totalDur)}` +
        (analysis.notes ? `\n📝 ${analysis.notes}` : '') +
        (transcript ? '' : '\n🔇 لم يُستخدم تحليل الصوت (غير مفعّل أو غير مدعوم).');
      els.resultBox.classList.remove('hidden');
      els.resultBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

      setStep('done', 'done');
      setProgress(100, 'اكتمل التنفيذ بنجاح ✓');
      toast('تم استخراج المقطع بنجاح 🎉');
    } catch (e) {
      markActiveFailed();
      showError(e.message || 'حدث خطأ غير متوقع أثناء المعالجة.');
      setProgress(0, 'توقّفت المعالجة بسبب خطأ');
    } finally {
      state.processing = false;
      updateProcessBtn();
    }
  }

  els.restartBtn.addEventListener('click', () => {
    els.resultBox.classList.add('hidden');
    resetSteps();
    setProgress(0, 'بانتظار البدء…');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  /* =====================================================
   * إدارة خطوات التقدّم
   * ===================================================== */
  function setStep(name, status) {
    const el = els.steps.find(s => s.dataset.step === name);
    if (!el) return;
    el.classList.remove('active', 'done', 'failed');
    if (status) el.classList.add(status);
  }
  function resetSteps() { els.steps.forEach(s => s.classList.remove('active', 'done', 'failed')); }
  function markActiveFailed() {
    const active = els.steps.find(s => s.classList.contains('active'));
    if (active) { active.classList.remove('active'); active.classList.add('failed'); }
  }
  function setProgress(pct, label) {
    els.progressFill.style.width = `${Math.min(100, Math.max(0, pct))}%`;
    if (label) els.progressLabel.textContent = label;
  }

  /* =====================================================
   * الإعدادات (Gemini)
   * ===================================================== */
  els.openSettings.addEventListener('click', openSettings);
  els.closeSettings.addEventListener('click', closeSettings);
  els.settingsModal.addEventListener('click', (e) => { if (e.target === els.settingsModal) closeSettings(); });

  function openSettings() {
    els.settingsModal.classList.remove('hidden');
    refreshSettingsUI();
  }
  function closeSettings() { els.settingsModal.classList.add('hidden'); }

  function refreshSettingsUI() {
    const hasKey = GeminiModule.hasKey();
    els.apiKeyInput.value = GeminiModule.getKey();
    els.apiKeyInput.disabled = hasKey;
    els.saveKeyBtn.disabled = hasKey;
    els.editKeyBtn.disabled = !hasKey;
    els.deleteKeyBtn.disabled = !hasKey;
    els.keyStatus.textContent = hasKey ? '✓ يوجد مفتاح محفوظ' : 'لم يتم حفظ أي مفتاح بعد';
    els.keyStatus.className = 'key-status ' + (hasKey ? 'ok' : '');

    // النماذج
    els.modelSelect.innerHTML = '';
    for (const m of GeminiModule.getModels()) {
      const opt = document.createElement('option');
      opt.value = m; opt.textContent = m;
      els.modelSelect.appendChild(opt);
    }
    els.modelSelect.value = GeminiModule.getModel();
    els.includeAudio.checked = GeminiModule.getIncludeAudio();
  }

  els.saveKeyBtn.addEventListener('click', async () => {
    const k = els.apiKeyInput.value.trim();
    if (!k) return setKeyStatus('أدخل المفتاح أولًا.', false);
    setKeyStatus('جارٍ التحقق من المفتاح…');
    try {
      const ok = await GeminiModule.validateKey(k);
      if (!ok) return setKeyStatus('المفتاح غير صالح أو لا يملك صلاحية Gemini API.', false);
      GeminiModule.saveKey(k);
      refreshSettingsUI();
      toast('تم حفظ المفتاح ✓');
    } catch {
      setKeyStatus('تعذّر التحقق — تحقق من اتصال الإنترنت ثم أعد المحاولة.', false);
    }
  });

  els.editKeyBtn.addEventListener('click', () => {
    els.apiKeyInput.disabled = false;
    els.saveKeyBtn.disabled = false;
    els.apiKeyInput.focus();
  });

  els.deleteKeyBtn.addEventListener('click', () => {
    GeminiModule.deleteKey();
    els.apiKeyInput.value = '';
    refreshSettingsUI();
    toast('تم حذف المفتاح');
  });

  els.toggleKeyVis.addEventListener('click', () => {
    const isPw = els.apiKeyInput.type === 'password';
    els.apiKeyInput.type = isPw ? 'text' : 'password';
    els.toggleKeyVis.innerHTML = `<i class="fa-solid fa-eye${isPw ? '-slash' : ''}"></i>`;
  });

  els.modelSelect.addEventListener('change', () => {
    GeminiModule.setModel(els.modelSelect.value);
    toast(`تم اختيار النموذج: ${els.modelSelect.value}`);
  });

  els.addModelBtn.addEventListener('click', () => {
    const m = els.customModelInput.value.trim();
    if (!m) return;
    GeminiModule.addModel(m);
    GeminiModule.setModel(m);
    els.customModelInput.value = '';
    refreshSettingsUI();
    toast(`تمت إضافة النموذج: ${m}`);
  });

  els.includeAudio.addEventListener('change', () =>
    GeminiModule.setIncludeAudio(els.includeAudio.checked));

  function setKeyStatus(msg, ok) {
    els.keyStatus.textContent = msg;
    els.keyStatus.className = 'key-status ' + (ok === undefined ? '' : ok ? 'ok' : 'err');
  }

  /* =====================================================
   * أدوات مساعدة
   * ===================================================== */
  function showError(msg) {
    els.errorBox.textContent = '⚠️ ' + msg;
    els.errorBox.classList.remove('hidden');
  }
  function hideError() { els.errorBox.classList.add('hidden'); }

  let toastTimer;
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2800);
  }

  function formatTime(s) {
    if (!isFinite(s)) return '--:--';
    const m = Math.floor(s / 60), sec = Math.floor(s % 60);
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

})();
