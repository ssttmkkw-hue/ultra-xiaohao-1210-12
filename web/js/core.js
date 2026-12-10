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
  var FAST_MS = 2500, SLOW_MS = 9000, RUSH_MS = 900, PASS = 0.75, FOCUS_AT = 3;

  function rngFrom(seed) { // mulberry32
    var a = (seed >>> 0) || 1;
    return function () { a |= 0; a = a + 0x6d2b79f5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function shuffle(arr, rng) { var a = arr.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function pickOne(arr, rng) { return arr[Math.floor(rng() * arr.length)]; }
  function fill(tpl, v) { return String(tpl).replace(/\{(\w+)\}/g, function (_, k) { return v[k] != null ? v[k] : ''; }); }

  var VOWEL_CONTRAST = {};
  [['ㅓㅗ', 'eo-o'], ['ㅡㅜ', 'eu-u'], ['ㅗㅜ', 'o-u'], ['ㅓㅡ', 'eo-eu'], ['ㅕㅛ', 'yeo-yo'], ['ㅘㅝ', 'wa-wo'],
   ['ㅐㅔ', 'ae-e'], ['ㅒㅖ', 'ae-e'], ['ㅙㅞ', 'ae-e'], ['ㅙㅚ', 'ae-e'], ['ㅚㅞ', 'ae-e'],   // 读音相同（首尔话）：只能靠拼写
   ['ㅏㅑ', 'y-glide'], ['ㅓㅕ', 'y-glide'], ['ㅗㅛ', 'y-glide'], ['ㅜㅠ', 'y-glide'], ['ㅐㅒ', 'y-glide'], ['ㅔㅖ', 'y-glide'],
   ['ㅏㅘ', 'w-glide'], ['ㅓㅝ', 'w-glide'], ['ㅣㅟ', 'w-glide'], ['ㅜㅟ', 'w-glide'], ['ㅗㅘ', 'w-glide'], ['ㅜㅝ', 'w-glide'], ['ㅡㅢ', 'w-glide'], ['ㅣㅢ', 'w-glide'],
   ['ㅏㅓ', 'a-eo']].forEach(function (p) { VOWEL_CONTRAST[p[0]] = p[1]; VOWEL_CONTRAST[p[0][1] + p[0][0]] = p[1]; });
  /* 读音相同、只靠拼写区分的易混点：听音题里不能拿它们当干扰项 */
  var SAME_SOUND = { 'ae-e': 1 };
  var JONG_REP = { 'ㄱ': 'ㄱ', 'ㄲ': 'ㄱ', 'ㅋ': 'ㄱ', 'ㄴ': 'ㄴ', 'ㄷ': 'ㄷ', 'ㅅ': 'ㄷ', 'ㅆ': 'ㄷ', 'ㅈ': 'ㄷ', 'ㅊ': 'ㄷ', 'ㅌ': 'ㄷ', 'ㅎ': 'ㄷ', 'ㄹ': 'ㄹ', 'ㅁ': 'ㅁ', 'ㅂ': 'ㅂ', 'ㅍ': 'ㅂ', 'ㅇ': 'ㅇ' };
  function jongContrast(a, b) { // 收音的易混点（按代表音）
    var ra = a ? JONG_REP[a] : '', rb = b ? JONG_REP[b] : '';
    if (ra === undefined || rb === undefined) return 'other';
    if (!ra || !rb) return 'jong-none';
    if (ra === rb) return 'jong-same';
    if (/[ㄴㅁㅇ]/.test(ra) && /[ㄴㅁㅇ]/.test(rb)) return 'jong-nasal';
    if (/[ㄱㄷㅂ]/.test(ra) && /[ㄱㄷㅂ]/.test(rb)) return 'jong-stop';
    return 'jong-other';
  }
  var TAG_ZH = { 'eo-o': 'ㅓ/ㅗ', 'eu-u': 'ㅡ/ㅜ', 'o-u': 'ㅗ/ㅜ', 'eo-eu': 'ㅓ/ㅡ', 'a-eo': 'ㅏ/ㅓ', 'yeo-yo': 'ㅕ/ㅛ', 'wa-wo': 'ㅘ/ㅝ', 'ae-e': 'ㅐ/ㅔ 拼写',
    'y-glide': '有没有 y', 'w-glide': '有没有 w 滑音', 'lax-asp': '平音/送气音', 'lax-tense': '平音/紧音', 'asp-tense': '送气音/紧音', 'n-r': 'ㄴ/ㄹ', 'silent-ieung': 'ㅇ 不发音',
    'jong-nasal': '收音 ㄴ/ㅁ/ㅇ', 'jong-stop': '收音 ㄱ/ㄷ/ㅂ', 'jong-none': '有没有收音', 'jong-same': '收音拼写', 'jong-other': '收音', 'rule': '音变规则', 'phrase': '句子/用法', 'particle': '은/는', 'copula': '이에요/예요', 'subj': '이/가', other: '其他' };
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
        if (d.jung) tags[contrastFor(d.jung[0], d.jung[1])] = 1; if (d.cho) tags[contrastFor(d.cho[0], d.cho[1])] = 1; if (d.jong) tags[jongContrast(d.jong[0], d.jong[1])] = 1; });
    } else if (item.t === 'choice') {
      if (item.tag) tags[item.tag] = 1;
    } else if (item.t === 'build') {
      var t = H.decompose(item.ko);
      (item.vs || []).forEach(function (v) { if (v !== t.jung) { var c = contrastFor(v, t.jung); if (c !== 'other') tags[c] = 1; } });
      (item.cs || []).forEach(function (c0) { if (c0 !== t.cho) { var c = contrastFor(c0, t.cho); if (c !== 'other') tags[c] = 1; } });
      (item.js || []).forEach(function (j0) { if (j0 !== t.jong) tags[jongContrast(j0, t.jong)] = 1; });
    } else if (item.t === 'word') {
      var target = H.syllables(item.ko);
      (item.tiles || []).forEach(function (tl) { if (target.indexOf(tl) >= 0) return;
        target.forEach(function (s) { var d = H.diff(tl, s); if (d && !d.lengthMismatch && (!!d.cho + !!d.jung + !!d.jong) === 1) { if (d.jung) tags[contrastFor(d.jung[0], d.jung[1])] = 1; if (d.cho) tags[contrastFor(d.cho[0], d.cho[1])] = 1; if (d.jong) tags[jongContrast(d.jong[0], d.jong[1])] = 1; } }); });
    } else if (item.t === 'type') {
      // 听写：把这个词里每个可能混淆的字母都算上
      H.syllables(item.ko).forEach(function (s) { var d = H.decompose(s);
        if (/[ㅓㅗ]/.test(d.jung)) tags['eo-o'] = 1; if (/[ㅡㅜ]/.test(d.jung)) tags['eu-u'] = 1;
        if (/[ㅕㅛ]/.test(d.jung)) tags['yeo-yo'] = 1; if (/[ㅘㅝ]/.test(d.jung)) tags['wa-wo'] = 1;
        if (d.jong) tags[/[ㄴㅁㅇ]/.test(JONG_REP[d.jong] || '') ? 'jong-nasal' : /[ㄱㄷㅂ]/.test(JONG_REP[d.jong] || '') ? 'jong-stop' : 'jong-other'] = 1;
        var p = H.PHONATION[d.cho]; if (p && p.place !== 'glottal') tags[p.kind === 'lax' ? 'lax-asp' : p.kind === 'tense' ? 'lax-tense' : 'lax-asp'] = 1; });
    }
    delete tags.other; delete tags['null']; delete tags['jong-other']; delete tags['jong-same'];
    return Object.keys(tags);
  }

  /* 第 4 轮：这道题是不是「听平音/送气音」——合成音里词首平音本来就带气（ASR 把 51/155 个词首平音听成送气音），
   * 这类题在界面上附「看音调 + 手背测气」提示和对比卡，答错不计入小测通过线（core.quiz）和结业测验 B 的通过线。 */
  function isLaxAspListen(item) {
    if (!item || (item.t !== 'listen' && !(item.t === 'choice' && (item.pair || item.seq)))) return false;
    if (item.drill === 'lax-asp' || item.tag === 'lax-asp') return true;
    var opts = item.opts || [];
    return opts.some(function (o) { if (o === item.ko) return false; var d = H.diff(o, item.ko); return d && !d.lengthMismatch && d.cho && !d.jung && !d.jong && contrastFor(d.cho[0], d.cho[1]) === 'lax-asp'; });
  }

  /* 第 5 轮：平音/送气音提示里「▶ 交替听 X / Y」要播放的一对。X = 题干；Y = 只差词首平/送气的那个选项——
   * 但 Y 会被播放，所以必须是真词 / 常见音节、音频不可疑、和 X 同一个声音；否则退回对比卡里的现成真词对。 */
  function laxAspPair(item, contrasts) {
    var A = root.KO_AUDIO || {}, vo = function (x) { return ((A.overrides || {})[x] || {}).voice || A.voice; };
    var other = (item.opts || []).filter(function (o) { if (o === item.ko) return false; var d = H.diff(o, item.ko); return d && !d.lengthMismatch && d.cho && !d.jung && !d.jong && contrastFor(d.cho[0], d.cho[1]) === 'lax-asp'; })
      .filter(function (o) { return okForListen(o) && !audioSuspect(o) && !audioSuspect(item.ko) && vo(o) === vo(item.ko); })[0];
    return other ? [item.ko, other] : ((contrasts || root.KO_CONTRASTS)['lax-asp'].pairs[0]);
  }

  /* 生成易混淆的变体（自动出复习题、挑战题、减少选项时用） */
  var VSWAP = { 'ㅓ': ['ㅗ', 'ㅡ'], 'ㅗ': ['ㅓ', 'ㅜ'], 'ㅜ': ['ㅡ', 'ㅗ'], 'ㅡ': ['ㅜ', 'ㅓ'], 'ㅏ': ['ㅓ'], 'ㅣ': ['ㅡ'],
    'ㅕ': ['ㅛ', 'ㅓ'], 'ㅛ': ['ㅕ', 'ㅠ'], 'ㅠ': ['ㅛ', 'ㅜ'], 'ㅑ': ['ㅕ', 'ㅏ'], 'ㅐ': ['ㅏ'], 'ㅔ': ['ㅓ'],
    'ㅘ': ['ㅝ', 'ㅏ'], 'ㅝ': ['ㅘ', 'ㅓ'], 'ㅟ': ['ㅣ', 'ㅜ'], 'ㅢ': ['ㅡ', 'ㅣ'], 'ㅚ': ['ㅗ'], 'ㅙ': ['ㅘ'] };
  var JSWAP = { 'ㄴ': ['ㅁ', 'ㅇ'], 'ㅁ': ['ㄴ', 'ㅇ'], 'ㅇ': ['ㄴ', 'ㅁ'], 'ㄱ': ['ㅂ', 'ㄷ'], 'ㅂ': ['ㄱ', 'ㄷ'], 'ㄷ': ['ㄱ', 'ㅂ'], 'ㄹ': ['ㄴ', ''] };
  function confusables(ko, allowed) {
    var syl = H.syllables(ko), out = [];
    syl.forEach(function (s, i) {
      var d = H.decompose(s), variants = [];
      (VSWAP[d.jung] || []).forEach(function (v) { variants.push(H.compose(d.cho, v, d.jong)); });
      var p = H.PHONATION[d.cho];
      if (p && H.SERIES[p.place]) H.SERIES[p.place].forEach(function (c) { if (c && c !== d.cho) variants.push(H.compose(c, d.jung, d.jong)); });
      if (d.cho === 'ㄴ') variants.push(H.compose('ㄹ', d.jung, d.jong)); if (d.cho === 'ㄹ') variants.push(H.compose('ㄴ', d.jung, d.jong));
      if (d.jong && JSWAP[JONG_REP[d.jong]]) JSWAP[JONG_REP[d.jong]].forEach(function (j) { variants.push(H.compose(d.cho, d.jung, j)); });
      variants.forEach(function (v) {
        if (!v) return;
        if (allowed && !H.jamoSet(v).every(function (j) { return allowed[j]; })) return;
        var w = syl.slice(); w[i] = v; out.push(w.join(''));
      });
    });
    // 去掉同音的变体（옷/옫、개/게……），否则听音题会有两个正确答案
    var said = H.romanize(ko);
    return out.filter(function (x, i) { return x !== ko && out.indexOf(x) === i && H.romanize(x) !== said && !sameSound(x, ko); });
  }

  /* 第 4 轮：真词判断（课件例词 / 整句 / KO_LEX 常见词）。用途：**会被播放**的地方（对比卡交替播放、专项小练、
   * 结业测验 B、入学小测、拼读题预览）只用真词 / 常见音节——合成音读非词没人验证过（ASR 会把非词「纠正」成真词）。
   * 听音题的干扰项不播放（错题本、提示、揭晓都只播放正确答案），所以那里只是「优先真词」，不够就用非词补（第 5 轮）。 */
  var LEX = null;
  function lexicon() {
    if (LEX) return LEX; LEX = {};
    var add = function (k) { LEX[String(k).replace(/[\s.?!,]/g, '')] = 1; };
    [root.KO_WORDS, root.KO_CHUNKS].forEach(function (o) { Object.keys(o || {}).forEach(add); });
    (root.KO_LEX || []).forEach(add);
    return LEX;
  }
  function isReal(x) { return !!lexicon()[String(x || '').replace(/[\s.?!,]/g, '')]; }
  /* 常见音节：真词里出现过的音节 + 字母卡/收音卡的示范音节 + 纯元音（ㅇ+元音）。뫄、궈、붜 这类不在里面 */
  var SYL = null;
  function commonSyl(x) {
    if (!SYL) {
      SYL = {}; Object.keys(lexicon()).forEach(function (w) { H.syllables(w).forEach(function (y) { SYL[y] = 1; }); });
      [root.KO_LETTERS, root.KO_JONG].forEach(function (o) { Object.keys(o || {}).forEach(function (k) { if (o[k].sample) SYL[o[k].sample] = 1; }); });
    }
    return !!SYL[x] || (H.decompose(x) && H.decompose(x).cho === 'ㅇ' && !H.decompose(x).jong);
  }
  /* 听音题可用的干扰项：多音节必须是真词；单音节必须是常见音节 */
  function okForListen(x) { return H.syllables(x).length === 1 ? commonSyl(x) : isReal(x); }
  /* 第 4 轮：自动修复后仍可疑的音频（data/audio-manifest.js 的 suspect）：不拿它们当听音 / 听写题的题干 */
  function audioSuspect(x) { var A = root.KO_AUDIO; return !!(A && A.suspect && A.suspect.indexOf(String(x || '').trim()) >= 0); }
  /* 第 5 轮：平音/送气音错题「不计入过关线」有上限——至少一半的题（且 ≥ 1 题）必须计分，才给「过 / 没过」的结论。
   * 超出上限的那几道照常计分（不会出现「整张卷子都是这类题 → graded = 0 → 自动通过」）。 */
  function capExcused(n, excused) { var minGraded = Math.max(1, Math.ceil(n / 2)); return Math.max(0, Math.min(excused, n - minGraded)); }
  /* 最小对立对里选「播放哪一个当题干」：可疑音频不当题干（另一个当答案，可疑的那个只作按钮上的字） */
  function pairAnswer(p, rng) { var ok = p.filter(function (x) { return !audioSuspect(x); }); var c = ok.length ? ok : p; return c[Math.floor(rng() * c.length)]; }
  function realDistractors(ko, allowed) { return confusables(ko, allowed).filter(okForListen); }
  /* 听音题的选项（第 5 轮改回）：听音题只播放题干（正确答案），干扰项只是按钮上的字、从不播放——
   * 所以干扰项是不是非词不影响学生听到的声音。干扰项**优先**用真词 / 常见音节，不够再用非词补齐；
   * 只要有易混变体就出听音题。第 4 轮曾在「找不到真词干扰项」时改成看字选罗马音，把生成题里的听音题从约 81% 砍到约 7%（负优化），已撤回。
   * 返回 { t: 'listen', opts, nonOpts: 非词干扰项个数 }；没有任何易混变体 → null。 */
  function listenOrRead(ko, allowed, max, rng, extra) {
    var reals = realDistractors(ko, allowed), others = [];
    (extra || []).forEach(function (x) { if (x !== ko && reals.indexOf(x) < 0 && okForListen(x) && !sameSound(x, ko) && H.romanize(x) !== H.romanize(ko) && (!allowed || H.jamoSet(x).every(function (j) { return allowed[j]; }))) reals.push(x); });
    confusables(ko, allowed).forEach(function (x) { if (reals.indexOf(x) < 0) others.push(x); });
    var picked = shuffle(reals, rng).slice(0, max);
    var non = shuffle(others, rng).slice(0, max - picked.length);
    picked = picked.concat(non);
    if (!picked.length) return null;
    return { t: 'listen', opts: [ko].concat(picked), nonOpts: non.length };
  }

  /* 两个词读音是否相同：只差 ㅐ/ㅔ 这类首尔话已合并的元音 */
  function sameSound(a, b) {
    var A = H.syllables(a), B = H.syllables(b);
    if (A.length !== B.length) return false;
    for (var i = 0; i < A.length; i++) {
      if (A[i] === B[i]) continue;
      var x = H.decompose(A[i]), y = H.decompose(B[i]);
      if (x.cho !== y.cho || x.jong !== y.jong || !SAME_SOUND[contrastFor(x.jung, y.jung)]) return false;
    }
    return true;
  }
  function normalizeTyped(s) { return String(s || '').trim().toLowerCase().replace(/[\s\-'’.·]/g, ''); }

  /* ───────── 纠错诊断：学生答案和正确答案差在哪 ───────── */
  function diagnose(item, answer, ctx) {
    var L = ctx.letters, P = ctx.persona, pick = answer, ko = item.ko, J = ctx.jong || {};
    function cueOf(j) { return (L[j] && L[j].cue) || ''; }
    if (item.t === 'choice') return { part: 'choice', tag: item.tag || null, text: item.hint || P.hint.generic };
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
    var res0 = diagnose0(d, pick, ko, item, P, L, J, cueOf);
    if (item.t === 'type') res0.pickKo = pick;
    return res0;
  }
  function diagnose0(d, pick, ko, item, P, L, J, cueOf) {
    if (d.lengthMismatch) return { part: 'length', tag: null, text: fill(P.hint.length, { n: H.syllables(ko).length }) };
    var sortedA = H.syllables(pick).slice().sort().join(''), sortedB = H.syllables(ko).slice().sort().join('');
    if (sortedA === sortedB) return { part: 'order', tag: null, text: P.hint.order };
    if (item.hint) return { part: 'custom', tag: d.jung ? contrastFor(d.jung[0], d.jung[1]) : d.jong ? jongContrast(d.jong[0], d.jong[1]) : d.cho ? contrastFor(d.cho[0], d.cho[1]) : null, text: item.hint };
    if (d.jung && !d.cho && !d.jong && SAME_SOUND[contrastFor(d.jung[0], d.jung[1])])
      return { part: 'spelling', tag: contrastFor(d.jung[0], d.jung[1]), wrong: d.jung[0], right: d.jung[1], text: fill(P.hint.same, { pick: d.jung[0], right: d.jung[1] }) };
    if (d.jong && !d.cho && !d.jung) { var tj = jongContrast(d.jong[0], d.jong[1]), rj = JONG_REP[d.jong[0]];
      return { part: 'jong', tag: tj, wrong: d.jong[0], right: d.jong[1], text: d.jong[0] ? fill(P.hint.jong, { pick: d.jong[0], pickCue: (J[rj] && J[rj].cue) || '' }) : P.hint.jongMissing }; }
    if (d.jung && !d.cho && !d.jong) { var tg = contrastFor(d.jung[0], d.jung[1]);
      return { part: 'vowel', tag: tg, wrong: d.jung[0], right: d.jung[1], text: fill(P.hint.vowel, { pick: d.jung[0], pickCue: cueOf(d.jung[0]) }) }; }
    if (d.cho && !d.jung && !d.jong) { var tc = contrastFor(d.cho[0], d.cho[1]);
      return { part: 'cho', tag: tc, wrong: d.cho[0], right: d.cho[1], text: fill(P.hint.cho, { pick: d.cho[0], pickCue: cueOf(d.cho[0]) }) }; }
    return { part: 'both', tag: contrastFor(d.jung && d.jung[0], d.jung && d.jung[1]), text: P.hint.both };
  }

  function revealText(item, diag, ctx, value) {
    var L = ctx.letters, C = ctx.contrasts, P = ctx.persona;
    if (item.t === 'choice') return fill(P.revealChoice, { ans: item.ans || item.ko, explain: item.explain || '' });
    if (item.t === 'free') return fill(P.revealFree, { ans: item.ko });
    var J = ctx.jong || {}, right = diag && diag.right, cue = right && diag.part === 'jong' ? '收音 ' + right + (J[JONG_REP[right]] ? ' ' + J[JONG_REP[right]].cue : '') : right && L[right] ? right + ' ' + L[right].cue : '';
    var c = diag && diag.tag && C[diag.tag], tip = '';
    if (c) tip = (ctx.knowsJa && c.ja) ? c.ja : c.lines[0];
    if (!cue) { var w = ctx.words[item.ko]; cue = w ? '意思是「' + w.zh + '」' : '再听一遍'; }
    var picked = value != null && /[가-힣]/.test(String(value)) && String(value) !== item.ko && diag && realTag(diag.tag) ? fill(P.revealPick, { pick: item.t === 'read' ? H.romanize(String(value)) : String(value), tagName: TAG_ZH[diag.tag] }) : '';
    return fill(P.reveal, { ko: item.ko, rr: H.romanize(item.ko), cue: cue, tip: tip }) + picked;
  }

  /* ───────── Runner ───────── */
  function Runner(lesson, ctx) {
    this.lesson = lesson; this.ctx = ctx; this.rng = ctx.rng || Math.random;
    this.knowsJa = ctx.knowsJa !== false; ctx.knowsJa = this.knowsJa;
    this.units = []; // 扁平化的步骤
    var self = this;
    STAGES.forEach(function (st) { (lesson.stages[st] || []).forEach(function (step) { self.units.push({ stage: st, step: step }); }); });
    // 快速版（入学小测建议 / 学生自选）：导入 + 讲解 + 示范 压成一张「一屏速览」，直接进练习
    if (ctx.compress && lesson.letters && lesson.letters.length) {
      var first = -1; this.units = this.units.filter(function (u, i) { var drop = ['intro', 'teach', 'demo'].indexOf(u.stage) >= 0; if (drop && first < 0) first = i; return !drop; });
      var cons = []; (lesson.stages.demo || []).concat(lesson.stages.teach || []).forEach(function (s0) { if (s0.contrast && cons.indexOf(s0.contrast) < 0) cons.push(s0.contrast); });
      if (first >= 0) this.units.splice(first, 0, { stage: 'teach', step: { overview: lesson.letters, contrasts: cons, say: [ctx.compressWhy || ctx.persona.compressSay] } });
      this.compressed = true;
    }
    this.pos = 0; this.pending = []; this.set = null; this.cur = null;
    this.stats = { items: [], events: {}, byTag: {}, wrongFirst: 0, firstTry: 0, quiz: null, startedAt: Date.now() };
    this.streakWrong = 0; this.streakFast = 0; this.recentTags = []; this.tagCount = {}; this.focused = {}; this.focusDue = null;
    this.okStreak = 0; this.ackFixed = {}; this.recentLines = []; this.talkLog = [];
    this.mistakes = []; this.recapped = false; this.weakNoted = {}; // 具体错在哪个词、选成了什么（老师引用用）
  };
  /* 一条错题记录 → 老师能直接说出口的短语：「어머니（你选成 오머니）」 */
  function realTag(t) { return t && t !== 'other' && TAG_ZH[t] ? t : null; } // 「其他」不算易混点，老师不点名
  function pickShown(m) { return m.t === 'read' && /[가-힣]/.test(m.pick) ? H.romanize(m.pick) : m.pick; }
  function mistakeText(m) {
    var p = pickShown(m);
    if (m.t === 'choice') return m.ko + '（你选了「' + p + '」）';
    if (m.t === 'type') return m.ko + '（你写成 ' + p + '）';
    if (m.t === 'read') return m.ko + '（你读成 ' + p + '）';
    return m.ko + '（你选成 ' + p + '）';
  }
  /* 同一个易混点的错题里，挑一条和当前题不同的（「刚才 어머니 你也选成了 오머니」） */
  Runner.prototype.prevMistake = function (tag, exceptKo) {
    for (var i = this.mistakes.length - 1; i >= 0; i--) { var m = this.mistakes[i]; if (m.tag === tag && m.ko !== exceptKo) return m; }
    return null;
  };
  function groupMistakes(list) {
    var by = {}, order = [];
    list.forEach(function (m) { var k = realTag(m.tag) || '_'; if (!by[k]) { by[k] = []; order.push(k); } if (!by[k].some(function (x) { return x.ko === m.ko; })) by[k].push(m); });
    order.sort(function (a, b) { return (a === '_') - (b === '_') || by[b].length - by[a].length; });
    return order.map(function (k) { return { tag: k === '_' ? null : k, list: by[k] }; });
  }
  /* 课末回顾：引用今天具体错过的词 */
  Runner.prototype.recapLines = function () {
    var P = this.ctx.persona, g = groupMistakes(this.mistakes);
    if (!g.length) return [this.say('recapNone')];
    var parts = g.slice(0, 2).map(function (x) {
      var ws = x.list.slice(0, 3).map(function (m) { return m.ko; }).join('、');
      return x.tag ? ws + (x.list.length > 1 ? '，都是' : '，是') + '「' + TAG_ZH[x.tag] + '」' : '还有 ' + ws;
    });
    return [this.say('recapToday', { list: parts.join('；') })];
  };
  /* 给下一课用的摘要（网页存进 localStorage） */
  Runner.prototype.recap = function () {
    var seen = {}, ms = this.mistakes.filter(function (m) { if (seen[m.ko]) return false; seen[m.ko] = 1; return true; }).slice(0, 8);
    var tags = {}; this.mistakes.forEach(function (m) { if (realTag(m.tag)) tags[m.tag] = (tags[m.tag] || 0) + 1; });
    return { id: this.lesson.id, no: this.lesson.no, title: this.lesson.title, mistakes: ms, tags: tags };
  };
  /* 热身开场：回顾上节课的具体错误，并挑出要先练的那一对 */
  Runner.prototype.warmRecap = function () {
    var prev = this.ctx.prev, weak = this.ctx.weak || {};
    if (!prev || !prev.mistakes || !prev.mistakes.length) return null;
    var tags = Object.keys(prev.tags || {}).sort(function (a, b) { return prev.tags[b] - prev.tags[a]; });
    var top = tags[0] || null, n = top ? prev.tags[top] : 0;
    var ex = prev.mistakes.filter(function (m) { return !top || m.tag === top; }).slice(0, 2).map(mistakeText).join('、');
    if (!top) return { tag: null, line: this.say('warmRecapPlain', { list: ex }) };
    var old = (weak[top] || 0) > n; // 入学小测或更早的课里也错过：「老朋友」
    return { tag: top, line: this.say(old ? 'warmRecapOld' : 'warmRecap', { tagName: this.tagName(top), n: n, list: ex }) };
  };
  /* ───────── 老师话术：按上下文选句，同一句不在最近 6 句里重复 ───────── */
  Runner.prototype.say = function (pool, vars) {
    var T = this.ctx.persona.talk || {}, list = [].concat(T[pool] || []), recent = this.recentLines;
    if (!list.length) return '';
    var fresh = list.filter(function (l) { return recent.indexOf(l) < 0; });
    // 全部说法都在最近 6 句里用过：至少避开最近 3 句（保证不会和上一句相同）
    if (!fresh.length) { var r3 = recent.slice(-3); fresh = list.filter(function (l) { return r3.indexOf(l) < 0; }); }
    if (!fresh.length) fresh = list.filter(function (l) { return l !== recent[recent.length - 1]; });
    var tpl = pickOne(fresh.length ? fresh : list, this.rng);
    recent.push(tpl); if (recent.length > 6) recent.shift();
    this.talkLog.push(pool);
    return fill(tpl, vars || {});
  };
  Runner.prototype.tagName = function (t) { return '「' + (TAG_ZH[t] || t) + '」'; };
  Runner.prototype.talkCorrect = function (e, ms) {
    var item = e.item, C = this.ctx.contrasts, self = this, v = { ko: item.ko, rr: item.t === 'choice' ? '' : H.romanize(item.ko) };
    if (e.attempts > 1) {
      var tg = e.lastTag;
      if (tg && TAG_ZH[tg] && tg !== 'other') return this.say('afterHintTag', { tagName: this.tagName(tg) });
      return this.say('afterHint', v);
    }
    this.okStreak++;
    var fixed = (item.tags || []).filter(function (t) { return self.tagCount[t] && !self.ackFixed[t]; })[0];
    if (fixed) { this.ackFixed[fixed] = true; var pm = this.prevMistake(fixed, item.ko);
      if (pm) return this.say('fixedTagWord', { tagName: this.tagName(fixed), prevKo: pm.ko, prevPick: pickShown(pm), ko: item.ko, nudge: (C[fixed] && C[fixed].nudge) || '' });
      return this.say('fixedTag', { tagName: this.tagName(fixed), n: this.tagCount[fixed], nudge: (C[fixed] && C[fixed].nudge) || '' }); }
    if ([3, 5, 8, 12, 16].indexOf(this.okStreak) >= 0) return this.say('streak', { n: this.okStreak });
    if (ms && ms < FAST_MS) return this.say('fast', v);
    if (ms && ms > SLOW_MS) return this.say('slowOk', v);
    return this.say('plain', v);
  };
  Runner.prototype.talkWrong = function (e, diag, ms) {
    var n = diag.tag ? this.tagCount[diag.tag] || 0 : 0;
    if (ms && ms < RUSH_MS && e.attempts === 1) return this.say('rushed');
    if (realTag(diag.tag) && n >= 2) { var pm = this.prevMistake(diag.tag, e.item.ko);
      if (pm) return this.say('repeatTagWord', { tagName: this.tagName(diag.tag), n: n, prev: mistakeText(pm), prevKo: pm.ko, prevPick: pickShown(pm) });
      return this.say('repeatTag', { tagName: this.tagName(diag.tag), n: n }); }
    // 入学小测 / 上节课错过的易混点，本课第一次又错：点名「老朋友」
    var weak = this.ctx.weak || {};
    if (realTag(diag.tag) && n === 1 && weak[diag.tag] && e.attempts === 1) return this.say('oldFriend', { tagName: this.tagName(diag.tag) });
    if (this.streakWrong >= 1 && e.attempts === 1) return this.say('streakWrong');
    if (this.stats.wrongFirst <= 1 && e.attempts === 1) return this.say('firstWrong');
    return this.say('wrong');
  };
  Runner.prototype.skipToPractice = function () { // 「我会了，跳过」：跳到引导练习
    var i = this.stageIndex();
    if (i >= STAGES.indexOf('guided')) return false;
    this.event('skipTeach');
    return this.seekStage('guided');
  };
  Runner.prototype.event = function (name) { this.stats.events[name] = (this.stats.events[name] || 0) + 1; };
  Runner.prototype.stageIndex = function () { var u = this.units[Math.min(this.pos, this.units.length - 1)]; return u ? STAGES.indexOf(u.stage) : 0; };
  Runner.prototype.seekStage = function (stage) { // 断点续学：跳到某段开头
    for (var i = 0; i < this.units.length; i++) if (this.units[i].stage === stage) { this.pos = i; this.set = null; this.pending = []; return true; }
    return false;
  };

  Runner.prototype.prepareItem = function (item, mode) {
    var it = JSON.parse(JSON.stringify(item));
    if (it.opts && !it.keepOrder) it.opts = shuffle(it.opts, this.rng);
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
    // 进入收尾段：先回顾今天具体错过的词
    if (this.units[this.pos].stage === 'wrapup' && !this.recapped && !this.lesson.exam) { this.recapped = true; return { kind: 'say', stage: 'wrapup', lines: this.recapLines(), branch: 'recap' }; }
    var u = this.units[this.pos++], s = u.step;
    if (s.set || s.review != null) {
      if (s.review != null) {
        var wr = this.warmRecap(), self = this;
        if (wr) { this.warmTag = wr.tag; this.pending.push({ kind: 'say', stage: u.stage, lines: [wr.line], branch: 'warmRecap' }); this.event('warmRecap'); }
        else this.pending.push({ kind: 'say', stage: u.stage, lines: [this.ctx.reviewItems && this.ctx.reviewItems.length ? this.ctx.persona.review : this.ctx.persona.reviewEmpty] });
        // 上节课最常错的那一对放在热身最前面（只用上节课为止学过的字母）
        if (wr && wr.tag) { var drill = this.drillItems(wr.tag, this.ctx.reviewAllowed, 1);
          if (drill.length) this.ctx.reviewItems = drill.map(function (d) { d.review = true; d.warmFocus = true; return d; }).concat((this.ctx.reviewItems || []).filter(function (x) { return x.ko !== drill[0].ko; })).slice(0, 4); }
      }
      if (this.startSet(u)) return this.next();
      return this.next();
    }
    var base = { stage: u.stage, lines: s.say ? [].concat(s.say) : [], ja: !!s.ja, play: s.play };
    if (s.overview) return Object.assign(base, { kind: 'overview', letters: s.overview, contrasts: s.contrasts || [] });
    if (s.contrast && (this.ctx.weak || {})[s.contrast] && !this.weakNoted[s.contrast] && TAG_ZH[s.contrast]) { // 入学小测里错过的易混点：讲到它时点名
      this.weakNoted[s.contrast] = true; base.lines = [fill(this.ctx.persona.weakNote, { tagName: this.tagName(s.contrast), src: (this.ctx.weakSrc || {})[s.contrast] || '之前' })].concat(base.lines);
    }
    if (s.card) return Object.assign(base, { kind: 'card', letter: s.card });
    if (s.jongCard) return Object.assign(base, { kind: 'jong', letter: s.jongCard });
    if (s.rule) return Object.assign(base, { kind: 'rule', id: s.rule });
    if (s.vchange) return Object.assign(base, { kind: 'vchange', pairs: s.vchange });
    if (s.dialog) return Object.assign(base, { kind: 'dialog', dialog: s.dialog });
    if (s.gloss) return Object.assign(base, { kind: 'gloss', gloss: s.gloss, ko: s.ko });
    if (s.hook) return Object.assign(base, { kind: 'hook', text: s.hook });
    if (s.unlock) return Object.assign(base, { kind: 'unlock', unlock: s.unlock });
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
      res.lines.push(this.say(value === 'good' ? 'shadowGood' : 'shadowOk')); this.record(e, value !== 'bad', { self: value }); this.afterItem(e, true, ms, res); return res;
    }
    if (item.t === 'match') {
      var ok = !value || !value.wrongs; res.correct = ok; res.done = true;
      if (!ok) { this.event('matchWrong'); }
      res.lines.push(ok ? this.say('matchOk') : this.say('matchMiss', { n: value.wrongs }));
      this.record(e, ok); this.afterItem(e, ok, ms, res); return res;
    }

    var free = item.t === 'free' ? checkFree(item, value) : null;
    var correct = item.t === 'type' ? this.checkTyped(item, value) : item.t === 'free' ? free.ok : item.t === 'choice' ? value === (item.ans || item.ko) : value === item.ko;
    res.correct = correct;
    if (correct) {
      res.done = true;
      if (mode === 'quiz') res.lines.push(this.say('quizOk'));
      else res.lines.push(this.talkCorrect(e, ms));
      if (item.t === 'choice' && item.explain && e.attempts === 1 && mode !== 'quiz') res.lines.push(item.explain);
      if (e.attempts === 1) this.record(e, true);
      this.afterItem(e, e.attempts === 1, ms, res);
      return res;
    }
    // ── 答错 ──
    var diag = free ? { part: 'free', tag: item.tag || null, text: fill(P.hint.free, { missing: free.missing.join('、') }), missing: free.missing } : diagnose(item, value, this.ctx); res.diag = diag; e.lastTag = diag.tag;
    if (e.attempts === 1 && item.t !== 'free') this.mistakes.push({ ko: item.ko, pick: item.t === 'type' ? (diag.pickKo || String(value)) : String(value), tag: realTag(diag.tag), t: item.t, stage: this.set ? this.set.stage : '' });
    if (item.t === 'read' && diag.text) diag.text = diag.text.replace(/再听一遍(结尾|开头)?/g, '再看一遍字形');
    this.okStreak = 0; if (diag.tag) this.ackFixed[diag.tag] = false;
    if (diag.tag) {
      this.stats.byTag[diag.tag] = (this.stats.byTag[diag.tag] || 0) + 1; this.recentTags.push(diag.tag);
      this.tagCount[diag.tag] = (this.tagCount[diag.tag] || 0) + 1;
      if (this.tagCount[diag.tag] >= FOCUS_AT && !this.focused[diag.tag] && this.ctx.contrasts[diag.tag] && this.ctx.contrasts[diag.tag].alt) this.focusDue = diag.tag;
    }
    if (e.attempts === 1) this.record(e, false, { tag: diag.tag, pick: value });
    var rushed = ms && ms < RUSH_MS && e.attempts === 1;
    if (rushed) { res.branch.push('rushed'); this.event('rushed'); }

    if (mode === 'quiz') {
      res.done = true; res.lines.push(this.say('quizWrong')); this.afterItem(e, false, ms, res); return res;
    }
    var maxTries = 2; // 第一次错给提示，第二次错给答案
    if (e.attempts < maxTries) {
      var lead = this.talkWrong(e, diag, ms);
      res.retry = true; res.lines.push((lead || '') + (diag.text || P.hint.generic)); res.play = item.t === 'choice' && !item.play ? null : { text: item.play || item.ko }; res.branch.push('hint'); this.event('hint');
      if (e.attempts === 1) this.afterItem(e, false, ms, res, true);
      return res;
    }
    res.done = true; res.lines.push(revealText(item, diag, this.ctx, value)); res.play = item.t === 'choice' && !item.play ? null : { text: item.play || item.ko }; res.branch.push('reveal'); this.event('reveal'); res.reveal = item.ko;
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
    if (e.item.id) { rec.id = e.item.id; rec.sec = e.item.sec; }
    if (isLaxAspListen(e.item)) rec.laxAsp = true;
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
    if ((set.mode === 'guided' || set.mode === 'independent') && set.done.length >= 4) {
      var graded = set.done.filter(function (d) { return d.firstOk != null && ['poll', 'shadow'].indexOf(d.item.t) < 0; });
      var okN = graded.filter(function (d) { return d.firstOk; }).length, tc = {}, worst = null;
      graded.forEach(function (d) { if (!d.firstOk && realTag(d.lastTag)) { tc[d.lastTag] = (tc[d.lastTag] || 0) + 1; if (!worst || tc[d.lastTag] > tc[worst]) worst = d.lastTag; } });
      var exs = worst ? graded.filter(function (d) { return !d.firstOk && d.lastTag === worst; }).map(function (d) { return self.mistakes.filter(function (m) { return m.ko === d.item.ko && m.tag === worst; })[0]; }).filter(Boolean).slice(0, 2).map(mistakeText) : [];
      var weak = worst ? (exs.length ? this.say('weakSpotWord', { tagName: this.tagName(worst), n: tc[worst], list: exs.join('、') }) : this.say('weakSpot', { tagName: this.tagName(worst), n: tc[worst] })) : this.say('noWeakSpot');
      this.event('setSummary');
      return { kind: 'say', stage: set.stage, lines: [this.say(set.mode === 'guided' ? 'guidedDone' : 'independentDone', { ok: okN, n: graded.length }) + weak], branch: 'summary' };
    }
    if (set.mode !== 'quiz') return null;
    var score = set.done.filter(function (d) { return d.firstOk; }).length, total = set.done.length;
    var wrong = set.done.filter(function (d) { return !d.firstOk; });
    // 第 4 轮：平音/送气音听辨题（合成音的差别比真人小）答错不计入通过线——照样记错题、照样复习，只是不因此判「没过」
    var excusedRaw = wrong.filter(function (d) { return isLaxAspListen(d.item); }).length;
    var excused = capExcused(total, excusedRaw), graded = total - excused, pass = graded > 0 && score / graded >= PASS;
    this.stats.quiz = { score: score, total: total, pass: pass, excused: excused, excusedRaw: excusedRaw, graded: graded, wrong: wrong.map(function (d) { return { t: d.item.t, ko: d.item.ko, tags: d.item.tags }; }) };
    if (this.lesson.exam) return null; // 入学小测 / 结业测验：不补救，结果页统一出报告
    var out = { kind: 'quizResult', stage: 'quiz', score: score, total: total, pass: pass, wrong: this.stats.quiz.wrong,
      excused: excused,
      lines: [(pass ? fill(P.quizPass, { score: score, total: total, comment: pickOne(P.quizPassComment, this.rng) }) : fill(P.quizFail, { score: score, total: total, need: Math.ceil(graded * PASS) }))
        + (excused ? fill(P.laxAspExcused, { n: excused }) : '')] };
    if (pass) { this.event('quizPass'); return out; }
    this.event('quizFail');
    this.set = { stage: 'quiz', mode: 'guided', queue: wrong.map(function (d) { var x = self.prepareItem(d.item, 'guided'); x.isRemedial = true; return x; }), done: [], easy: false, requeued: {}, total: wrong.length, remedial: true };
    this.pending.push({ kind: 'say', stage: 'quiz', lines: ['我们一题一题来，这次有提示。'] });
    return out;
  };

  /* 专项小练：从对比卡的最小对立里挑 3 组已学字母能拼的，二选一听辨 */
  Runner.prototype.drillItems = function (tag, allowedIn, n) {
    var c = this.ctx.contrasts[tag], allowed = allowedIn || this.ctx.allowedLetters, rng = this.rng;
    if (!c || c.same) return [];
    var pairs = c.pairs.filter(function (p) { return !allowed || p.every(function (w) { return H.jamoSet(w).every(function (j) { return allowed[j]; }); }); });
    pairs = shuffle(pairs, rng).slice(0, n || 3);
    return pairs.map(function (p) { var ans = pairAnswer(p, rng); return { t: 'listen', ko: ans, opts: shuffle(p, rng), drill: tag }; });
  };

  /* 挑战题：从本课词里挑一个，用最难的易混变体做 4 选 1 听力 */
  Runner.prototype.challengeItem = function () {
    var self = this, allowed = this.ctx.allowedLetters || null;
    var words = Object.keys(this.ctx.words).filter(function (w) { return self.ctx.words[w].L === self.lesson.no; });
    words = shuffle(words, this.rng);
    // 第 5 轮：恢复第 3 轮的「4 选 1 听力」——有 ≥ 3 个易混变体的词都能出；干扰项优先真词（listenOrRead），不够用非词补（不播放）。
    // 只有音频仍可疑的词（manifest.suspect）不当听音题干 → 跳过，换下一个词
    for (var i = 0; i < words.length; i++) {
      if (audioSuspect(words[i]) || confusables(words[i], allowed).length < 3) continue;
      var lr = listenOrRead(words[i], allowed, 3, this.rng);
      if (lr) return { t: 'listen', ko: words[i], opts: lr.opts, challenge: true };
    }
    for (var k = 0; k < words.length; k++) {
      var c = confusables(words[k], allowed);
      if (c.length >= 3) return { t: 'read', ko: words[k], opts: [words[k]].concat(shuffle(c, this.rng).slice(0, 3)), challenge: true };
    }
    return null;
  };

  /* 配对题：单次连线检查 */
  Runner.prototype.checkPair = function (item, ko, label) {
    var w = this.ctx.words[ko] || (this.ctx.chunks || {})[ko], right = item.by === 'rr' ? H.romanize(ko) : (w ? w.zh : '');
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
      // 第 3 轮的听音 / 看字交替（i % 2）；只有音频仍可疑的词不当听音题干 → 看字
      var lr = i % 2 || audioSuspect(pool[i]) ? null : listenOrRead(pool[i], allowed, 2, rng);
      out.push(lr ? { t: lr.t, ko: pool[i], opts: lr.opts, review: true } : { t: 'read', ko: pool[i], opts: [pool[i]].concat(shuffle(c, rng).slice(0, 2)), review: true });
    }
    return out;
  }
  function allowedLetters(lessons, uptoNo) {
    var a = {}; lessons.forEach(function (l) { if (l.no <= uptoNo) { l.letters.forEach(function (x) { a[x] = 1; }); (l.unlocks || []).forEach(function (x) { a[x] = 1; }); } }); return a;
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

  /* ───────── 间隔重复（Leitner 5 盒）─────────
   * 卡片：{kind: letter|jong|word|chunk|contrast|syl, key, box 1~5, due 毫秒, reps, lapses}
   * 记得 → 升一盒，间隔 1/3/7/14/30 天；没记住 → 回第 1 盒，10 分钟后再到期。 */
  var DAY = 864e5, SRS_DAYS = [0, 1, 3, 7, 14, 30];
  function srsId(kind, key) { return ({ letter: 'L', jong: 'J', word: 'W', chunk: 'C', contrast: 'T', syl: 'S' })[kind] + ':' + key; }
  function srsAdd(srs, kind, key, now, dueIn) {
    var id = srsId(kind, key);
    if (!srs[id]) srs[id] = { kind: kind, key: key, box: 1, due: now + (dueIn == null ? DAY : dueIn), reps: 0, lapses: 0, added: now };
    else if (dueIn != null && dueIn < DAY) { srs[id].due = Math.min(srs[id].due, now + dueIn); srs[id].box = 1; }
    return id;
  }
  function srsGrade(card, ok, now) {
    card.reps++; card.last = now;
    if (ok) { card.box = Math.min(5, card.box + 1); card.due = now + SRS_DAYS[card.box] * DAY; }
    else { card.box = 1; card.lapses++; card.due = now + 10 * 60000; }
    return card;
  }
  function srsDue(srs, now) { return Object.keys(srs || {}).filter(function (id) { return srs[id].due <= now; }).sort(function (a, b) { return srs[a].due - srs[b].due; }); }
  /* 一张卡 → 一道复习题（只用已学字母出干扰项） */
  function srsItem(id, card, ctx) {
    var rng = ctx.rng || Math.random, allowed = ctx.allowed, L = ctx.letters, J = ctx.jong || {}, W = ctx.words, CH = ctx.chunks || {};
    function ok(w) { return !allowed || H.jamoSet(w).every(function (j) { return allowed[j]; }); }
    function listenOf(ko, extra) {
      var ds = confusables(ko, allowed);
      (extra || []).forEach(function (x) { if (x !== ko && ds.indexOf(x) < 0 && ok(x) && !sameSound(x, ko) && H.romanize(x) !== H.romanize(ko)) ds.push(x); });
      if (!ds.length) return null;
      if (!(card.reps % 2) && !audioSuspect(ko)) { // 听音（第 3 轮的交替比例）：干扰项优先真词 / 示范音节，不够用非词补——干扰项不播放
        var lr = listenOrRead(ko, allowed, 2, rng, extra);
        if (lr) return { t: 'listen', ko: ko, opts: shuffle(lr.opts, rng), srs: id, review: true };
      }
      return { t: 'read', ko: ko, opts: shuffle([ko].concat(shuffle(ds, rng).slice(0, 2)), rng), srs: id, review: true };
    }
    function meaningOf(ko, zh, pool, zhOf) {
      var others = shuffle(pool.filter(function (k) { return k !== ko && zhOf(k) !== zh; }), rng).slice(0, 2).map(zhOf);
      if (others.length < 2) return null;
      return { t: 'choice', q: '「' + ko + '」是什么意思？', play: ko, ko: ko, ans: zh, opts: shuffle([zh].concat(others), rng), srs: id, review: true, tag: 'phrase' };
    }
    var it = null;
    if (card.kind === 'letter' && L[card.key]) {
      var x = L[card.key], same = Object.keys(L).filter(function (k) { return k !== card.key && L[k].kind === x.kind && (!allowed || allowed[k]); }).map(function (k) { return L[k].sample; });
      it = listenOf(x.sample, shuffle(same, rng));
    } else if (card.kind === 'jong' && J[card.key]) {
      it = listenOf(J[card.key].sample, Object.keys(J).map(function (k) { return J[k].sample; }));
    } else if (card.kind === 'contrast' && ctx.contrasts[card.key] && !ctx.contrasts[card.key].same) {
      var ps = ctx.contrasts[card.key].pairs.filter(function (p) { return ok(p[0]) && ok(p[1]); });
      if (ps.length) { var p = ps[Math.floor(rng() * ps.length)], ans = pairAnswer(p, rng); it = { t: 'listen', ko: ans, opts: shuffle(p, rng), srs: id, review: true, drill: card.key }; }
    } else if (card.kind === 'word' && W[card.key]) {
      var wz = function (k) { return W[k].zh; }, wpool = Object.keys(W).filter(ok);
      it = (card.reps % 3 === 2) ? meaningOf(card.key, W[card.key].zh, wpool, wz) : (listenOf(card.key) || meaningOf(card.key, W[card.key].zh, wpool, wz));
    } else if (card.kind === 'chunk' && CH[card.key]) {
      it = meaningOf(card.key, CH[card.key].zh, Object.keys(CH), function (k) { return CH[k].zh; });
    } else if (card.kind === 'syl') {
      it = listenOf(card.key);
    }
    return it;
  }

  /* ───────── 云端回复校验：找出「韩文（罗马音）」「韩文 [读音]」，用同一套规则复核 ───────── */
  var TENSE2LAX = { 'ㄲ': 'ㄱ', 'ㄸ': 'ㄷ', 'ㅃ': 'ㅂ', 'ㅆ': 'ㅅ', 'ㅉ': 'ㅈ' };
  function loosen(w) { return H.syllables(w).map(function (s) { var d = H.decompose(s); return H.compose(TENSE2LAX[d.cho] || d.cho, d.jung === 'ㅢ' ? 'ㅣ' : d.jung === 'ㅖ' ? 'ㅔ' : d.jung, d.jong); }).join(''); }
  function checkReply(text, dict) {
    var out = [], m, t = String(text || '');
    // ① 「韩文[罗马音]」：方括号里写罗马音
    var re0 = /([가-힣]+)\s*[\[［]\s*([A-Za-z][A-Za-z'’\- ]*?)\s*[\]］]/g;
    while ((m = re0.exec(t))) {
      var g0 = m[2].toLowerCase().replace(/[\s\-'’]/g, '');
      if (g0 !== H.romanize(m[1])) out.push({ ko: m[1], given: '[' + m[2] + ']', expect: H.romanize(m[1]), kind: 'rr' });
    }
    // ② 「X 结尾是 ㄴ」「X 的收音是 ㄴ」：核对最后一个音节的收音
    var re3 = /([가-힣]+)[」』"”']?\s*(?:的)?\s*(?:结尾是|结尾的收音是|收音是|的收音是|最后是)\s*([ㄱ-ㅎ])/g;
    while ((m = re3.exec(t))) {
      var last = H.decompose(H.syllables(m[1]).slice(-1)[0]);
      if (last && last.jong !== m[2]) out.push({ ko: m[1], given: '收音 ' + m[2], expect: last.jong ? '收音 ' + last.jong : '没有收音', kind: 'jong' });
    }
    // ③ 「X 的 ㅂ 받침 + ㄴ」：核对词里确实有「收音 J1 后面紧跟初声 J2」
    var re4 = /([가-힣]+)[」』"”']?\s*(?:的|里的|中的)?\s*([ㄱ-ㅎ])\s*(?:받침|收音)?\s*[+＋]\s*([ㄱ-ㅎ])/g;
    while ((m = re4.exec(t))) {
      var sy = H.syllables(m[1]).map(H.decompose), hit = false;
      for (var i = 0; i + 1 < sy.length; i++) if ((sy[i].jong === m[2] || JONG_REP[sy[i].jong] === m[2]) && sy[i + 1].cho === m[3]) hit = true;
      if (!hit) {
        var real = []; for (var k = 0; k + 1 < sy.length; k++) if (sy[k].jong) real.push(sy[k].jong + ' + ' + sy[k + 1].cho);
        out.push({ ko: m[1], given: m[2] + ' + ' + m[3], expect: real.length ? real.join('，') : '（没有这样的组合）', kind: 'combo' });
      }
    }
    // ④ 「X（中文意思）」：词库里有的词，释义完全不沾边就提示
    if (dict) {
      var re5 = /([가-힣]+)\s*(?:\[[^\]]*\])?\s*[（(]([一-龥][^）)]{0,8})[)）]/g;
      while ((m = re5.exec(t))) {
        var w = dict[m[1]]; if (!w || !w.zh) continue;
        var strip = function (s) { return s.replace(/[子的儿了；;、，,（）()\s]/g, ''); };
        var a = strip(m[2]), b = strip(w.zh + (w.ja || ''));
        if (a.length > 4 || /[舌唇齿嘴鼻音气声读]/.test(a)) continue; // 括号里是发音说明，不是释义
        if (a && !Array.from(a).some(function (ch) { return b.indexOf(ch) >= 0; })) out.push({ ko: m[1], given: '（' + m[2] + '）', expect: '（' + w.zh + '）', kind: 'meaning' });
      }
    }
    var re = /([가-힣]+(?:\s[가-힣]+)?)\s*[（(]\s*([A-Za-z][A-Za-z'’\- ]*?)\s*[)）]/g;
    while ((m = re.exec(t))) {
      var ko = m[1], given = m[2], exp = H.romanize(ko);
      var g = given.toLowerCase().replace(/[\s\-'’]/g, ''), e = exp.replace(/\s/g, '');
      if (!/^[a-z]+$/.test(g)) continue;
      var last = ko.split(/\s/).pop(); // 「两个词（只标后一个词）」也算对
      if (g !== e && g !== H.romanize(last)) out.push({ ko: ko, given: given, expect: exp, kind: 'rr' });
    }
    var re2 = /([가-힣]+)\s*(?:→|->|读作|读成|读|=|是)?\s*[\[［]([가-힣]+)[\]］]/g;
    while ((m = re2.exec(t))) {
      var w = m[1], said = m[2];
      if (H.syllables(w).length !== H.syllables(said).length) continue;
      var expect = H.pronounce(w).map(function (d) { return H.compose(d.cho, d.jung, d.jong); }).join('');
      // 规则里没做紧音化、ㅢ/ㅖ 的弱化：比较时把紧音当平音、ㅢ→ㅣ、ㅖ→ㅔ，避免误报
      if (loosen(said) !== loosen(expect)) out.push({ ko: w, given: '[' + said + ']', expect: '[' + expect + ']', kind: 'said' });
    }
    return out;
  }

  /* 云端回复里的日语例子（假名词）如果课件里从没出现过，就提示「这个日语类比我没核对过」——模型最容易编的就是这类类比 */
  function unknownKana(text, known) {
    var seen = {}, out = [];
    (String(text || '').match(/[ぁ-ゖァ-ヺー]{2,}/g) || []).forEach(function (k) { if (!seen[k] && known.indexOf(k) < 0) { seen[k] = 1; out.push(k); } });
    return out;
  }

  /* ───────── 自由书写题（结业测验：不看提示写出 3 句自我介绍）─────────
   * item.need：[{label, re: [韩文正则源, 罗马音正则源]}]，韩文或罗马音写都算 */
  function checkFree(item, value) {
    var raw = String(value || ''), ko = raw.replace(/\s/g, ''), rr = normalizeTyped(raw);
    var missing = (item.need || []).filter(function (n) { return !(new RegExp(n.re[0]).test(ko) || (n.re[1] && new RegExp(n.re[1]).test(rr))); }).map(function (n) { return n.label; });
    return { ok: !missing.length, missing: missing };
  }

  /* ───────── 复习卡：核心卡 + 积压保护 ─────────
   * 第 3 轮：每课只把「核心卡」放进间隔重复（lesson.core 里 3～5 个词/整句 + 本课的易混对），
   * 不再把每个字母、每个例词都做成卡（第 2 轮 11 课 ≈ 125 张 → 现在 12 课 ≈ 60 张）。答错的题照样即时变卡。 */
  function lessonCoreCards(lesson, contrasts, words, chunks) {
    var out = [];
    (lesson.core || []).forEach(function (k) { if (words[k]) out.push({ kind: 'word', key: k }); else if (chunks[k]) out.push({ kind: 'chunk', key: k }); });
    var seen = {};
    STAGES.forEach(function (st) { (lesson.stages[st] || []).forEach(function (s) { if (s.contrast && contrasts[s.contrast] && !contrasts[s.contrast].same && !seen[s.contrast]) { seen[s.contrast] = 1; out.push({ kind: 'contrast', key: s.contrast }); } }); });
    return out;
  }
  var SRS_DAILY = 20, SRS_SEC = 10;
  /* 易错程度：答错次数越多、盒子越低、过期越久越靠前 */
  function srsHardness(c, now) { return (c.lapses || 0) * 3 + (5 - (c.box || 1)) + Math.min(5, Math.max(0, (now - c.due) / DAY)) * 0.3; }
  /* 今天该复习哪些卡：超过每日上限就只取最易错的前 N 张，其余顺延（不滚雪球） */
  function srsPlan(srs, now, opts) {
    opts = opts || {};
    var max = opts.max || SRS_DAILY, can = opts.canAsk || function () { return true; };
    var due = srsDue(srs, now).filter(can);
    var ranked = due.slice().sort(function (a, b) { return srsHardness(srs[b], now) - srsHardness(srs[a], now) || srs[a].due - srs[b].due; });
    var today = ranked.slice(0, max), deferred = ranked.slice(max);
    return { due: due, today: today, deferred: deferred, minutes: today.length ? Math.max(1, Math.round((today.length * SRS_SEC + 30) / 60)) : 0, max: max };
  }
  /* 顺延：分摊到后面几天，每天不超过上限；不改盒子、不算答错 */
  function srsDefer(srs, ids, now, max) {
    max = max || SRS_DAILY;
    ids.forEach(function (id, i) { srs[id].due = now + DAY * (1 + Math.floor(i / max)); srs[id].deferred = (srs[id].deferred || 0) + 1; });
    return ids.length;
  }

  /* ───────── 入学小测：听辨（不需要认识韩文）+ 认读（可选）→ 建议 + 预置易混点 ─────────
   * records：Runner.stats.items；items：小测题（带 sec / tag / lesson）。返回每个易混点的错误数、每课建议。 */
  function scorePlacement(records, items, knowsJa, opts) {
    opts = opts || { readTotal: items.filter(function (it) { return it.sec === 'read'; }).length, noCompress: ['L9', 'L10', 'L11', 'L12'] };
    var byKo = {}; items.forEach(function (it) { byKo[it.id] = it; });
    var tags = {}, tagN = {}, read = {}, readN = {}, wrongs = [];
    records.forEach(function (r) {
      var it = byKo[r.id]; if (!it) return;
      if (it.sec === 'listen') { tagN[it.tag] = (tagN[it.tag] || 0) + 1; if (!r.ok) { tags[it.tag] = (tags[it.tag] || 0) + 1; wrongs.push({ ko: it.target || it.ko, pick: r.pick, tag: it.tag, t: 'choice' }); } }
      if (it.sec === 'read') { readN[it.lesson] = (readN[it.lesson] || 0) + 1; if (r.ok) read[it.lesson] = (read[it.lesson] || 0) + 1; }
    });
    var readAll = function (L) { return readN[L] && read[L] === readN[L]; };
    var ok = function (t) { return tagN[t] && !tags[t]; };
    var plan = {}, why = {};
    function set(L, v, w) { plan[L] = v; why[L] = w; }
    if (readAll('L1') && ok('eo-o') && ok('eu-u')) set('L1', 'skip', '认读和 ㅓ/ㅗ、ㅡ/ㅜ 听辨全对'); else set('L1', 'normal', tags['eo-o'] || tags['eu-u'] ? 'ㅓ/ㅗ、ㅡ/ㅜ 听辨有错：这课是重点' : '从第一课开始打基础');
    if (readAll('L2') && ok('n-r')) set('L2', 'skip', '认读和 ㄴ/ㄹ 听辨全对');
    else if (ok('n-r') && knowsJa) set('L2', 'compress', 'ㄴ/ㄹ 听辨全对，ㄴㅁㄹ ≈ な・ま・ら行，讲解压成一屏');
    else set('L2', 'normal', tags['n-r'] ? 'ㄴ/ㄹ 听辨有错' : '');
    if (readAll('L3')) set('L3', 'skip', '平音词认读全对'); else set('L3', 'normal', '');
    if (readAll('L4') && ok('lax-asp')) set('L4', 'skip', '认读和平音/送气音听辨全对'); else set('L4', 'normal', tags['lax-asp'] ? '平音/送气音听辨有错：这课是重点' : '');
    set('L5', 'normal', tags['lax-tense'] || tags['asp-tense'] ? '紧音听辨有错：这课是重点' : '');
    set('L6', 'normal', tags['yeo-yo'] ? 'ㅕ/ㅛ 听辨有错：这课是重点' : '');
    if (readAll('L8') && ok('jong-nasal')) set('L8', 'compress', '带收音的词认读全对'); else set('L8', 'normal', tags['jong-nasal'] ? '收音 ㄴ/ㅁ/ㅇ 听辨有错：这课是重点' : '');
    if (readAll('L8')) set('L9', 'skip', '한국어 读对了（已经会连音）');
    /* 第 4 轮：「跳过」改保守。每个易混点只有 1～2 题、阈值没校准，错判「跳过」的代价（漏掉一整课）远大于多上一课。
     * 只有听辨全对 + 认读全对（6 题都做、都对）才保留「跳过」；否则最多「快速版」（没有新字母的课不能压缩 → 完整版）。 */
    var listenN = 0, readTot = 0, readOk = 0;
    Object.keys(tagN).forEach(function (t) { listenN += tagN[t]; });
    Object.keys(readN).forEach(function (L) { readTot += readN[L]; readOk += read[L] || 0; });
    var perfect = listenN > 0 && !Object.keys(tags).length && readTot >= (opts && opts.readTotal || readTot) && readTot > 0 && readOk === readTot;
    Object.keys(plan).forEach(function (L) {
      if (plan[L] !== 'skip' || perfect) return;
      var canCompress = !(opts && opts.noCompress && opts.noCompress.indexOf(L) >= 0);
      plan[L] = canCompress ? 'compress' : 'normal';
      why[L] = why[L] + (canCompress ? '——但小测题很少，只有听辨和认读全对才建议跳过，先用快速版' : '——但小测题很少，只有听辨和认读全对才建议跳过');
    });
    var focus = Object.keys(why).filter(function (L) { return /重点/.test(why[L]); });
    return { tags: tags, tagN: tagN, read: read, readN: readN, plan: plan, why: why, focus: focus, wrongs: wrongs, perfect: perfect };
  }

  /* ───────── 结业测验（research/00-curriculum.md 第 5 节的出口检查）─────────
   * A 认读 20 个音节（含收音、紧音、复合元音）≥ 18；B 10 组最小对立听辨（三选一）≥ 70%；
   * C 한국어 / 감사합니다 / 입니다 的实际读音；D 不看提示写出 3 句自我介绍。 */
  function buildExit(spec, rng) {
    var items = [];
    var allAllowed = null;
    shuffle(spec.sylPool, rng).slice(0, spec.readN || 20).forEach(function (ko) {
      var ds = confusables(ko, allAllowed).filter(function (x) { return H.romanize(x) !== H.romanize(ko); });
      var seen = {}; seen[H.romanize(ko)] = 1;
      ds = shuffle(ds, rng).filter(function (x) { var r = H.romanize(x); if (seen[r]) return false; seen[r] = 1; return true; }).slice(0, 3);
      items.push({ t: 'read', ko: ko, opts: shuffle([ko].concat(ds), rng), sec: 'A' });
    });
    shuffle(spec.listen, rng).slice(0, spec.listenN || 10).forEach(function (trip) {
      var ans = trip[Math.floor(rng() * trip.length)];
      items.push({ t: 'listen', ko: ans, opts: shuffle(trip, rng), sec: 'B' });
    });
    spec.said.forEach(function (x) { items.push(Object.assign({ t: 'choice', sec: 'C', tag: 'rule' }, x)); });
    items.push(Object.assign({ t: 'free', sec: 'D', tag: 'phrase' }, spec.intro));
    return items.map(function (it, i) { it.id = 'X' + i; return it; });
  }
  function scoreExit(records, spec) {
    var sec = {}; ['A', 'B', 'C', 'D'].forEach(function (k) { sec[k] = { ok: 0, n: 0, wrong: [] }; });
    records.forEach(function (r) { var k = r.sec; if (!sec[k]) return; sec[k].n++; if (r.ok) sec[k].ok++; else { sec[k].wrong.push(r); if (r.laxAsp) sec[k].excused = (sec[k].excused || 0) + 1; } });
    var need = spec.pass, out = {};
    // 平音/送气音听辨答错：照样算进弱项报告，但不计入 B 的通过线（合成音的这组差别比真人小）
        // 第 5 轮：不计入的题数有上限（capExcused：至少一半计分），graded 不会 ≤ 0
    Object.keys(sec).forEach(function (k) { var x = sec[k], ex = capExcused(x.n, x.excused || 0), g = x.n - ex; out[k] = { ok: x.ok, n: x.n, excused: ex, excusedRaw: x.excused || 0, graded: g, pass: x.n > 0 && g > 0 && x.ok / g >= need[k], need: need[k], wrong: x.wrong }; });
    // 弱项按「学生实际选的那个错项」诊断出的易混点算（不是这题所有干扰项的易混点）
    var tags = {}; records.forEach(function (r) { if (r.ok) return; var t = realTag(r.tag); if (t) tags[t] = (tags[t] || 0) + 1; });
    return { sections: out, tags: tags, pass: Object.keys(out).every(function (k) { return out[k].pass; }) };
  }

  /* ───────── 提问命中「收音 / 音变」时直接附上课件里的规则卡（不依赖云端回答对不对）─────────
   * 返回 [{kind:'rule'|'jong'|'contrast', id, said?}]：先看问题里有没有点名规则，再看问到的韩文词读音和写法是否不同。 */
  function ruleCardsFor(q, ctx) {
    var t = String(q || ''), out = [], seen = {};
    function push(kind, id, extra) { var k = kind + ':' + id; if (seen[k]) return; seen[k] = 1; out.push(Object.assign({ kind: kind, id: id }, extra || {})); }
    if (/连音|连读|搬/.test(t)) push('rule', 'liaison');
    if (/鼻音化|함니다|임니다|습니다|ㅂ니다/.test(t)) push('rule', 'nasal');
    (t.match(/[가-힣]+/g) || []).forEach(function (w) {
      if (H.syllables(w).length < 1) return;
      var said = H.pronounce(w).map(function (d) { return H.compose(d.cho, d.jung, d.jong); }).join('');
      var sy = H.syllables(w).map(H.decompose);
      for (var i = 0; i + 1 < sy.length; i++) {
        if (sy[i].jong && sy[i + 1].cho === 'ㅇ' && sy[i].jong !== 'ㅇ') push('rule', 'liaison', { word: w, said: said });
        if (/[ㄱㄷㅂ]/.test(JONG_REP[sy[i].jong] || '') && /[ㄴㅁ]/.test(sy[i + 1].cho)) push('rule', 'nasal', { word: w, said: said });
      }
      if (/收音|받침|结尾|最后/.test(t)) sy.forEach(function (d) { if (d.jong && ctx.jong[JONG_REP[d.jong]]) push('jong', JONG_REP[d.jong], { word: w }); });
    });
    if (!out.length && /收音|받침/.test(t)) { var m = t.match(/[ㄱ-ㅎ]/); if (m && JONG_REP[m[0]] && ctx.jong[JONG_REP[m[0]]]) push('jong', JONG_REP[m[0]]); }
    return out.slice(0, 2);
  }

  var api = { unknownKana: unknownKana, PASS: PASS, TAG_ZH: TAG_ZH, SAME_SOUND: SAME_SOUND, JONG_REP: JONG_REP, jongContrast: jongContrast, sameSound: sameSound,
    DAY: DAY, SRS_DAYS: SRS_DAYS, srsId: srsId, srsAdd: srsAdd, srsGrade: srsGrade, srsDue: srsDue, srsItem: srsItem, checkReply: checkReply, STAGES: STAGES, STAGE_NAMES: STAGE_NAMES, FAST_MS: FAST_MS, Runner: Runner, rngFrom: rngFrom, shuffle: shuffle, fill: fill,
    itemTags: itemTags, isLaxAspListen: isLaxAspListen, laxAspPair: laxAspPair, capExcused: capExcused, pairAnswer: pairAnswer, confusables: confusables, isReal: isReal, audioSuspect: audioSuspect, okForListen: okForListen, commonSyl: commonSyl, realDistractors: realDistractors, listenOrRead: listenOrRead, diagnose: diagnose, contrastFor: contrastFor, buildReview: buildReview, allowedLetters: allowedLetters,
    scriptedAnswer: scriptedAnswer, normalizeTyped: normalizeTyped, checkFree: checkFree, mistakeText: mistakeText,
    lessonCoreCards: lessonCoreCards, srsPlan: srsPlan, srsDefer: srsDefer, SRS_DAILY: SRS_DAILY, scorePlacement: scorePlacement, buildExit: buildExit, scoreExit: scoreExit, ruleCardsFor: ruleCardsFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.KOCore = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
