#!/usr/bin/env node
/* 列出网页可能朗读的全部韩文（课件里出现的 + 运行时会自动生成的干扰项），写到 tools/audio-list.json。
 * tools/gen-audio.py 读这个清单，用 edge-tts 生成 mp3 到 web/audio/，并写 web/data/audio-manifest.js。
 * 只生成课件里真正会用到的音节/词/句，控制体积。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const W = {}; W.window = W; vm.createContext(W);
for (const f of ['data/letters.js', 'data/words.js', 'data/lessons.js', 'data/persona.js', 'data/tests.js', 'js/hangul.js', 'js/core.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'web', f), 'utf8'), W, { filename: f });
const H = W.KOHangul, C = W.KOCore, L = W.KO_LETTERS, WORDS = W.KO_WORDS, CH = W.KO_CHUNKS, CON = W.KO_CONTRASTS, J = W.KO_JONG, RU = W.KO_RULES, LESSONS = W.KO_LESSONS;
const set = new Set();
const add = s => { if (typeof s === 'string' && /[가-힣]/.test(s)) set.add(s.trim()); };
Object.values(L).forEach(x => add(x.sample));
Object.values(J).forEach(x => { add(x.sample); (x.ex || []).forEach(add); });
Object.values(CON).forEach(c => c.pairs.forEach(p => p.forEach(add)));
Object.values(RU).forEach(r => r.ex.forEach(x => { add(x.ko); add(x.said); }));
Object.keys(WORDS).forEach(add); Object.keys(CH).forEach(add);
// 三分表
[['ㄱ', 'ㅋ', 'ㄲ'], ['ㄷ', 'ㅌ', 'ㄸ'], ['ㅂ', 'ㅍ', 'ㅃ'], ['ㅈ', 'ㅊ', 'ㅉ'], ['ㅅ', 'ㅆ']].flat().forEach(c => add(H.compose(c, 'ㅏ', '')));
for (const les of LESSONS) {
  const allowed = C.allowedLetters(LESSONS, les.no);
  for (const steps of Object.values(les.stages)) for (const s of steps) {
    add(s.play); add(s.ko); if (s.ko) s.ko.split(/[,，]/).forEach(add); // gloss 卡只播逗号前的第一段
    if (s.compose) s.compose.forEach(([c, v, j]) => add(H.compose(c, v, j || '')));
    if (s.vchange) s.vchange.forEach(p => p.forEach(v => add(H.compose('ㅇ', v, ''))));
    if (s.words) s.words.forEach(add);
    if (s.chunk) add(s.chunk);
    if (s.dialog) s.dialog.lines.forEach(l => add(l.ko));
    if (s.unlock) s.unlock.items.forEach(x => add(x.ko));
    (s.set || []).forEach(it => {
      add(it.ko); add(it.play); (it.opts || []).forEach(o => { if (typeof o === 'string' && /^[가-힣\s.,?!]+$/.test(o)) add(o); }); (it.tiles || []).forEach(add); (it.pairs || []).forEach(add);
      if (it.t === 'build') it.cs.forEach(c => it.vs.forEach(v => (it.js || ['']).forEach(j => add(H.compose(c, v, j)))));
      // 放慢 / 挑战 / 复习时运行时生成的干扰项
      if (it.ko && /^[가-힣]+$/.test(it.ko)) C.confusables(it.ko, allowed).forEach(add);
    });
  }
  Object.keys(WORDS).filter(w => WORDS[w].L === les.no).forEach(w => C.confusables(w, allowed).forEach(add));
}
// 第 3 轮：入学小测（AX / ABX）、结业测验（音节池答对后会播放、听辨三元组）
const PL = W.KO_PLACEMENT, EX = W.KO_EXIT;
PL.listen.forEach(it => { (it.pair || it.seq || []).forEach(add); add(it.play); });
EX.sylPool.forEach(add); EX.listen.forEach(t => t.forEach(add)); EX.said.forEach(x => add(x.ko));
const list = [...set].sort();
fs.writeFileSync(path.join(__dirname, 'audio-list.json'), JSON.stringify(list, null, 0));
console.log('需要朗读的文本：' + list.length + ' 条（单音节 ' + list.filter(x => H.syllables(x).length === 1).length + '）');
