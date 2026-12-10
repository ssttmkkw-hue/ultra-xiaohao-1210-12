/* 页面：课程目录 / 课堂 / 复习。上课流程由 core.js 的 Runner 驱动，这里只负责渲染和交互。 */
(function () {
  'use strict';
  var W = window, H = W.KOHangul, C = W.KOCore, TTS = W.KOTTS, CL = W.KOCloud;
  var LETTERS = W.KO_LETTERS, WORDS = W.KO_WORDS, LESSONS = W.KO_LESSONS, CATALOG = W.KO_CATALOG, P = W.KO_PERSONA, CON = W.KO_CONTRASTS, CHUNKS = W.KO_CHUNKS;
  var params = new URLSearchParams(location.search);
  var FAST = params.has('fast');           // 测试用：去掉打字动画和等待
  var KEY = 'koux12.v1';
  var KNOWS_JA = P.learner.knows.indexOf('ja') >= 0;
  var store = load();
  var session = null;
  var view = document.getElementById('view');

  // ───────── 存储 ─────────
  function defaults() { return { done: {}, current: null, wrongBook: [], cards: {}, settings: { mode: 'script', model: 'qwen-plus' } }; }
  function load() {
    try { var s = JSON.parse(localStorage.getItem(KEY) || '{}'); var d = defaults(); Object.keys(d).forEach(function (k) { if (s[k] == null) s[k] = d[k]; }); return s; }
    catch (e) { return defaults(); }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* 隐私模式等：不保存也能上课 */ } }
  function addWrong(item, lessonId, tag) {
    if (['listen', 'read', 'build', 'word', 'type'].indexOf(item.t) < 0) return;
    var w = store.wrongBook.filter(function (x) { return x.ko === item.ko; })[0];
    if (w) { w.n++; w.last = Date.now(); if (tag) w.tag = tag; }
    else store.wrongBook.push({ ko: item.ko, t: item.t, lesson: lessonId, tag: tag || null, n: 1, last: Date.now() });
    save();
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
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function lessonById(id) { return LESSONS.filter(function (l) { return l.id === id; })[0]; }
  function gone(s) { return !session || session !== s || s.aborted; }

  var AVATAR = '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="31" fill="#ffe3c7"/><path d="M9 30 Q10 5 32 5 Q54 5 55 30 Q50 15 32 15 Q14 15 9 30Z" fill="#2f2b36"/><circle cx="23" cy="33" r="3.2" fill="#2f2b36"/><circle cx="41" cy="33" r="3.2" fill="#2f2b36"/><path d="M24 43 Q32 50 40 43" stroke="#c4473a" stroke-width="3" fill="none" stroke-linecap="round"/><circle cx="17" cy="41" r="4" fill="#f4a9a9" opacity=".55"/><circle cx="47" cy="41" r="4" fill="#f4a9a9" opacity=".55"/></svg>';

  // ───────── 发音 ─────────
  function play(text, opts) {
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
  function initHeader() {
    var mode = document.getElementById('teacherMode'), model = document.getElementById('modelSel');
    mode.value = store.settings.mode; model.value = store.settings.model;
    model.hidden = store.settings.mode !== 'cloud';
    mode.addEventListener('change', function () {
      store.settings.mode = mode.value; model.hidden = mode.value !== 'cloud'; save();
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
    try { W.speechSynthesis && W.speechSynthesis.cancel(); } catch (e) { }
    var h = location.hash.replace(/^#\/?/, '');
    var m = h.match(/^lesson\/(L\d+)/);
    document.body.classList.toggle('in-lesson', !!m);
    if (m && lessonById(m[1])) return openLesson(lessonById(m[1]));
    if (h === 'review') return renderReview();
    renderCatalog();
  }

  // ───────── 目录 ─────────
  function renderCatalog() {
    view.innerHTML = '';
    var doneCount = LESSONS.filter(function (l) { return store.done[l.id]; }).length;
    var next = LESSONS.filter(function (l) { return !store.done[l.id]; })[0] || LESSONS[LESSONS.length - 1];
    var resume = store.current && lessonById(store.current.id) && !store.done[store.current.id] ? lessonById(store.current.id) : next;
    var hero = el('section', { class: 'hero' },
      el('div', { class: 'hero-teacher', html: AVATAR }),
      el('div', { class: 'hero-text' },
        el('h1', null, '韩语入门 · 和韩老师一节一节学'),
        el('p', null, '给 kk 的课：中文讲解，会日语的地方用日语对照。每课 10～15 分钟，按「热身 → 导入 → 讲解 → 示范 → 引导练习 → 独立练习 → 小测 → 收尾」走。'),
        el('div', { class: 'hero-actions' },
          el('a', { class: 'btn primary', href: '#/lesson/' + resume.id }, (store.current && store.current.id === resume.id ? '继续上课：' : '开始：') + '第 ' + resume.no + ' 课'),
          el('a', { class: 'btn', href: '#/review' }, '错题本 / 复习卡' + (store.wrongBook.length ? '（' + store.wrongBook.length + '）' : ''))),
        el('div', { class: 'progress-line' }, el('span', { style: 'width:' + Math.round(doneCount / CATALOG.length * 100) + '%' })),
        el('small', null, '已完成 ' + doneCount + ' / ' + CATALOG.length + ' 课（前 5 课已做成可交互课件，6～12 课为规划）')));
    var list = el('section', { class: 'catalog' });
    CATALOG.forEach(function (c) {
      var L = c.ready ? lessonById(c.id) : c, d = store.done[c.id];
      var card = el(c.ready ? 'a' : 'div', { class: 'lesson-card' + (c.ready ? '' : ' planned') + (d ? ' done' : ''), href: c.ready ? '#/lesson/' + c.id : null },
        el('div', { class: 'lc-head' }, el('span', { class: 'lc-no' }, '第 ' + L.no + ' 课'),
          el('span', { class: 'lc-status' }, c.ready ? (d ? '★★★'.slice(0, d.stars) + '☆☆☆'.slice(0, 3 - d.stars) + ' ' + d.score + '/' + d.total : (store.current && store.current.id === c.id ? '进行中' : (L.minutes + ' 分钟'))) : '规划中')),
        el('h3', null, L.title),
        el('ul', null, L.goals.map(function (g) { return el('li', null, g); })));
      list.appendChild(card);
    });
    view.appendChild(hero); view.appendChild(el('h2', { class: 'sec' }, '课程目录')); view.appendChild(list);
  }

  // ───────── 课堂 ─────────
  function openLesson(lesson, opts) {
    opts = opts || {};
    view.innerHTML = '';
    var stageBar = el('ol', { class: 'stages' }, C.STAGES.map(function (s) { return el('li', { 'data-stage': s }, C.STAGE_NAMES[s]); }));
    var chat = el('div', { class: 'chat', id: 'chat', 'aria-live': 'polite' });
    var dockBtns = el('div', { class: 'dock-btns', id: 'dockBtns' });
    var askInput = el('input', { id: 'askInput', type: 'text', placeholder: '随时问老师，比如：ㅓ 和 ㅗ 到底哪里不一样？', autocomplete: 'off' });
    var askForm = el('form', { class: 'ask', onsubmit: function (ev) { ev.preventDefault(); var q = askInput.value.trim(); if (!q) return; askInput.value = ''; ask(q); } },
      askInput, el('button', { class: 'btn', type: 'submit' }, '问老师'));
    var head = el('div', { class: 'lesson-head' },
      el('a', { class: 'back', href: '#/' }, '← 目录'),
      el('div', { class: 'lh-title' }, el('small', null, opts.title ? '' : '第 ' + lesson.no + ' 课'), el('b', null, opts.title || lesson.title)),
      el('span', { class: 'timer', id: 'timer' }, ''));
    view.appendChild(el('div', { class: 'classroom' }, head, opts.review ? null : stageBar, chat, el('div', { class: 'dock' }, dockBtns, askForm)));

    var rng = C.rngFrom(Date.now() & 0xffff);
    var ctx = { letters: LETTERS, words: WORDS, contrasts: CON, persona: P, rng: rng, knowsJa: KNOWS_JA,
      reviewItems: opts.review ? null : C.buildReview(store.wrongBook, lesson.no, LESSONS, WORDS, rng, 3),
      allowedLetters: C.allowedLetters(LESSONS, lesson.no) };
    var runner = new C.Runner(lesson, ctx);
    var s = session = { lesson: lesson, runner: runner, chat: chat, dock: dockBtns, stageBar: stageBar, t0: Date.now(), cloudFails: 0, history: [], unit: null, review: !!opts.review };
    W.__ko = { session: s, runner: runner };
    var tick = setInterval(function () { if (gone(s)) return clearInterval(tick); var m = Math.floor((Date.now() - s.t0) / 60000), sec = Math.floor((Date.now() - s.t0) / 1000) % 60; var t = document.getElementById('timer'); if (t) t.textContent = '⏱ ' + m + ':' + (sec < 10 ? '0' : '') + sec; }, 1000);

    var saved = store.current;
    if (!opts.review && saved && saved.id === lesson.id && saved.stage && C.STAGES.indexOf(saved.stage) > 0 && !store.done[lesson.id]) {
      teacher(s, ['上次学到「' + C.STAGE_NAMES[saved.stage] + '」。从哪里开始？']).then(function () {
        choice(s, [['从「' + C.STAGE_NAMES[saved.stage] + '」继续', function () { runner.seekStage(saved.stage); loop(s); }], ['从头开始', function () { loop(s); }]]);
      });
    } else loop(s);
  }

  function setStage(s, stage) {
    if (s.review) return;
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
      if (!('ontouchstart' in W)) b.focus({ preventScroll: true });
    });
  }
  function choice(s, opts) {
    s.dock.innerHTML = '';
    opts.forEach(function (o) { s.dock.appendChild(el('button', { class: 'btn', type: 'button', onclick: function () { s.dock.innerHTML = ''; o[1](); } }, o[0])); });
  }

  // ───────── 各类讲解单元 ─────────
  async function renderUnit(s, u) {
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
        if (KNOWS_JA && L.ja) await teacher(s, [L.ja + '。'], { ja: true });
        await waitContinue(s);
        return;
      }
      case 'compose':
        if (lines.length) await teacher(s, lines);
        widget(s, composeCard(u.pairs));
        await waitContinue(s);
        return;
      case 'contrast': {
        var c = CON[u.id];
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
        await teacher(s, ['送你一句「今日一句」，整句先听先模仿，不用拆字母：']);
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
  async function playSeq(list) { for (var i = 0; i < list.length; i++) { if (!session) return; await play(list[i]); await sleep(250); } }

  function letterCard(L) {
    var rows = [['口型', L.mouth], ['中文近似', L.zh]];
    if (KNOWS_JA) rows.push(['日语对照', L.ja]);
    rows.push(['易错', L.trap], ['字形', L.shape]);
    return el('div', { class: 'card letter-card' },
      el('div', { class: 'lc-top' }, el('div', { class: 'glyph' }, L.ch),
        el('div', null, el('div', { class: 'rr' }, L.rr ? L.rr : '（开头不发音）'), L.name ? el('div', { class: 'name' }, '名称 ' + L.name) : null,
          el('div', { class: 'ipa' }, '[' + L.ipa + ']'), playBtn(L.sample, '🔊 ' + L.sample), ' ', playBtn(L.sample, '🐢 慢速', { slow: true }))),
      el('dl', null, rows.map(function (r) { return [el('dt', null, r[0]), el('dd', null, r[1])]; })));
  }
  function composeCard(pairs) {
    return el('div', { class: 'card compose' }, pairs.map(function (p) {
      var syl = H.compose(p[0], p[1], ''), d = LETTERS[p[1]], vertical = /[ㅏㅓㅣ]/.test(p[1]);
      return el('div', { class: 'cmp-row' }, el('span', { class: 'jamo' }, p[0]), '+', el('span', { class: 'jamo' }, p[1]), '=',
        el('span', { class: 'block ' + (vertical ? 'v' : 'h') }, syl), el('span', { class: 'rr' }, rr(syl)), playBtn(syl),
        el('small', null, vertical ? '元音竖着 → 写右边' : '元音横着 → 写下面'));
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
      var x = WORDS[w] || {};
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
  var T_LABEL = { listen: '听音选字', read: '看字选罗马音', build: '拼读组合', word: '组词', match: '配对', shadow: '跟读自评', type: '听写', poll: '想一想' };

  function exercise(s, u) {
    return new Promise(function (resolve) {
      var item = u.item, t0 = Date.now(), finished = false;
      var hasVoice = TTS.hasVoice();
      var head = el('div', { class: 'ex-head' }, el('span', { class: 'tag' }, MODE_LABEL[u.mode] || ''), ' ', T_LABEL[item.t], item.easy ? el('span', { class: 'tag easy' }, '已简化') : null, item.challenge ? el('span', { class: 'tag hard' }, '挑战') : null,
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
        if (!res.correct && item.t !== 'poll' && item.t !== 'shadow') {
          var attempts = s.runner.cur ? s.runner.cur.attempts : 1;
          if (!s.review && attempts === 1) addWrong(item, s.lesson.id, res.diag && res.diag.tag); // 只记第一次答错
          if (s.review && res.done) addWrong(item, s.lesson.id, null);                          // 复习时又错：次数 +1
        }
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
      var w = WORDS[item.ko];

      if (item.t === 'poll') {
        prompt.appendChild(el('div', { class: 'q' }, item.q));
        body.appendChild(el('div', { class: 'opts' }, item.opts.map(function (o, i) { return el('button', { class: 'opt', type: 'button', 'data-i': i, onclick: function () { submit(i, o.text); } }, o.text); })));
        return;
      }
      if (item.t === 'listen') {
        prompt.appendChild(el('div', { class: 'q' }, hasVoice ? '听音，选出你听到的字' : '（无声音）按罗马音和口型说明选字：'));
        prompt.appendChild(playBtn(item.ko, '🔊 再听一次', { note: false })); prompt.appendChild(playBtn(item.ko, '🐢', { slow: true, note: false }));
        if (!hasVoice) prompt.appendChild(el('div', { class: 'novoice inline' }, TTS.describe(item.ko, LETTERS, KNOWS_JA)));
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
        prompt.appendChild(el('div', { class: 'q' }, '听写：用罗马音或韩文写下来' + (w ? '（意思：' + w.zh + '）' : '')));
        prompt.appendChild(playBtn(item.ko, '🔊 再听一次', { note: false })); prompt.appendChild(playBtn(item.ko, '🐢', { slow: true, note: false }));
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
        var sel = { c: null, v: null };
        var preview = el('div', { class: 'build-preview' }, '?');
        function refresh() { preview.textContent = sel.c && sel.v ? H.compose(sel.c, sel.v, '') : (sel.c || '') + (sel.v || '') || '?'; ok.disabled = !(sel.c && sel.v); }
        function row(list, key) {
          return el('div', { class: 'tiles' }, list.map(function (j) {
            return el('button', { class: 'tile', type: 'button', ['data-' + key]: j, onclick: function (ev) {
              sel[key] = j; [].forEach.call(ev.target.parentNode.children, function (x) { x.classList.toggle('sel', x === ev.target); }); refresh();
              if (sel.c && sel.v) play(H.compose(sel.c, sel.v, ''), { note: false });
            } }, j);
          }));
        }
        var ok = el('button', { class: 'btn primary', type: 'button', 'data-confirm': 1, disabled: true, onclick: function () { var syl = H.compose(sel.c, sel.v, ''); submit(syl, syl + '（' + rr(syl) + '）'); } }, '确定');
        body.appendChild(el('div', { class: 'build' }, el('div', { class: 'lbl' }, '辅音'), row(item.cs, 'c'), el('div', { class: 'lbl' }, '元音'), row(item.vs, 'v'), el('div', { class: 'build-out' }, preview, ok)));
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
        var left = item.order, right = C.shuffle(item.pairs.map(function (k) { return item.by === 'rr' ? rr(k) : (WORDS[k] || {}).zh; }), Math.random);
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
        var sys = CL.systemPrompt({ lesson: s.lesson, letters: LETTERS, words: WORDS, allowed: C.allowedLetters(LESSONS, s.lesson.no || 5), unitDesc: unitDesc(s) });
        var msgs = [{ role: 'system', content: sys }].concat(s.history.slice(-4), [{ role: 'user', content: q }]);
        var reply = await CL.chat({ model: store.settings.model, messages: msgs, temperature: 0.4, max_tokens: 300 });
        think.remove(); if (gone(s)) return;
        s.cloudFails = 0; s.history.push({ role: 'user', content: q }, { role: 'assistant', content: reply });
        await teacher(s, [reply], { tag: '云端 AI', tagCls: 'cloud' });
        return;
      } catch (e) {
        think.remove(); if (gone(s)) return;
        cloudFailed(s, e);
      }
    }
    var a = C.scriptedAnswer(q, P);
    await teacher(s, [a.text], { tag: '脚本老师', tagCls: 'script' });
    if (a.contrast && CON[a.contrast]) widget(s, contrastCard(CON[a.contrast]));
  }
  function cloudFailed(s, e) {
    s.cloudFails++;
    sysNote('☁️ 云端 AI 没连上（' + (e && e.message || '未知错误') + '），这次由脚本老师回答。');
    if (s.cloudFails >= 2) { setMode('script'); sysNote('云端连续失败 2 次，已自动切回脚本老师。网络恢复后可以在右上角再切回去。'); }
  }
  async function cloudFeedback(s, item, value, res) {
    try {
      var sys = CL.systemPrompt({ lesson: s.lesson, letters: LETTERS, words: WORDS, allowed: C.allowedLetters(LESSONS, s.lesson.no || 5), unitDesc: unitDesc(s) });
      var diag = res.diag ? res.diag.text : res.lines.join(' ');
      var msg = '学生在听写题里听到一个词（正确答案：' + item.ko + '，罗马音 ' + rr(item.ko) + '），输入了「' + value + '」。规则诊断：' + diag +
        (res.done ? '\n这是第二次答错，可以说出答案并解释。' : '\n这是第一次答错：只指出错在哪个部位并给一个发音提示，不要说出完整答案。') + '\n请用 1～2 句话给出针对性的反馈。';
      var reply = await CL.chat({ model: store.settings.model, messages: [{ role: 'system', content: sys }, { role: 'user', content: msg }], temperature: 0.3, max_tokens: 200 });
      if (gone(s)) return;
      s.cloudFails = 0;
      await teacher(s, [reply], { tag: '云端 AI', tagCls: 'cloud' });
    } catch (e) { if (!gone(s)) cloudFailed(s, e); }
  }

  // ───────── 下课 ─────────
  async function finish(s, stats) {
    var min = Math.max(1, Math.round((Date.now() - s.t0) / 60000));
    if (s.review) {
      await teacher(s, ['复习完成。错题本还剩 ' + store.wrongBook.length + ' 题。']);
      s.dock.innerHTML = ''; s.dock.appendChild(el('a', { class: 'btn primary', href: '#/review' }, '回复习页'));
      return;
    }
    var q = stats.quiz || { score: 0, total: 1 };
    var ratio = q.score / q.total, stars = ratio >= 0.95 ? 3 : ratio >= C.PASS ? 2 : 1;
    var prev = store.done[s.lesson.id];
    if (!prev || prev.stars <= stars) store.done[s.lesson.id] = { stars: stars, score: q.score, total: q.total, minutes: min, at: Date.now() };
    store.current = null;
    s.lesson.letters.forEach(function (ch) { if (!store.cards[ch]) store.cards[ch] = { box: 1, due: Date.now() }; });
    save();
    var ev = stats.events, evText = Object.keys(ev).map(function (k) { return ({ hint: '提示', reveal: '给答案', requeue: '重出', slowdown: '放慢', speedup: '加速', challenge: '挑战题', quizFail: '小测补救', quizPass: '小测通过', focus: '换讲法+专项练', shadowBad: '跟读重练', rushed: '提醒别急', matchWrong: '配对试错' }[k] || k) + '×' + ev[k]; }).join('，');
    await teacher(s, ['下课！这节课用了约 ' + min + ' 分钟。']);
    var nextL = LESSONS.filter(function (l) { return l.no === s.lesson.no + 1; })[0];
    widget(s, el('div', { class: 'card endcard' },
      el('div', { class: 'stars' }, '★★★'.slice(0, stars) + '☆☆☆'.slice(0, 3 - stars)),
      el('div', null, '小测 ' + q.score + ' / ' + q.total + '，首次答对 ' + stats.firstTry + ' 题，首次答错 ' + stats.wrongFirst + ' 题'),
      evText ? el('small', null, '老师的分支：' + evText) : null,
      el('div', { class: 'hero-actions' }, nextL ? el('a', { class: 'btn primary', href: '#/lesson/' + nextL.id }, '下一课：' + nextL.title) : el('span', null, '前 5 课完成！6～12 课在规划中。'),
        el('a', { class: 'btn', href: '#/review' }, '错题本'), el('a', { class: 'btn', href: '#/' }, '目录'))));
    W.__ko.finished = { stars: stars, quiz: q, events: ev };
  }

  // ───────── 复习页：错题本 + 复习卡 ─────────
  function renderReview() {
    view.innerHTML = '';
    var wb = store.wrongBook.slice().sort(function (a, b) { return b.n - a.n || b.last - a.last; });
    var tagName = { 'eo-o': 'ㅓ/ㅗ', 'eu-u': 'ㅡ/ㅜ', 'o-u': 'ㅗ/ㅜ', 'eo-eu': 'ㅓ/ㅡ', 'lax-asp': '平音/送气', 'lax-tense': '平音/紧音', 'asp-tense': '送气/紧音', 'n-r': 'ㄴ/ㄹ', 'silent-ieung': 'ㅇ', other: '其他' };
    var sec1 = el('section', { class: 'card review' }, el('h2', null, '错题本（' + wb.length + '）'),
      wb.length ? el('div', { class: 'chips' }, wb.map(function (w) { return el('span', { class: 'chip' }, el('b', null, w.ko), ' ', el('small', null, rr(w.ko) + ' · 错 ' + w.n + ' 次' + (w.tag ? ' · ' + (tagName[w.tag] || w.tag) : '')), ' ', playBtn(w.ko)); })) : el('p', null, '还没有错题。上课时第一次答错的题会自动进来。'),
      wb.length ? el('div', { class: 'hero-actions' }, el('button', { class: 'btn primary', type: 'button', onclick: startWrongReview }, '开始错题复习'), el('button', { class: 'btn', type: 'button', onclick: function () { if (confirm('清空错题本？')) { store.wrongBook = []; save(); renderReview(); } } }, '清空')) : null);
    view.appendChild(sec1);

    // 复习卡（简易 Leitner：记得 → 升一盒，间隔 0/1/2/4/7 天；没记住 → 回第 1 盒）
    var due = Object.keys(store.cards).filter(function (k) { return store.cards[k].due <= Date.now(); });
    var all = Object.keys(store.cards);
    var sec2 = el('section', { class: 'card review' }, el('h2', null, '复习卡（字母）'), el('p', null, all.length ? '已学 ' + all.length + ' 个字母，今天到期 ' + due.length + ' 张。点卡片翻面。' : '学完一课后，这课的字母会变成复习卡。'));
    var holder = el('div', { class: 'flash-holder' }); sec2.appendChild(holder);
    function showCard(i) {
      holder.innerHTML = '';
      if (i >= due.length) { holder.appendChild(el('p', null, due.length ? '今天的卡复习完了。' : '')); return; }
      var ch = due[i], L = LETTERS[ch], flipped = false;
      var face = el('button', { class: 'flash', type: 'button', onclick: function () { flipped = !flipped; face.classList.toggle('back', flipped); if (flipped) play(L.sample); } },
        el('div', { class: 'front' }, ch), el('div', { class: 'backside' }, el('b', null, (L.rr || '不发音') + '　' + L.sample), el('div', null, L.cue), KNOWS_JA ? el('small', null, L.ja) : null));
      var box = store.cards[ch];
      holder.appendChild(face);
      holder.appendChild(el('div', { class: 'hero-actions' },
        el('button', { class: 'btn', type: 'button', onclick: function () { box.box = 1; box.due = Date.now(); save(); showCard(i + 1); } }, '没记住'),
        el('button', { class: 'btn primary', type: 'button', onclick: function () { box.box = Math.min(5, box.box + 1); box.due = Date.now() + [0, 0, 1, 2, 4, 7][box.box] * 864e5; save(); showCard(i + 1); } }, '记得')));
    }
    showCard(0);
    view.appendChild(sec2);
    view.appendChild(el('section', { class: 'card review' }, el('h2', null, '设置与数据'),
      el('p', null, '韩语语音：' + (TTS.hasVoice() ? '✅ ' + TTS.voiceName() : '❌ 没有（显示罗马音和口型说明）')),
      el('button', { class: 'btn', type: 'button', onclick: function () { if (confirm('清除全部学习进度？')) { localStorage.removeItem(KEY); store = load(); renderReview(); } } }, '清除全部进度')));
  }
  function startWrongReview() {
    var items = store.wrongBook.slice(0, 8).map(function (w, i) {
      var c = C.confusables(w.ko);
      return c.length ? { t: i % 2 ? 'read' : 'listen', ko: w.ko, opts: [w.ko].concat(C.shuffle(c, Math.random).slice(0, 2)) } : { t: 'type', ko: w.ko };
    });
    var pseudo = { id: 'REVIEW', no: 0, title: '错题复习', letters: [], goals: ['把错题本里的题重新做对'], stages: { independent: [{ say: '错题复习：答对一次，错题次数减一，减到 0 就从错题本移除。' }, { set: items }] } };
    location.hash = '#/review-run';
    document.body.classList.add('in-lesson');
    openLesson(pseudo, { review: true, title: '错题复习' });
  }

  // ───────── 启动 ─────────
  initHeader();
  TTS.init().then(function (has) { voiceBanner(has); });
  TTS.onChange(voiceBanner);
  W.addEventListener('hashchange', function () { if (location.hash === '#/review-run') return; route(); });
  if (location.hash === '#/review-run') location.hash = '#/review'; else route();
})();
