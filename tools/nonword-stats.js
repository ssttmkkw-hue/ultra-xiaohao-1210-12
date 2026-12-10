#!/usr/bin/env node
/* 听音题里的非词统计（第 4 轮）：node tools/nonword-stats.js [旧版本的 web 目录]
 * 「非词」判定统一用当前版本的 core.okForListen：多音节 → 不在课件例词 / 整句 / KO_LEX 里；单音节 → 不在「常见音节」里（뫄、궈、붜……）。
 * 统计三类（每类都按「出现次数」算，运行时生成的题用 30 个随机种子 × 每课）：
 *   ① 课件里手写的听音题：干扰项里的非词
 *   ② 运行时生成的听音题（挑战题、热身复习、复习卡）：干扰项里的非词
 *   ③ 会被「播放」的非词：听音题 / 听写题的题干 + 对比卡最小对立（讲解时交替播放、专项小练出题）
 *   ④ 拼读题（辅音 + 元音积木）：学生拼出来的组合会被播放——旧版全部播放，第 4 轮起只播放常见音节
 * 说明：听音题只播放题干，干扰项是写在按钮上的——所以 ①② 是「题面上的非词」，③ 才是「合成音读非词」的直接风险。
 * 输出到控制台；传入旧版本目录（git worktree）时并排给出前后对比，写进 docs/nonword-stats.json。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
function load(webDir) {
  const W = {}; W.window = W; vm.createContext(W);
  for (const f of ['data/letters.js', 'data/words.js', 'data/lessons.js', 'data/persona.js', 'data/tests.js', 'data/audio-manifest.js', 'js/hangul.js', 'js/core.js'])
    vm.runInContext(fs.readFileSync(path.join(webDir, f), 'utf8'), W, { filename: f });
  return W;
}
const NOW = load(path.join(ROOT, 'web'));
const isNon = x => !NOW.KOCore.okForListen(x);

function stats(W) {
  const C = W.KOCore, H = W.KOHangul, LESSONS = W.KO_LESSONS;
  const r = { authored: { opts: 0, non: 0, ex: new Set() }, runtime: { items: 0, opts: 0, non: 0, toRead: 0, ex: new Set() }, played: { n: 0, non: 0, ex: new Set() }, build: { n: 0, non: 0, ex: new Set() } };
  const count = (bucket, item) => (item.opts || []).forEach(o => { if (o === item.ko) return; bucket.opts++; if (isNon(o)) { bucket.non++; bucket.ex.add(o); } });
  const played = x => { if (typeof x !== 'string' || !/[가-힣]/.test(x)) return; r.played.n++; if (isNon(x)) { r.played.non++; r.played.ex.add(x); } };
  for (const L of LESSONS) for (const steps of Object.values(L.stages)) for (const s of steps) (s.set || []).forEach(it => {
    if (it.t === 'listen') { count(r.authored, it); played(it.ko); }
    if (it.t === 'type') played(it.ko);
    if (it.t === 'build') it.cs.forEach(c => it.vs.forEach(v => (it.js || ['']).forEach(j => { const x = H.compose(c, v, j); if (x === it.ko) return;
      // 拼读组合：学生拼出来就播放。第 4 轮起只播放常见音节（app.js buildUI），旧版本全部播放
      const plays = !W.KO_LEX || isNon(x) === false; r.build.n++; if (plays && isNon(x)) { r.build.non++; r.build.ex.add(x); } else if (!W.KO_LEX && isNon(x)) { r.build.non++; r.build.ex.add(x); } })));
  });
  Object.values(W.KO_CONTRASTS).forEach(c => { if (!c.same) c.pairs.forEach(p => p.forEach(played)); });
  W.KO_EXIT.listen.forEach(t => t.forEach(played));
  const ctxBase = { letters: W.KO_LETTERS, words: W.KO_WORDS, chunks: W.KO_CHUNKS, jong: W.KO_JONG, contrasts: W.KO_CONTRASTS, persona: W.KO_PERSONA, knowsJa: true };
  const rt = it => { if (!it) return; if (it.t === 'listen') { r.runtime.items++; count(r.runtime, it); played(it.ko); } else if (it.t === 'read') r.runtime.toRead++; };
  for (const L of LESSONS) for (let seed = 1; seed <= 30; seed++) {
    const rng = C.rngFrom(seed * 97 + L.no);
    const allowed = C.allowedLetters(LESSONS, L.no);
    const runner = new C.Runner(L, Object.assign({}, ctxBase, { rng, allowedLetters: allowed, reviewAllowed: C.allowedLetters(LESSONS, L.no - 1), reviewItems: [] }));
    rt(runner.challengeItem());
    const wb = Object.keys(W.KO_WORDS).filter(w => W.KO_WORDS[w].L < L.no).map(w => ({ ko: w, n: 1, last: 0 }));
    C.buildReview(wb, L.no, LESSONS, W.KO_WORDS, rng, 3).forEach(rt);
    const sctx = { letters: W.KO_LETTERS, jong: W.KO_JONG, words: W.KO_WORDS, chunks: W.KO_CHUNKS, contrasts: W.KO_CONTRASTS, allowed, rng };
    C.lessonCoreCards(L, W.KO_CONTRASTS, W.KO_WORDS, W.KO_CHUNKS).forEach(c => { const id = C.srsId(c.kind, c.key); rt(C.srsItem(id, { kind: c.kind, key: c.key, box: 1, reps: seed % 2 ? 0 : 2, lapses: 0 }, sctx)); });
  }
  const fin = b => Object.assign({}, b, { ex: [...b.ex].slice(0, 20) });
  return { authored: fin(r.authored), runtime: fin(r.runtime), played: fin(r.played), build: fin(r.build) };
}
const after = stats(NOW);
const out = { after };
const P = (a, b) => b ? (a + '/' + b + '（' + Math.round(a / b * 100) + '%）') : '0';
if (process.argv[2]) out.before = stats(load(path.resolve(process.argv[2])));
for (const k of ['before', 'after']) if (out[k]) {
  const s = out[k];
  console.log(`${k === 'before' ? '之前' : '之后'}：① 手写听音题干扰项非词 ${P(s.authored.non, s.authored.opts)}；② 运行时听音题干扰项非词 ${P(s.runtime.non, s.runtime.opts)}（听音题 ${s.runtime.items} 道，改成看字选罗马音 ${s.runtime.toRead} 道）；③ 会播放的非词 ${P(s.played.non, s.played.n)}；④ 拼读题里会被播放的不常见组合 ${P(s.build.non, s.build.n)}`);
  console.log('   例：', s.authored.ex.slice(0, 10).join(' '), '|', s.runtime.ex.slice(0, 10).join(' '), '|', s.played.ex.slice(0, 12).join(' '), '|', s.build.ex.slice(0, 12).join(' '));
}
if (process.argv[2]) fs.writeFileSync(path.join(ROOT, 'docs', 'nonword-stats.json'), JSON.stringify(out, null, 1));
