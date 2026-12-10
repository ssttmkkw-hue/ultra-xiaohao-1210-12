#!/usr/bin/env node
/* 模拟 4 种学生走完第 1~12 课：node sim/simulate.js [每种学生人数=200] [输出=sim/report-3.md]
 * 第 3 轮：L12（이/가、이에요/예요）；第 7 节改为对比「第 2 轮全量卡 + 每次 30 张」和「第 3 轮核心卡 + 每日 20 张积压保护」；
 *          第 8 节：入学小测建议的「快速版」对 L2 用时 / 正确率的影响。
 * 第 2 轮：新增 L6~L11 的易混点参数（ㅕ/ㅛ、ㅘ/ㅝ、收音、音变、은/는…），choice 题型，以及「隔 1/3/7 天回来复习」的间隔重复场景（第 7 节）。
 * 关键点：用的是网页同一份 web/js/core.js（Runner）——提示、给答案、重出、放慢、加速、挑战题、小测补救都是真实分支。
 * 学生模型是参数化假设（见 PROFILES 注释），不是真人数据；报告用来发现课件结构问题，不用来预测真实成绩。
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const W = {}; W.window = W; vm.createContext(W);
for (const f of ['data/letters.js', 'data/words.js', 'data/lessons.js', 'data/persona.js', 'js/hangul.js', 'js/core.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'web', f), 'utf8'), W, { filename: f });
const H = W.KOHangul, C = W.KOCore, LESSONS = W.KO_LESSONS, WORDS = W.KO_WORDS;
const N = +process.argv[2] || 200;
const OUT = process.argv[3] || path.join(__dirname, 'report-3.md');

/* ───── 学生模型（假设） ─────
 * tagErr：遇到某类易混点时第一次答错的概率。base：其他原因（手滑、没认出字形）的错误率。
 * learn：被提示/给答案后，该类错误率乘的系数（越小学得越快）。stuck：这些易混点几乎不随提示改善。
 * rt：每题作答时间（毫秒，均匀分布）。read：每秒读多少个汉字。shadowBad：跟读自评「不太像」的概率。
 * 依据：日语只有 5 个元音、不靠送气区分辅音 → ㅓ/ㅗ、ㅡ/ㅜ、平音/送气音对会日语的人更难；
 *      普通话有送气/不送气对立 → 中文母语者送气音容易，但平音/紧音（都接近普通话不送气音）难。
 *      会日语的人有「っ」，紧音反而比纯中文背景容易一些。
 *      第 2 轮新增：ㅕ/ㅛ 是 ㅓ/ㅗ 的翻版（日语只有よ）→ 会日语的更难；收音 ㄴ/ㅁ/ㅇ：日语「ん」不区分这三种 → 会日语的人听辨难，
 *      中文有 -n/-ng 但没有 -m；收音 ㄱ/ㄷ/ㅂ：两种背景都没有（普通话无入声）；은/는、입니다、问候语：日语有平行结构 → 会日语的更容易。
 *      这些是教学经验上的假设，等真人数据校准。 */
const PROFILES = {
  zero: { name: '完全零基础（只会中文）', base: 0.08, learn: 0.6, rt: [3500, 7500], read: 5, shadowBad: 0.35, typeBase: 0.25,
    tagErr: { 'eo-o': 0.40, 'eu-u': 0.30, 'o-u': 0.15, 'eo-eu': 0.20, 'lax-asp': 0.15, 'lax-tense': 0.42, 'asp-tense': 0.30, 'n-r': 0.18, 'silent-ieung': 0.15, other: 0.10,
      'yeo-yo': 0.35, 'wa-wo': 0.25, 'y-glide': 0.08, 'w-glide': 0.12, 'a-eo': 0.12, 'ae-e': 0.45, 'jong-nasal': 0.28, 'jong-stop': 0.40, 'jong-none': 0.15, rule: 0.40, phrase: 0.25, particle: 0.25, copula: 0.20, subj: 0.22 } },
  ja: { name: '会日语（= kk）', base: 0.06, learn: 0.6, rt: [2800, 6000], read: 6, shadowBad: 0.25, typeBase: 0.15,
    tagErr: { 'eo-o': 0.48, 'eu-u': 0.42, 'o-u': 0.12, 'eo-eu': 0.15, 'lax-asp': 0.35, 'lax-tense': 0.25, 'asp-tense': 0.32, 'n-r': 0.04, 'silent-ieung': 0.06, other: 0.08,
      'yeo-yo': 0.45, 'wa-wo': 0.25, 'y-glide': 0.06, 'w-glide': 0.10, 'a-eo': 0.10, 'ae-e': 0.45, 'jong-nasal': 0.38, 'jong-stop': 0.35, 'jong-none': 0.12, rule: 0.30, phrase: 0.12, particle: 0.15, copula: 0.12, subj: 0.14 } },
  fast: { name: '学得快', base: 0.02, learn: 0.4, rt: [1100, 2300], read: 10, shadowBad: 0.08, typeBase: 0.04,
    tagErr: { 'eo-o': 0.12, 'eu-u': 0.10, 'o-u': 0.05, 'eo-eu': 0.05, 'lax-asp': 0.10, 'lax-tense': 0.12, 'asp-tense': 0.12, 'n-r': 0.03, 'silent-ieung': 0.02, other: 0.03,
      'yeo-yo': 0.12, 'wa-wo': 0.06, 'y-glide': 0.02, 'w-glide': 0.03, 'a-eo': 0.03, 'ae-e': 0.20, 'jong-nasal': 0.10, 'jong-stop': 0.10, 'jong-none': 0.03, rule: 0.10, phrase: 0.04, particle: 0.05, copula: 0.04, subj: 0.05 } },
  stubborn: { name: '总犯同样错误（ㅓ→ㅗ、平音↔紧音）', base: 0.06, learn: 0.6, rt: [2800, 6000], read: 6, shadowBad: 0.3, typeBase: 0.15, stuck: { 'eo-o': 0.97, 'lax-tense': 0.97, 'yeo-yo': 0.97 },
    tagErr: { 'eo-o': 0.80, 'eu-u': 0.35, 'o-u': 0.12, 'eo-eu': 0.15, 'lax-asp': 0.30, 'lax-tense': 0.70, 'asp-tense': 0.32, 'n-r': 0.04, 'silent-ieung': 0.06, other: 0.08,
      'yeo-yo': 0.75, 'wa-wo': 0.25, 'y-glide': 0.06, 'w-glide': 0.10, 'a-eo': 0.10, 'ae-e': 0.45, 'jong-nasal': 0.38, 'jong-stop': 0.35, 'jong-none': 0.12, rule: 0.30, phrase: 0.12, particle: 0.15, copula: 0.12, subj: 0.14 } }
};
const BRANCHES = ['hint', 'reveal', 'requeue', 'slowdown', 'focus', 'speedup', 'challenge', 'rushed', 'shadowBad', 'quizFail', 'quizPass'];
const SHOW_TAGS = ['eo-o', 'eu-u', 'lax-asp', 'lax-tense', 'asp-tense', 'yeo-yo', 'wa-wo', 'jong-nasal', 'jong-stop', 'jong-none', 'rule', 'phrase', 'particle', 'other', 'none'];
const BRANCH_ZH = { hint: '提示', reveal: '给答案', requeue: '重出', slowdown: '放慢', focus: '换讲法', speedup: '加速', challenge: '挑战题', rushed: '别急', shadowBad: '跟读重练', quizFail: '小测补救', quizPass: '小测通过' };
const TAG_ZH_OLD = { 'eo-o': 'ㅓ/ㅗ', 'eu-u': 'ㅡ/ㅜ', 'o-u': 'ㅗ/ㅜ', 'eo-eu': 'ㅓ/ㅡ', 'lax-asp': '平音/送气', 'lax-tense': '平音/紧音', 'asp-tense': '送气/紧音', 'n-r': 'ㄴ/ㄹ', 'silent-ieung': 'ㅇ 不发音', other: '其他/字形', none: '无特定（手滑、顺序、拼写）' };

const TAG_ZH = Object.assign({}, C.TAG_ZH, { none: '无特定（手滑、顺序、拼写）' });
/* ───── 时间模型（秒） ───── */
const T = { typing: 0.6, audio: 1.2, click: 1.0, cardSkim: 0.35, composeRow: 3, table3: 25, summary: 8, chunk: 10, quizResult: 4 };
const chars = lines => (lines || []).join('').length;

function makeStudent(profile, rng) {
  return { p: profile, rng, err: Object.assign({}, profile.tagErr) };
}
function uni(rng, [a, b]) { return a + (b - a) * rng(); }

/* 学生答一道题，返回 value；wrongTag 记录这次错是「因为什么」 */
function attempt(stu, item, attemptNo) {
  const { p, rng } = stu;
  const tags = item.tags && item.tags.length ? item.tags : [];
  if (item.t === 'poll') return { v: 0 };
  if (item.t === 'shadow') return { v: rng() < (attemptNo === 1 ? p.shadowBad : p.shadowBad / 2) ? 'bad' : 'good' };
  if (item.t === 'match') { let w = 0; item.pairs.forEach(() => { if (rng() < p.base + 0.04) w++; }); return { v: { wrongs: w } }; }
  if (item.t === 'choice') {
    const t = item.tag || 'phrase'; let e = stu.err[t] != null ? stu.err[t] : 0.15;
    if (attemptNo > 1) e *= 0.4; e = Math.min(0.9, e + p.base * 0.5);
    if (rng() < e) { const ds = item.opts.filter(o => o !== (item.ans || item.ko) && !(item.tried || []).includes(o)); if (ds.length) { const pk = ds[Math.floor(rng() * ds.length)]; (item.tried = item.tried || []).push(pk); return { v: pk, tag: t }; } }
    return { v: item.ans || item.ko };
  }
  // 每个易混点独立「掉坑」
  let fellTag = null;
  for (const t of tags) {
    let e = stu.err[t] != null ? stu.err[t] : 0.1;
    if (attemptNo > 1) e *= (p.stuck && p.stuck[t]) ? 0.85 : 0.4;   // 第二次尝试：提示有帮助（顽固错误帮助很小）
    if (item.easy) e *= 0.7;                                        // 两选一 + 刚看过对比卡
    if (rng() < e) { fellTag = t; break; }
  }
  const baseE = (item.t === 'type' ? p.typeBase : p.base) * (attemptNo > 1 ? 0.5 : 1);
  if (!fellTag && rng() >= baseE) return { v: item.t === 'type' ? H.romanize(item.ko) : item.ko };
  return { v: wrongValue(stu, item, fellTag), tag: fellTag || 'none' };
}
function wrongValue(stu, item, tag) {
  const { rng } = stu;
  const variants = C.confusables(item.ko).filter(v => { const d = H.diff(v, item.ko); if (!d || d.lengthMismatch) return false;
    const tg = d.jung ? C.contrastFor(d.jung[0], d.jung[1]) : d.cho ? C.contrastFor(d.cho[0], d.cho[1]) : d.jong ? C.jongContrast(d.jong[0], d.jong[1]) : null; return !tag || tg === tag; });
  if (item.t === 'listen' || item.t === 'read') {
    const ds = item.opts.filter(o => o !== item.ko && !(item.tried || []).includes(o));
    if (!ds.length) return item.ko; // 错项都试过了，只剩正确答案
    const match = ds.filter(o => { const d = H.diff(o, item.ko); if (!d || d.lengthMismatch) return false; const tg = d.jung ? C.contrastFor(d.jung[0], d.jung[1]) : d.cho ? C.contrastFor(d.cho[0], d.cho[1]) : d.jong ? C.jongContrast(d.jong[0], d.jong[1]) : null; return tg === tag; });
    const pick = (match.length ? match : ds)[Math.floor(rng() * (match.length || ds.length))];
    (item.tried = item.tried || []).push(pick); return pick;
  }
  if (item.t === 'build') {
    const d = H.decompose(item.ko);
    const vs = item.vs.filter(v => v !== d.jung && (!tag || C.contrastFor(v, d.jung) === tag)), cs = item.cs.filter(c => c !== d.cho && (!tag || C.contrastFor(c, d.cho) === tag));
    const js = (item.js || []).filter(j => j !== d.jong && (!tag || C.jongContrast(j, d.jong) === tag));
    if (js.length) return H.compose(d.cho, d.jung, js[0]);
    if (vs.length) return H.compose(d.cho, vs[0], d.jong); if (cs.length) return H.compose(cs[0], d.jung, d.jong);
    return H.compose(d.cho, item.vs.find(v => v !== d.jung), d.jong);
  }
  if (item.t === 'word') {
    const syl = H.syllables(item.ko);
    if (tag && tag !== 'none') { const alt = item.tiles.find(t => !syl.includes(t) && syl.some(s => { const d = H.diff(t, s); return d && !d.lengthMismatch && ((d.jung && C.contrastFor(d.jung[0], d.jung[1]) === tag) || (d.cho && C.contrastFor(d.cho[0], d.cho[1]) === tag)); }));
      if (alt) { const i = syl.findIndex(s => { const d = H.diff(alt, s); return d && !d.lengthMismatch && [d.cho, d.jung, d.jong].filter(Boolean).length === 1; }); if (i >= 0) { const w = syl.slice(); w[i] = alt; return w.join(''); } } }
    return syl.length > 1 ? syl.slice().reverse().join('') : item.tiles.find(t => t !== item.ko);
  }
  if (item.t === 'type') return variants.length ? H.romanize(variants[Math.floor(rng() * variants.length)]) : H.romanize(item.ko).replace(/[aeiou]/, 'x');
  return '??';
}

/* 跑一课，返回该课的统计 */
function runLesson(stu, lesson, wrongBook, seed, opts) {
  const rng = C.rngFrom(seed);
  const ctx = { letters: W.KO_LETTERS, words: WORDS, chunks: W.KO_CHUNKS, jong: W.KO_JONG, contrasts: W.KO_CONTRASTS, persona: W.KO_PERSONA, rng, knowsJa: true,
    reviewItems: C.buildReview(wrongBook, lesson.no, LESSONS, WORDS, rng, 3), allowedLetters: C.allowedLetters(LESSONS, lesson.no), reviewAllowed: C.allowedLetters(LESSONS, lesson.no - 1),
    compress: !!(opts && opts.compress), prev: opts && opts.prev, weak: (opts && opts.weak) || {} };
  const r = new C.Runner(lesson, ctx);
  const p = stu.p;
  let t = 0, u, guard = 0;
  const stageTime = {}, wrongTags = {}, itemFails = {}, timeline = [];
  let passiveRun = 0, passiveStart = null, longPassive = [], easyStreak = 0, maxEasyStreak = 0;
  const addT = (stage, sec, interactive, label) => {
    t += sec; stageTime[stage] = (stageTime[stage] || 0) + sec;
    if (interactive) { if (passiveRun > 75) longPassive.push({ stage: passiveStart.stage, from: passiveStart.label, sec: Math.round(passiveRun) }); passiveRun = 0; passiveStart = null; }
    else { if (!passiveStart) passiveStart = { stage, label }; passiveRun += sec; }
  };
  while ((u = r.next()).kind !== 'end' && guard++ < 2000) {
    const say = chars(u.lines) / p.read + (u.lines || []).length * T.typing;
    switch (u.kind) {
      case 'say': addT(u.stage, say, false, '「' + (u.lines[0] || '').slice(0, 16) + '…」'); break;
      case 'card': { const L = W.KO_LETTERS[u.letter]; addT(u.stage, say + (L.cue.length + L.ja.split('。')[0].length + 10) / p.read + (L.zh.length + 20) / p.read * T.cardSkim + T.audio + T.click, false, '字母卡 ' + u.letter); break; }
      case 'jong': { const J = W.KO_JONG[u.letter]; addT(u.stage, say + (J.cue.length + J.ja.split('。')[0].length + 10) / p.read + (J.zh.length + 20) / p.read * T.cardSkim + 2 * T.audio + T.click, false, '收音卡 ' + u.letter); break; }
      case 'rule': { const RU = W.KO_RULES[u.id]; addT(u.stage, say + chars(RU.lines.concat(RU.title, RU.ja)) / p.read + RU.ex.length * 3 + T.click, false, '音变卡 ' + u.id); break; }
      case 'vchange': addT(u.stage, say + u.pairs.length * 2.5 + T.click, false, '元音变化'); break;
      case 'dialog': addT(u.stage, say + u.dialog.lines.length * 4 + T.click, false, '对话'); break;
      case 'gloss': addT(u.stage, say + 8 + T.click, false, '逐字对照'); break;
      case 'hook': addT(u.stage, u.text.length / p.read + T.typing, false, '开场动机'); break;
      case 'unlock': addT(u.stage, say + u.unlock.items.length * 4 + T.click, true); break; // 自己先读再核对：算动手
      case 'compose': addT(u.stage, say + u.pairs.length * T.composeRow + T.click, false, '拼字演示'); break;
      case 'contrast': { const c = W.KO_CONTRASTS[u.id]; addT(u.stage, say + chars(c.lines.concat(c.ja || '')) / p.read + 4 * T.audio + c.pairs.length * 1.5 + T.click, false, '对比卡 ' + c.title); break; }
      case 'words': addT(u.stage, say + u.words.length * (T.audio + 1) + T.click, false, '例词 ' + u.words.join('、')); break;
      case 'table3': addT(u.stage, say + T.table3, false, '三分表'); break;
      case 'summary': addT(u.stage, T.summary, false, '要点'); break;
      case 'overview': addT(u.stage, say + u.letters.reduce((a, ch) => a + (W.KO_LETTERS[ch].cue.length + W.KO_LETTERS[ch].ja.split('。')[0].length) / p.read + T.audio, 0) + u.contrasts.length * (4 * T.audio + 4) + T.click, false, '一屏速览'); break;
      case 'chunk': addT(u.stage, T.chunk, false, '今日一句'); break;
      case 'quizResult': addT(u.stage, say + T.quizResult, false, '小测结果'); break;
      case 'ex': {
        const item = u.item; let res, n = 0; let firstOk = null;
        addT(u.stage, (item.t === 'listen' || item.t === 'build' || item.t === 'type' || item.t === 'shadow' || item.t === 'word' || item.play) ? T.audio : 0, true);
        do {
          n++;
          const a = attempt(stu, item, n);
          let ms = uni(rng, p.rt) * (item.t === 'match' ? 3 : item.t === 'word' || item.t === 'type' ? 1.6 : 1);
          if (a.tag) ms *= 1.15;
          res = r.answer(a.v, { ms: Math.round(ms) });
          addT(u.stage, ms / 1000 + chars(res.lines) / p.read + (res.play ? T.audio : 0) + (res.done && res.reveal ? T.click : 0), true);
          if (n === 1) firstOk = res.correct;
          if (!res.correct && a.tag && item.t !== 'shadow') { wrongTags[a.tag] = (wrongTags[a.tag] || 0) + 1;
            if (res.branch.includes('hint') || res.branch.includes('reveal')) { if (stu.err[a.tag] != null) stu.err[a.tag] *= (p.stuck && p.stuck[a.tag]) || p.learn; } }
          if (res.correct && n === 1) item.tags.forEach(tg => { if (stu.err[tg] != null) stu.err[tg] *= 0.95; });
          if (res.branch.includes('slowdown')) { /* 对比卡会在 pending 里出现，时间在那边算 */ }
        } while (!res.done && n < 6);
        if (!firstOk && ['listen', 'read', 'build', 'word', 'type', 'choice'].includes(item.t)) {
          const k = u.stage + ':' + item.t + ':' + item.ko; itemFails[k] = 1; // 每人每题只算一次（重出的题不重复计）
          if (u.mode !== 'quiz') { const w = wrongBook.find(x => x.ko === item.ko); if (w) w.n++; else wrongBook.push({ ko: item.ko, n: 1, last: seed }); }
        }
        if (n > 2) itemFails[u.stage + ':' + item.t + ':' + item.ko + ':reveal'] = 1;
        if (firstOk && ['listen', 'read', 'build', 'word'].includes(item.t) && u.mode !== 'quiz') { easyStreak++; maxEasyStreak = Math.max(maxEasyStreak, easyStreak); } else easyStreak = 0;
        break;
      }
    }
  }
  if (passiveRun > 75) longPassive.push({ stage: passiveStart.stage, from: passiveStart.label, sec: Math.round(passiveRun) });
  return { recap: r.recap(), talk: r.talkLog.slice(), min: t / 60, stageTime, events: r.stats.events, quiz: r.stats.quiz, firstTry: r.stats.firstTry, wrongFirst: r.stats.wrongFirst, wrongTags, itemFails, longPassive, maxEasyStreak, skipped: r.stats.skipped || 0 };
}

/* ───── 跑 ───── */
const results = {};
for (const [pid, prof] of Object.entries(PROFILES)) {
  results[pid] = LESSONS.map(() => []);
  for (let i = 0; i < N; i++) {
    const rng = C.rngFrom(1000 + i * 7919 + pid.length * 31);
    const stu = makeStudent(prof, rng), wrongBook = [];
    LESSONS.forEach((L, li) => results[pid][li].push(runLesson(stu, L, wrongBook, 17 + i * 101 + li)));
  }
}

/* ───── 汇总 ───── */
const pct = (a, q) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const f1 = x => (Math.round(x * 10) / 10).toFixed(1), f0 = x => String(Math.round(x)), P = x => Math.round(x * 100) + '%';
const md = [];
const summary = {};
md.push('# 模拟验证报告 · 第 3 轮', '', `生成：\`node sim/simulate.js ${N}\`（${new Date().toISOString().slice(0, 10)}）。每种学生模拟 ${N} 人，按顺序上第 1～${LESSONS.length} 课（错题本跨课累积，热身题从错题本抽）。`, '',
  '> 学生模型是**参数化假设**（见 `sim/simulate.js` 顶部 PROFILES 注释），用来暴露课件结构问题（哪里会卡、哪里拖沓、分支有没有被触发），不代表真实学习者的成绩。时间模型：读老师气泡按每秒 5～10 字，听一次音 1.2 秒，作答时间按学生类型取均匀分布。', '');
md.push('## 学生模型', '', '| 学生 | 基础失误 | ㅓ/ㅗ | ㅡ/ㅜ | 平/送气 | 平/紧 | 送气/紧 | ㅕ/ㅛ | 收音ㄴㅁㅇ | 收音ㄱㄷㅂ | 音变 | 은/는 | 提示后错误率×| 作答时间 |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const [pid, p] of Object.entries(PROFILES)) md.push(`| ${p.name} | ${P(p.base)} | ${P(p.tagErr['eo-o'])} | ${P(p.tagErr['eu-u'])} | ${P(p.tagErr['lax-asp'])} | ${P(p.tagErr['lax-tense'])} | ${P(p.tagErr['asp-tense'])} | ${P(p.tagErr['yeo-yo'])} | ${P(p.tagErr['jong-nasal'])} | ${P(p.tagErr['jong-stop'])} | ${P(p.tagErr.rule)} | ${P(p.tagErr.particle)} | ${p.learn}${p.stuck ? '（ㅓ/ㅗ、ㅕ/ㅛ、平/紧 ×0.97）' : ''} | ${p.rt[0] / 1000}–${p.rt[1] / 1000}s |`);

md.push('', '## 1. 每课用时与成绩', '', '| 学生 | 课 | 用时 中位/P90（分钟） | 首次答对率 | 小测均分 | 小测未过（<75%） | 讲解段占比 |', '|---|---|---|---|---|---|---|');
for (const [pid, p] of Object.entries(PROFILES)) {
  summary[pid] = [];
  LESSONS.forEach((L, li) => {
    const rs = results[pid][li];
    const mins = rs.map(r => r.min), ft = rs.map(r => r.firstTry / Math.max(1, r.firstTry + r.wrongFirst));
    const qs = rs.map(r => r.quiz.score / r.quiz.total), fail = rs.filter(r => !r.quiz.pass).length / rs.length;
    const teachShare = mean(rs.map(r => ((r.stageTime.intro || 0) + (r.stageTime.teach || 0) + (r.stageTime.demo || 0)) / (r.min * 60)));
    summary[pid].push({ lesson: L.id, med: pct(mins, 0.5), p90: pct(mins, 0.9), firstTry: mean(ft), quiz: mean(qs), fail, teachShare });
    md.push(`| ${li === 0 ? p.name : ''} | ${L.id} | ${f1(pct(mins, 0.5))} / ${f1(pct(mins, 0.9))}（计划 ${L.minutes}） | ${P(mean(ft))} | ${P(mean(qs))} | ${P(fail)} | ${P(teachShare)} |`);
  });
}

md.push('', '## 2. 老师分支触发（每人每课平均次数；括号内为至少触发一次的比例）', '', '| 学生 | 课 | ' + BRANCHES.map(b => BRANCH_ZH[b]).join(' | ') + ' |', '|---|---|' + BRANCHES.map(() => '---').join('|') + '|');
const coverage = {};
for (const [pid, p] of Object.entries(PROFILES)) {
  coverage[pid] = {};
  LESSONS.forEach((L, li) => {
    const rs = results[pid][li];
    md.push(`| ${li === 0 ? p.name : ''} | ${L.id} | ` + BRANCHES.map(b => { const m = mean(rs.map(r => r.events[b] || 0)), any = rs.filter(r => r.events[b]).length / rs.length; if (any) coverage[pid][b] = 1; return m ? `${f1(m)}（${P(any)}）` : '·'; }).join(' | ') + ' |');
  });
}
md.push('', '分支覆盖（任一课触发过）：', '');
for (const [pid, p] of Object.entries(PROFILES)) md.push(`- ${p.name}：` + BRANCHES.map(b => (coverage[pid][b] ? '✅' : '—') + BRANCH_ZH[b]).join(' '));

md.push('', '## 3. 答错分布（第一次答错的原因，占该学生全部错误的比例）', '', '| 学生 | ' + SHOW_TAGS.map(t => TAG_ZH[t]).join(' | ') + ' | 合计次数/人 |', '|---|' + SHOW_TAGS.map(() => '---').join('|') + '|---|');
for (const [pid, p] of Object.entries(PROFILES)) {
  const tot = {}; let all = 0;
  results[pid].forEach(rs => rs.forEach(r => Object.entries(r.wrongTags).forEach(([k, v]) => { tot[k] = (tot[k] || 0) + v; all += v; })));
  const shown = SHOW_TAGS.reduce((a, t) => a + (t === 'other' ? 0 : (tot[t] || 0)), 0); tot.other = all - shown;
  md.push(`| ${p.name} | ` + SHOW_TAGS.map(t => tot[t] ? P(tot[t] / all) : '·').join(' | ') + ` | ${f1(all / N)} |`);
}

md.push('', '## 4. 卡点：首次答错率最高的题（每种学生前 6）', '');
for (const [pid, p] of Object.entries(PROFILES)) {
  const agg = {};
  results[pid].forEach((rs, li) => rs.forEach(r => Object.entries(r.itemFails).forEach(([k, v]) => { const key = LESSONS[li].id + ' ' + k; agg[key] = (agg[key] || 0) + v; })));
  const top = Object.entries(agg).filter(([k]) => !k.endsWith(':reveal')).sort((a, b) => b[1] - a[1]).slice(0, 6);
  md.push(`**${p.name}**：` + top.map(([k, v]) => { const [lid, rest] = [k.split(' ')[0], k.split(' ')[1]]; const [st, t, ko] = rest.split(':'); const rv = agg[k + ':reveal'] || 0; return `${lid}·${({ warmup: '热身', teach: '讲解', guided: '引导', independent: '独立', quiz: '小测' })[st] || st}·${ko}（${({ listen: '听音', read: '看字', build: '拼读', word: '组词', type: '听写', choice: '选择' })[t]}）首错 ${P(v / N)}${rv ? '，两次都错 ' + P(rv / N) : ''}`; }).join('；'), '');
}

md.push('## 5. 无聊点', '', '### 5.1 连续被动听讲超过 75 秒的片段（所有学生都会遇到，按会日语的学生计时）', '');
const lp = {};
results.ja.forEach((rs, li) => rs.forEach(r => r.longPassive.forEach(x => { const k = LESSONS[li].id + ' · ' + ({ warmup: '热身', intro: '导入', teach: '讲解', demo: '示范', wrapup: '收尾', quiz: '小测' })[x.stage] + ' · 从' + x.from + '开始'; (lp[k] = lp[k] || []).push(x.sec); })));
const lpRows = Object.entries(lp).filter(([, v]) => v.length >= N * 0.5).sort((a, b) => mean(b[1]) - mean(a[1]));
md.push(lpRows.length ? lpRows.map(([k, v]) => `- ${k}：约 ${f0(mean(v))} 秒（${P(v.length / N)} 的人遇到）`).join('\n') : '- 没有超过 75 秒的连续讲解（每段讲解后都有动手环节）。', '');
md.push('### 5.2 「太简单」：学得快的学生连续答对的最长串（非小测题）', '', '| 课 | 平均最长连对 | 触发加速 | 被跳过的引导题/人 | 触发挑战题 |', '|---|---|---|---|---|');
LESSONS.forEach((L, li) => { const rs = results.fast[li]; md.push(`| ${L.id} | ${f1(mean(rs.map(r => r.maxEasyStreak)))} | ${P(rs.filter(r => r.events.speedup).length / N)} | ${f1(mean(rs.map(r => r.skipped)))} | ${P(rs.filter(r => r.events.challenge).length / N)} |`); });

// ── 改动前后对比（BASELINE=上一次的 json） ──
const BASE = process.env.BASELINE && fs.existsSync(process.env.BASELINE) ? JSON.parse(fs.readFileSync(process.env.BASELINE, 'utf8')) : null;
if (BASE) {
  md.push('', '## 6. 改动前 → 改动后（同样的学生模型和随机种子）', '', '| 学生 | 课 | 用时中位（分钟） | 首次答对率 | 小测均分 | 小测未过 |', '|---|---|---|---|---|---|');
  for (const [pid, p] of Object.entries(PROFILES)) summary[pid].forEach((s, li) => { const b = BASE.summary[pid] && BASE.summary[pid][li]; if (!b) return;
    md.push(`| ${li === 0 ? p.name : ''} | ${s.lesson} | ${f1(b.med)} → ${f1(s.med)} | ${P(b.firstTry)} → ${P(s.firstTry)} | ${P(b.quiz)} → ${P(s.quiz)} | ${P(b.fail)} → **${P(s.fail)}** |`); });
}
// ── 7. 间隔重复：第 2 轮（全量卡 + 每次最多 30 张）vs 第 3 轮（核心卡 + 每日 20 张积压保护） ──
// 记忆模型（假设）：每张卡有稳定度 S（天），隔 Δ 天能想起的概率 = exp(-Δ/S)。刚学完 S=4 天（易混对 S=2）；
// 复习想起来 → S×3；没想起来 → S×0.6（≥1）并按 Leitner 回第 1 盒。调度用网页同一份 core.srsGrade / srsDue / srsPlan / srsDefer。
// 上课期间（第 0~11 天，每天 1 课）每课热身复习 3 张；之后只靠复习页，比较几种回来频率，看到第 41 天。
function srsScenario(nStu, policy) {
  const DAY = C.DAY, rows = [];
  const regimes = [['每天开复习页', 1], ['每 3 天开一次', 3], ['每 7 天开一次', 7], ['每 14 天开一次', 14], ['只靠课前热身（3 张/课）', 0]];
  for (const [name, gap] of regimes) {
    let sessions = 0, reviews = 0, maxSess = 0, retained = 0, cardsN = 0, box4 = 0, lapses = 0, backlog = 0, deferredN = 0;
    for (let s = 0; s < nStu; s++) {
      const rng = C.rngFrom(9000 + s * 13), srs = {}, mem = {};
      const learn = (id, t, now) => { mem[id] = { S: t === 'contrast' ? 2 : 4, last: now }; };
      const review = (id, now) => {
        const m = mem[id], pr = Math.exp(-Math.max(0, now - m.last) / DAY / m.S), ok = rng() < pr;
        m.S = ok ? m.S * 3 : Math.max(1, m.S * 0.6); m.last = now; C.srsGrade(srs[id], ok, now); if (!ok) lapses++; return ok;
      };
      const END = 41;
      for (let day = 0; day <= END; day++) {
        const L = LESSONS[day];
        if (L) {
          const now = day * DAY + 3600e3;
          (policy === 'r3' ? C.srsPlan(srs, now).today : C.srsDue(srs, now)).slice(0, 3).forEach(id => review(id, now));
          const add = (k, key) => { const id = C.srsAdd(srs, k, key, now); if (!mem[id]) learn(id, k, now); };
          if (policy === 'r3') C.lessonCoreCards(L, W.KO_CONTRASTS, WORDS, W.KO_CHUNKS).forEach(c => add(c.kind, c.key));
          else { L.letters.forEach(x => add('letter', x));
            Object.values(L.stages).flat().forEach(st => { if (st.jongCard) add('jong', st.jongCard); if (st.chunk) add('chunk', st.chunk);
              (st.words || []).forEach(w => { if (WORDS[w] && WORDS[w].L === L.no) add('word', w); }); }); }
          if (rng() < 0.6) add('contrast', ['eo-o', 'eu-u', 'lax-asp', 'lax-tense', 'yeo-yo', 'jong-nasal', 'jong-stop'][day % 7]); // 课上答错 → 易混对即时成卡（两种策略相同）
        }
        if (day === LESSONS.length) backlog += C.srsDue(srs, day * DAY).length;
        if (gap && day >= 1 && day % gap === 0) {
          const now = day * DAY + 20 * 3600e3;
          let todo;
          if (policy === 'r3') { const plan = C.srsPlan(srs, now); deferredN += C.srsDefer(srs, plan.deferred, now); todo = plan.today; }
          else todo = C.srsDue(srs, now).slice(0, 30);
          todo.forEach(id => review(id, now)); sessions++; reviews += todo.length; maxSess = Math.max(maxSess, todo.length);
        }
      }
      const ids = Object.keys(srs); cardsN += ids.length;
      ids.forEach(id => { retained += Math.exp(-Math.max(0, (END + 1) * DAY - mem[id].last) / DAY / mem[id].S); if (srs[id].box >= 4) box4++; });
    }
    rows.push({ backlog: backlog / nStu, name, sessions: sessions / nStu, reviews: reviews / nStu, perSess: sessions ? reviews / sessions : 0, maxSess, retention: retained / cardsN, box4: box4 / cardsN, cards: cardsN / nStu, lapses: lapses / nStu, deferred: deferredN / nStu });
  }
  return rows;
}
const SRS2 = srsScenario(Math.min(N, 200), 'r2'), SRS3 = srsScenario(Math.min(N, 200), 'r3');
md.push('', '## 7. 间隔重复：第 2 轮「全量卡」vs 第 3 轮「核心卡 + 积压保护」（会日语的学生模型，第 0～41 天：前 12 天每天 1 课）', '',
  '> 记忆模型是假设：想起概率 = exp(−距上次复习的天数 / 稳定度)；刚学完稳定度 4 天（易混对 2 天），复习想起来 ×3、没想起来 ×0.6。调度用网页同一份 `core.srsGrade / srsDue / srsPlan / srsDefer`。',
  '> 第 2 轮：每课所有字母、收音、例词、整句都成卡，复习页每次最多 30 张（按两轮 15 张算）。第 3 轮：每课 3～5 张核心卡 + 易混对；每次最多 ' + C.SRS_DAILY + ' 张，超出的按「最易错优先」留下，其余顺延到后几天。「第 42 天平均记得」= 卡片在第 42 天的想起概率平均——**注意两种策略的卡片集合不同**（第 3 轮的卡少，是更核心的那部分），所以这一列不能直接比「谁记得更多」。每张卡按 10 秒估算用时。', '',
  '| 复习频率 | 策略 | 复习卡/人 | 第 12 天积压 | 每次复习张数（平均 / 最多） | 每次约几分钟（平均） | 42 天复习总量/人 | 顺延张次/人 | 第 42 天平均记得 | 进第 4 盒以上 |', '|---|---|---|---|---|---|---|---|---|---|');
SRS2.forEach((x, i) => { const y = SRS3[i];
  md.push(`| ${x.name} | 第 2 轮 | ${f0(x.cards)} | ${f0(x.backlog)} | ${f1(x.perSess)} / ${x.maxSess} | ${f1(x.perSess * 10 / 60)} | ${f0(x.reviews)} | — | ${P(x.retention)} | ${P(x.box4)} |`);
  md.push(`| | **第 3 轮** | **${f0(y.cards)}** | **${f0(y.backlog)}** | **${f1(y.perSess)} / ${y.maxSess}** | **${f1(y.perSess * 10 / 60)}** | ${f0(y.reviews)} | ${f0(y.deferred)} | ${P(y.retention)} | ${P(y.box4)} |`); });

// ── 8. 入学小测建议的「快速版」：L2（ㄴㅁㄹ ≈ な・ま・ら行） ──
const cmp = { normal: [], compress: [] };
for (let i = 0; i < N; i++) for (const mode of ['normal', 'compress']) {
  const stu = makeStudent(PROFILES.ja, C.rngFrom(5000 + i * 7)), wb = [];
  runLesson(stu, LESSONS[0], wb, 31 + i * 3);
  cmp[mode].push(runLesson(stu, LESSONS[1], wb, 77 + i * 3, { compress: mode === 'compress' }));
}
md.push('', '## 8. 「快速版」对第 2 课的影响（会日语的学生模型，先上完第 1 课）', '',
  '> 入学小测里 ㄴ/ㄹ 听辨全对、会日语 → 建议第 2 课用快速版：导入 + 讲解 + 示范压成「一屏速览」（3 个字母 + ㄴ/ㄹ 对比卡），直接进引导练习。学生模型不区分「看了一屏速览」和「听完完整讲解」的学习效果（这正是模型测不出来的部分），所以正确率一列只说明「至少没有因为题目本身变难」。', '',
  '| 版本 | 用时中位（分钟） | 首次答对率 | 小测均分 | 小测未过 |', '|---|---|---|---|---|');
for (const [k, rs] of Object.entries(cmp)) {
  const mins = rs.map(r => r.min).sort((a, b) => a - b), ft = mean(rs.map(r => r.firstTry / Math.max(1, r.firstTry + r.wrongFirst))), q = mean(rs.map(r => r.quiz ? r.quiz.score / r.quiz.total : 0)), fail = rs.filter(r => r.quiz && !r.quiz.pass).length / rs.length;
  md.push(`| ${k === 'normal' ? '完整版' : '快速版'} | ${f1(mins[Math.floor(mins.length / 2)])} | ${P(ft)} | ${P(q)} | ${P(fail)} |`);
}

const NOTES = path.join(__dirname, path.basename(OUT).replace(/^report/, 'findings'));
if (fs.existsSync(NOTES)) md.splice(md.findIndex(l => l.startsWith('## 学生模型')), 0, fs.readFileSync(NOTES, 'utf8').trim(), '');
fs.writeFileSync(OUT.replace(/\.md$/, '.json'), JSON.stringify({ N, summary, coverage }, null, 2));
fs.writeFileSync(OUT, md.join('\n') + '\n');
console.log(md.slice(0, 0).join('\n'));
console.log('写入 ' + path.relative(ROOT, OUT));
// 控制台简表
for (const [pid, p] of Object.entries(PROFILES)) console.log(p.name.padEnd(16), summary[pid].map(s => `${s.lesson} ${f1(s.med)}m 首对${P(s.firstTry)} 测${P(s.quiz)} 挂${P(s.fail)}`).join(' | '));
