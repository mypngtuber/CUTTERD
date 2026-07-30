/* =========================================================
 * SmartCut AI — وحدة الفيديو
 * استخراج الإطارات + تحليل الصوت + القصّ بـ ffmpeg.wasm (H.264)
 * ========================================================= */
const VideoModule = (() => {

  const FFMPEG_CORE_VERSION = '0.11.0';
  const FFMPEG_CDN = `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${FFMPEG_CORE_VERSION}/dist`;
  const FFMPEG_JS  = 'https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.11.6/dist/ffmpeg.min.js';

  let ffmpeg = null;
  let ffmpegLoading = null;

  /* ---------- تحميل ffmpeg.wasm (كسل — عند أول استخدام) ---------- */
  async function loadFFmpeg(onProgress) {
    if (ffmpeg) return ffmpeg;
    if (ffmpegLoading) return ffmpegLoading;
    ffmpegLoading = (async () => {
      if (!window.FFmpeg) {
        await loadScript(FFMPEG_JS);
      }
      const { createFFmpeg } = window.FFmpeg;
      ffmpeg = createFFmpeg({
        log: false,
        corePath: `${FFMPEG_CDN}/ffmpeg-core.js`,
        progress: (p) => onProgress && onProgress(p),
      });
      await ffmpeg.load();
      return ffmpeg;
    })();
    try { return await ffmpegLoading; }
    finally { ffmpegLoading = null; }
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error('تعذّر تحميل محرّك الفيديو — تحقق من اتصال الإنترنت.'));
      document.head.appendChild(s);
    });
  }

  /* ---------- استخراج الإطارات من عنصر <video> ---------- */
  /**
   * يستخرج حتى maxFrames إطارًا موزّعًا على مدة الفيديو.
   * يُرجع [{ t, dataUrl }] بجودة JPEG مضغوطة (مناسبة لـ Gemini).
   */
  async function extractFrames(videoEl, { maxFrames = 24, width = 640 } = {}, onProgress) {
    const duration = videoEl.duration;
    if (!isFinite(duration) || duration <= 0) {
      throw new Error('تعذّر تحديد مدة الفيديو — تأكد من أن الملف صالح.');
    }
    const count = Math.max(4, Math.min(maxFrames, Math.floor(duration / 2) || 4));
    const interval = duration / count;

    const scale = Math.min(1, width / videoEl.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width  = Math.round(videoEl.videoWidth * scale);
    canvas.height = Math.round(videoEl.videoHeight * scale);
    const ctx = canvas.getContext('2d');

    const frames = [];
    for (let i = 0; i < count; i++) {
      const t = Math.min(duration - 0.1, i * interval + interval / 2);
      await seekTo(videoEl, t);
      ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      frames.push({ t, dataUrl: canvas.toDataURL('image/jpeg', 0.6) });
      onProgress && onProgress((i + 1) / count);
    }
    return frames;
  }

  function seekTo(videoEl, t) {
    return new Promise((resolve) => {
      const onSeek = () => { videoEl.removeEventListener('seeked', onSeek); resolve(); };
      videoEl.addEventListener('seeked', onSeek);
      videoEl.currentTime = t;
      // احتياط لو لم يُطلق الحدث (بعض المتصفحات مع مصادر معيّنة)
      setTimeout(() => { videoEl.removeEventListener('seeked', onSeek); resolve(); }, 1500);
    });
  }

  /* ---------- تحليل الصوت → نص (Web Speech API) ---------- */
  /**
   * يشغّل الفيديو ويستمع للصوت ويُرجع نصًا مرتّبًا زمنيًا: "[12.3] نص…"
   * يعمل في Chrome/Edge. عند عدم الدعم يُرجع سلسلة فارغة دون إيقاف التدفق.
   */
  async function transcribeAudio(videoEl, { lang = 'ar-EG' } = {}, onStatus) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      onStatus && onStatus('المتصفح لا يدعم تحليل الصوت — سيتم الاكتفاء بتحليل الصور.');
      return '';
    }
    return new Promise((resolve) => {
      const rec = new SR();
      rec.lang = lang;
      rec.continuous = true;
      rec.interimResults = false;
      const lines = [];
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        try { rec.stop(); } catch {}
        videoEl.pause();
        resolve(lines.join('\n'));
      };
      rec.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (e.results[i].isFinal) {
            lines.push(`[${videoEl.currentTime.toFixed(1)}] ${e.results[i][0].transcript.trim()}`);
          }
        }
      };
      rec.onerror = () => finish();
      videoEl.onended = () => finish();
      // حدّ أقصى 3 دقائق لتحليل الصوت حتى لا يطول الانتظار
      setTimeout(finish, Math.min(videoEl.duration * 1000 + 2000, 180000));
      try {
        rec.start();
        videoEl.muted = false;
        videoEl.currentTime = 0;
        videoEl.play().catch(() => finish());
        onStatus && onStatus('جارٍ الاستماع للصوت وتحليله…');
      } catch { finish(); }
    });
  }

  /* ---------- القصّ والتصدير بـ ffmpeg.wasm ---------- */
  /**
   * blob:       ملف الفيديو الأصلي
   * segments:   [{start,end}]
   * aspect:     '16:9' | '9:16'
   * focusTrack: [{t,x}] لتتبّع مركز الحركة في القصّ العمودي
   * يُرجع Blob من نوع MP4 (H.264 + AAC)
   */
  async function cutAndExport({ blob, segments, aspect, focusTrack, fileName = 'input.mp4' }, onProgress) {
    const ff = await loadFFmpeg((p) => onProgress && onProgress(Math.min(p.ratio || 0, 1)));

    const safeName = fileName.replace(/[^\w.]/g, '_');
    ff.FS('writeFile', safeName, new Uint8Array(await blob.arrayBuffer()));

    const filter = buildFilter(segments, aspect, focusTrack);
    const args = ['-i', safeName, '-filter_complex', filter.graph, '-map', '[vout]', '-map', '[aout]',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18',
      '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart',
      '-pix_fmt', 'yuv420p', '-y', 'output.mp4'];

    try {
      await ff.run(...args);
      const data = ff.FS('readFile', 'output.mp4');
      try { ff.FS('unlink', safeName); ff.FS('unlink', 'output.mp4'); } catch {}
      return new Blob([data.buffer], { type: 'video/mp4' });
    } catch (e) {
      throw new Error('فشل ترميز الفيديو داخل المتصفح — جرّب ملفًا أصغر أو صيغة MP4/WebM.');
    }
  }

  /**
   * يبني filter_complex:
   * - لكل مقطع: trim + (crop عمودي متحرّك عند 9:16) ثم concat.
   * - القصّ العمودي: ارتفاع كامل وعرض = h*9/16، وموضع x يتبع focusTrack.
   */
  function buildFilter(segments, aspect, focusTrack) {
    const parts = [];
    const labels = [];

    segments.forEach((s, i) => {
      const dur = s.end - s.start;
      let vchain = `[0:v]trim=start=${s.start.toFixed(3)}:end=${s.end.toFixed(3)},setpts=PTS-STARTPTS`;
      if (aspect === '9:16') {
        // عرض القصّ العمودي = ارتفاع × 9/16 (مع ضمان أبعاد زوجية)
        vchain += `,crop=w=floor(ih*9/16/2)*2:h=ih:x='${cropXExpr(s, dur, focusTrack)}':y=0`;
        // توحيد الأبعاد للدمج الآمن + جودة مناسبة للـ Shorts
        vchain += `,scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920`;
      } else {
        vchain += `,scale=trunc(iw/2)*2:trunc(ih/2)*2`;
      }
      parts.push(`${vchain}[v${i}]`);
      parts.push(`[0:a]atrim=start=${s.start.toFixed(3)}:end=${s.end.toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`);
      labels.push(`[v${i}][a${i}]`);
    });

    parts.push(`${labels.join('')}concat=n=${segments.length}:v=1:a=1[vout][aout]`);
    return { graph: parts.join(';') };
  }

  /**
   * تعبير x المتحرّك لـ crop: استيفاء خطي بين نقاط focusTrack داخل زمن المقطع.
   * crop يقبل تعبيرًا رياضيًا يُقيَّم لكل إطار (n = رقم الإطار).
   */
  function cropXExpr(seg, dur, track) {
    const fps = 30;
    const maxX = 'iw-ow'; // أقصى إزاحة أفقية متاحة
    const pts = track
      .filter(p => p.t >= seg.start - 1 && p.t <= seg.end + 1)
      .map(p => ({ t: Math.max(0, Math.min(dur, p.t - seg.start)), x: p.x }));
    if (!pts.length) pts.push({ t: 0, x: 0.5 });

    // if(t_lt, شرط, قيمة) متسلسل — تقريب تدريجي لمركز الحركة
    let expr = null;
    for (const p of pts) {
      const val = `(${maxX})*${p.x.toFixed(3)}`;
      expr = expr === null ? val : `if(lt(n,${Math.round(p.t * fps)}),${expr},${val})`;
    }
    // تثبيت الحواف
    return `clip(${expr},0,${maxX})`;
  }

  return { extractFrames, transcribeAudio, cutAndExport };
})();
