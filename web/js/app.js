/* 页面：课程目录 / 课堂 / 复习。上课流程由 core.js 的 Runner 驱动，这里只负责渲染和交互。 */
(function () {
  'use strict';
  var W = window, H = W.KOHangul, C = W.KOCore, TTS = W.KOTTS, CL = W.KOCloud;
  var LETTERS = W.KO_LETTERS, WORDS = W.KO_WORDS, LESSONS = W.KO_LESSONS, CATALOG = W.KO_CATALOG, P = W.KO_PERSONA, CON = W.KO_CONTRASTS, CHUNKS = W.KO_CHUNKS, JONG = W.KO_JONG, RULES = W.KO_RULES;
  var PLACE = W.KO_PLACEMENT, EXIT = W.KO_EXIT;
  var params = new URLSearchParams(location.search);
  var FAST = params.has('fast');           // 测试用：去掉打字动画和等待
  var KEY = 'koux12.v1';
  var KNOWS_JA = P.learner.knows.indexOf('ja') >= 0;
  var store = load();
  var session = null;
  var view = document.getElementById('view');

  // ───────── 存储 ─────────
  /* placement：入学小测结果；plan：每课「normal / compress / skip」（学生可改）；weak：易混点累计错误（入学小测 + 各课）；
   * weakSrc：每个易混点最早在哪里错的；last：上一课的具体错题（下一课热身引用）；exit：结业测验报告 */
  function defaults() { return { done: {}, current: null, wrongBook: [], srs: {}, minutes: 0, settings: { mode: 'script', model: 'qwen-plus' }, placement: null, plan: {}, weak: {}, weakSrc: {}, last: null, exit: null }; }
  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY) || '{}'); var d = defaults(); Object.keys(d).forEach(function (k) { if (s[k] == null) s[k] = d[k]; });
      if (s.cards) { Object.keys(s.cards).forEach(function (ch) { var id = C.srsId('letter', ch); if (!s.srs[id]) s.srs[id] = { kind: 'letter', key: ch, box: s.cards[ch].box || 1, due: s.cards[ch].due || Date.now(), reps: 0, lapses: 0 }; }); delete s.cards; } // 第 1 轮的字母复习卡迁移到统一复习卡
      return s;
    } catch (e) { return defaults(); }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* 隐私模式等：不保存也能上课 */ } }
  function addWrong(item, lessonId, tag) {
    if (['listen', 'read', 'build', 'word', 'type'].indexOf(item.t) < 0) return;
    var w = store.wrongBook.filter(function (x) { return x.ko === item.ko; })[0];
    if (w) { w.n++; w.last = Date.now(); if (tag) w.tag = tag; }
    else store.wrongBook.push({ ko: item.ko, t: item.t, lesson: lessonId, tag: tag || null, n: 1, last: Date.now() });
    srsFromWrong(item.ko, tag);
    save();
  }
  /* 答错的题马上变成到期复习卡（下一课热身 / 复习页会出）。
   * 第 3 轮：错因属于某个易混对（ㅓ/ㅗ…）→ 只加/提前那张「易混对」卡（它出的就是这一对的听辨），不再每个错的音节各成一张卡；
   * 没有易混点的错（顺序、句子、拼写）才按词/整句/音节成卡。题目本身照样留在错题本，热身会抽。 */
  function srsFromWrong(ko, tag) {
    var now = Date.now();
    if (tag && CON[tag] && !CON[tag].same) { C.srsAdd(store.srs, 'contrast', tag, now, 0); return; }
    if (WORDS[ko]) C.srsAdd(store.srs, 'word', ko, now, 0);
    else if (CHUNKS[ko]) C.srsAdd(store.srs, 'chunk', ko, now, 0);
    else if (H.syllables(ko).length === 1 && /^[가-힣]$/.test(ko)) C.srsAdd(store.srs, 'syl', ko, now, 0);
  }
  function learnedUpTo() { var n = 0; LESSONS.forEach(function (l) { if (store.done[l.id]) n = Math.max(n, l.no); }); return n; }
  function srsCtx(uptoNo, rng) { return { letters: LETTERS, jong: JONG, words: WORDS, chunks: CHUNKS, contrasts: CON, allowed: C.allowedLetters(LESSONS, uptoNo), rng: rng || Math.random }; }
  function srsItems(ids, uptoNo, rng, max) {
    var ctx = srsCtx(uptoNo, rng), out = [];
    ids.forEach(function (id) { if (out.length >= max) return; var it = C.srsItem(id, store.srs[id], ctx); if (it) out.push(it); });
    return out;
  }

  // ───────── 小工具 ─────────
  function el(tag, attrs) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (k === 'html') n.innerHTML = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v); else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    });
    (function add(list) { list.forEach(function (x) { if (x == null || x === false) return; if (Array.isArray(x)) add(x); else n.appendChild(typeof x === 'string' || typeof x === 'number' ? document.createTextNode(String(x)) : x); }); })([].slice.call(arguments, 2));
    return n;
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, FAST ? 0 : ms); }); }
  function rr(s) { return H.romanize(s); }
  function lookup(ko) { return WORDS[ko] || CHUNKS[ko] || null; }
  function fmtDue(t) { var d = Math.round((t - Date.now()) / C.DAY); return t <= Date.now() ? '已到期' : d <= 0 ? '今天稍后' : d === 1 ? '明天' : d + ' 天后'; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function lessonById(id) { return LESSONS.filter(function (l) { return l.id === id; })[0]; }
  function gone(s) { return !session || session !== s || s.aborted; }

  var AVATAR = '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="31" fill="#ffe3c7"/><path d="M9 30 Q10 5 32 5 Q54 5 55 30 Q50 15 32 15 Q14 15 9 30Z" fill="#2f2b36"/><circle cx="23" cy="33" r="3.2" fill="#2f2b36"/><circle cx="41" cy="33" r="3.2" fill="#2f2b36"/><path d="M24 43 Q32 50 40 43" stroke="#c4473a" stroke-width="3" fill="none" stroke-linecap="round"/><circle cx="17" cy="41" r="4" fill="#f4a9a9" opacity=".55"/><circle cx="47" cy="41" r="4" fill="#f4a9a9" opacity=".55"/></svg>';

  // ───────── 发音 ─────────
  function play(text, opts) {
    if (FAST) { // 测试模式：开始播放就继续，不等音频播完（结果照样记进 __ttsLog）
      var p = TTS.speak(text, opts);
      if (!TTS.hasVoice()) return p.then(function (ok) { if (!ok && session && !gone(session) && opts && opts.note) noVoiceNote(text); return ok; });
      return Promise.resolve(true);
    }
    return TTS.speak(text, opts).then(function (ok) {
      // 无语音：显式点播放 / 讲解示范时给文字说明；练习自动播放和纠错重播不给（否则会泄露答案的罗马音）
      if (!ok && session && !gone(session) && opts && opts.note) noVoiceNote(text);
      return ok;
    });
  }
  function noVoiceNote(text) {
    if (!session) return;
    var last = session.chat.lastElementChild;
    if (last && last.dataset && last.dataset.novoice === text) return;
    var n = el('div', { class: 'novoice', 'data-novoice': text }, '🔇 ', TTS.describe(text, LETTERS, KNOWS_JA));
    session.chat.appendChild(n); scrollDown();
  }
  function playBtn(text, label, opts) {
    var o = Object.assign({ note: true }, opts || {}); // 显式点击：无语音时给文字说明
    return el('button', { class: 'play', type: 'button', title: '播放', onclick: function (ev) { ev.stopPropagation(); play(text, o); } }, label || '🔊');
  }

  // ───────── 顶栏：AI 开关 ─────────
  /* 云端模型：默认 qwen-plus。qwen4-max 默认不显示，切到云端时探测一次（每天最多一次），能用才显示；
   * 用的时候遇到 403 / 额度用完 → 隐藏选项、切回 qwen-plus 并重答。 */
  var MAX = 'qwen4-max', MAX_RECHECK = 864e5;
  function maxOption() { return document.querySelector('#modelSel option[value="' + MAX + '"]'); }
  function setMaxAvailable(ok) {
    var o = maxOption(); if (!o) return;
    o.hidden = !ok; o.disabled = !ok;
    store.settings.maxState = { ok: ok, at: Date.now() };
    if (!ok && store.settings.model === MAX) { store.settings.model = 'qwen-plus'; document.getElementById('modelSel').value = 'qwen-plus'; }
    save();
  }
  function checkMax() {
    var st = store.settings.maxState;
    if (st && Date.now() - st.at < MAX_RECHECK) { setMaxAvailable(st.ok); return Promise.resolve(st.ok); }
    return CL.probe(MAX).then(function (r) { if (r !== 'error') setMaxAvailable(r === 'ok'); return r === 'ok'; });
  }
  function initHeader() {
    var mode = document.getElementById('teacherMode'), model = document.getElementById('modelSel');
    if (store.settings.model === MAX && !(store.settings.maxState && store.settings.maxState.ok)) store.settings.model = 'qwen-plus';
    if (store.settings.maxState && store.settings.maxState.ok && Date.now() - store.settings.maxState.at < MAX_RECHECK) setMaxAvailable(true);
    mode.value = store.settings.mode; model.value = store.settings.model;
    model.hidden = store.settings.mode !== 'cloud';
    if (store.settings.mode === 'cloud' && !params.has('noprobe')) checkMax();
    mode.addEventListener('change', function () {
      store.settings.mode = mode.value; model.hidden = mode.value !== 'cloud'; save();
      if (mode.value === 'cloud' && !params.has('noprobe')) checkMax();
      if (session) sysNote(mode.value === 'cloud' ? '已切到云端 AI：提问和听写纠错会交给云端老师，失败会自动退回脚本老师。' : '已切到脚本老师：不联网，按规则讲解和纠错。');
    });
    model.addEventListener('change', function () { store.settings.model = model.value; save(); });
  }
  function setMode(m) { store.settings.mode = m; save(); var s = document.getElementById('teacherMode'); s.value = m; document.getElementById('modelSel').hidden = m !== 'cloud'; }

  function voiceBanner(has) {
    var b = document.getElementById('voiceBanner');
    if (has) { b.hidden = true; return; }
    b.hidden = false;
    b.innerHTML = '🔇 没检测到韩语语音，已改为显示<b>罗马音 + 口型/近似音说明</b>，听音题会变成「看罗马音选字」。' +
      '<br><small>Windows：设置 → 时间和语言 → 语音 → 添加韩语；macOS：系统设置 → 辅助功能 → 朗读内容 → 系统声音 → 管理声音 → 韩语；Android/Chrome 一般自带；iOS：设置 → 辅助功能 → 朗读内容 → 声音 → 韩语。装好后刷新页面。</small>';
  }

  // ───────── 路由 ─────────
  function route() {
    if (session) { session.aborted = true; session = null; }
    TTS.stop();
    var h = location.hash.replace(/^#\/?/, '');
    var m = h.match(/^lesson\/(L\d+)/);
    document.body.classList.toggle('in-lesson', !!m);
    if (m && lessonById(m[1])) return openLesson(lessonById(m[1]));
    if (h === 'review') return renderReview();
    if (h === 'placement') { document.body.classList.add('in-lesson'); return renderPlacementIntro(); }
    if (h === 'exit') { document.body.classList.add('in-lesson'); return startExit(); }
    renderCatalog();
  }

  // ───────── 目录 ─────────
  function renderCatalog() {
    view.innerHTML = '';
    var plan = planToday(), dueN = plan.today.length;
    var doneCount = LESSONS.filter(function (l) { return store.done[l.id]; }).length;
    var next = LESSONS.filter(function (l) { return !store.done[l.id]; })[0] || LESSONS[LESSONS.length - 1];
    var resume = store.current && lessonById(store.current.id) && !store.done[store.current.id] ? lessonById(store.current.id) : next;
    var fresh = !doneCount && !store.placement && !store.current;
    var lessonBtn = el('a', { class: 'btn' + (dueN || fresh ? '' : ' primary'), href: '#/lesson/' + resume.id, id: 'lessonLink' }, (dueN ? '② ' : '') + (store.current && store.current.id === resume.id ? '继续上课：' : '开始：') + '第 ' + resume.no + ' 课' + (store.plan[resume.id] === 'compress' ? '（快速版）' : ''));
    // 默认第一步：有到期复习就先「今日复习」，再上新课；第一次打开先做入学小测
    var steps = dueN ? [el('button', { class: 'btn primary', type: 'button', id: 'todayReview', onclick: function () { startSrsReview(); } }, '① 今日复习：' + dueN + ' 张 · 约 ' + plan.minutes + ' 分钟'), lessonBtn]
      : fresh ? [el('a', { class: 'btn primary', href: '#/placement', id: 'placementLink' }, '先做入学小测（3～4 分钟）'), lessonBtn]
      : [lessonBtn, el('a', { class: 'btn', href: '#/review', id: 'reviewLink' }, '复习')];
    var backlog = plan.deferred.length ? el('small', { class: 'backlog' }, '积压 ' + plan.due.length + ' 张：今天只练最易错的 ' + dueN + ' 张，其余 ' + plan.deferred.length + ' 张开始复习时顺延到后几天。') : null;
    var hero = el('section', { class: 'hero' },
      el('div', { class: 'hero-teacher', html: AVATAR }),
      el('div', { class: 'hero-text' },
        el('h1', null, '韩语入门 · 和韩老师一节一节学'),
        el('p', null, '给 kk 的课：中文讲解，会日语的地方用日语对照。每课 10～12 分钟，按「热身 → 导入 → 讲解 → 示范 → 引导练习 → 独立练习 → 小测 → 收尾」走。'),
        el('div', { class: 'hero-actions' }, steps), backlog,
        el('div', { class: 'progress-line' }, el('span', { style: 'width:' + Math.round(doneCount / CATALOG.length * 100) + '%' })),
        el('small', null, '已完成 ' + doneCount + ' / ' + CATALOG.length + ' 课 · ', store.placement ? el('a', { href: '#/placement' }, '入学小测（已做，可重做）') : el('a', { href: '#/placement' }, '入学小测'), ' · ',
          el('a', { href: '#/exit', id: 'exitLink' }, store.exit ? '结业测验（上次 ' + (store.exit.pass ? '通过' : '未全部通过') + '）' : '结业测验'), ' · ',
          el('a', { href: 'audio-check.html', id: 'audioCheckLink', title: '帮老师听一听合成发音对不对，结果可以一键复制发回' }, '🎧 音频抽听'))));
    // 学习统计
    var quizzes = LESSONS.map(function (l) { return store.done[l.id]; }).filter(function (d) { return d && !d.skipped && d.total; });
    var acc = quizzes.length ? Math.round(quizzes.reduce(function (a, d) { return a + d.score / d.total; }, 0) / quizzes.length * 100) : null;
    var cards = Object.keys(store.srs), mastered = cards.filter(function (id) { return store.srs[id].box >= 4; }).length;
    var stats = el('section', { class: 'stats', id: 'stats' },
      [['已完成', doneCount + ' 课'], ['累计学习', (store.minutes || 0) + ' 分钟'], ['小测平均', acc == null ? '—' : acc + '%'], ['复习卡', cards.length + ' 张（熟练 ' + mastered + '）'], ['今日复习', dueN + ' 张']]
        .map(function (x) { return el('div', { class: 'stat' }, el('b', null, x[1]), el('small', null, x[0])); }));
    var list = el('section', { class: 'catalog' });
    CATALOG.forEach(function (c) {
      var L = c.ready ? lessonById(c.id) : c, d = store.done[c.id], cur = store.current && store.current.id === c.id;
      var status = c.ready ? (d ? (d.skipped ? '已跳过' : '★★★'.slice(0, d.stars) + '☆☆☆'.slice(0, 3 - d.stars) + ' ' + d.score + '/' + d.total) : (cur ? '进行中' : (L.minutes + ' 分钟'))) : '规划中';
      var pl = store.plan[c.id], why = store.placement && store.placement.why && store.placement.why[c.id];
      var badge = !d && pl === 'compress' ? el('span', { class: 'tag plan', title: why || '' }, '快速版') : !d && store.placement && (store.placement.focus || []).indexOf(c.id) >= 0 ? el('span', { class: 'tag focus', title: why || '' }, '重点课') : null;
      var actions = c.ready ? el('div', { class: 'lc-actions' },
        el('a', { class: 'btn small primary', href: '#/lesson/' + c.id, 'data-act': 'open' }, d ? '重做本课' : cur ? '继续' : '开始'),
        !d ? el('button', { class: 'btn small', type: 'button', 'data-act': 'skip', title: '已经会了：标记为跳过，本课核心词会进复习卡', onclick: function () { skipLesson(L); } }, '我会了，跳过') : null,
        !d && L.letters.length ? el('button', { class: 'btn small ghost', type: 'button', 'data-act': 'mode', title: '快速版：讲解压成一屏速览，直接练习', onclick: function () { store.plan[c.id] = pl === 'compress' ? 'normal' : 'compress'; save(); renderCatalog(); } }, pl === 'compress' ? '改回完整版' : '用快速版') : null) : null;
      var card = el('div', { class: 'lesson-card' + (c.ready ? '' : ' planned') + (d ? ' done' : ''), 'data-id': c.id },
        el('div', { class: 'lc-head' }, el('span', { class: 'lc-no' }, '第 ' + L.no + ' 课'), badge, el('span', { class: 'lc-status' }, status)),
        c.ready ? el('a', { class: 'lc-title', href: '#/lesson/' + c.id }, el('h3', null, L.title)) : el('h3', null, L.title),
        L.hook ? el('p', { class: 'lc-hook' }, '🎯 ' + L.hook) : null,
        el('ul', null, L.goals.map(function (g) { return el('li', null, g); })), actions);
      list.appendChild(card);
    });
    view.appendChild(hero); view.appendChild(stats); view.appendChild(el('h2', { class: 'sec' }, '课程目录')); view.appendChild(list);
  }
  /* 「我会了，跳过」：不打星，但把本课内容放进复习卡，复习时会检验 */
  function skipLesson(L, quiet) {
    store.done[L.id] = { stars: 0, score: 0, total: 0, skipped: true, at: Date.now() };
    if (store.current && store.current.id === L.id) store.current = null;
    addLessonCards(L, null, 0);
    save(); if (!quiet) renderCatalog();
  }
  /* 第 3 轮：只把「核心卡」放进复习（每课 3～5 个核心词/整句 + 本课易混对），答错的题另外即时成卡 */
  function addLessonCards(lesson, stats, dueIn) {
    var now = Date.now(), srs = store.srs;
    C.lessonCoreCards(lesson, CON, WORDS, CHUNKS).forEach(function (c) { C.srsAdd(srs, c.kind, c.key, now, dueIn); });
    if (stats) Object.keys(stats.byTag || {}).forEach(function (t) { if (CON[t] && !CON[t].same) C.srsAdd(srs, 'contrast', t, now, dueIn); });
  }
  /* 今天的复习计划：只算现在能出题的卡（字母都学过）；超过每日上限只取最易错的前 N 张 */
  function askable(uptoNo) { var ctx = srsCtx(uptoNo, C.rngFrom(7)); return function (id) { return !!C.srsItem(id, store.srs[id], ctx); }; }
  function planToday() { return C.srsPlan(store.srs, Date.now(), { canAsk: askable(Math.max(learnedUpTo(), 1)) }); }

  // ───────── 课堂 ─────────
  function openLesson(lesson, opts) {
    opts = opts || {};
    view.innerHTML = '';
    // 手机上 8 段放不下：窄屏只显示两字短名（CSS 切换），不横向滚动
    var SHORT = { warmup: '热身', intro: '导入', teach: '讲解', demo: '示范', guided: '引导', independent: '独立', quiz: '小测', wrapup: '收尾' };
    var stageBar = el('ol', { class: 'stages' }, C.STAGES.map(function (s) { return el('li', { 'data-stage': s, title: C.STAGE_NAMES[s] }, el('span', { class: 'full' }, C.STAGE_NAMES[s]), el('span', { class: 'short' }, SHORT[s])); }));
    var chat = el('div', { class: 'chat', id: 'chat', 'aria-live': 'polite' });
    var dockBtns = el('div', { class: 'dock-btns', id: 'dockBtns' });
    var askInput = el('input', { id: 'askInput', type: 'text', placeholder: '随时问老师，比如：ㅓ 和 ㅗ 到底哪里不一样？', autocomplete: 'off' });
    var askForm = el('form', { class: 'ask', onsubmit: function (ev) { ev.preventDefault(); var q = askInput.value.trim(); if (!q) return; askInput.value = ''; ask(q); } },
      askInput, el('button', { class: 'btn', type: 'submit' }, '问老师'));
    var head = el('div', { class: 'lesson-head' },
      el('a', { class: 'back', href: '#/' }, '← 目录'),
      el('div', { class: 'lh-title' }, el('small', null, opts.title ? '' : '第 ' + lesson.no + ' 课'), el('b', null, opts.title || lesson.title)),
      el('span', { class: 'timer', id: 'timer' }, ''));
    view.appendChild(el('div', { class: 'classroom' + (opts.exam ? ' exam' : '') }, head, opts.review || opts.exam ? null : stageBar, chat, el('div', { class: 'dock' }, dockBtns, opts.exam ? null : askForm)));

    var rng = C.rngFrom(Date.now() & 0xffff);
    var reviewItems = null;
    if (!opts.review) { // 热身：先抽到期的复习卡，不够再从错题本 / 上一课小测补
      var due = C.srsDue(store.srs, Date.now());
      reviewItems = srsItems(C.srsPlan(store.srs, Date.now(), { canAsk: askable(lesson.no - 1) }).today, lesson.no - 1, rng, 3);
      if (reviewItems.length < 3) reviewItems = reviewItems.concat(C.buildReview(store.wrongBook, lesson.no, LESSONS, WORDS, rng, 3).filter(function (x) { return !reviewItems.some(function (y) { return y.ko === x.ko; }); })).slice(0, 3);
    }
    var prev = !opts.review && store.last && store.last.id !== lesson.id && store.last.no < lesson.no ? store.last : null;
    var weakSrc = {}; Object.keys(store.weakSrc || {}).forEach(function (t) { weakSrc[t] = store.weakSrc[t] === 'placement' ? '在入学小测里' : '在前几课里'; });
    var ctx = { letters: LETTERS, words: WORDS, chunks: CHUNKS, jong: JONG, contrasts: CON, persona: P, rng: rng, knowsJa: KNOWS_JA,
      reviewItems: reviewItems, allowedLetters: C.allowedLetters(LESSONS, lesson.no), reviewAllowed: C.allowedLetters(LESSONS, lesson.no - 1),
      prev: prev, weak: opts.review ? {} : store.weak, weakSrc: weakSrc, compress: !opts.review && store.plan[lesson.id] === 'compress' };
    var runner = new C.Runner(lesson, ctx);
    var s = session = { lesson: lesson, runner: runner, chat: chat, dock: dockBtns, stageBar: stageBar, t0: Date.now(), cloudFails: 0, history: [], unit: null, review: !!opts.review, exam: opts.exam || null, examItems: opts.examItems || null };
    W.__ko = { session: s, runner: runner };
    var tick = setInterval(function () { if (gone(s)) return clearInterval(tick); var m = Math.floor((Date.now() - s.t0) / 60000), sec = Math.floor((Date.now() - s.t0) / 1000) % 60; var t = document.getElementById('timer'); if (t) t.textContent = '⏱ ' + m + ':' + (sec < 10 ? '0' : '') + sec; }, 1000);

    var saved = store.current;
    if (!opts.review && !opts.exam && saved && saved.id === lesson.id && saved.stage && C.STAGES.indexOf(saved.stage) > 0 && !store.done[lesson.id]) {
      teacher(s, ['上次学到「' + C.STAGE_NAMES[saved.stage] + '」。从哪里开始？']).then(function () {
        choice(s, [['从「' + C.STAGE_NAMES[saved.stage] + '」继续', function () { runner.seekStage(saved.stage); loop(s); }], ['从头开始', function () { loop(s); }]]);
      });
    } else loop(s);
  }

  function setStage(s, stage) {
    if (s.review || s.exam) return;
    var idx = C.STAGES.indexOf(stage);
    [].forEach.call(s.stageBar.children, function (li, i) { li.className = i < idx ? 'past' : i === idx ? 'now' : ''; });
    if (!s.review && (!store.current || store.current.id !== s.lesson.id || store.current.stage !== stage)) { store.current = { id: s.lesson.id, stage: stage }; save(); }
  }

  async function loop(s) {
    while (!gone(s)) {
      var u = s.runner.next(); s.unit = u;
      if (u.stage) setStage(s, u.stage);
      if (u.kind === 'end') { await finish(s, u.stats); return; }
      await renderUnit(s, u);
    }
  }

  function scrollDown() { var c = session && session.chat; if (!c) return; requestAnimationFrame(function () { c.scrollTop = c.scrollHeight; var last = c.lastElementChild; if (last && last.scrollIntoView) last.scrollIntoView({ block: 'end', behavior: FAST ? 'auto' : 'smooth' }); }); }

  /* 老师说话：逐条气泡，带打字停顿 */
  async function teacher(s, lines, o) {
    o = o || {};
    for (var i = 0; i < lines.length; i++) {
      if (gone(s)) return;
      var line = lines[i]; if (!line) continue;
      var row = el('div', { class: 'msg teacher' + (o.cls ? ' ' + o.cls : '') }, el('div', { class: 'avatar', html: AVATAR }),
        el('div', { class: 'bubble typing' }, el('span', { class: 'dots' }, '•••')));
      s.chat.appendChild(row); scrollDown();
      await sleep(Math.min(900, 250 + line.length * 18));
      var b = row.querySelector('.bubble'); b.classList.remove('typing'); b.innerHTML = '';
      if (o.tag) b.appendChild(el('span', { class: 'tag ' + (o.tagCls || '') }, o.tag));
      if (o.ja) b.appendChild(el('span', { class: 'tag ja' }, '日语对照'));
      b.appendChild(el('span', { class: 'txt' }, line));
      scrollDown();
      await sleep(Math.min(2200, 500 + line.length * 45));
    }
  }
  function student(s, text) { s.chat.appendChild(el('div', { class: 'msg student' }, el('div', { class: 'bubble' }, text))); scrollDown(); }
  function sysNote(text) { if (!session) return; session.chat.appendChild(el('div', { class: 'sysnote' }, text)); scrollDown(); }
  function widget(s, node) { var w = el('div', { class: 'msg widget' }, node); s.chat.appendChild(w); scrollDown(); return w; }

  /* 底部按钮：等学生点「继续」 */
  function waitContinue(s, label) {
    return new Promise(function (resolve) {
      if (gone(s)) return resolve();
      s.dock.innerHTML = '';
      var b = el('button', { class: 'btn primary big', id: 'continueBtn', type: 'button', onclick: function () { s.dock.innerHTML = ''; resolve(); } }, label || '懂了，继续 ▶');
      s.dock.appendChild(b);
      // 学得快的人：讲解段可以「我会了，跳过」直接去练习
      var st = s.unit && s.unit.stage;
      if (!s.review && (st === 'intro' || st === 'teach' || st === 'demo')) s.dock.appendChild(el('button', { class: 'btn ghost', id: 'skipBtn', type: 'button', onclick: async function () {
        s.dock.innerHTML = ''; s.runner.skipToPractice(); await teacher(s, [P.skipSay]); resolve(); } }, P.skipAsk));
      if (!('ontouchstart' in W)) b.focus({ preventScroll: true });
    });
  }
  function choice(s, opts) {
    s.dock.innerHTML = '';
    opts.forEach(function (o) { s.dock.appendChild(el('button', { class: 'btn', type: 'button', onclick: function () { s.dock.innerHTML = ''; o[1](); } }, o[0])); });
  }

  // ───────── 各类讲解单元 ─────────
  async function renderUnit(s, u) {
    await renderUnit0(s, u); s.lastKind = u.kind;
  }
  async function renderUnit0(s, u) {
    var lines = u.lines || [];
    switch (u.kind) {
      case 'say':
        await teacher(s, lines, { ja: u.ja, cls: u.branch ? 'branch-' + u.branch : '' });
        if (u.play) await play(u.play);
        return;
      case 'card': {
        var L = LETTERS[u.letter];
        await teacher(s, [u.letter + (L.rr ? '（' + L.rr + '）' : '') + '：' + L.cue + '。']);
        widget(s, letterCard(L));
        await play(L.sample);
        if (KNOWS_JA && L.ja) await teacher(s, [L.ja.split('。')[0] + '。'], { ja: true });
        await waitContinue(s);
        return;
      }
      case 'jong': {
        var J = JONG[u.letter];
        await teacher(s, ['收音 ' + J.ch + ' [' + J.rr + ']：' + J.cue + '。']);
        widget(s, jongCard(J));
        await play(J.sample);
        if (KNOWS_JA && J.ja) await teacher(s, [J.ja.split('。')[0] + '。'], { ja: true });
        await waitContinue(s);
        return;
      }
      case 'rule': {
        var R = RULES[u.id];
        await teacher(s, [R.title + '。'].concat(R.lines));
        widget(s, ruleCard(R));
        if (KNOWS_JA && R.ja) await teacher(s, [R.ja], { ja: true });
        await playSeq(R.ex.slice(0, 2).map(function (x) { return x.ko; }));
        await waitContinue(s);
        return;
      }
      case 'vchange':
        if (lines.length) await teacher(s, lines);
        widget(s, vchangeCard(u.pairs));
        await playSeq(u.pairs.map(function (p) { return H.compose('ㅇ', p[p.length - 1], ''); }));
        await waitContinue(s);
        return;
      case 'dialog':
        await teacher(s, ['场景：' + u.dialog.scene + '。听一遍：']);
        widget(s, dialogCard(u.dialog));
        await playSeq(u.dialog.lines.map(function (l) { return l.ko; }));
        await waitContinue(s);
        return;
      case 'gloss':
        if (lines.length) await teacher(s, lines, { ja: u.ja });
        widget(s, glossCard(u.gloss, u.ko));
        if (u.ko) await play(u.ko.split(/[,，]/)[0]);
        await waitContinue(s);
        return;
      case 'hook':
        await teacher(s, [u.text], { tag: '🎯 学完这课', tagCls: 'hook', cls: 'hook' });
        return;
      case 'unlock':
        await teacher(s, ['🔓 ' + u.unlock.title + '。' + (u.unlock.intro || '')], { cls: 'unlock' });
        widget(s, unlockCard(u.unlock));
        await waitContinue(s, '我都读出来了 ▶');
        return;
      case 'compose':
        if (lines.length) await teacher(s, lines);
        widget(s, composeCard(u.pairs));
        await waitContinue(s);
        return;
      case 'overview':
        if (lines.length) await teacher(s, lines, { cls: 'branch-compress' });
        widget(s, overviewCard(u.letters, u.contrasts));
        await playSeq(u.letters.map(function (ch) { return LETTERS[ch].sample; }));
        await waitContinue(s, '看完了，去练习 ▶');
        return;
      case 'contrast': {
        var c = CON[u.id];
        if (lines.length) await teacher(s, lines, { cls: 'weak-note' });
        await teacher(s, u.alt && c.alt ? [c.alt] : [c.title + '。'].concat(c.lines), { cls: u.alt ? 'branch-focus' : '' });
        widget(s, contrastCard(c));
        if (KNOWS_JA && c.ja && !u.alt) await teacher(s, [c.ja], { ja: true });
        await playSeq(c.pairs[0].concat(c.pairs[0]));
        await waitContinue(s);
        return;
      }
      case 'words':
        if (lines.length) await teacher(s, lines, { ja: u.ja });
        widget(s, wordsCard(u.words));
        await playSeq(u.words);
        await waitContinue(s);
        return;
      case 'table3':
        if (lines.length) await teacher(s, lines);
        widget(s, table3Card());
        await waitContinue(s);
        return;
      case 'summary':
        await teacher(s, ['今天的要点：']);
        widget(s, el('div', { class: 'card summary' }, el('ul', null, u.points.map(function (p) { return el('li', null, p); }))));
        await sleep(600);
        return;
      case 'chunk': {
        var ch = CHUNKS[u.ko];
        var again = s.lastKind === 'chunk';
        await teacher(s, [again ? '再送一句：' : s.lesson.no >= 9 ? '送你一句「今日一句」，试着自己看出它的音变：' : '送你一句「今日一句」，整句先听先模仿，不用拆字母：']);
        widget(s, el('div', { class: 'card chunk' }, el('div', { class: 'big ko' }, u.ko, ' ', playBtn(u.ko)), el('div', { class: 'rr' }, ch.rr),
          el('div', null, ch.zh + (KNOWS_JA ? ' ／ ' + ch.ja : '')), ch.say ? el('small', null, ch.say) : null));
        await play(u.ko);
        await waitContinue(s);
        return;
      }
      case 'quizResult':
        await teacher(s, lines, { cls: u.pass ? 'branch-quizPass' : 'branch-quizFail' });
        if (u.wrong.length) widget(s, el('div', { class: 'card' }, el('b', null, '错的题：'), el('div', { class: 'chips' }, u.wrong.map(function (w) { return w.ko ? el('span', { class: 'chip' }, w.ko, ' ', el('small', null, rr(w.ko)), ' ', playBtn(w.ko)) : el('span', { class: 'chip' }, T_LABEL[w.t] || w.t); }))));
        await waitContinue(s, '继续 ▶');
        return;
      case 'ex':
        return exercise(s, u);
    }
  }
  /* 第 4 轮：平音/送气音听辨题的固定提示 + 对比卡（合成音里这对的差别比真人小；答错不计入过关线，见 core.isLaxAspListen） */
  function laxAspTip(item) {
    var other = (item.opts || []).filter(function (o) { if (o === item.ko) return false; var d = H.diff(o, item.ko); return d && !d.lengthMismatch && d.cho && !d.jung && !d.jong && C.contrastFor(d.cho[0], d.cho[1]) === 'lax-asp'; })[0];
    var pair = other ? [item.ko, other] : (CON['lax-asp'].pairs[0]);
    var c = CON['lax-asp'], more = el('div', { class: 'laxasp-card', hidden: true }, el('b', null, '📇 ' + c.title), el('p', null, c.lines[0]), el('p', null, c.alt));
    return el('div', { class: 'laxasp-tip', 'data-laxasp': 1 },
      el('span', null, '💡 平音/送气音：合成音比真人更接近，听不出来别灰心。以音调高低为准（送气音一开口调子高，平音低），自己说时用手背测气。这题答错不算进小测过关线。'), ' ',
      el('button', { class: 'play', type: 'button', onclick: function (ev) { ev.stopPropagation(); playSeq([pair[0], pair[1], pair[0], pair[1]]); } }, '▶ 交替听 ' + pair[0] + ' / ' + pair[1]), ' ',
      el('button', { class: 'play', type: 'button', 'data-act': 'laxasp-card', onclick: function (ev) { ev.stopPropagation(); more.hidden = !more.hidden; } }, '对比卡'), more);
  }
  async function playSeq(list) { for (var i = 0; i < list.length; i++) { if (!session) return; await play(list[i]); await sleep(250); } }

  /* 字母卡默认折叠：一行要点 + 「展开详情」。主线由老师的 1～2 句话推进，想看细节再展开。 */
  function letterCard(L) {
    var rows = [['口型', L.mouth], ['中文近似', L.zh]];
    if (KNOWS_JA) rows.push(['日语对照', L.ja]);
    rows.push(['易错', L.trap], ['字形', L.shape]);
    var trap = L.trap && !/^没有难点/.test(L.trap) ? L.trap.split('。')[0] + '。' : '';
    return el('div', { class: 'card letter-card' },
      el('div', { class: 'lc-top' }, el('div', { class: 'glyph' }, L.ch),
        el('div', null, el('div', { class: 'rr' }, L.rr ? L.rr : '（开头不发音）'), L.name ? el('div', { class: 'name' }, '名称 ' + L.name) : null,
          el('div', { class: 'ipa' }, '[' + L.ipa + ']'), playBtn(L.sample, '🔊 ' + L.sample), ' ', playBtn(L.sample, '🐢 慢速', { slow: true }))),
      el('div', { class: 'lc-gist' }, L.cue + (L.zh ? '　·　' + L.zh : '')),
      trap ? el('div', { class: 'lc-trap' }, '⚠ ' + trap) : null,
      el('details', { class: 'more' }, el('summary', null, '展开详情：口型 / 中文 / 日语 / 易错 / 字形'),
        el('dl', null, rows.map(function (r) { return [el('dt', null, r[0]), el('dd', null, r[1])]; }))));
  }
  /* 快速版：本课字母一屏速览（字形 + 罗马音 + 一句要点 + 日语对照第一句）+ 本课对比卡 */
  function overviewCard(letters, cons) {
    return el('div', { class: 'card overview' }, el('div', { class: 'ct-title' }, '⚡ 一屏速览'),
      el('div', { class: 'ov-grid' }, letters.map(function (ch) { var L = LETTERS[ch];
        return el('div', { class: 'ov-item' }, el('div', { class: 'glyph' }, ch), el('div', null, el('b', { class: 'rr' }, L.rr || '（不发音）'), ' ', playBtn(L.sample, '🔊 ' + L.sample)),
          el('small', null, L.cue), KNOWS_JA && L.ja ? el('small', { class: 'ja' }, L.ja.split('。')[0] + '。') : null); })),
      (cons || []).map(function (id) { return contrastCard(CON[id]); }));
  }
  function jongCard(J) {
    var rows = [['口型', J.mouth], ['中文近似', J.zh]];
    if (KNOWS_JA) rows.push(['日语对照', J.ja]);
    rows.push(['易错', J.trap], ['写成这些也读这个音', J.members.join(' ')]);
    return el('div', { class: 'card letter-card jong-card' },
      el('div', { class: 'lc-top' }, el('div', { class: 'glyph' }, el('small', null, '收音'), J.ch),
        el('div', null, el('div', { class: 'rr' }, '[' + J.rr + ']'), el('div', { class: 'ipa' }, '[' + J.ipa + ']'),
          playBtn(J.sample, '🔊 ' + J.sample), ' ', playBtn(J.sample, '🐢 慢速', { slow: true }))),
      el('div', { class: 'lc-gist' }, J.cue + '　·　' + J.zh),
      J.ex ? el('div', { class: 'chips' }, J.ex.map(function (w) { return el('button', { class: 'chip', type: 'button', onclick: function () { play(w); } }, w, ' ', el('small', null, rr(w))); })) : null,
      el('details', { class: 'more' }, el('summary', null, '展开详情'), el('dl', null, rows.map(function (r) { return [el('dt', null, r[0]), el('dd', null, r[1])]; }))));
  }
  function ruleCard(R) {
    return el('div', { class: 'card rule' }, el('div', { class: 'ct-title' }, R.title),
      R.ex.map(function (x) {
        return el('div', { class: 'rule-row' }, el('button', { class: 'ko-btn', type: 'button', onclick: function () { play(x.ko); } }, x.ko),
          el('span', { class: 'arrow' }, '读作'), el('b', { class: 'ko said' }, '[' + x.said + ']'), el('span', { class: 'rr' }, rr(x.ko)), playBtn(x.ko));
      }));
  }
  function vchangeCard(pairs) {
    return el('div', { class: 'card compose vchange' }, pairs.map(function (p) {
      var to = p[p.length - 1], syl = H.compose('ㅇ', to, '');
      var left = p.length === 3 ? [el('span', { class: 'jamo' }, p[0]), '+', el('span', { class: 'jamo' }, p[1]), '='] : [el('span', { class: 'jamo' }, p[0]), el('span', { class: 'arrow' }, '+ 一笔 →')];
      return el('div', { class: 'cmp-row' }, left, el('span', { class: 'jamo big2' }, to), el('span', { class: 'block' }, syl), el('span', { class: 'rr' }, rr(syl)), playBtn(syl));
    }));
  }
  function dialogCard(d) {
    return el('div', { class: 'card dialog' }, el('div', { class: 'ct-title' }, '🎬 ' + d.scene), d.lines.map(function (l) {
      return el('div', { class: 'dl-row' }, el('span', { class: 'who' }, l.who), el('div', null, el('button', { class: 'ko-btn line', type: 'button', onclick: function () { play(l.ko); } }, l.ko),
        el('div', { class: 'rr' }, rr(l.ko)), el('small', null, l.zh)));
    }));
  }
  function glossCard(g, ko) {
    return el('div', { class: 'card gloss' }, ko ? el('div', { class: 'big ko' }, ko, ' ', playBtn(ko.split(/[,，]/)[0])) : null,
      el('table', null, el('tr', null, g.map(function (x) { return el('td', { class: 'ko' }, x[0]); })), el('tr', null, g.map(function (x) { return el('td', { class: 'ja' }, x[1]); }))));
  }
  function unlockCard(u) {
    return el('div', { class: 'card unlock' }, el('div', { class: 'ct-title' }, '🔓 ' + u.title), el('small', null, '先自己读一遍，再点「读音」核对：'),
      el('div', { class: 'unlock-items' }, u.items.map(function (x) {
        var ans = el('span', { class: 'rr hidden' }, rr(x.ko));
        return el('div', { class: 'ul-item' }, el('b', { class: 'ko' }, x.ko), el('small', null, x.zh),
          el('div', null, el('button', { class: 'play', type: 'button', onclick: function () { ans.classList.remove('hidden'); play(x.ko); } }, '读音 🔊'), ' ', ans));
      })));
  }
  function composeCard(pairs) {
    return el('div', { class: 'card compose' }, pairs.map(function (p) {
      var syl = H.compose(p[0], p[1], p[2] || ''), vertical = /[ㅏㅓㅣㅐㅔㅑㅕㅒㅖ]/.test(p[1]);
      return el('div', { class: 'cmp-row' }, el('span', { class: 'jamo' }, p[0]), '+', el('span', { class: 'jamo' }, p[1]), p[2] ? ['+', el('span', { class: 'jamo jong' }, p[2])] : null, '=',
        el('span', { class: 'block ' + (vertical ? 'v' : 'h') }, syl), el('span', { class: 'rr' }, rr(syl)), playBtn(syl),
        el('small', null, p[2] ? '收音写在最下面' : vertical ? '元音竖着 → 写右边' : '元音横着 → 写下面'));
    }));
  }
  function contrastCard(c) {
    return el('div', { class: 'card contrast' }, el('div', { class: 'ct-title' }, c.title),
      c.pairs.map(function (p) {
        return el('div', { class: 'ct-row' }, el('button', { class: 'ko-btn', type: 'button', onclick: function () { play(p[0]); } }, p[0], el('small', null, rr(p[0]))),
          el('span', { class: 'vs' }, 'vs'), el('button', { class: 'ko-btn', type: 'button', onclick: function () { play(p[1]); } }, p[1], el('small', null, rr(p[1]))),
          el('button', { class: 'play', type: 'button', title: '交替播放', onclick: function () { playSeq([p[0], p[1], p[0], p[1]]); } }, '▶ 交替'));
      }));
  }
  function wordsCard(list) {
    return el('div', { class: 'card words' }, list.map(function (w) {
      var x = lookup(w) || {};
      return el('button', { class: 'word-chip', type: 'button', onclick: function () { play(w); } },
        el('b', { class: 'ko' }, w), el('span', { class: 'rr' }, rr(w)), el('span', null, x.zh || ''),
        x.hanja && KNOWS_JA ? el('small', { class: 'hanja' }, x.hanja + ' ' + x.jaOn) : null);
    }));
  }
  function table3Card() {
    var rows = [['ㄱ', 'ㅋ', 'ㄲ'], ['ㄷ', 'ㅌ', 'ㄸ'], ['ㅂ', 'ㅍ', 'ㅃ'], ['ㅈ', 'ㅊ', 'ㅉ'], ['ㅅ', null, 'ㅆ']];
    var t = el('table', { class: 'card t3' }, el('thead', null, el('tr', null, el('th', null, '平音：气弱、调低'), el('th', null, '送气音：强气、调高'), el('th', null, '紧音：无气、喉紧、调高'))));
    var tb = el('tbody');
    rows.forEach(function (r) {
      tb.appendChild(el('tr', null, r.map(function (c) {
        if (!c) return el('td', { class: 'na' }, '—');
        var syl = H.compose(c, 'ㅏ', '');
        return el('td', null, el('button', { class: 'ko-btn', type: 'button', onclick: function () { play(syl); } }, syl, el('small', null, rr(syl))));
      })));
    });
    t.appendChild(tb); return t;
  }

  // ───────── 练习题 ─────────
  var MODE_LABEL = { review: '热身复习', check: '小检查', guided: '引导练习', independent: '独立练习', quiz: '小测' };
  var T_LABEL = { listen: '听音选字', read: '看字选罗马音', build: '拼读组合', word: '组词', match: '配对', shadow: '跟读自评', type: '听写', poll: '想一想', choice: '选一选', free: '自己写' };
  var MODE_EXAM = { placement: '入学小测', exit: '结业测验' };

  function exercise(s, u) {
    return new Promise(function (resolve) {
      var item = u.item, t0 = Date.now(), finished = false;
      var hasVoice = TTS.hasVoice();
      var head = el('div', { class: 'ex-head' }, el('span', { class: 'tag' }, s.exam ? MODE_EXAM[s.exam] : MODE_LABEL[u.mode] || ''), ' ', T_LABEL[item.t], item.easy ? el('span', { class: 'tag easy' }, '已简化') : null, item.challenge ? el('span', { class: 'tag hard' }, '挑战') : null,
        u.total ? el('span', { class: 'ex-n' }, u.n + ' / ' + u.total) : null);
      var body = el('div', { class: 'ex-body' });
      var card = el('div', { class: 'card ex ex-' + item.t, 'data-t': item.t }, head, body);
      widget(s, card);
      s.dock.innerHTML = '';

      async function submit(value, shown) {
        if (finished || gone(s)) return;
        var ms = Date.now() - t0;
        if (shown != null) student(s, shown);
        var res = s.runner.answer(value, { ms: ms });
        if (!res) return;
        card.classList.add('busy');
        if (!res.correct && item.t !== 'poll' && item.t !== 'shadow' && !s.exam) {
          var attempts = s.runner.cur ? s.runner.cur.attempts : 1;
          if (!s.review && attempts === 1) addWrong(item, s.lesson.id, res.diag && res.diag.tag); // 只记第一次答错
          if (s.review && res.done) addWrong(item, s.lesson.id, null);                          // 复习时又错：次数 +1
        }
        if (res.done && item.srs && store.srs[item.srs] && !(s.runner.cur && s.runner.cur.isRequeue)) { var firstOk = res.correct && s.runner.cur && s.runner.cur.attempts === 1; C.srsGrade(store.srs[item.srs], firstOk, Date.now()); save(); }
        if (res.correct && s.review && item.t !== 'shadow') { var w = store.wrongBook.filter(function (x) { return x.ko === item.ko; })[0]; if (w) { w.n--; if (w.n <= 0) store.wrongBook.splice(store.wrongBook.indexOf(w), 1); save(); } }
        card.classList.toggle('wrong', !res.correct); card.classList.toggle('right', res.correct && res.done);
        await teacher(s, res.lines, { cls: (res.branch || []).map(function (b) { return 'branch-' + b; }).join(' '), });
        if (res.play) await play(res.play.text, { slow: res.play.slow, note: !!res.done });
        else if (res.correct && item.t === 'read') await play(item.ko, { note: false });
        // 云端模式：听写答错时请云端老师补一句个性化提示（不阻塞）
        if (!res.correct && item.t === 'type' && store.settings.mode === 'cloud') cloudFeedback(s, item, value, res);
        card.classList.remove('busy');
        if (res.done) {
          finished = true; card.classList.add('done');
          [].forEach.call(card.querySelectorAll('button:not(.play), input'), function (b) { b.disabled = true; });
          if (res.reveal) markCorrect(card, item);
          if (res.reveal || (res.branch || []).indexOf('slowdown') >= 0) await waitContinue(s, '好，继续 ▶'); else await sleep(700);
          resolve();
        } else { t0 = Date.now(); if (res.retryHook) res.retryHook(); }
      }

      var prompt = el('div', { class: 'ex-prompt' });
      body.appendChild(prompt);
      var w = lookup(item.ko);

      if (item.t === 'choice') {
        prompt.appendChild(el('div', { class: 'q' }, item.q));
        if (item.pair || item.seq) { // 入学小测：两个音一样吗（AX）/ 1-2-3 后再听一个是第几个（ABX）——不需要认识韩文
          var seqPlay = function () { return playSeq(item.pair || item.seq).then(function () { if (item.seq) return sleep(500).then(function () { return play(item.play, { note: false }); }); }); };
          prompt.appendChild(el('button', { class: 'play', type: 'button', onclick: function (ev) { ev.stopPropagation(); seqPlay(); } }, '🔊 再听一次'));
          if (!hasVoice) prompt.appendChild(el('div', { class: 'novoice inline' }, '（无声音时这题没法做，直接选「' + item.opts[0] + '」跳过即可）'));
          seqPlay();
        } else if (item.play) {
          prompt.appendChild(playBtn(item.play, '🔊 再听一次', { note: false })); prompt.appendChild(playBtn(item.play, '🐢', { slow: true, note: false }));
          if (!hasVoice) prompt.appendChild(el('div', { class: 'novoice inline' }, '（无声音）原文：' + item.play + '　' + rr(item.play)));
          play(item.play, { note: false });
        }
        body.appendChild(el('div', { class: 'opts' + (item.opts.length === 2 ? ' two' : ''), 'data-choice': 1 }, item.opts.map(function (o) {
          var b = el('button', { class: 'opt' + (/[가-힣]/.test(o) ? ' ko' : ''), type: 'button', 'data-v': o, onclick: function () {
            submit(o, o).then(function () { if (!finished) { b.disabled = true; b.classList.add('tried'); } });
          } }, o);
          return b;
        })));
        return;
      }
      if (item.t === 'free') {
        prompt.appendChild(el('div', { class: 'q' }, item.q));
        var ta = el('textarea', { class: 'free-in', rows: 3, placeholder: '例如：안녕하세요. 저는 ___입니다. 반갑습니다.（罗马音也行）', autocapitalize: 'off', spellcheck: 'false' });
        body.appendChild(el('form', { class: 'type-form free-form', onsubmit: function (ev) { ev.preventDefault(); var v = ta.value.trim(); if (!v) return; submit(v, v); } }, ta, el('button', { class: 'btn primary', type: 'submit' }, '提交')));
        return;
      }
      if (item.t === 'poll') {
        prompt.appendChild(el('div', { class: 'q' }, item.q));
        body.appendChild(el('div', { class: 'opts' }, item.opts.map(function (o, i) { return el('button', { class: 'opt', type: 'button', 'data-i': i, onclick: function () { submit(i, o.text); } }, o.text); })));
        return;
      }
      if (item.t === 'listen') {
        prompt.appendChild(el('div', { class: 'q' }, hasVoice ? '听音，选出你听到的字' : '（无声音）按罗马音和口型说明选字：'));
        prompt.appendChild(playBtn(item.ko, '🔊 再听一次', { note: false })); prompt.appendChild(playBtn(item.ko, '🐢', { slow: true, note: false }));
        if (!hasVoice) prompt.appendChild(el('div', { class: 'novoice inline' }, TTS.describe(item.ko, LETTERS, KNOWS_JA)));
        if (C.isLaxAspListen(item)) prompt.appendChild(laxAspTip(item));
        body.appendChild(optionButtons(item.opts, function (o) { return o; }));
        play(item.ko, { note: false });
      } else if (item.t === 'read') {
        prompt.appendChild(el('div', { class: 'q' }, '这个字怎么读？选罗马音'));
        prompt.appendChild(el('div', { class: 'big ko' }, item.ko));
        body.appendChild(optionButtons(item.opts, rr, true));
      } else if (item.t === 'build') {
        buildUI();
      } else if (item.t === 'word') {
        wordUI();
      } else if (item.t === 'match') {
        matchUI();
      } else if (item.t === 'shadow') {
        prompt.appendChild(el('div', { class: 'q' }, P.shadowAsk));
        prompt.appendChild(el('div', { class: 'big ko' }, item.ko, el('small', { class: 'rr' }, rr(item.ko))));
        prompt.appendChild(playBtn(item.ko, '🔊 听', { note: false })); prompt.appendChild(playBtn(item.ko, '🐢 慢速', { slow: true, note: false }));
        prompt.appendChild(recorder());
        if (!hasVoice) prompt.appendChild(el('div', { class: 'novoice inline' }, TTS.describe(item.ko, LETTERS, KNOWS_JA)));
        body.appendChild(el('div', { class: 'opts three' }, [['good', '😀 很像'], ['ok', '😐 差不多'], ['bad', '😣 不太像']].map(function (o) {
          return el('button', { class: 'opt', type: 'button', 'data-self': o[0], onclick: function () { submit(o[0], o[1]); } }, o[1]);
        })));
        play(item.ko, { note: false });
      } else if (item.t === 'type') {
        var nSyl = H.syllables(item.ko).length;
        prompt.appendChild(el('div', { class: 'q' }, '听写：用罗马音或韩文写下来' + (w ? '（意思：' + w.zh + '）' : '')));
        // 降难：先告诉音节数（每个方框一个音节），需要时可以看第一个音节
        prompt.appendChild(el('div', { class: 'syl-boxes', title: '一共 ' + nSyl + ' 个音节' }, H.syllables(item.ko).map(function () { return el('span', { class: 'sbox' }); }), el('small', null, ' ' + nSyl + ' 个音节')));
        prompt.appendChild(playBtn(item.ko, '🔊 再听一次', { note: false })); prompt.appendChild(playBtn(item.ko, '🐢', { slow: true, note: false }));
        if (nSyl > 1) prompt.appendChild(el('button', { class: 'play', type: 'button', 'data-hint1': 1, onclick: function (ev) {
          var first = H.syllables(item.ko)[0], b0 = prompt.querySelector('.sbox'); if (b0) { b0.textContent = rr(first); b0.classList.add('given'); }
          ev.currentTarget.disabled = true; s.runner.event('typeHint');
        } }, '💡 看第一个音节'));
        if (!hasVoice) prompt.appendChild(el('div', { class: 'novoice inline' }, '（无声音）口型提示：' + TTS.describe(item.ko, LETTERS, KNOWS_JA).replace(/= [a-z]+/g, '= ?')));
        var inp = el('input', { type: 'text', class: 'type-in', placeholder: '例如 bada 或 바다', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
        body.appendChild(el('form', { class: 'type-form', onsubmit: function (ev) { ev.preventDefault(); var v = inp.value.trim(); if (!v) return; submit(v, v); inp.select(); } }, inp, el('button', { class: 'btn primary', type: 'submit' }, '提交')));
        play(item.ko, { note: false });
        setTimeout(function () { if (!('ontouchstart' in W)) inp.focus({ preventScroll: true }); }, 50);
      }

      function optionButtons(opts, label, isRr) {
        return el('div', { class: 'opts' + (opts.length === 2 ? ' two' : '') }, opts.map(function (o) {
          var b = el('button', { class: 'opt' + (isRr ? ' rr' : ' ko'), type: 'button', 'data-v': o, onclick: function () {
            submit(o, label(o)).then(function () { if (!finished) { b.disabled = true; b.classList.add('tried'); } });
          } }, label(o));
          return b;
        }));
      }

      function buildUI() {
        prompt.appendChild(el('div', { class: 'q' }, hasVoice ? '听音，选辅音 + 元音拼出来' : '（无声音）按罗马音拼出来：' + rr(item.ko)));
        prompt.appendChild(playBtn(item.ko, '🔊 再听一次', { note: false }));
        var hasJ = !!item.js, sel = { c: null, v: null, j: hasJ ? null : '' };
        var preview = el('div', { class: 'build-preview' }, '?');
        function cur() { return sel.c && sel.v && sel.j != null ? H.compose(sel.c, sel.v, sel.j) : null; }
        function refresh() { preview.textContent = cur() ? cur() + (cur() !== item.ko && !C.okForListen(cur()) ? '（' + rr(cur()) + '）' : '') : ((sel.c || '') + (sel.v || '') + (sel.j || '') || '?'); ok.disabled = !cur(); }
        function row(list, key) {
          return el('div', { class: 'tiles' }, list.map(function (j) {
            return el('button', { class: 'tile', type: 'button', ['data-' + key]: j, onclick: function (ev) {
              sel[key] = j; [].forEach.call(ev.target.parentNode.children, function (x) { x.classList.toggle('sel', x === ev.target); }); refresh();
              // 第 4 轮：拼出来的组合只有「常见音节」才播放（뫄、궈 这类合成音没人验证过）；不常见的只显示罗马音
              if (cur()) { if (cur() === item.ko || C.okForListen(cur())) play(cur(), { note: false }); else preview.title = '不常见的组合，只看罗马音：' + rr(cur()); }
            } }, j);
          }));
        }
        var ok = el('button', { class: 'btn primary', type: 'button', 'data-confirm': 1, disabled: true, onclick: function () { var syl = cur(); submit(syl, syl + '（' + rr(syl) + '）'); } }, '确定');
        body.appendChild(el('div', { class: 'build' }, el('div', { class: 'lbl' }, '辅音'), row(item.cs, 'c'), el('div', { class: 'lbl' }, '元音'), row(item.vs, 'v'),
          hasJ ? [el('div', { class: 'lbl' }, '收音'), row(item.js, 'j')] : null, el('div', { class: 'build-out' }, preview, ok)));
        if (hasVoice) play(item.ko, { note: false });
      }

      function wordUI() {
        prompt.appendChild(el('div', { class: 'q' }, '点选（或拖动）音节块，组成：' + (w ? w.zh : '') + (KNOWS_JA && w && w.ja !== w.zh ? '（' + w.ja + '）' : '')));
        prompt.appendChild(playBtn(item.ko, '🔊 听', { note: false }));
        if (!hasVoice) prompt.appendChild(el('div', { class: 'novoice inline' }, '罗马音：' + rr(item.ko)));
        var picked = [];
        var slots = el('div', { class: 'slots', ondragover: function (ev) { ev.preventDefault(); }, ondrop: function (ev) { ev.preventDefault(); var i = ev.dataTransfer.getData('text/plain'); var b = tiles.children[+i]; if (b && !b.disabled) b.click(); } });
        function render() {
          slots.innerHTML = '';
          for (var i = 0; i < Math.max(H.syllables(item.ko).length, picked.length); i++) {
            (function (i) {
              var p = picked[i];
              slots.appendChild(el('button', { class: 'slot' + (p ? ' filled' : ''), type: 'button', onclick: function () { if (!p) return; picked.splice(i, 1); p.btn.disabled = false; render(); } }, p ? p.s : ''));
            })(i);
          }
          ok.disabled = picked.length !== H.syllables(item.ko).length;
        }
        var tiles = el('div', { class: 'tiles' }, item.tiles.map(function (t, i) {
          var b = el('button', { class: 'tile', type: 'button', draggable: 'true', 'data-s': t, ondragstart: function (ev) { ev.dataTransfer.setData('text/plain', String(i)); },
            onclick: function () { if (picked.length >= H.syllables(item.ko).length) return; picked.push({ s: t, btn: b }); b.disabled = true; render(); } }, t);
          return b;
        }));
        var ok = el('button', { class: 'btn primary', type: 'button', 'data-confirm': 1, disabled: true, onclick: function () {
          var v = picked.map(function (p) { return p.s; }).join('');
          submit(v, v + '（' + rr(v) + '）').then(function () { if (!finished) { picked.forEach(function (p) { p.btn.disabled = false; }); picked = []; render(); } });
        } }, '确定');
        body.appendChild(el('div', { class: 'wordbuild' }, slots, tiles, ok));
        render();
        play(item.ko, { note: false });
      }

      function matchUI() {
        prompt.appendChild(el('div', { class: 'q' }, item.by === 'rr' ? '把字和罗马音配对：先点左边，再点右边' : '把词和意思配对：先点左边，再点右边'));
        var left = item.order, right = C.shuffle(item.pairs.map(function (k) { return item.by === 'rr' ? rr(k) : (lookup(k) || {}).zh; }), Math.random);
        var cur = null, wrongs = 0, matched = 0;
        var L = el('div', { class: 'mcol' }, left.map(function (k) {
          return el('button', { class: 'opt ko', type: 'button', 'data-ko': k, onclick: function (ev) {
            cur = k; [].forEach.call(L.children, function (x) { x.classList.toggle('sel', x === ev.currentTarget); }); play(k, { note: false });
          } }, k);
        }));
        var R = el('div', { class: 'mcol' }, right.map(function (lab) {
          return el('button', { class: 'opt', type: 'button', 'data-label': lab, onclick: function (ev) {
            if (!cur) { sysNote('先点左边的韩文。'); return; }
            var btn = ev.currentTarget, r = s.runner.checkPair(item, cur, lab);
            var lb = L.querySelector('[data-ko="' + cur + '"]');
            if (r.ok) { btn.disabled = true; lb.disabled = true; btn.classList.add('ok'); lb.classList.add('ok'); lb.classList.remove('sel'); cur = null; matched++;
              if (matched === left.length) submit({ wrongs: wrongs }, null); }
            else { wrongs++; btn.classList.add('shake'); setTimeout(function () { btn.classList.remove('shake'); }, 500); teacher(s, [r.text]); }
          } }, lab);
        }));
        body.appendChild(el('div', { class: 'match' }, L, R));
      }

      function recorder() {
        if (!(navigator.mediaDevices && W.MediaRecorder)) return el('span');
        var chunks = [], rec = null;
        var b = el('button', { class: 'play', type: 'button', onclick: async function () {
          try {
            if (rec && rec.state === 'recording') { rec.stop(); return; }
            var stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            rec = new MediaRecorder(stream); chunks = [];
            rec.ondataavailable = function (e) { chunks.push(e.data); };
            rec.onstop = function () { stream.getTracks().forEach(function (t) { t.stop(); }); b.textContent = '🎙 再录'; var a = new Audio(URL.createObjectURL(new Blob(chunks))); a.play(); };
            rec.start(); b.textContent = '⏹ 停止并回放';
            setTimeout(function () { if (rec.state === 'recording') rec.stop(); }, 4000);
          } catch (e) { sysNote('录音不可用（可能没有麦克风权限），直接跟读后自评就好。'); }
        } }, '🎙 录下来对比');
        return b;
      }
    });
  }
  function markCorrect(card, item) {
    var b = card.querySelector('[data-v="' + item.ko + '"]'); if (b) b.classList.add('answer');
  }

  // ───────── 提问 & 云端 AI ─────────
  function unitDesc(s) {
    var u = s.unit; if (!u) return '';
    var d = C.STAGE_NAMES[u.stage] || '';
    if (u.kind === 'ex') d += '；当前题目：' + T_LABEL[u.item.t] + '，正确答案是「' + u.item.ko + '」（学生还没做完时不要直接说出答案）';
    else if (u.kind === 'card') d += '；正在讲字母 ' + u.letter;
    else if (u.kind === 'contrast') d += '；正在对比 ' + CON[u.id].title;
    return d;
  }
  async function ask(q) {
    var s = session; if (!s) return;
    student(s, q);
    if (store.settings.mode === 'cloud') {
      var think = el('div', { class: 'msg teacher thinking' }, el('div', { class: 'avatar', html: AVATAR }), el('div', { class: 'bubble' }, '☁️ 云端老师思考中…'));
      s.chat.appendChild(think); scrollDown();
      try {
        var sys = CL.systemPrompt({ lesson: s.lesson, letters: LETTERS, words: WORDS, allowed: C.allowedLetters(LESSONS, s.lesson.no || Math.max(learnedUpTo(), 1)), unitDesc: unitDesc(s) });
        var msgs = [{ role: 'system', content: sys }].concat(s.history.slice(-4), [{ role: 'user', content: q }]);
        var reply;
        try { reply = await CL.chat({ model: store.settings.model, messages: msgs, temperature: 0.4, max_tokens: 300 }); }
        catch (e1) {
          if (!(e1 && e1.quota && store.settings.model === MAX)) throw e1;
          setMaxAvailable(false); sysNote('☁️ ' + MAX + ' 的免费额度已用完：已从模型列表里隐藏，这次改用 qwen-plus 回答。');
          reply = await CL.chat({ model: 'qwen-plus', messages: msgs, temperature: 0.4, max_tokens: 300 });
        }
        think.remove(); if (gone(s)) return;
        s.cloudFails = 0; s.history.push({ role: 'user', content: q }, { role: 'assistant', content: reply });
        await teacher(s, [reply], { tag: '云端 AI', tagCls: 'cloud' });
        verifyCloud(s, reply);
        attachRuleCards(s, q);
        return;
      } catch (e) {
        think.remove(); if (gone(s)) return;
        cloudFailed(s, e);
      }
    }
    var a = C.scriptedAnswer(q, P);
    await teacher(s, [a.text], { tag: '脚本老师', tagCls: 'script' });
    if (a.contrast && CON[a.contrast]) widget(s, contrastCard(CON[a.contrast]));
    attachRuleCards(s, q);
  }
  /* 提问涉及收音 / 音变：不管谁回答、答得对不对，都直接附上课件里的规则卡（规则兜底） */
  function attachRuleCards(s, q) {
    var hits = C.ruleCardsFor(q, { jong: JONG });
    hits.forEach(function (h) {
      var note = h.word && h.said && h.said !== h.word ? '按规则：' + h.word + ' 读 [' + h.said + ']（' + rr(h.word) + '）' : null;
      var card = h.kind === 'rule' && RULES[h.id] ? ruleCard(RULES[h.id]) : h.kind === 'jong' && JONG[h.id] ? jongCard(JONG[h.id]) : null;
      if (!card) return;
      widget(s, el('div', { class: 'rule-attach', 'data-rule': h.kind + ':' + h.id }, el('div', { class: 'ra-head' }, '📎 课件规则卡' + (note ? '　' + note : '')), card));
    });
    (W.__ko.ruleCards = W.__ko.ruleCards || []).push(hits);
  }
  function cloudFailed(s, e) {
    if (e && e.quota && store.settings.model === MAX) setMaxAvailable(false);
    s.cloudFails++;
    sysNote('☁️ 云端 AI 没连上（' + (e && e.message || '未知错误') + '），这次由脚本老师回答。');
    if (s.cloudFails >= 2) { setMode('script'); sysNote('云端连续失败 2 次，已自动切回脚本老师。网络恢复后可以在右上角再切回去。'); }
  }
  async function cloudFeedback(s, item, value, res) {
    try {
      var sys = CL.systemPrompt({ lesson: s.lesson, letters: LETTERS, words: WORDS, allowed: C.allowedLetters(LESSONS, s.lesson.no || Math.max(learnedUpTo(), 1)), unitDesc: unitDesc(s) });
      var diag = res.diag ? res.diag.text : res.lines.join(' ');
      var msg = '学生在听写题里听到一个词（正确答案：' + item.ko + '，罗马音 ' + rr(item.ko) + '），输入了「' + value + '」。规则诊断：' + diag +
        (res.done ? '\n这是第二次答错，可以说出答案并解释。' : '\n这是第一次答错：只指出错在哪个部位并给一个发音提示，不要说出完整答案。') + '\n请用 1～2 句话给出针对性的反馈。';
      var reply = await CL.chat({ model: store.settings.model, messages: [{ role: 'system', content: sys }, { role: 'user', content: msg }], temperature: 0.3, max_tokens: 200 });
      if (gone(s)) return;
      s.cloudFails = 0;
      await teacher(s, [reply], { tag: '云端 AI', tagCls: 'cloud' });
      verifyCloud(s, reply);
    } catch (e) { if (!gone(s)) cloudFailed(s, e); }
  }
  /* 用和课件校验同一套规则（core.checkReply）复核云端回复里的「韩文（罗马音）」「韩文 [读音]」 */
  var KANA_KNOWN = null;
  function verifyCloud(s, reply) {
    var bad = C.checkReply(reply, WORDS);
    if (KANA_KNOWN == null) KANA_KNOWN = JSON.stringify([LETTERS, CON, JONG, RULES, WORDS, CHUNKS, P.faq, LESSONS]);
    var kana = C.unknownKana(reply, KANA_KNOWN);
    (W.__ko.cloudChecks = W.__ko.cloudChecks || []).push({ reply: reply, issues: bad });
    var bubbles = s.chat.querySelectorAll('.msg.teacher .bubble'), b = bubbles[bubbles.length - 1];
    if (!b) return;
    if (kana.length) b.appendChild(el('div', { class: 'verify warn' }, '⚠️ 日语例子「' + kana.slice(0, 3).join('、') + '」不在课件里，我没核对过，仅供参考。'));
    W.__ko.cloudChecks[W.__ko.cloudChecks.length - 1].kana = kana;
    if (!bad.length) { if (/[가-힣]/.test(reply)) b.appendChild(el('div', { class: 'verify ok' }, '✓ 韩文标注已按规则核对')); return; }
    b.appendChild(el('div', { class: 'verify warn' }, '⚠️ 这里我不确定（和课件规则对不上）：' + bad.map(function (x) { return '「' + x.ko + ' ' + x.given + '」→ 课件/规则：' + x.expect; }).join('；') + '。以课件为准。'));
  }

  // ───────── 下课 ─────────
  async function finish(s, stats) {
    var min = Math.max(1, Math.round((Date.now() - s.t0) / 60000));
    if (s.exam === 'placement') return finishPlacement(s, stats);
    if (s.exam === 'exit') return finishExit(s, stats);
    if (s.review) {
      var leftDue = planToday().today.length;
      store.minutes = (store.minutes || 0) + min; save();
      await teacher(s, ['复习完成。' + (leftDue ? '还有 ' + leftDue + ' 张到期（刚才答错的 10 分钟后会再到期）。' : '今天的复习卡都做完了。') + '错题本还剩 ' + store.wrongBook.length + ' 题。']);
      W.__ko.finished = { review: true };
      var nextL = LESSONS.filter(function (l) { return !store.done[l.id]; })[0];
      s.dock.innerHTML = '';
      if (nextL && s.lesson.id === 'SRS') s.dock.appendChild(el('a', { class: 'btn primary', href: '#/lesson/' + nextL.id, id: 'nextLesson' }, '② 接着上课：第 ' + nextL.no + ' 课'));
      s.dock.appendChild(el('a', { class: 'btn' + (nextL && s.lesson.id === 'SRS' ? '' : ' primary'), href: '#/review', id: 'backReview' }, '回复习页'));
      return;
    }
    var q = stats.quiz || { score: 0, total: 1 };
    var ratio = q.score / Math.max(1, q.graded || q.total), stars = ratio >= 0.95 ? 3 : ratio >= C.PASS ? 2 : 1;
    var prev = store.done[s.lesson.id];
    if (!prev || prev.skipped || prev.stars <= stars) store.done[s.lesson.id] = { stars: stars, score: q.score, total: q.total, minutes: min, at: Date.now() };
    store.current = null; store.minutes = (store.minutes || 0) + min;
    addLessonCards(s.lesson, stats);
    // 具体错题留给下一课热身引用；易混点累计进 weak（「老朋友」）
    var rc = s.runner.recap(); rc.at = Date.now(); store.last = rc;
    Object.keys(rc.tags).forEach(function (t) { store.weak[t] = (store.weak[t] || 0) + rc.tags[t]; if (!store.weakSrc[t]) store.weakSrc[t] = s.lesson.id; });
    save();
    W.__ko.recap = rc;
    var ev = stats.events, evText = Object.keys(ev).map(function (k) { return ({ hint: '提示', reveal: '给答案', requeue: '重出', slowdown: '放慢', speedup: '加速', challenge: '挑战题', quizFail: '小测补救', quizPass: '小测通过', focus: '换讲法+专项练', shadowBad: '跟读重练', rushed: '提醒别急', matchWrong: '配对试错', skipTeach: '跳过讲解', setSummary: '阶段小结', typeHint: '听写看提示' }[k] || k) + '×' + ev[k]; }).join('，');
    await teacher(s, ['下课！这节课用了约 ' + min + ' 分钟。']);
    var nextL = LESSONS.filter(function (l) { return l.no === s.lesson.no + 1; })[0];
    widget(s, el('div', { class: 'card endcard' },
      el('div', { class: 'stars' }, '★★★'.slice(0, stars) + '☆☆☆'.slice(0, 3 - stars)),
      el('div', null, '小测 ' + q.score + ' / ' + q.total + '，首次答对 ' + stats.firstTry + ' 题，首次答错 ' + stats.wrongFirst + ' 题'),
      evText ? el('small', null, '老师的分支：' + evText) : null,
      el('div', { class: 'hero-actions' }, nextL ? el('a', { class: 'btn primary', href: '#/lesson/' + nextL.id }, '下一课：' + nextL.title) : el('a', { class: 'btn primary', href: '#/exit' }, '入门 12 课完成！去做结业测验'),
        el('a', { class: 'btn', href: '#/review' }, '复习'), el('a', { class: 'btn', href: '#/' }, '目录'))));
    W.__ko.finished = { stars: stars, quiz: q, events: ev };
  }

  // ───────── 入学小测 ─────────
  var LESSON_OF_TAG = { 'eo-o': 'L1', 'eu-u': 'L1', 'o-u': 'L1', 'eo-eu': 'L1', 'a-eo': 'L1', 'y-glide': 'L6', 'w-glide': 'L7', 'wa-wo': 'L7', 'n-r': 'L2', 'lax-asp': 'L4', 'lax-tense': 'L5', 'asp-tense': 'L5', 'yeo-yo': 'L6', 'wa-wo': 'L7', 'jong-nasal': 'L8', 'jong-stop': 'L8', 'jong-none': 'L8', rule: 'L9', phrase: 'L10', particle: 'L11', copula: 'L12', subj: 'L12' };
  function renderPlacementIntro() {
    view.innerHTML = '';
    var prevRes = store.placement;
    view.appendChild(el('section', { class: 'card review placement', id: 'placementIntro' },
      el('h2', null, '入学小测（3～4 分钟）'),
      el('p', null, '目的：找出哪些课对你多余、哪些易混点是你的重点。分两部分：'),
      el('ul', null, el('li', null, '听辨（不需要认识韩文）：两个音一样吗？三个音里刚才那个是第几个？考 ㅓ/ㅗ、ㅡ/ㅜ、平音/送气/紧音、收音。'),
        el('li', null, '认读（可选）：看韩文选罗马音，不认识就点「不认识」，别猜。')),
      el('p', null, '结果会：① 建议哪些课可以「快速版」或跳过（你可以改）；② 把你听错的易混点预先记下，热身和讲到它时老师会先练。'),
      el('p', { class: 'note-muted' }, '小测题很少（每个易混点 1～2 题），所以很保守：只有听辨和认读全部做对，才会建议「跳过」某课；否则最多建议「快速版」。'),
      el('div', { class: 'hero-actions' },
        el('button', { class: 'btn primary', type: 'button', id: 'placeListenOnly', onclick: function () { startPlacement(false); } }, '我完全不认识韩文（只做听辨，约 2 分钟）'),
        el('button', { class: 'btn', type: 'button', id: 'placeFull', onclick: function () { startPlacement(true); } }, '我认识一些（听辨 + 认读，约 4 分钟）'),
        el('a', { class: 'btn ghost', href: '#/' }, prevRes ? '回目录（保留上次结果）' : '先不做，回目录'))));
  }
  function startPlacement(withRead) { ttsReady.then(function () { startPlacement0(withRead); }); }
  function startPlacement0(withRead) {
    // 没有任何韩语声音时听辨没法做：只做认读（否则会把「听不到」误判成易混点）
    var listen = TTS.hasVoice() ? PLACE.listen : [];
    if (!listen.length && !withRead) { renderPlacementIntro(); view.insertBefore(el('p', { class: 'novoice' }, '🔇 没检测到韩语语音，听辨部分没法做。可以先选「认识一些」只做认读，或者直接从第 1 课开始。'), view.firstChild); return; }
    var items = listen.concat(withRead ? PLACE.read : []);
    var quiz = listen.length ? [{ say: '听辨：每题会自动播放，可以点「再听一次」。凭感觉选，不用想太久。' }, { set: listen }] : [{ say: '没有韩语语音，这次只做认读。' }];
    if (withRead) quiz.push({ say: '认读：看韩文选罗马音。不认识就点「不认识」——猜对了反而会让建议不准。' }, { set: PLACE.read });
    var pseudo = { id: 'PLACE', no: 0, title: '入学小测', letters: [], exam: true, goals: ['找出重点和可以跳过的课'], stages: { quiz: quiz } };
    location.hash = '#/exam-run';
    openLesson(pseudo, { exam: 'placement', title: '入学小测', examItems: items });
  }
  var PLAN_ZH = { normal: '完整版', compress: '快速版', skip: '跳过' };
  async function finishPlacement(s, stats) {
    var r = C.scorePlacement(stats.items, s.examItems, KNOWS_JA), now = Date.now();
    store.placement = { at: now, tags: r.tags, tagN: r.tagN, read: r.read, readN: r.readN, why: r.why, focus: r.focus, plan: r.plan };
    // 预置易混点：记进 weak（老师会叫它「老朋友」）+ 错题本（字母学到时热身会考）
    Object.keys(r.tags).forEach(function (t) { store.weak[t] = Math.max(store.weak[t] || 0, r.tags[t]); store.weakSrc[t] = 'placement'; });
    r.wrongs.forEach(function (w) { if (!store.wrongBook.some(function (x) { return x.ko === w.ko; })) store.wrongBook.push({ ko: w.ko, t: 'listen', lesson: 'PLACE', tag: w.tag, n: 1, last: now }); srsFromWrong(w.ko, w.tag); });
    save();
    var weakNames = Object.keys(r.tags).map(function (t) { return C.TAG_ZH[t]; });
    var lOk = Object.keys(r.tagN).reduce(function (a, t) { return a + r.tagN[t] - (r.tags[t] || 0); }, 0), lN = Object.keys(r.tagN).reduce(function (a, t) { return a + r.tagN[t]; }, 0);
    await teacher(s, ['小测做完了：听辨 ' + lOk + '/' + lN + ' 题对。' + (weakNames.length ? '你的重点：' + weakNames.join('、') + '。讲到它们时我会先点名、热身先练。' : '听辨没有错，很好。'),
      (r.perfect ? '听辨和认读全对，有几课我建议直接跳过。' : '小测题少，我只在听辨和认读全对时才建议「跳过」，这次最多建议「快速版」。') + '下面是我对每课的建议，你可以直接改：']);
    var rows = el('div', { class: 'tag-table' }, Object.keys(r.tagN).map(function (t) { var bad = r.tags[t] || 0;
      return el('div', { class: 'tt-row' + (bad ? ' bad' : ''), 'data-tag': t }, el('b', null, C.TAG_ZH[t]), el('span', null, (r.tagN[t] - bad) + '/' + r.tagN[t]), el('small', null, bad ? '重点' : '✓')); }));
    var sel = {};
    var planRows = el('div', { class: 'plan-rows' }, LESSONS.filter(function (L) { return r.plan[L.id] && (r.plan[L.id] !== 'normal' || r.why[L.id]); }).map(function (L) {
      var v = r.plan[L.id], box = el('select', { 'data-lesson': L.id, onchange: function (ev) { sel[L.id] = ev.target.value; } },
        ['normal'].concat(L.letters.length ? ['compress'] : [], ['skip']).map(function (o) { return el('option', { value: o, selected: o === v }, PLAN_ZH[o]); }));
      sel[L.id] = v;
      return el('div', { class: 'plan-row' }, el('b', null, '第 ' + L.no + ' 课'), el('span', null, L.title), box, el('small', null, r.why[L.id] || ''));
    }));
    widget(s, el('div', { class: 'card placement-result', id: 'placementResult' }, el('div', { class: 'ct-title' }, '听辨结果'), rows, el('div', { class: 'ct-title' }, '每课建议（可改）'), planRows));
    W.__ko.finished = { exam: 'placement', result: r };
    s.dock.innerHTML = '';
    s.dock.appendChild(el('button', { class: 'btn primary', type: 'button', id: 'applyPlan', onclick: function () {
      Object.keys(sel).forEach(function (id) { var L = lessonById(id); if (sel[id] === 'skip') { if (!store.done[id]) skipLesson(L, true); store.plan[id] = 'skip'; } else store.plan[id] = sel[id]; });
      save(); location.hash = '#/';
    } }, '按这个计划开始'));
  }

  // ───────── 结业测验 ─────────
  function startExit() {
    var items = C.buildExit(EXIT, C.rngFrom(Date.now() & 0xffff));
    var part = function (k) { return items.filter(function (x) { return x.sec === k; }); };
    var pseudo = { id: 'EXIT', no: 0, title: '结业测验', letters: [], exam: true, goals: ['入门出口检查'], stages: { quiz: [
      { say: '结业测验 4 部分，约 6 分钟，不给提示，做完出「弱项报告」。' },
      { say: 'A. 认读 20 个音节（含收音、紧音、复合元音），选罗马音。' }, { set: part('A') },
      { say: 'B. 听辨 10 组最小对立，三选一。' }, { set: part('B') },
      { say: 'C. 实际读音：写法和读音不一样的词。' }, { set: part('C') },
      { say: 'D. 最后一题：不看提示写出自我介绍。' }, { set: part('D') }] } };
    location.hash = '#/exam-run';
    openLesson(pseudo, { exam: 'exit', title: '结业测验', examItems: items });
  }
  async function finishExit(s, stats) {
    var rep = C.scoreExit(stats.items, EXIT), SEC = { A: '认读 20 个音节', B: '最小对立听辨', C: '实际读音（连音、鼻音化）', D: '3 句自我介绍' };
    var byId = {}; s.examItems.forEach(function (it) { byId[it.id] = it; });
    var weakTags = Object.keys(rep.tags).sort(function (a, b) { return rep.tags[b] - rep.tags[a]; });
    store.exit = { at: Date.now(), pass: rep.pass, sections: {}, tags: rep.tags };
    Object.keys(rep.sections).forEach(function (k) { var x = rep.sections[k]; store.exit.sections[k] = { ok: x.ok, n: x.n, pass: x.pass }; });
    weakTags.forEach(function (t) { if (CON[t] && !CON[t].same) C.srsAdd(store.srs, 'contrast', t, Date.now(), 0); store.weak[t] = (store.weak[t] || 0) + rep.tags[t]; if (!store.weakSrc[t]) store.weakSrc[t] = 'EXIT'; });
    save();
    await teacher(s, [rep.pass ? '结业测验全部达标！入门阶段完成。' : '结业测验做完了。没达标的部分不用慌，下面是你的弱项报告：']);
    widget(s, el('div', { class: 'card exit-report', id: 'exitReport' }, el('div', { class: 'ct-title' }, '你的弱项报告'),
      Object.keys(rep.sections).map(function (k) { var x = rep.sections[k];
        var ex = x.wrong.slice(0, 4).map(function (r) { var it = byId[r.id] || {};
          if (it.t === 'free') return '还缺：' + C.checkFree(it, r.pick).missing.join('、');
          if (it.t === 'choice') return it.ko + ' 你选了 ' + r.pick + '（应为 ' + it.ans + '）';
          return C.mistakeText({ ko: r.ko, pick: r.pick, t: r.t }); });
        return el('div', { class: 'ex-sec' + (x.pass ? ' ok' : ' bad'), 'data-sec': k }, el('b', null, k + '. ' + SEC[k]), el('span', null, x.ok + '/' + x.n + (x.pass ? ' ✓' : ' ✗') + '（要求 ≥ ' + Math.round(x.need * 100) + '%' + (x.excused ? '；平音/送气音听错 ' + x.excused + ' 题不计入' : '') + '）'),
          ex.length ? el('small', null, ex.join('；')) : null); }),
      weakTags.length ? el('div', { class: 'ex-weak' }, el('b', null, '弱项（按错的次数）：'), weakTags.slice(0, 6).map(function (t) { var L = lessonById(LESSON_OF_TAG[t]);
        return el('div', null, C.TAG_ZH[t] + ' 错 ' + rep.tags[t] + ' 次', L ? [' → ', el('a', { href: '#/lesson/' + L.id }, '回看第 ' + L.no + ' 课')] : null); }),
        el('small', null, '这些易混对已加入今天的复习卡。')) : el('div', null, '没有明显弱项。')));
    W.__ko.finished = { exam: 'exit', report: rep };
    s.dock.innerHTML = ''; s.dock.appendChild(el('a', { class: 'btn primary', href: '#/', id: 'exitBack' }, '回目录'));
  }

  // ───────── 复习页：间隔重复复习卡 + 错题本 ─────────
  var KIND_ZH = { letter: '字母', jong: '收音', word: '词', chunk: '整句', contrast: '易混对', syl: '音节' };
  function cardLabel(id, c) {
    if (c.kind === 'letter') return c.key + ' ' + (LETTERS[c.key] && LETTERS[c.key].sample || '');
    if (c.kind === 'jong') return '收音 ' + c.key;
    if (c.kind === 'contrast') return (CON[c.key] && CON[c.key].title || c.key).split('：')[0];
    return c.key;
  }
  function renderReview() {
    view.innerHTML = '';
    var now = Date.now(), ids = Object.keys(store.srs), plan = planToday(), due = plan.today;
    var byKind = {}; due.forEach(function (id) { var k = store.srs[id].kind; byKind[k] = (byKind[k] || 0) + 1; });
    var soon = ids.filter(function (id) { var d = store.srs[id].due; return d > now && d <= now + 7 * C.DAY; }).length;
    var boxes = [1, 2, 3, 4, 5].map(function (b) { return ids.filter(function (id) { return store.srs[id].box === b; }).length; });
    var sec = el('section', { class: 'card review srs', id: 'srsSection' },
      el('h2', null, '复习卡'),
      el('p', { class: 'due-line', id: 'dueLine' }, ids.length ? el('b', null, '今天到期 ' + due.length + ' 张 · 约 ' + plan.minutes + ' 分钟') : '还没有复习卡。学完一课（或在目录里点「我会了，跳过」）后，这课的核心词、整句和易混对会变成复习卡。',
        due.length ? '（' + Object.keys(byKind).map(function (k) { return KIND_ZH[k] + ' ' + byKind[k]; }).join(' · ') + '）' : '', ids.length ? '　未来 7 天还有 ' + soon + ' 张到期。' : ''),
      plan.deferred.length ? el('p', { class: 'backlog', id: 'backlogLine' }, '⚠ 积压 ' + plan.due.length + ' 张，超过每日上限 ' + plan.max + ' 张：今天只练最易错的 ' + due.length + ' 张，其余 ' + plan.deferred.length + ' 张开始复习时自动顺延到后几天（不算答错、不降盒）。') : null,
      ids.length ? el('div', { class: 'boxes' }, boxes.map(function (n, i) { return el('div', { class: 'box' }, el('b', null, n), el('small', null, '第 ' + (i + 1) + ' 盒 · ' + ['1 天', '3 天', '7 天', '14 天', '30 天'][i])); })) : null,
      ids.length ? el('p', null, el('small', null, '规则（Leitner 5 盒）：第一次就答对 → 升一盒，下次间隔 1→3→7→14→30 天；答错 → 回第 1 盒，10 分钟后再出。每课只有 3～5 张核心卡 + 易混对；每天最多 ' + C.SRS_DAILY + ' 张，积压时先练最易错的。课前热身也会先抽到期的卡。')) : null,
      due.length ? el('div', { class: 'hero-actions' }, el('button', { class: 'btn primary', type: 'button', id: 'startSrs', onclick: startSrsReview }, '开始今日复习（' + due.length + ' 张）')) : null,
      ids.length ? el('div', { class: 'chips', id: 'srsList' }, ids.slice().sort(function (a, b) { return store.srs[a].due - store.srs[b].due; }).slice(0, 40).map(function (id) {
        var c = store.srs[id];
        return el('span', { class: 'chip' + (c.due <= now ? ' due' : ''), 'data-card': id, 'data-due': c.due }, el('b', null, cardLabel(id, c)), ' ', el('small', null, KIND_ZH[c.kind] + ' · 第 ' + c.box + ' 盒 · ' + fmtDue(c.due)));
      })) : null);
    view.appendChild(sec);

    var wb = store.wrongBook.slice().sort(function (a, b) { return b.n - a.n || b.last - a.last; });
    var sec1 = el('section', { class: 'card review' }, el('h2', null, '错题本（' + wb.length + '）'),
      wb.length ? el('div', { class: 'chips' }, wb.map(function (w) { return el('span', { class: 'chip' }, el('b', null, w.ko), ' ', el('small', null, (/^[가-힣]+$/.test(w.ko) ? rr(w.ko) + ' · ' : '') + '错 ' + w.n + ' 次' + (w.tag ? ' · ' + (C.TAG_ZH[w.tag] || w.tag) : '')), ' ', playBtn(w.ko)); })) : el('p', null, '还没有错题。上课时第一次答错的题会自动进来（同时变成马上到期的复习卡）。'),
      wb.length ? el('div', { class: 'hero-actions' }, el('button', { class: 'btn', type: 'button', onclick: startWrongReview }, '开始错题复习'), el('button', { class: 'btn', type: 'button', onclick: function () { if (confirm('清空错题本？')) { store.wrongBook = []; save(); renderReview(); } } }, '清空')) : null);
    view.appendChild(sec1);
    view.appendChild(el('section', { class: 'card review' }, el('h2', null, '设置与数据'),
      el('p', null, '发音来源：' + ({ mp3: '✅ ' + TTS.voiceName(), speech: '✅ 浏览器语音 ' + TTS.voiceName() + '（没找到预生成音频）', none: '❌ 没有（显示罗马音和口型说明）' })[TTS.source()]),
      el('button', { class: 'btn', type: 'button', onclick: function () { if (confirm('清除全部学习进度？')) { localStorage.removeItem(KEY); store = load(); renderReview(); } } }, '清除全部进度')));
  }
  function startSrsReview() {
    var plan = planToday(), now = Date.now();
    var deferred = plan.deferred.length ? C.srsDefer(store.srs, plan.deferred, now) : 0; // 积压保护：其余顺延，不滚雪球
    if (deferred) save();
    var items = srsItems(plan.today, Math.max(learnedUpTo(), 1), Math.random, plan.today.length);
    if (!items.length) { renderReview(); return; }
    var pseudo = { id: 'SRS', no: 0, title: '今日复习', letters: [], goals: ['把今天的复习卡做一遍'], stages: { independent: [{ say: '今日复习 ' + items.length + ' 张，约 ' + plan.minutes + ' 分钟。第一次就答对的卡升一盒、过几天再见；答错的 10 分钟后再出。' + (deferred ? '积压的另外 ' + deferred + ' 张我顺延到后几天了。' : '') }, { set: items }] } };
    location.hash = '#/review-run'; document.body.classList.add('in-lesson');
    openLesson(pseudo, { review: true, title: '今日复习' });
  }
  function startWrongReview() {
    var items = store.wrongBook.slice(0, 8).map(function (w, i) {
      var c = /^[가-힣]+$/.test(w.ko) ? C.confusables(w.ko) : [];
      if (c.length) return { t: i % 2 ? 'read' : 'listen', ko: w.ko, opts: [w.ko].concat(C.shuffle(c, Math.random).slice(0, 2)) };
      if (lookup(w.ko) && /^[가-힣]+$/.test(w.ko)) return { t: 'type', ko: w.ko };
      return null;
    }).filter(Boolean);
    var pseudo = { id: 'REVIEW', no: 0, title: '错题复习', letters: [], goals: ['把错题本里的题重新做对'], stages: { independent: [{ say: '错题复习：答对一次，错题次数减一，减到 0 就从错题本移除。' }, { set: items }] } };
    location.hash = '#/review-run';
    document.body.classList.add('in-lesson');
    openLesson(pseudo, { review: true, title: '错题复习' });
  }

  // ───────── 启动 ─────────
  initHeader();
  var ttsReady = TTS.init(); ttsReady.then(function (has) { voiceBanner(has); });
  TTS.onChange(voiceBanner);
  W.addEventListener('hashchange', function () { if (location.hash === '#/review-run' || location.hash === '#/exam-run') return; route(); });
  if (location.hash === '#/review-run') location.hash = '#/review'; else if (location.hash === '#/exam-run') location.hash = '#/'; else route();
})();
