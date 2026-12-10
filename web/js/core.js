/* 上课引擎（无 DOM）：把一课的课件展开成「老师动作」序列，处理答题、分支和统计。
 * 网页 app.js 和模拟器 sim/simulate.js 用的是同一份代码——模拟出来的分支就是网页上真实会走的分支。
 *
 * 分支（research/02-lesson-template.md）：
 *   答错一次  → hint：指出错的部位（辅音/元音/顺序/音节数）+ 口型提示，重听重试，不给答案
 *   答错两次  → reveal：给答案 + 对比说明；该题稍后重出（requeue）
 *   连错 3 题 → slowdown：停下来放一张对比卡，剩下的题选项减到 2 个
 *   太快且对  → speedup：引导练习连续 4 题又快又准，跳过剩余引导题；独立练习全对则加挑战题
 *   太快且错  → rushed：不到 1 秒就选错，提醒先听完
 *   小测 <75% → quizFail：错题以引导模式重做一遍（8 题允许错 2 题）
 *   同一易混点本课错满 3 次 → focus：换一种讲法（对比卡 alt）+ 3 道二选一专项小练
 */
(function (root) {
  'use strict';
  var H = root.KOHangul || (typeof require !== 'undefined' ? require('./hangul.js') : null);
  var STAGES = ['warmup', 'intro', 'teach', 'demo', 'guided', 'independent', 'quiz', 'wrapup'];
  var STAGE_NAMES = { warmup: '热身', intro: '导入', teach: '讲解', demo: '示范', guided: '引导练习', independent: '独立练习', quiz: '小测', wrapup: '收尾' };
  var MODE_OF = { warmup: 'review', intro: 'check', teach: 'check', demo: 'check', guided: 'guided', independent: 'independent', quiz: 'quiz', wrapup: 'check' };
  var FAST_MS = 2500, RUSH_MS = 900, PASS = 0.75, FOCUS_AT = 3;

  function rngFrom(seed) { // mulberry32
    var a = (seed >>> 0) || 1;
    return function () { a |= 0; a = a + 0x6d2b79f5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function shuffle(arr, rng) { var a = arr.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function pickOne(arr, rng) { return arr[Math.floor(rng() * arr.length)]; }
  function fill(tpl, v) { return String(tpl).replace(/\{(\w+)\}/g, function (_, k) { return v[k] != null ? v[k] : ''; }); }

  var VOWEL_CONTRAST = { 'ㅓㅗ': 'eo-o', 'ㅗㅓ': 'eo-o', 'ㅡㅜ': 'eu-u', 'ㅜㅡ': 'eu-u', 'ㅗㅜ': 'o-u', 'ㅜㅗ': 'o-u', 'ㅓㅡ': 'eo-eu', 'ㅡㅓ': 'eo-eu' };
  function contrastFor(a, b) {
    if (!a || !b) return null;
    if (VOWEL_CONTRAST[a + b]) return VOWEL_CONTRAST[a + b];
    var pa = H.PHONATION[a], pb = H.PHONATION[b];
    if (pa && pb && pa.place === pb.place && pa.kind !== pb.kind) return [pa.kind, pb.kind].sort(function (x, y) { return ['lax', 'aspirated', 'tense'].indexOf(x) - ['lax', 'aspirated', 'tense'].indexOf(y); }).join('-').replace('aspirated', 'asp');
    if ((a === 'ㄴ' && b === 'ㄹ') || (a === 'ㄹ' && b === 'ㄴ')) return 'n-r';
    if (a === 'ㅇ' || b === 'ㅇ') return 'silent-ieung';
    return 'other';
  }

  /* 一道题考的是什么（标签），用于统计错因、模拟学生、选补救对比卡 */
  function itemTags(item) {
    var tags = {};
    var opts = item.opts || item.tiles || [];
    if (item.t === 'listen' || item.t === 'read') {
      opts.forEach(function (o) { if (o === item.ko) return; var d = H.diff(o, item.ko); if (!d || d.lengthMismatch) return;
        if (d.jung) tags[contrastFor(d.jung[0], d.jung[1])] = 1; if (d.cho) tags[contrastFor(d.cho[0], d.cho[1])] = 1; });
    } else if (item.t === 'build') {
      var t = H.decompose(item.ko);
      (item.vs || []).forEach(function (v) { if (v !== t.jung) { var c = contrastFor(v, t.jung); if (c !== 'other') tags[c] = 1; } });
      (item.cs || []).forEach(function (c0) { if (c0 !== t.cho) { var c = contrastFor(c0, t.cho); if (c !== 'other') tags[c] = 1; } });
    } else if (item.t === 'word') {
      var target = H.syllables(item.ko);
      (item.tiles || []).forEach(function (tl) { if (target.indexOf(tl) >= 0) return;
        target.forEach(function (s) { var d = H.diff(tl, s); if (d && !d.lengthMismatch && (!!d.cho + !!d.jung + !!d.jong) === 1) { if (d.jung) tags[contrastFor(d.jung[0], d.jung[1])] = 1; if (d.cho) tags[contrastFor(d.cho[0], d.cho[1])] = 1; } }); });
    } else if (item.t === 'type') {
      // 听写：把这个词里每个可能混淆的字母都算上
      H.syllables(item.ko).forEach(function (s) { var d = H.decompose(s);
        if (/[ㅓㅗ]/.test(d.jung)) tags['eo-o'] = 1; if (/[ㅡㅜ]/.test(d.jung)) tags['eu-u'] = 1;
        var p = H.PHONATION[d.cho]; if (p && p.place !== 'glottal') tags[p.kind === 'lax' ? 'lax-asp' : p.kind === 'tense' ? 'lax-tense' : 'lax-asp'] = 1; });
    }
    delete tags.other; delete tags['null'];
    return Object.keys(tags);
  }

  /* 生成易混淆的变体（自动出复习题、挑战题、减少选项时用） */
  var VSWAP = { 'ㅓ': ['ㅗ', 'ㅡ'], 'ㅗ': ['ㅓ', 'ㅜ'], 'ㅜ': ['ㅡ', 'ㅗ'], 'ㅡ': ['ㅜ', 'ㅓ'], 'ㅏ': ['ㅓ'], 'ㅣ': ['ㅡ'] };
  function confusables(ko, allowed) {
    var syl = H.syllables(ko), out = [];
    syl.forEach(function (s, i) {
      var d = H.decompose(s), variants = [];
      (VSWAP[d.jung] || []).forEach(function (v) { variants.push(H.compose(d.cho, v, d.jong)); });
      var p = H.PHONATION[d.cho];
      if (p && H.SERIES[p.place]) H.SERIES[p.place].forEach(function (c) { if (c && c !== d.cho) variants.push(H.compose(c, d.jung, d.jong)); });
      if (d.cho === 'ㄴ') variants.push(H.compose('ㄹ', d.jung, d.jong)); if (d.cho === 'ㄹ') variants.push(H.compose('ㄴ', d.jung, d.jong));
      variants.forEach(function (v) {
        if (allowed && !H.jamoSet(v).every(function (j) { return allowed[j]; })) return;
        var w = syl.slice(); w[i] = v; out.push(w.join(''));
      });
    });
    return out.filter(function (x, i) { return x !== ko && out.indexOf(x) === i; });
  }

  function normalizeTyped(s) { return String(s || '').trim().toLowerCase().replace(/[\s\-'’.·]/g, ''); }

  /* ───────── 纠错诊断：学生答案和正确答案差在哪 ───────── */
  function diagnose(item, answer, ctx) {
    var L = ctx.letters, P = ctx.persona, pick = answer, ko = item.ko;
    function cueOf(j) { return (L[j] && L[j].cue) || ''; }
    if (item.t === 'type') {
      var raw = String(answer || '').trim(), isHangul = /[가-힣]/.test(raw);
      if (isHangul) { pick = raw.replace(/\s/g, ''); }
      else {
        var n = normalizeTyped(raw), cands = confusables(ko);
        var hit = cands.filter(function (c) { return normalizeTyped(H.romanize(c)) === n; })[0];
        if (hit) pick = hit;
        else {
          var target = normalizeTyped(H.romanize(ko)), i = 0;
          while (i < n.length && n[i] === target[i]) i++;
          var detail = n.length < target.length && target.indexOf(n) === 0 ? '好像少写了后面一部分。' : i === 0 ? '开头就不一样，' : '前 ' + i + ' 个字母对了，从「' + (n[i] || '…') + '」开始不对。';
          return { part: 'type', tag: null, text: fill(P.hint.type, { detail: detail }) };
        }
      }
    }
    var d = H.diff(pick, ko);
    if (!d) return { part: 'none', tag: null, text: '' };
    if (d.lengthMismatch) return { part: 'length', tag: null, text: fill(P.hint.length, { n: H.syllables(ko).length }) };
    var sortedA = H.syllables(pick).slice().sort().join(''), sortedB = H.syllables(ko).slice().sort().join('');
    if (sortedA === sortedB) return { part: 'order', tag: null, text: P.hint.order };
    if (d.jung && !d.cho) { var tg = contrastFor(d.jung[0], d.jung[1]);
      return { part: 'vowel', tag: tg, wrong: d.jung[0], right: d.jung[1], text: fill(P.hint.vowel, { pick: d.jung[0], pickCue: cueOf(d.jung[0]) }) }; }
    if (d.cho && !d.jung) { var tc = contrastFor(d.cho[0], d.cho[1]);
      return { part: 'cho', tag: tc, wrong: d.cho[0], right: d.cho[1], text: fill(P.hint.cho, { pick: d.cho[0], pickCue: cueOf(d.cho[0]) }) }; }
    return { part: 'both', tag: contrastFor(d.jung && d.jung[0], d.jung && d.jung[1]), text: P.hint.both };
  }

  function revealText(item, diag, ctx) {
    var L = ctx.letters, C = ctx.contrasts, P = ctx.persona;
    var right = diag && diag.right, cue = right && L[right] ? right + ' ' + L[right].cue : '';
    var c = diag && diag.tag && C[diag.tag], tip = '';
    if (c) tip = (ctx.knowsJa && c.ja) ? c.ja : c.lines[0];
    if (!cue) { var w = ctx.words[item.ko]; cue = w ? '意思是「' + w.zh + '」' : '再听一遍'; }
    return fill(P.reveal, { ko: item.ko, rr: H.romanize(item.ko), cue: cue, tip: tip });
  }

  /* ───────── Runner ───────── */
  function Runner(lesson, ctx) {
    this.lesson = lesson; this.ctx = ctx; this.rng = ctx.rng || Math.random;
    this.knowsJa = ctx.knowsJa !== false; ctx.knowsJa = this.knowsJa;
    this.units = []; // 扁平化的步骤
    var self = this;
    STAGES.forEach(function (st) { (lesson.stages[st] || []).forEach(function (step) { self.units.push({ stage: st, step: step }); }); });
    this.pos = 0; this.pending = []; this.set = null; this.cur = null;
    this.stats = { items: [], events: {}, byTag: {}, wrongFirst: 0, firstTry: 0, quiz: null, startedAt: Date.now() };
    this.streakWrong = 0; this.streakFast = 0; this.recentTags = []; this.tagCount = {}; this.focused = {}; this.focusDue = null;
  }
  Runner.prototype.event = function (name) { this.stats.events[name] = (this.stats.events[name] || 0) + 1; };
  Runner.prototype.stageIndex = function () { var u = this.units[Math.min(this.pos, this.units.length - 1)]; return u ? STAGES.indexOf(u.stage) : 0; };
  Runner.prototype.seekStage = function (stage) { // 断点续学：跳到某段开头
    for (var i = 0; i < this.units.length; i++) if (this.units[i].stage === stage) { this.pos = i; this.set = null; this.pending = []; return true; }
    return false;
  };

  Runner.prototype.prepareItem = function (item, mode) {
    var it = JSON.parse(JSON.stringify(item));
    if (it.opts) it.opts = shuffle(it.opts, this.rng);
    if (it.tiles) it.tiles = shuffle(it.tiles, this.rng);
    if (it.t === 'match') it.order = shuffle(it.pairs, this.rng);
    it.tags = itemTags(item);
    return { item: it, mode: mode, attempts: 0, ms: [], firstCorrect: null };
  };

  Runner.prototype.startSet = function (u) {
    var mode = MODE_OF[u.stage], self = this, items = u.step.set;
    if (u.step.review != null) { items = this.ctx.reviewItems || []; mode = 'review'; if (!items.length) return false; }
    this.set = { stage: u.stage, mode: mode, queue: items.map(function (it) { return self.prepareItem(it, mode); }), done: [], easy: false, requeued: {}, total: items.length };
    return true;
  };

  Runner.prototype.next = function () {
    if (this.pending.length) return this.pending.shift();
    if (this.set) {
      if (this.set.queue.length) {
        var e = this.set.queue.shift(); this.cur = e;
        if (this.set.easy && e.item.opts && e.item.opts.length > 2) this.easify(e.item);
        return { kind: 'ex', stage: this.set.stage, mode: this.set.mode, item: e.item, n: this.set.done.length + 1, total: this.set.total };
      }
      var fin = this.finishSet(); // finishSet 自己决定 this.set：清空 / 保留（挑战题）/ 换成补救题
      if (fin) return fin;
      return this.next();
    }
    if (this.pos >= this.units.length) return { kind: 'end', stats: this.stats };
    var u = this.units[this.pos++], s = u.step;
    if (s.set || s.review != null) {
      if (s.review != null) this.pending.push({ kind: 'say', stage: u.stage, lines: [this.ctx.reviewItems && this.ctx.reviewItems.length ? this.ctx.persona.review : this.ctx.persona.reviewEmpty] });
      if (this.startSet(u)) return this.next();
      return this.next();
    }
    var base = { stage: u.stage, lines: s.say ? [].concat(s.say) : [], ja: !!s.ja, play: s.play };
    if (s.card) return Object.assign(base, { kind: 'card', letter: s.card });
    if (s.compose) return Object.assign(base, { kind: 'compose', pairs: s.compose });
    if (s.contrast) return Object.assign(base, { kind: 'contrast', id: s.contrast });
    if (s.words) return Object.assign(base, { kind: 'words', words: s.words });
    if (s.table3) return Object.assign(base, { kind: 'table3' });
    if (s.summary) return Object.assign(base, { kind: 'summary', points: s.summary });
    if (s.chunk) return Object.assign(base, { kind: 'chunk', ko: s.chunk });
    return Object.assign(base, { kind: 'say' });
  };

  Runner.prototype.easify = function (item) { // 放慢后：只留正确答案 + 最近最常错的那类干扰项
    var ds = item.opts.filter(function (o) { return o !== item.ko; }), recent = this.recentTags.slice(-4);
    var best = ds.filter(function (o) { var d = H.diff(o, item.ko); if (!d || d.lengthMismatch) return false;
      var tg = d.jung ? contrastFor(d.jung[0], d.jung[1]) : d.cho ? contrastFor(d.cho[0], d.cho[1]) : null; return recent.indexOf(tg) >= 0; })[0] || ds[0];
    item.opts = shuffle([item.ko, best], this.rng); item.easy = true;
  };

  /* 学生作答。value：listen/read/word/build/type → 字符串；shadow → 'good'|'ok'|'bad'；poll → 选项序号；match → {wrongs:n} */
  Runner.prototype.answer = function (value, meta) {
    var e = this.cur, P = this.ctx.persona; meta = meta || {};
    if (!e) return null;
    var item = e.item, mode = e.mode, ms = meta.ms || 0;
    e.attempts++; e.ms.push(ms);
    var res = { correct: false, retry: false, done: false, lines: [], play: null, branch: [] };

    if (item.t === 'poll') { var o = item.opts[value] || item.opts[0]; res.correct = true; res.done = true; res.lines.push(o.reply); this.record(e, true); this.afterItem(e, true, ms, res); return res; }
    if (item.t === 'shadow') {
      res.correct = true; res.done = true;
      if (value === 'bad' && e.attempts === 1) {
        var d0 = H.decompose(H.syllables(item.ko)[0]), L = this.ctx.letters;
        var cueTxt = [d0.cho !== 'ㅇ' && L[d0.cho] ? d0.cho + '：' + L[d0.cho].cue : '', L[d0.jung] ? d0.jung + '：' + L[d0.jung].cue : ''].filter(Boolean).join('；');
        res.lines.push(fill(P.shadowBad, { cue: cueTxt })); res.play = { text: item.ko, slow: true }; res.retry = true; res.done = false; res.branch.push('shadowBad'); this.event('shadowBad');
        return res;
      }
      res.lines.push(P.shadowOk); this.record(e, value !== 'bad', { self: value }); this.afterItem(e, true, ms, res); return res;
    }
    if (item.t === 'match') {
      var ok = !value || !value.wrongs; res.correct = ok; res.done = true;
      if (!ok) { this.event('matchWrong'); }
      res.lines.push(ok ? pickOne(P.praise, this.rng).replace(/\{ko\}.*$/, '全部配对正确。') : '配完了。错过 ' + value.wrongs + ' 次，没关系，配对本来就是在试。');
      this.record(e, ok); this.afterItem(e, ok, ms, res); return res;
    }

    var correct = item.t === 'type' ? this.checkTyped(item, value) : value === item.ko;
    res.correct = correct;
    var vars = { ko: item.ko, rr: H.romanize(item.ko) };
    if (correct) {
      res.done = true;
      var praise = e.attempts > 1 ? pickOne(P.praiseAfterHint, this.rng) : pickOne(P.praise, this.rng);
      res.lines.push(fill(praise, vars));
      if (e.attempts === 1) this.record(e, true);
      this.afterItem(e, e.attempts === 1, ms, res);
      return res;
    }
    // ── 答错 ──
    var diag = diagnose(item, value, this.ctx); res.diag = diag;
    if (diag.tag) {
      this.stats.byTag[diag.tag] = (this.stats.byTag[diag.tag] || 0) + 1; this.recentTags.push(diag.tag);
      this.tagCount[diag.tag] = (this.tagCount[diag.tag] || 0) + 1;
      if (this.tagCount[diag.tag] >= FOCUS_AT && !this.focused[diag.tag] && this.ctx.contrasts[diag.tag] && this.ctx.contrasts[diag.tag].alt) this.focusDue = diag.tag;
    }
    if (e.attempts === 1) this.record(e, false, { tag: diag.tag, pick: value });
    if (ms && ms < RUSH_MS && e.attempts === 1) { res.lines.push('先别急，听完整再选。'); res.branch.push('rushed'); this.event('rushed'); }

    if (mode === 'quiz') {
      res.done = true; res.lines.push(pickOne(P.quizWrong, this.rng)); this.afterItem(e, false, ms, res); return res;
    }
    var maxTries = 2; // 第一次错给提示，第二次错给答案
    if (e.attempts < maxTries) {
      res.retry = true; res.lines.push(diag.text || P.hint.generic); res.play = { text: item.ko }; res.branch.push('hint'); this.event('hint');
      if (e.attempts === 1) this.afterItem(e, false, ms, res, true);
      return res;
    }
    res.done = true; res.lines.push(revealText(item, diag, this.ctx)); res.play = { text: item.ko }; res.branch.push('reveal'); this.event('reveal'); res.reveal = item.ko;
    this.afterItem(e, false, ms, res);
    if ((mode === 'guided' || mode === 'independent') && !this.set.requeued[item.ko + item.t]) {
      this.set.requeued[item.ko + item.t] = 1; this.set.total++;
      var again = this.prepareItem(item, mode); again.isRequeue = true;
      this.set.queue.splice(Math.min(2, this.set.queue.length), 0, again);
      res.lines.push(P.requeue); res.branch.push('requeue'); this.event('requeue');
    }
    return res;
  };

  Runner.prototype.checkTyped = function (item, value) {
    var raw = String(value || '').trim();
    if (/[가-힣]/.test(raw)) return raw.replace(/\s/g, '') === item.ko;
    return normalizeTyped(raw) === normalizeTyped(H.romanize(item.ko));
  };

  Runner.prototype.record = function (e, firstOk, extra) {
    if (e.recorded) return; e.recorded = true; e.firstOk = firstOk;
    var rec = { t: e.item.t, ko: e.item.ko, stage: this.set ? this.set.stage : '', mode: e.mode, ok: firstOk, tags: e.item.tags, requeue: !!e.isRequeue };
    if (extra) Object.assign(rec, extra);
    this.stats.items.push(rec);
    if (firstOk) this.stats.firstTry++; else this.stats.wrongFirst++;
  };

  /* 题与题之间的节奏控制：连错放慢、太快加速 */
  Runner.prototype.afterItem = function (e, firstOk, ms, res, midItem) {
    var set = this.set, P = this.ctx.persona, C = this.ctx.contrasts;
    if (!set) return;
    if (!midItem) set.done.push(e);
    if (e.counted) return; e.counted = true;
    if (set.mode === 'quiz' || e.item.t === 'poll' || e.item.t === 'shadow') return;
    if (!firstOk) { this.streakWrong++; this.streakFast = 0; }
    else { this.streakWrong = 0; if (ms && ms < FAST_MS) this.streakFast++; else this.streakFast = 0; }

    if (this.streakWrong >= 3 && (set.mode === 'guided' || set.mode === 'independent' || set.mode === 'review')) {
      this.streakWrong = 0;
      var tags = this.recentTags.slice(-4), count = {}, best = null;
      tags.forEach(function (t) { count[t] = (count[t] || 0) + 1; if (!best || count[t] > count[best]) best = t; });
      this.pending.push({ kind: 'say', stage: set.stage, lines: P.slowdown, branch: 'slowdown' });
      if (best && C[best]) this.pending.push({ kind: 'contrast', stage: set.stage, id: best, lines: [] });
      this.pending.push({ kind: 'say', stage: set.stage, lines: [P.slowdownAfter] });
      set.easy = true; res.branch.push('slowdown'); this.event('slowdown');
    }
    // 同一个易混点反复错：换讲法 + 专项小练（插到本组练习最前面）
    if (this.focusDue && set.mode !== 'quiz' && set.mode !== 'check') {
      var tag = this.focusDue, c = this.ctx.contrasts[tag]; this.focusDue = null; this.focused[tag] = true;
      var drill = this.drillItems(tag);
      if (drill.length) {
        this.pending.push({ kind: 'say', stage: set.stage, lines: [fill(P.focus, { title: c.title, n: this.tagCount[tag] })], branch: 'focus' });
        this.pending.push({ kind: 'contrast', stage: set.stage, id: tag, alt: true, lines: [] });
        this.pending.push({ kind: 'say', stage: set.stage, lines: [P.focusDrill] });
        var self2 = this;
        set.queue = drill.map(function (d) { var x = self2.prepareItem(d, set.mode); x.isRequeue = true; return x; }).concat(set.queue);
        set.total += drill.length; res.branch.push('focus'); this.event('focus');
      }
    }
    if (set.mode === 'guided' && !set.remedial && this.streakFast >= 4 && set.queue.length > 0) {
      var skipped = set.queue.filter(function (q) { return !q.isRequeue; }).length;
      set.queue = set.queue.filter(function (q) { return q.isRequeue; }); this.streakFast = 0;
      if (skipped) { this.pending.push({ kind: 'say', stage: set.stage, lines: [P.speedup], branch: 'speedup' }); res.branch.push('speedup'); this.event('speedup'); this.stats.skipped = (this.stats.skipped || 0) + skipped; }
    }
  };

  Runner.prototype.finishSet = function () {
    var set = this.set, P = this.ctx.persona, self = this;
    this.set = null;
    if (set.mode === 'independent' && !set.challenged) {
      var allOk = set.done.every(function (d) { return d.firstOk !== false; });
      var fast = set.done.filter(function (d) { return d.ms[0] && d.ms[0] < FAST_MS; }).length >= set.done.length / 2;
      var ch = allOk && fast ? this.challengeItem() : null;
      if (ch) { set.challenged = true; set.queue.push(this.prepareItem(ch, 'independent')); set.total++; this.event('challenge'); this.set = set;
        return { kind: 'say', stage: set.stage, lines: [P.challenge], branch: 'challenge' }; }
    }
    if (set.remedial) return { kind: 'say', stage: 'quiz', lines: [P.quizRetryDone] };
    if (set.mode !== 'quiz') return null;
    var score = set.done.filter(function (d) { return d.firstOk; }).length, total = set.done.length, pass = score / total >= PASS;
    var wrong = set.done.filter(function (d) { return !d.firstOk; });
    this.stats.quiz = { score: score, total: total, pass: pass, wrong: wrong.map(function (d) { return { t: d.item.t, ko: d.item.ko, tags: d.item.tags }; }) };
    var out = { kind: 'quizResult', stage: 'quiz', score: score, total: total, pass: pass, wrong: this.stats.quiz.wrong,
      lines: [pass ? fill(P.quizPass, { score: score, total: total, comment: pickOne(P.quizPassComment, this.rng) }) : fill(P.quizFail, { score: score, total: total, need: Math.ceil(total * PASS) })] };
    if (pass) { this.event('quizPass'); return out; }
    this.event('quizFail');
    this.set = { stage: 'quiz', mode: 'guided', queue: wrong.map(function (d) { var x = self.prepareItem(d.item, 'guided'); x.isRemedial = true; return x; }), done: [], easy: false, requeued: {}, total: wrong.length, remedial: true };
    this.pending.push({ kind: 'say', stage: 'quiz', lines: ['我们一题一题来，这次有提示。'] });
    return out;
  };

  /* 专项小练：从对比卡的最小对立里挑 3 组已学字母能拼的，二选一听辨 */
  Runner.prototype.drillItems = function (tag) {
    var c = this.ctx.contrasts[tag], allowed = this.ctx.allowedLetters, rng = this.rng;
    var pairs = c.pairs.filter(function (p) { return !allowed || p.every(function (w) { return H.jamoSet(w).every(function (j) { return allowed[j]; }); }); });
    pairs = shuffle(pairs, rng).slice(0, 3);
    return pairs.map(function (p) { var ans = p[Math.floor(rng() * 2)]; return { t: 'listen', ko: ans, opts: shuffle(p, rng), drill: tag }; });
  };

  /* 挑战题：从本课词里挑一个，用最难的易混变体做 4 选 1 听力 */
  Runner.prototype.challengeItem = function () {
    var self = this, allowed = this.ctx.allowedLetters || null;
    var words = Object.keys(this.ctx.words).filter(function (w) { return self.ctx.words[w].L === self.lesson.no; });
    words = shuffle(words, this.rng);
    for (var i = 0; i < words.length; i++) {
      var c = confusables(words[i], allowed);
      if (c.length >= 3) return { t: 'listen', ko: words[i], opts: [words[i]].concat(shuffle(c, this.rng).slice(0, 3)), challenge: true };
    }
    return null;
  };

  /* 配对题：单次连线检查 */
  Runner.prototype.checkPair = function (item, ko, label) {
    var w = this.ctx.words[ko], right = item.by === 'rr' ? H.romanize(ko) : (w ? w.zh : '');
    var ok = right === label;
    if (ok) return { ok: true };
    return { ok: false, text: fill(this.ctx.persona.hint.match, { a: ko, b: label }), play: ko };
  };

  /* 从错题本生成热身题：自动配易混选项 */
  function buildReview(wrongBook, lessonNo, lessons, words, rng, n) {
    var allowed = allowedLetters(lessons, lessonNo - 1);
    var pool = (wrongBook || []).filter(function (w) { return w.ko && H.jamoSet(w.ko).every(function (j) { return allowed[j]; }); })
      .sort(function (a, b) { return (b.n || 1) - (a.n || 1) || (b.last || 0) - (a.last || 0); }).map(function (w) { return w.ko; });
    var prev = lessons.filter(function (l) { return l.no === lessonNo - 1; })[0];
    if (prev) (prev.stages.quiz || []).forEach(function (s) { (s.set || []).forEach(function (it) { if ((it.t === 'listen' || it.t === 'read') && pool.indexOf(it.ko) < 0) pool.push(it.ko); }); });
    var out = [];
    for (var i = 0; i < pool.length && out.length < n; i++) {
      var c = confusables(pool[i], allowed); if (c.length < 1) continue;
      out.push({ t: i % 2 ? 'read' : 'listen', ko: pool[i], opts: [pool[i]].concat(shuffle(c, rng).slice(0, 2)), review: true });
    }
    return out;
  }
  function allowedLetters(lessons, uptoNo) {
    var a = {}; lessons.forEach(function (l) { if (l.no <= uptoNo) l.letters.forEach(function (x) { a[x] = 1; }); }); return a;
  }

  /* 脚本老师回答提问 */
  function scriptedAnswer(q, persona) {
    var text = String(q || '');
    for (var i = 0; i < persona.faq.length; i++) {
      var f = persona.faq[i];
      if (f.keys.every(function (re) { return re.test(text); })) return { text: f.answer, contrast: f.contrast || null, matched: true };
    }
    return { text: persona.faqUnknown, matched: false };
  }

  var api = { PASS: PASS, STAGES: STAGES, STAGE_NAMES: STAGE_NAMES, FAST_MS: FAST_MS, Runner: Runner, rngFrom: rngFrom, shuffle: shuffle, fill: fill,
    itemTags: itemTags, confusables: confusables, diagnose: diagnose, contrastFor: contrastFor, buildReview: buildReview, allowedLetters: allowedLetters,
    scriptedAnswer: scriptedAnswer, normalizeTyped: normalizeTyped };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.KOCore = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
