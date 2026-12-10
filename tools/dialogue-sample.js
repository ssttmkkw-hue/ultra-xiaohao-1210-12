#!/usr/bin/env node
/* 生成「老师话术随情境变化」的样例对话：node tools/dialogue-sample.js → docs/teacher-dialogue-sample.md
 * 用网页同一份 core.js Runner，让脚本学生按 4 种模式答题：连续答对（很快）/ 连续答错 / 很快但错 / 总在同一易混点（ㅓ/ㅗ）上错，
 * 再加一个「慢但对」。把老师实际说的话原样记录下来，并检查同一句话是否连续出现。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const W = {}; W.window = W; vm.createContext(W);
for (const f of ['data/letters.js', 'data/words.js', 'data/lessons.js', 'data/persona.js', 'js/hangul.js', 'js/core.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'web', f), 'utf8'), W, { filename: f });
const H = W.KOHangul, C = W.KOCore, LES = W.KO_LESSONS;

function wrongFor(it, prefer) {
  if (it.t === 'choice') return it.opts.find(o => o !== (it.ans || it.ko));
  if (it.t === 'type') { const c = C.confusables(it.ko); return c.length ? H.romanize(c[0]) : 'x'; }
  if (it.t === 'build') { const d = H.decompose(it.ko); const v = it.vs.find(x => x !== d.jung && (!prefer || C.contrastFor(x, d.jung) === prefer)) || it.vs.find(x => x !== d.jung); return H.compose(d.cho, v, d.jong || ''); }
  if (it.t === 'word') { const syl = H.syllables(it.ko); const alt = it.tiles.find(t => !syl.includes(t)); return syl.length > 1 ? syl.slice().reverse().join('') : alt; }
  const ds = (it.opts || []).filter(o => o !== it.ko);
  const pref = ds.find(o => { const d = H.diff(o, it.ko); return d && !d.lengthMismatch && d.jung && C.contrastFor(d.jung[0], d.jung[1]) === prefer; });
  return pref || ds[0];
}
function right(it) { return it.t === 'choice' ? (it.ans || it.ko) : it.t === 'type' ? H.romanize(it.ko) : it.t === 'poll' ? 0 : it.t === 'shadow' ? 'good' : it.t === 'match' ? { wrongs: 0 } : it.ko; }

function scenario(title, lessonId, policy, stages, maxItems, extra) {
  const L = LES.find(l => l.id === lessonId), rng = C.rngFrom(42), no = lessonId.slice(1) | 0;
  const r = new C.Runner(L, Object.assign({ letters: W.KO_LETTERS, words: W.KO_WORDS, chunks: W.KO_CHUNKS, jong: W.KO_JONG, contrasts: W.KO_CONTRASTS, persona: W.KO_PERSONA, rng, reviewItems: [],
    allowedLetters: C.allowedLetters(LES, no), reviewAllowed: C.allowedLetters(LES, no - 1) }, extra || {}));
  const out = [], teacherLines = []; let u, n = 0, items = 0;
  while ((u = r.next()).kind !== 'end' && n++ < 2000) {
    if (!stages.includes(u.stage)) continue;
    if (u.kind === 'ex') {
      if (items >= maxItems) { if (stages.includes('wrapup')) continue; break; }
      const it = u.item; items++;
      out.push(`> **题 ${items}**（${({ listen: '听音选字', read: '看字选罗马音', build: '拼读', word: '组词', type: '听写', choice: '选一选', match: '配对', shadow: '跟读', poll: '提问' })[it.t]}：${it.q || it.ko}）`);
      let res, k = 0;
      do { k++; const p = policy(it, k, items); const v = p.wrong ? wrongFor(it, p.prefer) : right(it);
        res = r.answer(v, { ms: p.ms });
        if (!['poll', 'shadow', 'match'].includes(it.t)) out.push(`- 学生（${(p.ms / 1000).toFixed(1)} 秒）：${typeof v === 'object' ? '配对' : v}${res.correct ? '' : ' ✗'}`);
        res.lines.forEach(l => { out.push(`- 🧑‍🏫 ${l}`); teacherLines.push(l); });
      } while (!res.done && k < 4);
    } else if (u.lines && u.lines.length && (u.branch || u.kind !== 'say' || true)) {
      u.lines.forEach(l => { out.push(`- 🧑‍🏫 ${l}` + (u.branch ? `　〔分支：${u.branch}〕` : '')); teacherLines.push(l); });
      if (u.kind === 'contrast') out.push(`- 〔对比卡：${W.KO_CONTRASTS[u.id].title}${u.alt ? '，换讲法' : ''}〕`);
      if (u.kind === 'overview') out.push(`- 〔一屏速览：${u.letters.join(' ')}${u.contrasts.length ? ' + 对比卡 ' + u.contrasts.join('、') : ''}〕`);
    } else if (u.kind === 'contrast') out.push(`- 〔对比卡：${W.KO_CONTRASTS[u.id].title}${u.alt ? '，换讲法：' + W.KO_CONTRASTS[u.id].alt : ''}〕`);
  }
  const dup = teacherLines.filter((l, i) => i && l === teacherLines[i - 1]);
  return { title, md: [`## ${title}`, '', ...out, ''], dup, pools: r.talkLog, runner: r };
}

const S = [
  scenario('A. 连续答对、而且很快（第 6 课引导练习）', 'L6', () => ({ wrong: false, ms: 1500 }), ['guided', 'independent'], 9),
  scenario('B. 连续答错（第 4 课引导练习：每题第一次都错）', 'L4', (it, k) => ({ wrong: k === 1, ms: 4200 }), ['guided'], 5),
  scenario('C. 很快但答错（不到 1 秒就点）vs 慢但答对（第 2 课）', 'L2', (it, k, i) => (i % 2 ? { wrong: k === 1, ms: k === 1 ? 600 : 3000 } : { wrong: false, ms: 11000 }), ['guided'], 6),
  scenario('D. 总在同一个易混点上错：ㅓ/ㅗ（第 1 课）', 'L1', (it, k) => ({ wrong: k === 1 && (it.tags || []).includes('eo-o'), prefer: 'eo-o', ms: 3500 }), ['guided', 'independent'], 12),
  scenario('E. 收音课：ㄴ/ㅁ/ㅇ 错过之后答对（第 8 课）', 'L8', (it, k, i) => ({ wrong: k === 1 && i <= 2, ms: 3800 }), ['guided', 'independent'], 8)
];
// F：第 2 课在 ㅓ/ㅗ 上错（어머니 → 오머니、너무 → 노무），课末回顾引用具体词；第 3 课热身开场回顾上节课的具体错误
const F1 = scenario('F1. 第 2 课：总在 ㅓ/ㅗ 上错 → 反馈和课末回顾引用具体的词', 'L2', (it, k) => ({ wrong: k === 1 && (it.tags || []).includes('eo-o'), prefer: 'eo-o', ms: 3600 }), ['guided', 'independent', 'wrapup'], 12, { weak: { 'eo-o': 1 }, weakSrc: { 'eo-o': '在入学小测里' } });
const recap = F1.runner.recap();
const wb = recap.mistakes.map(m => ({ ko: m.ko, n: 1, last: 1 }));
const F2 = scenario('F2. 第 3 课开场：「上节课回顾」+ 热身先练那一对', 'L3', () => ({ wrong: false, ms: 3000 }), ['warmup'], 4,
  { prev: recap, weak: { 'eo-o': 1 + (recap.tags['eo-o'] || 0) }, reviewItems: C.buildReview(wb, 3, LES, W.KO_WORDS, C.rngFrom(5), 3) });
// G：入学小测里 ㅓ/ㅗ 听辨错了 → 第 1 课讲到这对时点名；本课第一次又错时叫它「老朋友」
const G = scenario('G. 入学小测里 ㅓ/ㅗ 错过：第 1 课讲到它时点名，第一次又错时叫「老朋友」', 'L1', (it, k) => ({ wrong: k === 1 && (it.tags || []).includes('eo-o'), prefer: 'eo-o', ms: 3500 }), ['demo', 'guided'], 4,
  { weak: { 'eo-o': 1 }, weakSrc: { 'eo-o': '在入学小测里' } });
// H：快速版（入学小测建议）：第 2 课讲解压成一屏速览
const Hs = scenario('H. 快速版：第 2 课讲解压成一屏速览，直接练习', 'L2', () => ({ wrong: false, ms: 2800 }), ['teach', 'guided'], 3, { compress: true });
S.push(F1, F2, G, Hs);

const md = ['# 老师话术样例：同一个老师，不同情境说不同的话', '',
  '生成：`node tools/dialogue-sample.js`（用网页同一份 `web/js/core.js`，脚本学生按固定模式答题；随机种子固定，可复现）。', '',
  '话术选择规则（`Runner.talkCorrect / talkWrong`，话术库在 `web/data/persona.js` 的 `talk`）：', '',
  '| 情境 | 老师怎么说 |', '|---|---|',
  '| 提示后改对 | 点名刚才的易混点（「ㅓ/ㅗ」的区别你抓住了） |',
  '| 本课错过的易混点这次一次答对 | 引用错过几次 + 该易混点的追问（「是不是先看了嘴唇圆不圆？」） |',
  '| 连对 3 / 5 / 8 题 | 报连对数 |', '| 很快答对（< 2.5 秒） / 很慢答对（> 9 秒） | 「秒答」/「想清楚比蒙对强」 |',
  '| 不到 0.9 秒就答错 | 「先听完再选」 |', '| 同一易混点本课第 2 次以上错 | 「又是 ㅓ/ㅗ——第 n 次了」，第 3 次换讲法 + 专项小练 |',
  '| 连错 | 「我们慢一点」，连错 3 题放慢、选项减到 2 个 |', '| 引导 / 独立练习做完 | 小结：首次答对几题、主要卡在哪个易混点 |', '',
  '**第 3 轮新增：引用学生具体答过什么**（`Runner.mistakes` 记录「哪道题、选了什么、属于哪个易混点」）：', '',
  '| 情境 | 老师怎么说 |', '|---|---|',
  '| 同一易混点又错 | 「又是「ㅓ/ㅗ」——刚才 어머니（你选成 오머니）。」 |',
  '| 错过的易混点这次对了 | 「对！你刚才把 어머니 选成了 오머니，这次 너무 稳稳拿下——「ㅓ/ㅗ」分清了。」 |',
  '| 第二次还错、给答案 | 「答案是 너무（neomu）……你选的 노무 差在「ㅓ/ㅗ」。」 |',
  '| 阶段小结 | 「主要卡在「ㅓ/ㅗ」——어머니（你选成 오머니）、너무（你选成 노무）。」 |',
  '| 课末回顾（收尾段开头） | 「回顾一下：今天你错过 어머니、너무，都是「ㅓ/ㅗ」。下节课热身先考它们。」 |',
  '| 下一课开场（热身） | 「上节课你的老朋友「ㅓ/ㅗ」又出现了 2 次（어머니（你选成 오머니）、너무（你选成 노무）），今天先热身这一对。」+ 热身第一题就是这对的二选一 |',
  '| 入学小测错过的易混点 | 讲到这张对比卡前先点名；本课第一次又错时：「又见面了，老朋友「ㅓ/ㅗ」。」 |', '',
  '每类 ≥ 5 种说法，最近 6 句不重复。下面每段末尾检查「同一句话连续出现」的次数。', ''];
S.forEach(s => { md.push(...s.md, `（本段老师话术类别：${[...new Set(s.pools)].join('、')}；连续重复：${s.dup.length} 次）`, ''); });
fs.writeFileSync(path.join(ROOT, 'docs', 'teacher-dialogue-sample.md'), md.join('\n') + '\n');
const dups = S.reduce((a, s) => a + s.dup.length, 0);
console.log('写入 docs/teacher-dialogue-sample.md；连续重复的老师句子：' + dups);
process.exit(dups ? 1 : 0);
