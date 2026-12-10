#!/usr/bin/env node
/* 音频自动修复（第 4 轮）：对 ASR 筛查里「small 和 base 两个模型都差得多」的真词/整句，试几种生成方式，选出两个模型都识别一致的。
 *   node tools/audio-fix.js          → tools/audio-fix-list.json（可疑条目 × 候选变体）
 *   /tmp/asrenv/bin/python tools/audio-fix.py
 *   node tools/audio-fix.js --pick   → tools/audio-overrides.json（文本 → {voice, rate, say}，gen-audio.py 按它生成）
 *                                      + tools/audio-fix-result.json（每条每个变体的识别结果，audio-qa.js 写进报告顶部）
 * 变体按偏好顺序：原声加句号 → 原声更慢 → 男声 InJoon → 男声加句号 → 原声正常语速 → InJoon 更慢 → 男声 Hyunsu。选第一个「两个模型都一致」的；
 * 都不行就保留原音频，标为「仍可疑」→ 课件里换词或不在听音题里播放（validate.js 检查）。
 * 第 5 轮：会被「成组交替播放」的词（对比卡最小对立、结业测验 B、入学小测）优先选原声（SunHi）版本，
 * 避免同一组里男女声混用——学生会把音色差异当成发音差异。其余词不改（교수 的原声版在主识别里不一致，换回去反而更差）。 */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { same, cer } = require('./asr-judge');
const LIST = path.join(__dirname, 'audio-fix-list.json'), RAW = path.join(__dirname, 'audio-fix-raw.json');
const OVR = path.join(__dirname, 'audio-overrides.json'), RES = path.join(__dirname, 'audio-fix-result.json');
const SUN = 'ko-KR-SunHiNeural', INJ = 'ko-KR-InJoonNeural', HYU = 'ko-KR-HyunsuMultilingualNeural';
const fname = v => crypto.createHash('md5').update(v.voice + '|' + v.rate + '|' + v.say).digest('hex').slice(0, 10) + '.mp3';
const dot = t => /[.?!]$/.test(t) ? t : t + '.';

if (!process.argv.includes('--pick')) {
  const qa = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'audio-qa.json'), 'utf8'));
  // 第一次运行时的可疑清单固定下来（之后 audio-qa.json 会因为修复而变化）
  const prev = fs.existsSync(LIST) ? JSON.parse(fs.readFileSync(LIST, 'utf8')).map(x => x.text) : [];
  const texts = [...new Set(prev.concat(qa.real.suspects || []))];
  const list = texts.map(t => ({ text: t, variants: [
    { tag: '原声 + 句号', voice: SUN, rate: '-10%', say: dot(t) },
    { tag: '原声 · 更慢 -25%', voice: SUN, rate: '-25%', say: t },
    { tag: '男声 InJoon', voice: INJ, rate: '-10%', say: t },
    { tag: '男声 + 句号', voice: INJ, rate: '-10%', say: dot(t) },
    { tag: '原声 · 正常语速', voice: SUN, rate: '+0%', say: t },
    { tag: '男声 InJoon · 更慢 -25%', voice: INJ, rate: '-25%', say: t },
    { tag: '男声 Hyunsu', voice: HYU, rate: '-10%', say: t }
  ].filter((v, i, a) => a.findIndex(w => w.voice === v.voice && w.rate === v.rate && w.say === v.say) === i) }));
  fs.writeFileSync(LIST, JSON.stringify(list, null, 1));
  console.log('可疑条目 ' + list.length + ' 条，候选变体 ' + list.reduce((n, x) => n + x.variants.length, 0) + ' 个 → tools/audio-fix-list.json');
  process.exit(0);
}
const GROUPED = (() => { const vm = require('vm'), W = {}; W.window = W; vm.createContext(W); const web = path.join(__dirname, '..', 'web');
  for (const f of ['data/letters.js', 'data/words.js', 'data/lessons.js', 'data/tests.js']) vm.runInContext(fs.readFileSync(path.join(web, f), 'utf8'), W);
  const g = new Set(); Object.values(W.KO_CONTRASTS || {}).forEach(c => (c.pairs || []).forEach(p => p.forEach(x => g.add(x))));
  ((W.KO_EXIT || {}).listen || []).forEach(t => t.forEach(x => g.add(x))); ((W.KO_PLACEMENT || {}).listen || []).forEach(it => (it.pair || it.seq || []).forEach(x => g.add(x)));
  return g; })();
const list = JSON.parse(fs.readFileSync(LIST, 'utf8')), raw = JSON.parse(fs.readFileSync(RAW, 'utf8'));
const ovr = {}, res = [];
for (const it of list) {
  const tries = it.variants.map(v => {
    const a = raw['small|' + fname(v)], b = raw['base|' + fname(v)];
    return { tag: v.tag, voice: v.voice, rate: v.rate, say: v.say, small: a ? a.asr : null, base: b ? b.asr : null,
      okS: !!a && same(it.text, a.asr), okB: !!b && same(it.text, b.asr), cerS: a ? +cer(it.text, a.asr).toFixed(2) : 1 };
  });
  // 第 5 轮：成组播放的词，同样「识别一致」时优先原声（SunHi 女声，只改语速 / 加句号）；原声版本都不行才换男声
  const firstSun = f => (GROUPED.has(it.text) && tries.find(t => t.voice === SUN && f(t))) || tries.find(f) || null;
  const win = firstSun(t => t.okS && t.okB);
  const half = !win && firstSun(t => (t.okS || t.okB) && t.cerS <= 0.25);
  const pick = win || half || null;
  const unchanged = !!pick && pick.voice === SUN && pick.rate === '-10%' && pick.say === it.text; // 和原音频是同一个文件：只是 ASR 第二次识别对了
  if (pick && !unchanged) ovr[it.text] = { voice: pick.voice, rate: pick.rate, say: pick.say, why: win ? 'small + base 都一致' : '一个模型一致、另一个只差 1 个字母左右' };
  res.push({ text: it.text, fixed: !!win, partly: !!half, unchanged, pick: pick && (unchanged ? '原音频不变（再识别一次就一致 → 第一次是 ASR 误报）' : pick.tag), tries });
}
fs.writeFileSync(OVR, JSON.stringify(ovr, null, 1));
fs.writeFileSync(RES, JSON.stringify(res, null, 1));
console.log('修复：两个模型都一致 ' + res.filter(r => r.fixed).length + ' 条；只一个模型一致 ' + res.filter(r => r.partly).length + ' 条；仍可疑 ' + res.filter(r => !r.fixed && !r.partly).length + ' 条：' + res.filter(r => !r.fixed && !r.partly).map(r => r.text).join('、'));
