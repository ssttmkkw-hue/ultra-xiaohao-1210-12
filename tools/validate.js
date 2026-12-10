#!/usr/bin/env node
/* 课件数据校验：node tools/validate.js
 * 检查韩文字/罗马音/例词/题目是否自洽：
 *   字母卡   rr 与修订罗马字表一致；示范音节 = 该字母 + ㅏ（辅音）或 ㅇ + 该元音
 *   例词     rr 与规则转写一致；只用到 L 课及以前的字母；汉字词的汉字数 = 音节数；中文/日语释义齐全
 *   今日一句 rr 与规则转写一致
 *   讲解文本 形如「나(na)」「어머니（eomeoni）」的标注逐个复核；文本里出现超纲字母给警告
 *   题目     正确答案恰好出现一次、选项不重复、选项罗马音不撞车（看字选音题）、拼读题的辅音/元音在可选块里、
 *            组词题的音节块够用、配对标签不重复、超纲字母、引用的词/对比卡/字母都存在
 *   对比卡   每组 pairs 只在该对比的字母上不同（含收音对比）；same=true 的对比（ㅐ/ㅔ）不能出现在听音题干扰项里
 *   收音卡   示范音节的收音 = 该代表音；members 都归到这个代表音
 *   音变卡   said（读音）= 规则推出的读音
 *   第 2 轮新增：choice 题（答案恰好一个、选项不重复）、听音题选项不能同音（罗马音相同 / ㅐㅔ 合并）、
 *            「真实世界解锁」只用已学字母、对话行可转写、收音在第 8 课之前不能出现在练习里。
 *   第 3 轮新增：每课核心卡 3～5 个（存在、字母已学、能出复习题），全课程复习卡总量 ≤ 70；
 *            入学小测（AX / ABX 听辨题答案和音一致、认读题答案 = 规则转写）；结业测验（音节池能出 4 选项、三元组是最小对立、
 *            读音题答案 = 规则推出的读音、自我介绍题标准答案能通过判分）；自由书写判分、提问 → 规则卡匹配、复习积压保护的固定用例。
 *   第 4 轮新增：自动修复后仍可疑的音频不当听音/听写题干；会被播放的最小对立（对比卡、结业 B、入学小测）只用真词/常见音节；
 *            热身复习听音题不出非词干扰项；入学小测「跳过」只在听辨 + 认读全对时出现。
 * 白名单（显式说明，不算警告）：
 *   say/hook 步骤带 preview: true —— 预告下节课内容，允许出现未学字母（只校验罗马音标注）
 *   题目带 why: '…' —— 干扰项不针对已知易混点，但出题意图已写明（例如第一题建立信心、考字形）
 * 有错误时退出码 1；警告必须为 0（未解释的警告视为课件问题）。
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const W = {}; W.window = W; vm.createContext(W);
for (const f of ['data/letters.js', 'data/words.js', 'data/lessons.js', 'data/persona.js', 'data/tests.js', 'data/audio-manifest.js', 'js/hangul.js', 'js/core.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'web', f), 'utf8'), W, { filename: f });
const H = W.KOHangul, C = W.KOCore, LET = W.KO_LETTERS, WORDS = W.KO_WORDS, LESSONS = W.KO_LESSONS, CON = W.KO_CONTRASTS, CH = W.KO_CHUNKS, P = W.KO_PERSONA, JONG = W.KO_JONG, RULES = W.KO_RULES;
const PLACE = W.KO_PLACEMENT, EXIT = W.KO_EXIT;

const errors = [], warns = []; let checks = 0;
// --selftest：故意注入几类典型错误，确认校验器真能抓到
const SELFTEST = process.argv.includes('--selftest');
const injected = [];
if (SELFTEST) {
  const inj = (name, fn) => { fn(); injected.push(name); };
  inj('例词罗马音错', () => { WORDS['어머니'].rr = 'omoni'; });
  inj('字母卡罗马音错', () => { LET['ㅡ'].rr = 'u'; });
  inj('例词超纲', () => { WORDS['바다'].L = 2; });
  inj('听音题缺正确答案', () => { LESSONS[0].stages.guided[1].set[0].opts = ['오', '우']; });
  inj('组词题缺音节块', () => { LESSONS[1].stages.guided[1].set[4].tiles = ['나', '너', '모']; });
  inj('看字选音罗马音撞车', () => { LESSONS[0].stages.guided[1].set[2].opts = ['오', '오', '우']; });
  inj('讲解文本罗马音错', () => { LESSONS[0].stages.intro[2].say = '比如 나(nah)'; });
  inj('汉字字数不符', () => { WORDS['가구'].hanja = '家具類'; });
  inj('对比卡不是最小对立', () => { CON['eo-o'].pairs.push(['어', '우']); });
  inj('听音题选项同音', () => { LESSONS[5].stages.quiz[1].set[0].opts = ['여', '요', '어']; LESSONS[5].stages.guided[1].set[0] = { t: 'listen', ko: '개', opts: ['개', '게'] }; });
  inj('音变卡读音错', () => { RULES.nasal.ex[0].said = '입니다'; });
  inj('收音提前出现', () => { LESSONS[6].stages.quiz[1].set[0] = { t: 'listen', ko: '반', opts: ['반', '바'] }; });
  inj('choice 答案不在选项里', () => { LESSONS[9].stages.quiz[1].set[0].ans = '안녕'; });
  inj('核心卡太多', () => { LESSONS[1].core = ['어머니', '너무', '나라', '나무', '머리', '우리']; });
  inj('入学小测 AX 答案错', () => { PLACE.listen[2].ans = '不一样'; });
  inj('结业读音题答案错', () => { EXIT.said[2].ans = '[입니다]'; EXIT.said[2].opts[1] = '[입니다]'; });
  inj('可疑音频当听音题干', () => { LESSONS[4].stages.quiz[1].set.push({ t: 'listen', ko: '싸다', opts: ['사다', '싸다'] }); });
  inj('对比卡播放非词', () => { CON['wa-wo'].pairs.push(['과', '궈']); });
}
const err = (where, msg) => errors.push(`✗ [${where}] ${msg}`);
const warn = (where, msg) => warns.push(`! [${where}] ${msg}`);
const check = (cond, where, msg) => { checks++; if (!cond) err(where, msg); return cond; };
const isHangulWord = s => typeof s === 'string' && s.length > 0 && Array.from(s).every(H.isSyllable);
const isPhrase = s => typeof s === 'string' && /[가-힣]/.test(s) && /^[가-힣\s.,?!]+$/.test(s);
const overOf = (s, allowed) => H.jamoSet(s).filter(j => !allowed[j]);
const known = ko => WORDS[ko] || CH[ko];
let explained = 0;

// ── 字母卡 ──
for (const [ch, L] of Object.entries(LET)) {
  const w = 'letters.' + ch;
  check(L.ch === ch, w, 'ch 字段与键不一致');
  ['cue', 'mouth', 'zh', 'ja', 'trap', 'shape', 'ipa'].forEach(k => check(!!L[k], w, '缺少 ' + k));
  if (L.kind === 'vowel') {
    check(H.JUNG.includes(ch), w, '不是元音字母');
    check(L.rr === H.RR_JUNG[ch], w, `rr=${L.rr}，修订罗马字应为 ${H.RR_JUNG[ch]}`);
    const d = H.decompose(L.sample); check(d && d.cho === 'ㅇ' && d.jung === ch && !d.jong, w, `示范音节 ${L.sample} 应为 ㅇ+${ch}`);
  } else {
    check(H.CHO.includes(ch), w, '不是初声辅音');
    check(L.rr === H.RR_CHO[ch], w, `rr=${L.rr}，修订罗马字（初声）应为 ${H.RR_CHO[ch]}`);
    const d = H.decompose(L.sample); check(d && d.cho === ch && d.jung === 'ㅏ' && !d.jong, w, `示范音节 ${L.sample} 应为 ${ch}+ㅏ`);
    check(!!L.name, w, '缺少字母名称');
  }
  check(L.cue.length <= 16, w, `cue 太长（${L.cue.length} 字），纠错气泡里要一句话说完`);
}

// ── 例词 ──
const introducedBy = {}; // 字母 → 第几课
LESSONS.forEach(l => l.letters.forEach(x => { check(!introducedBy[x], 'lessons', `字母 ${x} 在多课重复引入`); introducedBy[x] = l.no; check(!!LET[x], l.id, `字母 ${x} 没有字母卡`); }));
const allowedAt = n => C.allowedLetters(LESSONS, n);
for (const [ko, x] of Object.entries(WORDS)) {
  const w = 'words.' + ko;
  if (!check(isHangulWord(ko), w, '不是纯韩文音节')) continue;
  check(x.rr === H.romanize(ko), w, `rr=${x.rr}，规则转写为 ${H.romanize(ko)}`);
  check(!!x.zh && !!x.ja, w, '缺中文或日语释义');
  check(Number.isInteger(x.L), w, '缺少 L（首次出现的课）');
  const over = H.jamoSet(ko).filter(j => !allowedAt(x.L)[j]);
  check(!over.length, w, `第 ${x.L} 课还没学 ${over.join(' ')}`);
  if (x.hanja) {
    check(Array.from(x.hanja).length === H.syllables(ko).length, w, `汉字 ${x.hanja} 的字数和音节数不一致`);
    check(!!x.jaOn && /^[぀-ゟ]+$/.test(x.jaOn), w, '汉字词要给日语音读（平假名）');
  }
}
for (const [ko, x] of Object.entries(CH)) check(x.rr === H.romanize(ko), 'chunks.' + ko, `rr=${x.rr}，规则转写为 ${H.romanize(ko)}`);

// ── 文本里的「韩文(罗马音)」标注 ──
function scanText(where, text, allowed) {
  if (!text) return;
  const re = /([가-힣]+)\s*[（(]\s*([a-z]+)\s*[)）]/g; let m;
  while ((m = re.exec(text))) check(H.romanize(m[1]) === m[2], where, `「${m[1]}（${m[2]}）」罗马音应为 ${H.romanize(m[1])}`);
  const re2 = /([가-힣]+)\s*=\s*([a-z]+)\b/g;
  while ((m = re2.exec(text))) check(H.romanize(m[1]) === m[2], where, `「${m[1]} = ${m[2]}」罗马音应为 ${H.romanize(m[1])}`);
  if (allowed) {
    const words = text.match(/[가-힣]+/g) || [];
    words.forEach(wd => { if (CH[wd]) return; const over = H.jamoSet(wd).filter(j => !allowed[j]); if (over.length) warn(where, `文本里的「${wd}」用到未学字母 ${over.join(' ')}（预告可以，练习不行）`); });
  }
}
for (const [ch, L] of Object.entries(LET)) ['mouth', 'zh', 'ja', 'trap', 'shape'].forEach(k => scanText('letters.' + ch + '.' + k, L[k]));
for (const [id, c] of Object.entries(CON)) { c.lines.forEach(t => scanText('contrasts.' + id, t)); scanText('contrasts.' + id, c.ja); scanText('contrasts.' + id + '.alt', c.alt); }
for (const [k, J] of Object.entries(JONG)) {
  const w = 'jong.' + k;
  ['cue', 'mouth', 'zh', 'ja', 'trap'].forEach(f => { check(!!J[f], w, '缺少 ' + f); scanText(w + '.' + f, J[f]); });
  const d = H.decompose(J.sample); check(d && d.jong === k, w, `示范音节 ${J.sample} 的收音应为 ${k}`);
  check(J.rr === H.romanize(J.sample).replace(/^[a-z]*?[aeiouwy]+/, ''), w, `rr=${J.rr} 与 ${J.sample} 的转写 ${H.romanize(J.sample)} 不一致`);
  J.members.forEach(m => check(C.JONG_REP[m] === k, w, `${m} 收音不读 [${k}]`));
  (J.ex || []).forEach(x => check(!!WORDS[x], w, '例词库里没有 ' + x));
  check(J.cue.length <= 16, w, 'cue 太长');
}
for (const [k, R] of Object.entries(RULES)) {
  const w = 'rules.' + k;
  R.lines.forEach(t => scanText(w, t)); scanText(w, R.ja);
  R.ex.forEach(x => { const said = H.pronounce(x.ko).map(d => H.compose(d.cho, d.jung, d.jong)).join(''); check(said === x.said, w, `${x.ko} 读音写成 [${x.said}]，规则推出 [${said}]`); });
}
P.faq.forEach((f, i) => scanText('persona.faq' + i, f.answer));

// ── 对比卡 ──
for (const [id, c] of Object.entries(CON)) {
  for (const [a, b] of c.pairs) {
    const d = H.diff(a, b), w = 'contrasts.' + id;
    if (!check(d && !d.lengthMismatch, w, `${a}/${b} 长度不同或相同`)) continue;
    const parts = [d.cho, d.jung, d.jong].filter(Boolean);
    check(parts.length === 1, w, `${a}/${b} 不止一处不同`);
    if (id === 'lax-asp' || id === 'lax-tense' || id === 'asp-tense') check(!!d.cho && C.contrastFor(d.cho[0], d.cho[1]) === id, w, `${a}/${b} 不是 ${id} 对立`);
    else if (/^jong-/.test(id)) check(!!d.jong && C.jongContrast(d.jong[0], d.jong[1]) === id, w, `${a}/${b} 不是 ${id} 对立`);
    else if (id !== 'silent-ieung') check(C.contrastFor((d.jung || d.cho)[0], (d.jung || d.cho)[1]) === id, w, `${a}/${b} 不是 ${id} 对立`);
    if (!c.same) check(H.romanize(a) !== H.romanize(b) && !C.sameSound(a, b), w, `${a}/${b} 读音相同，不能当听辨对比`);
  }
}

// ── 课程与题目 ──
const stats = { items: 0, byType: {} };
for (const L of LESSONS) {
  const allowed = allowedAt(L.no);
  const cards = new Set();
  check(L.goals && L.goals.length >= 3, L.id, '每课至少 3 条可检验目标');
  for (const st of C.STAGES) check(Array.isArray(L.stages[st]) && L.stages[st].length, L.id, `缺少「${C.STAGE_NAMES[st]}」段`);
  for (const [st, steps] of Object.entries(L.stages)) {
    check(C.STAGES.includes(st), L.id, '未知的段 ' + st);
    steps.forEach((s, si) => {
      const w = `${L.id}.${st}[${si}]`;
      [].concat(s.say || []).concat(s.hook ? [s.hook] : []).forEach(t => { scanText(w, t, s.preview ? null : allowed); if (t.length > 70) warn(w, `一个气泡 ${t.length} 字，超过 70 字（老师一次只讲一个点）`); });
      if (s.preview) explained++;
      if (s.jongCard) { check(!!JONG[s.jongCard], w, '收音卡不存在：' + s.jongCard); check(!!allowed[H.JONG_TOKEN], w, '收音卡出现在第 8 课之前'); }
      if (s.rule) check(!!RULES[s.rule], w, '音变卡不存在：' + s.rule);
      if (s.play) check(isPhrase(s.play), w, 'play 不是韩文：' + s.play);
      if (s.vchange) s.vchange.forEach(p => p.forEach(j => check(H.JUNG.includes(j), w, '不是元音：' + j)));
      if (s.gloss) check(!s.ko || isPhrase(s.ko), w, 'gloss 的 ko 不是韩文');
      if (s.dialog) s.dialog.lines.forEach((ln, li) => { check(isPhrase(ln.ko) && !!ln.zh && !!ln.who, `${w}.dialog[${li}]`, '对话行要有 who/ko/zh');
        const ov = overOf(ln.ko, allowed); check(!ov.length, `${w}.dialog[${li}]`, `${ln.ko} 用到未学 ${ov.join(' ')}`); });
      if (s.unlock) { check(s.unlock.items.length >= 3, w, '真实世界解锁至少 3 项'); s.unlock.items.forEach(x => {
        check(isPhrase(x.ko) && !!x.zh, w, '解锁项要有 ko/zh：' + x.ko); const ov = overOf(x.ko, allowed); check(!ov.length, w, `解锁项 ${x.ko} 用到未学 ${ov.join(' ')}`); }); L._unlock = true; }
      if (s.hook) L._hook = true;
      if (s.card) { check(!!LET[s.card], w, '字母卡不存在：' + s.card); cards.add(s.card); }
      if (s.contrast) check(!!CON[s.contrast], w, '对比卡不存在：' + s.contrast);
      if (s.compose) s.compose.forEach(([c0, v, j]) => { check(!!H.compose(c0, v, j || ''), w, `拼不出 ${c0}+${v}${j ? '+' + j : ''}`); if (j) check(!!allowed[H.JONG_TOKEN], w, '收音拼字出现在第 8 课之前'); });
      if (s.words) s.words.forEach(x => { check(!!known(x), w, '例词库 / 今日一句里都没有 ' + x); if (WORDS[x]) { const ov = overOf(x, allowed); check(!ov.length, w, `例词 ${x} 用到未学 ${ov.join(' ')}`); } });
      if (s.chunk) check(!!CH[s.chunk], w, '今日一句不存在：' + s.chunk);
      (s.set || []).forEach((it, ii) => checkItem(it, `${w}.set[${ii}]`, allowed, st));
    });
  }
  L.letters.forEach(x => check(cards.has(x), L.id, `本课字母 ${x} 没有字母卡讲解步骤`));
  check(L._hook && !!L.hook, L.id, '缺少开场动机（hook）');
  check(L._unlock, L.id, '缺少「真实世界解锁」');
  const quiz = (L.stages.quiz || []).flatMap(s => s.set || []);
  check(quiz.length >= 6, L.id, `小测只有 ${quiz.length} 题`);
  const types = new Set(L.stages.guided.concat(L.stages.independent).flatMap(s => s.set || []).map(i => i.t));
  check(types.size >= 5, L.id, `练习题型只有 ${[...types].join(',')}`);
}

function checkItem(it, w, allowed, stage) {
  stats.items++; stats.byType[it.t] = (stats.byType[it.t] || 0) + 1;
  if (it.t === 'poll') { check(it.opts && it.opts.length >= 2 && it.opts.every(o => o.text && o.reply), w, 'poll 选项要有 text 和 reply'); return; }
  if (it.t === 'match') {
    check(it.pairs.length >= 3, w, '配对至少 3 组');
    const labels = it.pairs.map(k => it.by === 'rr' ? H.romanize(k) : (known(k) || {}).zh);
    check(labels.every(Boolean), w, '配对项缺释义：' + it.pairs.filter((k, i) => !labels[i]).join(','));
    check(new Set(labels).size === labels.length, w, '配对标签重复：' + labels.join('/'));
    check(new Set(it.pairs).size === it.pairs.length, w, '配对项重复');
    it.pairs.forEach(k => { const over = overOf(k, allowed); check(!over.length, w, `${k} 用到未学字母 ${over.join(' ')}`); });
    return;
  }
  if (it.t === 'choice') {
    check(!!it.q && Array.isArray(it.opts) && it.opts.length >= 2 && it.opts.length <= 4, w, 'choice 要有 q 和 2~4 个选项');
    const ans = it.ans || it.ko;
    check(it.opts.filter(o => o === ans).length === 1, w, `答案「${ans}」在选项里出现 ${it.opts.filter(o => o === ans).length} 次`);
    check(new Set(it.opts).size === it.opts.length, w, '选项重复');
    check(isPhrase(it.ko), w, 'choice 的 ko（记录用的韩文）缺失：' + it.ko);
    // 今日一句里的整句（CHUNKS）按「整句先学」处理，不要求每个字母都学过
    [it.ko, it.play].concat(it.opts.filter(isPhrase)).filter(x => x && !CH[x]).forEach(x => { const ov = overOf(x, allowed); check(!ov.length, w, `${x} 用到未学 ${ov.join(' ')}`); });
    if (it.play) check(isPhrase(it.play), w, 'play 不是韩文');
    [it.q, it.hint, it.explain].forEach(t => scanText(w, t));
    if (!it.tag && !it.why) warn(w, 'choice 题没有 tag（考什么）');
    return;
  }
  const phraseOk = ['shadow', 'word', 'type'].includes(it.t) && CH[it.ko] && isPhrase(it.ko);
  if (!check(isHangulWord(it.ko) || phraseOk, w, '正确答案不是韩文：' + it.ko)) return;
  const over = overOf(it.ko, allowed); check(!over.length, w, `${it.ko} 用到未学字母 ${over.join(' ')}`);
  if (['word', 'type'].includes(it.t) || (it.t === 'shadow' && H.syllables(it.ko).length > 1)) check(!!known(it.ko), w, `例词库里没有 ${it.ko}（需要中文释义）`);
  if (it.hint) scanText(w, it.hint);
  if (it.t === 'listen' || it.t === 'read') {
    check(it.opts.filter(o => o === it.ko).length === 1, w, `选项里正确答案 ${it.ko} 出现 ${it.opts.filter(o => o === it.ko).length} 次`);
    check(new Set(it.opts).size === it.opts.length, w, '选项重复');
    check(it.opts.length >= 2 && it.opts.length <= 4, w, '选项数应为 2~4');
    it.opts.forEach(o => { check(isHangulWord(o), w, '选项不是韩文：' + o); const ov = H.jamoSet(o).filter(j => !allowed[j]); check(!ov.length, w, `选项 ${o} 用到未学字母 ${ov.join(' ')}`); });
    const rrs = it.opts.map(H.romanize); check(new Set(rrs).size === rrs.length, w, '选项罗马音撞车：' + rrs.join('/'));
    if (it.t === 'listen') it.opts.forEach(o => { if (o !== it.ko) check(!C.sameSound(o, it.ko), w, `听音题选项 ${o} 和答案 ${it.ko} 读音相同（ㅐ/ㅔ 等已合并）`); });
    const tags = C.itemTags(it);
    if (!tags.length) { if (it.why) explained++; else warn(w, `${it.ko} 的干扰项不针对任何已知易混点（如有意为之，请加 why 说明）`); }
  }
  if (it.t === 'build') {
    const d = H.decompose(it.ko);
    if (d.jong) { check(Array.isArray(it.js) && it.js.includes(d.jong), w, `收音块里没有 ${d.jong}`); check(!!allowed[H.JONG_TOKEN], w, '收音拼读出现在第 8 课之前'); }
    else check(!it.js, w, '没有收音的题不要给收音块');
    check(it.cs.includes(d.cho), w, `辅音块里没有 ${d.cho}`); check(it.vs.includes(d.jung), w, `元音块里没有 ${d.jung}`);
    [...it.cs, ...it.vs, ...(it.js || [])].forEach(j => check(!!allowed[j], w, `积木块 ${j} 还没学`));
  }
  if (it.t === 'word') {
    const need = H.syllables(it.ko), pool = it.tiles.slice();
    need.forEach(sy => { const i = pool.indexOf(sy); if (check(i >= 0, w, `音节块缺 ${sy}`)) pool.splice(i, 1); });
    check(pool.length >= 1, w, '组词题至少要 1 个干扰块');
    it.tiles.forEach(t => { const ov = H.jamoSet(t).filter(j => !allowed[j]); check(!ov.length, w, `音节块 ${t} 用到未学字母 ${ov.join(' ')}`); });
    // 干扰块不能拼出另一个也算对的词
    const alt = Object.keys(WORDS).filter(k => k !== it.ko && WORDS[k].zh === (WORDS[it.ko] || {}).zh); check(!alt.length, w, '有同义词也能拼：' + alt.join(','));
  }
}

// ── 第 3 轮：核心复习卡 ──
let coreTotal = 0;
for (const L of LESSONS) {
  const w = L.id + '.core', core = L.core || [];
  check(core.length >= 3 && core.length <= 5, w, `核心词/整句应为 3～5 个，现在 ${core.length} 个`);
  core.forEach(k => { check(!!known(k), w, '核心卡在例词库 / 今日一句里都没有：' + k); if (WORDS[k]) { const ov = overOf(k, allowedAt(L.no)); check(!ov.length, w, `核心词 ${k} 用到未学 ${ov.join(' ')}`); } });
  const cards = C.lessonCoreCards(L, CON, WORDS, CH); coreTotal += cards.length;
  const ctx = { letters: LET, jong: JONG, words: WORDS, chunks: CH, contrasts: CON, allowed: allowedAt(L.no), rng: C.rngFrom(3) };
  cards.forEach(c => { const id = C.srsId(c.kind, c.key); check(!!C.srsItem(id, { kind: c.kind, key: c.key, box: 1, due: 0, reps: 0, lapses: 0 }, ctx), w, `核心卡 ${id} 学完本课后出不了复习题`); });
}
check(coreTotal <= 70, 'core', `全课程核心复习卡 ${coreTotal} 张，超过 70（第 2 轮约 125 张，目标是显著减少）`);
// 积压保护：50 张到期 → 今天只做 SRS_DAILY 张（最易错的在前），其余顺延且每天不超过上限
(() => {
  const srs = {}, now = 1e12; for (let i = 0; i < 50; i++) srs['W:' + i] = { kind: 'word', key: String(i), box: 1 + (i % 5), due: now - 1000 * i, reps: 1, lapses: i === 49 ? 5 : 0 };
  const plan = C.srsPlan(srs, now); check(plan.today.length === C.SRS_DAILY && plan.deferred.length === 50 - C.SRS_DAILY, 'srsPlan', `积压 50 张应拆成 ${C.SRS_DAILY} + ${50 - C.SRS_DAILY}，实际 ${plan.today.length} + ${plan.deferred.length}`);
  check(plan.today[0] === 'W:49', 'srsPlan', '答错次数最多的卡应排在今天第一张，实际 ' + plan.today[0]);
  C.srsDefer(srs, plan.deferred, now); const days = {}; plan.deferred.forEach(id => { const d = Math.round((srs[id].due - now) / C.DAY); days[d] = (days[d] || 0) + 1; });
  check(Object.values(days).every(n => n <= C.SRS_DAILY) && !C.srsDue(srs, now).some(id => plan.deferred.includes(id)), 'srsDefer', '顺延后每天应不超过上限、今天不再到期：' + JSON.stringify(days));
})();

// ── 第 3 轮：入学小测 ──
PLACE.listen.concat(PLACE.read).forEach(it => {
  const w = 'placement.' + it.id;
  check(it.opts.filter(o => o === it.ans).length === 1, w, `答案「${it.ans}」在选项里出现 ${it.opts.filter(o => o === it.ans).length} 次`);
  check(new Set(it.opts).size === it.opts.length, w, '选项重复');
  if (it.sec === 'listen') {
    check(!!C.TAG_ZH[it.tag] && !!CON[it.tag], w, '听辨题要标易混点 tag（且有对比卡）：' + it.tag);
    if (it.pair) { const same = it.pair[0] === it.pair[1]; check(it.ans === (same ? '一样' : '不一样'), w, `${it.pair.join('/')} 应为「${same ? '一样' : '不一样'}」`);
      if (!same) { const d = H.diff(it.pair[0], it.pair[1]); check(d && !d.lengthMismatch && [d.cho, d.jung, d.jong].filter(Boolean).length === 1 && !C.sameSound(it.pair[0], it.pair[1]), w, `${it.pair.join('/')} 不是读音不同的最小对立`); } }
    if (it.seq) { const i = it.seq.indexOf(it.play); check(i >= 0 && it.ans === '第 ' + (i + 1) + ' 个', w, `ABX：${it.play} 在 ${it.seq.join('')} 里是第 ${i + 1} 个，答案写成 ${it.ans}`);
      check(new Set(it.seq.map(H.romanize)).size === it.seq.length, w, 'ABX 三个音罗马音撞车'); }
  } else {
    check(it.ans === H.romanize(it.ko), w, `${it.ko} 的罗马音是 ${H.romanize(it.ko)}，答案写成 ${it.ans}`);
    check(!!LESSONS.find(l => l.id === it.lesson), w, '认读题要指明对应哪一课');
    check(it.opts.includes('不认识'), w, '认读题要有「不认识」选项');
  }
});
// 打分：全错的「听辨」+ 认读全对 → 建议跳过 L1；全对听辨 + 不认识 → L2 快速版
(() => {
  const all = PLACE.listen.concat(PLACE.read);
  const rec = (fn) => all.map(it => ({ id: it.id, ok: fn(it), pick: fn(it) ? it.ans : it.opts.find(o => o !== it.ans) }));
  const r1 = C.scorePlacement(rec(it => it.sec === 'listen'), all, true);
  check(r1.plan.L2 === 'compress' && r1.plan.L1 === 'normal' && !Object.keys(r1.tags).length, 'scorePlacement', '听辨全对、不认识韩文 → L1 完整、L2 快速版：' + JSON.stringify(r1.plan));
  const r2 = C.scorePlacement(rec(it => it.tag !== 'eo-o'), all, true);
  check(r2.tags['eo-o'] === 2 && r2.plan.L1 === 'normal' && r2.focus.includes('L1') && r2.wrongs.some(x => x.ko === '어'), 'scorePlacement', 'ㅓ/ㅗ 错 → L1 重点、预置「어」：' + JSON.stringify(r2));
  const r3 = C.scorePlacement(rec(() => true), all, true);
  check(r3.plan.L1 === 'skip' && r3.plan.L2 === 'skip' && r3.plan.L9 === 'skip', 'scorePlacement', '全对 → 建议跳过 L1/L2/L9：' + JSON.stringify(r3.plan));
  // 第 4 轮：「跳过」保守——听辨错 1 题（不相关的 ㅕ/ㅛ）或认读错 1 题，都不再建议跳过任何课，最多快速版
  const r4 = C.scorePlacement(rec(it => it.tag !== 'yeo-yo'), all, true);
  check(!Object.values(r4.plan).includes('skip') && r4.plan.L1 === 'compress' && r4.plan.L2 === 'compress' && r4.plan.L9 === 'normal', 'scorePlacement', '听辨错 1 题 → 不建议跳过（L1/L2 快速版、L9 完整）：' + JSON.stringify(r4.plan));
  const r5 = C.scorePlacement(rec(it => it.id !== 'R6'), all, true);
  check(!Object.values(r5.plan).includes('skip'), 'scorePlacement', '认读错 1 题 → 不建议跳过：' + JSON.stringify(r5.plan));
  const r6 = C.scorePlacement(rec(() => true).filter(r => r.id !== 'R3'), all, true);
  check(!Object.values(r6.plan).includes('skip'), 'scorePlacement', '认读少做 1 题 → 不建议跳过：' + JSON.stringify(r6.plan));
})();

// ── 第 3 轮：结业测验 ──
EXIT.sylPool.forEach(ko => { const w = 'exit.sylPool.' + ko;
  check(H.isSyllable(ko), w, '不是音节');
  const rrs = new Set(C.confusables(ko, null).map(H.romanize)); rrs.delete(H.romanize(ko));
  check(rrs.size >= 2, w, `${ko} 只能生成 ${rrs.size} 个罗马音不同的干扰项`); });
check(new Set(EXIT.sylPool).size === EXIT.sylPool.length && EXIT.sylPool.length >= EXIT.readN, 'exit.sylPool', '音节池重复或不够 ' + EXIT.readN + ' 个');
const jongN = EXIT.sylPool.filter(k => H.decompose(k).jong).length, tenseN = EXIT.sylPool.filter(k => /[ㄲㄸㅃㅆㅉ]/.test(H.decompose(k).cho)).length, cpdN = EXIT.sylPool.filter(k => /[ㅘㅝㅙㅞㅚㅟㅢ]/.test(H.decompose(k).jung)).length;
check(jongN >= 10 && tenseN >= 4 && cpdN >= 4, 'exit.sylPool', `音节池要含收音 / 紧音 / 复合元音（现在 ${jongN} / ${tenseN} / ${cpdN}）`);
EXIT.listen.forEach(tr => { const w = 'exit.listen.' + tr.join('');
  for (let i = 0; i < tr.length; i++) for (let j = i + 1; j < tr.length; j++) { const d = H.diff(tr[i], tr[j]);
    check(d && !d.lengthMismatch && [d.cho, d.jung, d.jong].filter(Boolean).length === 1, w, `${tr[i]}/${tr[j]} 不是最小对立`);
    check(H.romanize(tr[i]) !== H.romanize(tr[j]) && !C.sameSound(tr[i], tr[j]), w, `${tr[i]}/${tr[j]} 读音相同`); }
  const it = { t: 'listen', ko: tr[0], opts: tr }; check(C.itemTags(it).length > 0, w, '三元组不针对任何易混点'); });
EXIT.said.forEach(x => { const w = 'exit.said.' + x.ko, said = '[' + H.pronounce(x.ko).map(d => H.compose(d.cho, d.jung, d.jong)).join('') + ']';
  check(x.ans === said, w, `规则推出的读音是 ${said}，答案写成 ${x.ans}`);
  check(x.opts.filter(o => o === x.ans).length === 1 && new Set(x.opts).size === x.opts.length, w, '答案不唯一或选项重复');
  check(x.opts.includes('[' + x.ko + ']'), w, '干扰项里要有「照字面读」的选项'); });
(() => { const it = EXIT.intro, w = 'exit.intro';
  check(C.checkFree(it, it.ko).ok, w, '标准答案判成错：' + JSON.stringify(C.checkFree(it, it.ko)));
  check(C.checkFree(it, H.romanize(it.ko.replace(/[.]/g, ''))).ok, w, '标准答案的罗马音写法判成错');
  check(C.checkFree(it, 'annyeonghaseyo. jeoneun kk imnida. bangapseumnida').ok, w, '罗马音写法判成错');
  check(!C.checkFree(it, '안녕하세요. 반갑습니다.').ok, w, '缺「저는 ___입니다」却判对');
  check(C.checkFree(it, '안녕하세요').missing.length === 2, w, '只写问候时应缺 2 句');
  for (let seed = 1; seed <= 30; seed++) { const items = C.buildExit(EXIT, C.rngFrom(seed));
    const A = items.filter(x => x.sec === 'A'), B = items.filter(x => x.sec === 'B');
    check(A.length === EXIT.readN && B.length === EXIT.listenN && items.some(x => x.sec === 'D'), 'buildExit', `种子 ${seed} 题数不对`);
    A.forEach(x => { check(x.opts.length >= 3 && x.opts.filter(o => o === x.ko).length === 1, 'buildExit', `${x.ko} 选项不够或答案不唯一`); check(new Set(x.opts.map(H.romanize)).size === x.opts.length, 'buildExit', `${x.ko} 选项罗马音撞车`); }); }
})();

(() => { const r = C.scoreExit([{ sec: 'A', ok: false, tag: 'eo-o', tags: ['eo-o', 'lax-asp'] }, { sec: 'A', ok: false, tag: 'other' }, { sec: 'B', ok: true }, { sec: 'C', ok: true }, { sec: 'D', ok: true }], EXIT);
  check(JSON.stringify(r.tags) === '{"eo-o":1}' && !r.sections.A.pass && r.sections.B.pass && !r.pass, 'scoreExit', '弱项只按实际错项的易混点计（不算其他干扰项、不算「其他」）：' + JSON.stringify(r.tags)); })();

// ── 第 4 轮：音频风险 ──
// 第 5 轮：平音/送气音错题「不计入」有上限——B 节 10 题全是这类错题不能判通过；错题照样进弱项报告
(() => { const recs = Array.from({ length: 10 }, (_, i) => ({ sec: 'B', ok: false, laxAsp: true, tag: 'lax-asp', id: 'X' + i }));
  const r = C.scoreExit(recs, EXIT), b = r.sections.B;
  check(!b.pass && b.graded >= 5 && b.excused === 5 && b.wrong.length === 10 && r.tags['lax-asp'] === 10, 'scoreExit.laxAsp', 'B 节全是平音/送气音错题时应判未通过、至少一半计分、错题全进报告：' + JSON.stringify({ pass: b.pass, graded: b.graded, excused: b.excused, wrong: b.wrong.length, tags: r.tags }));
  const r2 = C.scoreExit(recs.map((x, i) => Object.assign({}, x, { ok: i >= 2 })), EXIT); // 错 2 道（都是平/送气）→ 8/8 计分题全对
  check(r2.sections.B.pass && r2.sections.B.excused === 2, 'scoreExit.laxAsp', '错 2 道平音/送气音、其余全对应通过：' + JSON.stringify(r2.sections.B));
  check(C.capExcused(1, 1) === 0 && C.capExcused(8, 4) === 4 && C.capExcused(8, 6) === 4 && C.capExcused(0, 0) === 0, 'capExcused', '上限：至少一半（且 ≥ 1 题）计分'); })();
// 第 5 轮：成组交替播放的最小对立（对比卡、结业 B、入学小测）里不能男女声混用（学生会把音色差异当成发音差异）
(() => { const A = W.KO_AUDIO || {}, vo = x => ((A.overrides || {})[x] || {}).voice || A.voice;
  const groups = []; Object.entries(CON).forEach(([k, c]) => (c.pairs || []).forEach(p => groups.push(['contrast.' + k, p])));
  EXIT.listen.forEach(t => groups.push(['exit.listen', t])); PLACE.listen.forEach(it => groups.push(['placement.' + it.id, it.pair || it.seq || []]));
  groups.forEach(([g, p]) => { const vs = new Set(p.filter(x => (A.files || {})[x]).map(vo)); check(vs.size <= 1, g, `「${p.join(' / ')}」成组播放但用了不同声音：${[...vs].join('、')}`); }); })();
// ① 自动修复后仍可疑的音频（manifest.suspect）不能当听音 / 听写题的题干（只能靠耳朵答的题）
const SUSPECT = (W.KO_AUDIO && W.KO_AUDIO.suspect) || [];
for (const L of LESSONS) for (const [st, steps] of Object.entries(L.stages)) steps.forEach((s0, i) => (s0.set || []).forEach((it, j) => {
  if (it.t === 'listen' || it.t === 'type') check(!SUSPECT.includes(it.ko), `L${L.no}.${st}[${i}].${j}`, `「${it.ko}」的音频自动修复后仍可疑（docs/audio-qa.md 第 0 节），不能当${it.t === 'listen' ? '听音' : '听写'}题的题干`);
}));
// ② 会被播放的最小对立（对比卡交替播放、专项小练、复习卡、结业测验 B、入学小测）只用真词 / 常见音节
Object.entries(CON).forEach(([k, c]) => { if (!c.same) c.pairs.forEach(p => p.forEach(x => check(C.okForListen(x), 'contrast.' + k, `「${x}」是非词 / 不常见音节，但对比卡会播放它（换成真词，或加进 words.js 的 KO_LEX）`))); });
EXIT.listen.forEach(t => t.forEach(x => check(C.okForListen(x), 'exit.listen', `「${x}」是非词 / 不常见音节，结业测验 B 会播放它`)));
PLACE.listen.forEach(it => (it.pair || it.seq || []).forEach(x => check(C.okForListen(x), 'placement.' + it.id, `「${x}」是非词 / 不常见音节，入学小测会播放它`)));
// ③ KO_LEX 里的词用到的都是合法音节；运行时生成的复习题保持第 3 轮的听音 / 看字交替（第 4 轮曾把大部分改成看字题，第 5 轮撤回）：
//    听音题占比 ≥ 40%、题干不是可疑音频、干扰项优先真词（有真词变体时至少用上 1 个）
(W.KO_LEX || []).forEach(w => check(H.syllables(w).every(H.isSyllable), 'KO_LEX', `「${w}」不是合法韩文`));
(() => { let n = 0, listen = 0, sus = 0, noReal = 0; for (const L of LESSONS) for (let seed = 1; seed <= 5; seed++) { const rng = C.rngFrom(seed), al = C.allowedLetters(LESSONS, L.no - 1);
  const wb = Object.keys(WORDS).filter(w => WORDS[w].L < L.no).map(w => ({ ko: w, n: 1 }));
  C.buildReview(wb, L.no, LESSONS, WORDS, rng, 3).forEach(it => { n++; if (it.t !== 'listen') return; listen++; if (SUSPECT.includes(it.ko)) sus++;
    if (C.realDistractors(it.ko, al).length && !it.opts.some(o => o !== it.ko && C.okForListen(o))) noReal++; }); }
  check(n > 0 && listen / n >= 0.4, 'buildReview', `热身复习里听音题只占 ${listen}/${n}（应接近一半，第 3 轮的 i % 2 交替）`);
  check(sus === 0, 'buildReview', `热身复习有 ${sus} 道听音题的题干是可疑音频`);
  check(noReal === 0, 'buildReview', `热身复习有 ${noReal} 道听音题明明有真词干扰项却全用了非词`); })();

// ── 第 3 轮：提问命中收音 / 音变 → 附规则卡 ──
[['한국어 为什么读 한구거？', 'rule:liaison'], ['감사합니다 的 합 怎么读', 'rule:nasal'], ['学校 학교 的收音是什么', 'jong:ㄱ'], ['什么是连音', 'rule:liaison'], ['ㅓ 和 ㅗ 怎么分', '']]
  .forEach(([q, want]) => { const got = C.ruleCardsFor(q, { jong: JONG }).map(x => x.kind + ':' + x.id); check(want ? got.includes(want) : !got.length, 'ruleCardsFor', `「${q}」应匹配 ${want || '（无）'}，实际 ${got.join(',') || '（无）'}`); });

// ── 云端回复校验器（core.checkReply）的固定用例 ──
[['한국어(hangugeo)는 [한구거]로 읽어요', 0], ['입니다 (ipnida)', 1], ['음악 读作 [음악]', 1], ['감사합니다 [감사함니다]', 0], ['어(eo)와 오(o)', 0], ['가구（kagu）', 1], ['반갑습니다 [반갑씀니다]', 0],
  ['학생 结尾是ㄴ', 1], ['「학생」结尾是ㄴ', 1], ['학생 结尾是 ㅇ', 0], ['입니다 的 ㄷ 받침 + ㅁ', 1], ['감사합니다 的 ㅂ 받침 + ㄴ', 0], ['감[am]（橘子）', 2], ['산[san] 和 삼[sam]', 0], ['감（柿子）', 0]]
  .forEach(([t, n]) => check(C.checkReply(t, WORDS).length === n, 'checkReply', `「${t}」应找出 ${n} 处可疑，实际 ${JSON.stringify(C.checkReply(t, WORDS))}`));

// ── 输出 ──
console.log(`课件校验：${LESSONS.length} 课，${Object.keys(LET).length} 张字母卡，${Object.keys(WORDS).length} 个例词，${stats.items} 道题 ${JSON.stringify(stats.byType)}，核心复习卡 ${coreTotal} 张，入学小测 ${PLACE.listen.length + PLACE.read.length} 题，结业测验音节池 ${EXIT.sylPool.length}，${checks} 项检查`);
warns.forEach(x => console.log(x));
errors.forEach(x => console.log(x));
console.log(`已说明的例外（preview 预告 / why 出题意图）：${explained} 处`);
console.log(errors.length ? `\n${errors.length} 个错误，${warns.length} 个警告` : `\n全部通过（${warns.length} 个警告）`);
if (SELFTEST) {
  const expect = { '例词罗马音错': /어머니.*rr=omoni/, '字母卡罗马音错': /letters\.ㅡ.*rr=u/, '例词超纲': /words\.바다.*第 2 课还没学/, '听音题缺正确答案': /正确答案 어 出现 0 次/,
    '组词题缺音节块': /音节块缺 무/, '看字选音罗马音撞车': /罗马音撞车/, '讲解文本罗马音错': /나（nah）/, '汉字字数不符': /家具類/, '对比卡不是最小对立': /어\/우 不是 eo-o/,
    '听音题选项同音': /게 和答案 개 读音相同/, '音变卡读音错': /입니다 读音写成 \[입니다\]/, '收音提前出现': /L7\.quiz.*반 用到未学字母 .*받침/, 'choice 答案不在选项里': /答案「안녕」在选项里出现 0 次/,
    '核心卡太多': /L2\.core.*3～5 个，现在 6/, '入学小测 AX 答案错': /placement\.P3.*应为「一样」/, '结业读音题答案错': /exit\.said\.입니다.*答案写成 \[입니다\]/,
    '可疑音频当听音题干': /L5\.quiz.*싸다.*可疑/, '对比卡播放非词': /contrast\.wa-wo.*궈.*非词/ };
  const missed = injected.filter(n => !errors.some(e => expect[n].test(e)));
  console.log(`\n自测：注入 ${injected.length} 类错误，抓到 ${injected.length - missed.length} 类` + (missed.length ? '，漏掉：' + missed.join('、') : ''));
  process.exit(missed.length ? 1 : 0);
}
process.exit(errors.length || warns.length ? 1 : 0);
