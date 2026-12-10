#!/usr/bin/env node
/* 课件数据校验：node tools/validate.js
 * 检查韩文字/罗马音/例词/题目是否自洽：
 *   字母卡   rr 与修订罗马字表一致；示范音节 = 该字母 + ㅏ（辅音）或 ㅇ + 该元音
 *   例词     rr 与规则转写一致；只用到 L 课及以前的字母；汉字词的汉字数 = 音节数；中文/日语释义齐全
 *   今日一句 rr 与规则转写一致
 *   讲解文本 形如「나(na)」「어머니（eomeoni）」的标注逐个复核；文本里出现超纲字母给警告
 *   题目     正确答案恰好出现一次、选项不重复、选项罗马音不撞车（看字选音题）、拼读题的辅音/元音在可选块里、
 *            组词题的音节块够用、配对标签不重复、超纲字母、引用的词/对比卡/字母都存在
 *   对比卡   每组 pairs 只在该对比的字母上不同
 * 有错误时退出码 1。
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const W = {}; W.window = W; vm.createContext(W);
for (const f of ['data/letters.js', 'data/words.js', 'data/lessons.js', 'data/persona.js', 'js/hangul.js', 'js/core.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'web', f), 'utf8'), W, { filename: f });
const H = W.KOHangul, C = W.KOCore, LET = W.KO_LETTERS, WORDS = W.KO_WORDS, LESSONS = W.KO_LESSONS, CON = W.KO_CONTRASTS, CH = W.KO_CHUNKS, P = W.KO_PERSONA;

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
}
const err = (where, msg) => errors.push(`✗ [${where}] ${msg}`);
const warn = (where, msg) => warns.push(`! [${where}] ${msg}`);
const check = (cond, where, msg) => { checks++; if (!cond) err(where, msg); return cond; };
const isHangulWord = s => typeof s === 'string' && s.length > 0 && Array.from(s).every(H.isSyllable);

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
P.faq.forEach((f, i) => scanText('persona.faq' + i, f.answer));

// ── 对比卡 ──
for (const [id, c] of Object.entries(CON)) {
  for (const [a, b] of c.pairs) {
    const d = H.diff(a, b), w = 'contrasts.' + id;
    if (!check(d && !d.lengthMismatch, w, `${a}/${b} 长度不同或相同`)) continue;
    const parts = [d.cho, d.jung, d.jong].filter(Boolean);
    check(parts.length === 1, w, `${a}/${b} 不止一处不同`);
    if (id === 'lax-asp' || id === 'lax-tense' || id === 'asp-tense') check(!!d.cho && C.contrastFor(d.cho[0], d.cho[1]) === id, w, `${a}/${b} 不是 ${id} 对立`);
    else if (id !== 'silent-ieung') check(C.contrastFor((d.jung || d.cho)[0], (d.jung || d.cho)[1]) === id, w, `${a}/${b} 不是 ${id} 对立`);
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
      [].concat(s.say || []).forEach(t => { scanText(w, t, allowed); if (t.length > 60) warn(w, `一个气泡 ${t.length} 字，超过 60 字（老师一次只讲一个点）`); });
      if (s.card) { check(!!LET[s.card], w, '字母卡不存在：' + s.card); cards.add(s.card); }
      if (s.contrast) check(!!CON[s.contrast], w, '对比卡不存在：' + s.contrast);
      if (s.compose) s.compose.forEach(([c0, v]) => check(!!H.compose(c0, v, ''), w, `拼不出 ${c0}+${v}`));
      if (s.words) s.words.forEach(x => check(!!WORDS[x], w, '例词库里没有 ' + x));
      if (s.chunk) check(!!CH[s.chunk], w, '今日一句不存在：' + s.chunk);
      (s.set || []).forEach((it, ii) => checkItem(it, `${w}.set[${ii}]`, allowed, st));
    });
  }
  L.letters.forEach(x => check(cards.has(x), L.id, `本课字母 ${x} 没有字母卡讲解步骤`));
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
    const labels = it.pairs.map(k => it.by === 'rr' ? H.romanize(k) : (WORDS[k] || {}).zh);
    check(labels.every(Boolean), w, '配对项缺释义：' + it.pairs.filter((k, i) => !labels[i]).join(','));
    check(new Set(labels).size === labels.length, w, '配对标签重复：' + labels.join('/'));
    check(new Set(it.pairs).size === it.pairs.length, w, '配对项重复');
    it.pairs.forEach(k => { const over = H.jamoSet(k).filter(j => !allowed[j]); check(!over.length, w, `${k} 用到未学字母 ${over.join(' ')}`); });
    return;
  }
  if (!check(isHangulWord(it.ko), w, '正确答案不是韩文：' + it.ko)) return;
  const over = H.jamoSet(it.ko).filter(j => !allowed[j]); check(!over.length, w, `${it.ko} 用到未学字母 ${over.join(' ')}`);
  if (['word', 'type'].includes(it.t) || (it.t === 'shadow' && H.syllables(it.ko).length > 1)) check(!!WORDS[it.ko], w, `例词库里没有 ${it.ko}（需要中文释义）`);
  if (it.t === 'listen' || it.t === 'read') {
    check(it.opts.filter(o => o === it.ko).length === 1, w, `选项里正确答案 ${it.ko} 出现 ${it.opts.filter(o => o === it.ko).length} 次`);
    check(new Set(it.opts).size === it.opts.length, w, '选项重复');
    check(it.opts.length >= 2 && it.opts.length <= 4, w, '选项数应为 2~4');
    it.opts.forEach(o => { check(isHangulWord(o), w, '选项不是韩文：' + o); const ov = H.jamoSet(o).filter(j => !allowed[j]); check(!ov.length, w, `选项 ${o} 用到未学字母 ${ov.join(' ')}`); });
    if (it.t === 'read') { const rrs = it.opts.map(H.romanize); check(new Set(rrs).size === rrs.length, w, '选项罗马音撞车：' + rrs.join('/')); }
    const tags = C.itemTags(it); if (!tags.length) warn(w, `${it.ko} 的干扰项不针对任何已知易混点`);
  }
  if (it.t === 'build') {
    const d = H.decompose(it.ko);
    check(!d.jong, w, '拼读题暂不支持收音');
    check(it.cs.includes(d.cho), w, `辅音块里没有 ${d.cho}`); check(it.vs.includes(d.jung), w, `元音块里没有 ${d.jung}`);
    [...it.cs, ...it.vs].forEach(j => check(!!allowed[j], w, `积木块 ${j} 还没学`));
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

// ── 输出 ──
console.log(`课件校验：${LESSONS.length} 课，${Object.keys(LET).length} 张字母卡，${Object.keys(WORDS).length} 个例词，${stats.items} 道题 ${JSON.stringify(stats.byType)}，${checks} 项检查`);
warns.forEach(x => console.log(x));
errors.forEach(x => console.log(x));
console.log(errors.length ? `\n${errors.length} 个错误，${warns.length} 个警告` : `\n全部通过（${warns.length} 个警告）`);
if (SELFTEST) {
  const expect = { '例词罗马音错': /어머니.*rr=omoni/, '字母卡罗马音错': /letters\.ㅡ.*rr=u/, '例词超纲': /words\.바다.*第 2 课还没学/, '听音题缺正确答案': /正确答案 어 出现 0 次/,
    '组词题缺音节块': /音节块缺 무/, '看字选音罗马音撞车': /罗马音撞车/, '讲解文本罗马音错': /나（nah）/, '汉字字数不符': /家具類/, '对比卡不是最小对立': /어\/우 不是 eo-o/ };
  const missed = injected.filter(n => !errors.some(e => expect[n].test(e)));
  console.log(`\n自测：注入 ${injected.length} 类错误，抓到 ${injected.length - missed.length} 类` + (missed.length ? '，漏掉：' + missed.join('、') : ''));
  process.exit(missed.length ? 1 : 0);
}
process.exit(errors.length ? 1 : 0);
