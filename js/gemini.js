/* =========================================================
 * SmartCut AI — وحدة Gemini (الإعدادات + التحليل الذكي)
 * ========================================================= */
const GeminiModule = (() => {

  const LS_KEY   = 'smartcut_api_key';
  const LS_MODEL = 'smartcut_model';
  const LS_EXTRA = 'smartcut_extra_models';
  const LS_AUDIO = 'smartcut_include_audio';

  const DEFAULT_MODELS = [
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-3-flash-preview',
    'gemini-3.1-flash-lite',
    'gemini-3.1-flash-lite-preview',
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
  ];
  const DEFAULT_MODEL = 'gemini-3.6-flash';

  /* ---------- إدارة المفتاح ---------- */
  const getKey   = ()      => localStorage.getItem(LS_KEY) || '';
  const saveKey  = (k)     => localStorage.setItem(LS_KEY, k.trim());
  const hasKey   = ()      => !!getKey();
  const deleteKey= ()      => localStorage.removeItem(LS_KEY);

  /* ---------- إدارة النماذج ---------- */
  const getExtraModels = () => {
    try { return JSON.parse(localStorage.getItem(LS_EXTRA)) || []; }
    catch { return []; }
  };
  const getModels = () => [...new Set([...DEFAULT_MODELS, ...getExtraModels()])];
  const addModel  = (m) => {
    const name = (m || '').trim();
    if (!name) return false;
    const extra = getExtraModels();
    if (!getModels().includes(name)) extra.push(name);
    localStorage.setItem(LS_EXTRA, JSON.stringify(extra));
    return true;
  };
  const getModel  = ()   => localStorage.getItem(LS_MODEL) || DEFAULT_MODEL;
  const setModel  = (m)  => localStorage.setItem(LS_MODEL, m);

  const getIncludeAudio = ()  => localStorage.getItem(LS_AUDIO) !== '0';
  const setIncludeAudio = (v) => localStorage.setItem(LS_AUDIO, v ? '1' : '0');

  /* ---------- تحليل الفيديو ---------- */
  /**
   * frames:    [{ t: ثانية, dataUrl: 'data:image/jpeg;base64,...' }]
   * transcript: نص الصوت المستخرج (قد يكون '')
   * query:      وصف المشهد من المستخدم
   * duration:   مدة الفيديو بالثواني
   * يُرجع: { segments: [{start,end,title}], focusTrack: [{t,x}], notes }
   */
  async function analyze({ frames, transcript, query, duration }) {
    const key = getKey();
    if (!key) throw new Error('لم يتم إدخال Gemini API Key — افتح الإعدادات وأضف المفتاح أولًا.');

    const prompt = buildPrompt(query, duration, transcript);
    const parts  = [{ text: prompt }];
    for (const f of frames) {
      parts.push({ text: `الإطار عند الثانية ${f.t.toFixed(1)}` });
      parts.push({
        inline_data: {
          mime_type: 'image/jpeg',
          data: f.dataUrl.split(',')[1],
        },
      });
    }

    // نحاول النموذج المختار، ثم بدائل تلقائية عند عدم توفره
    const candidates = [getModel(), ...DEFAULT_MODELS.filter(m => m !== getModel())];
    let lastErr = null;
    for (const model of candidates) {
      try {
        const res = await callModel(model, key, parts);
        const parsed = parseResponse(res, duration);
        parsed.usedModel = model;
        return parsed;
      } catch (e) {
        lastErr = e;
        if (!isModelMissing(e)) throw e; // خطأ مفتاح/شبكة: لا داعي لتجربة بدائل
      }
    }
    throw lastErr || new Error('تعذّر الوصول إلى أي نموذج Gemini متاح.');
  }

  function buildPrompt(query, duration, transcript) {
    let p =
`أنت محلل فيديو محترف. أرسلتُ لك سلسلة إطارات من فيديو مدته ${duration.toFixed(1)} ثانية، مرتّبة زمنيًا، وكل إطار مسبوق بوقت ظهوره بالثواني.

طلب المستخدم: "${query}"

المطلوب:
1. حدّد بدقة المقاطع الزمنية التي تطابق طلب المستخدم (بداية ونهاية كل مقطع بالثواني).
2. اجعل كل مقطع يبدأ قبل الحدث بلحظة قصيرة وينتهي بعده بقليل لتغطية كاملة (هامش طبيعي).
3. حدّد "مركز الحركة" الأفقي في كل إطار تقريبًا (قيمة x من 0.0 = أقصى اليسار إلى 1.0 = أقصى اليمين) — يُستخدم لقصّ عمودي ذكي 9:16 يتبع العنصر الأهم.

أجب بصيغة JSON فقط بدون أي نص إضافي أو markdown، بهذا الشكل:
{
  "segments": [{"start": 12.0, "end": 18.5, "title": "وصف قصير للمقطع"}],
  "focusTrack": [{"t": 0.0, "x": 0.5}, {"t": 5.0, "x": 0.6}],
  "notes": "ملاحظة قصيرة عن النتيجة بالعربية"
}
إن لم تجد أي تطابق: {"segments": [], "focusTrack": [], "notes": "سبب عدم العثور"}`;
    if (transcript) {
      p += `\n\nنص الصوت المستخرج من الفيديو (مرتّب زمنيًا بتنسيق [ثانية] نص)، استخدمه لتحديد التوقيت بدقة أعلى:\n${transcript}`;
    }
    return p;
  }

  async function callModel(model, key, parts) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
      }),
    });
    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      const err = new Error(geminiErrorMessage(resp.status, body));
      err.status = resp.status;
      throw err;
    }
    const data = await resp.json();
    const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
    if (!text) throw new Error('أعاد Gemini استجابة فارغة — جرّب وصفًا مختلفًا أو نموذجًا آخر.');
    return text;
  }

  function parseResponse(text, duration) {
    // تنظيف احتياطي إن أُرفق الرد بـ markdown رغم الطلب
    const cleaned = text.replace(/```json|```/g, '').trim();
    let obj;
    try { obj = JSON.parse(cleaned); }
    catch {
      const m = cleaned.match(/\{[\s\S]*\}/);
      if (!m) throw new Error('تعذّر فهم استجابة الذكاء الاصطناعي — أعد المحاولة.');
      obj = JSON.parse(m[0]);
    }
    const clamp = (v) => Math.max(0, Math.min(duration, Number(v) || 0));
    const segments = (obj.segments || [])
      .map(s => ({ start: clamp(s.start), end: clamp(s.end), title: String(s.title || '') }))
      .filter(s => s.end > s.start + 0.2)
      .sort((a, b) => a.start - b.start);
    const focusTrack = (obj.focusTrack || [])
      .map(f => ({ t: clamp(f.t), x: Math.max(0, Math.min(1, Number(f.x) || 0.5)) }))
      .sort((a, b) => a.t - b.t);
    if (!focusTrack.length) focusTrack.push({ t: 0, x: 0.5 });
    return { segments, focusTrack, notes: obj.notes || '' };
  }

  const isModelMissing = (e) =>
    e.status === 404 || (e.status === 400 && /model/i.test(e.message || ''));

  function geminiErrorMessage(status, body) {
    if (status === 400) return 'مفتاح API غير صالح أو الطلب غير مقبول — تحقق من المفتاح في الإعدادات.';
    if (status === 403) return 'المفتاح لا يملك صلاحية الوصول إلى Gemini API.';
    if (status === 404) return 'النموذج المحدد غير متاح — جرّب نموذجًا آخر من الإعدادات.';
    if (status === 429) return 'تم تجاوز حدّ الطلبات المجاني — انتظر دقيقة ثم أعد المحاولة.';
    return `خطأ من Gemini (${status}): ${(body || '').slice(0, 200)}`;
  }

  /* ---------- التحقق من صلاحية المفتاح ---------- */
  async function validateKey(key) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`;
    const resp = await fetch(url);
    return resp.ok;
  }

  return {
    getKey, saveKey, hasKey, deleteKey,
    getModels, addModel, getModel, setModel,
    getIncludeAudio, setIncludeAudio,
    analyze, validateKey,
  };
})();
