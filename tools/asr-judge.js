/* ASR 回环比对的共用判定（audio-qa.js / audio-fix.js 共用）：same(目标, ASR 输出) 是否「一致」，cer = 字母级差异。
 * 「一致」：去掉标点空格后相同；或与规则读音相同（连音、鼻音化）；或只差首尔话已合并的 ㅐ/ㅔ、紧音化；ASR 写成罗马字/数字也换算后比。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const W = {}; W.window = W; vm.createContext(W);
for (const f of ['data/letters.js', 'data/words.js', 'data/lessons.js', 'data/persona.js', 'data/tests.js', 'js/hangul.js', 'js/core.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'web', f), 'utf8'), W, { filename: f });
const H = W.KOHangul;
const hang = s => String(s || '').replace(/[^가-힣]/g, '');
const said = s => H.pronounce(s).map(d => H.compose(d.cho, d.jung, d.jong)).join('');
const TENSE = { 'ㄲ': 'ㄱ', 'ㄸ': 'ㄷ', 'ㅃ': 'ㅂ', 'ㅆ': 'ㅅ', 'ㅉ': 'ㅈ' };
const loose = s => H.syllables(s).map(x => { const d = H.decompose(x); return H.compose(TENSE[d.cho] || d.cho, ({ 'ㅐ': 'ㅔ', 'ㅒ': 'ㅖ', 'ㅙ': 'ㅞ', 'ㅚ': 'ㅞ' })[d.jung] || d.jung, d.jong); }).join('');
function collapse(t, a) { // whisper 有时把同一个词重复几遍（「김치 김치」）：按一遍算
  if (t && a.length > t.length && a.length % t.length === 0 && a === t.repeat(a.length / t.length)) return t;
  return a;
}
/* ASR 有时用拉丁字母或数字写（피아노 → Piano、십만 → 10만）：按罗马音 / 汉字数词读法比 */
const SINO = { 0: '영', 1: '일', 2: '이', 3: '삼', 4: '사', 5: '오', 6: '육', 7: '칠', 8: '팔', 9: '구', 10: '십' }, NATIVE = { 1: '한', 2: '두', 3: '세', 4: '네' };
function digitsAlt(a) { return [String(a).replace(/\d+/g, d => SINO[+d] || d), String(a).replace(/\d+/g, d => NATIVE[+d] || SINO[+d] || d)]; }
function latinSame(t, a) { const l = String(a || '').toLowerCase().replace(/[^a-z]/g, ''); return l.length >= 2 && !/[가-힣]/.test(a) && l === H.romanize(hang(t)).replace(/[^a-z]/g, ''); }
function same(t, a) {
  if (/kk/i.test(a || '')) a = String(a).replace(/k\s*k/ig, '케이케이'); // 케이케이 = kk，ASR 常直接写成 KK
  if (latinSame(t, a)) return true;
  if (/\d/.test(a || '')) { if (digitsAlt(a).some(x => x !== a && same(t, x))) return true; }
  t = hang(t); a = collapse(t, hang(a)); if (!a) return false;
  if (t === a) return true;
  const st = said(t), sa = said(a);
  return st === sa || loose(st) === loose(sa) || loose(t) === loose(a);
}
const jamo = s => H.syllables(hang(s)).map(x => { const d = H.decompose(x); return d.cho + d.jung + (d.jong || ''); }).join('');
function cer(t, a) { // 字母级编辑距离 / 目标长度
  a = collapse(hang(t), hang(a));
  const x = Array.from(jamo(t)), y = Array.from(jamo(a)), dp = Array.from({ length: x.length + 1 }, (_, i) => [i].concat(Array(y.length).fill(0)));
  for (let j = 1; j <= y.length; j++) dp[0][j] = j;
  for (let i = 1; i <= x.length; i++) for (let j = 1; j <= y.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
  return x.length ? dp[x.length][y.length] / x.length : 1;
}

const readManifest = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/audio-manifest.js'), 'utf8').replace(/^[\s\S]*?window\.KO_AUDIO\s*=\s*/, '').replace(/;\s*$/, ''));
module.exports = { W, H, ROOT, hang, said, same, cer, collapse, TENSE, readManifest };
