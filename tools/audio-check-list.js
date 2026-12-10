#!/usr/bin/env node
/* 生成「音频抽听」清单 → web/data/audio-check-list.js（web/audio-check.html 用）。
 * AI 听不了音频，ASR 也证明不了单音节和非词的读法，所以把「需要人耳确认」的东西排好优先级，让 kk 点着听、点 ✓/✗/?，再一键复制结果发回。
 * 分组（按优先级）：
 *   A1 自动修复后仍可疑（manifest.suspect）
 *   A2 第 3 轮 ASR 可疑、第 4 轮换了声音/语速/加句号的（确认新版本没问题；部分换成了男声）
 *   B  平音/送气音对比（听得出区别吗？——决定这类听音题的处理是否够）
 *   C  单音节抽样：每个元音、每个初声辅音、每个收音代表音各抽 1 个（固定随机种子，只从会被播放的常见音节里抽）
 *   D  （可选）听音题选项里剩下的非词：听音题只播放题干，这些目前不会被播放，抽听只为确认 mp3 本身
 * 用法：node tools/audio-check-list.js（重新生成音频或改了课件后重跑）。 */
'use strict';
const fs = require('fs'), path = require('path');
const { W, H, ROOT, readManifest } = require('./asr-judge');
const C = W.KOCore, MAN = readManifest(), files = MAN.files;
W.KO_AUDIO = MAN;
const FIX = path.join(__dirname, 'audio-fix-result.json');
const fix = fs.existsSync(FIX) ? JSON.parse(fs.readFileSync(FIX, 'utf8')) : [];
const zh = t => { const k = String(t).trim(), w = W.KO_WORDS[k] || W.KO_CHUNKS[k] || W.KO_CHUNKS[k.replace(/[.?!]$/, '')] || W.KO_CHUNKS[k + '?']; return w ? w.zh : ''; };
const rr = t => H.romanize(t.replace(/[.?!]/g, ''));
const out = [], seen = new Set();
const push = (group, text, why, extra) => { if (!files[text] || seen.has(group + text)) return; seen.add(group + text); out.push(Object.assign({ id: group + ':' + text, group, text, file: files[text], rr: rr(text), zh: zh(text), why }, extra || {})); };
const OVR = MAN.overrides || {};
const VZ = v => ({ 'ko-KR-SunHiNeural': '女声 SunHi', 'ko-KR-InJoonNeural': '男声 InJoon', 'ko-KR-HyunsuMultilingualNeural': '男声 Hyunsu' })[v] || v;
(MAN.suspect || []).forEach(t => { const f = fix.find(x => x.text === t); push('A1', t, '自动修复后仍可疑：' + (f && f.tries.slice(0, 3).map(x => x.small || '（空）').join(' / ') + ' ← ASR 听成') || ''); });
fix.filter(x => x.fixed && !(MAN.suspect || []).includes(x.text)).forEach(x => push('A2', x.text, '第 3 轮 ASR 可疑，第 4 轮改用：' + (OVR[x.text] ? VZ(OVR[x.text].voice) + ' ' + OVR[x.text].rate : '原音频（ASR 误报）')));
// B 平音 / 送气音（+ 紧音）对比：一条里放 2～3 个音
[['가', '카', '까'], ['다', '타', '따'], ['바', '파', '빠'], ['자', '차', '짜'], ['자다', '차다', '짜다']].forEach(g => {
  if (!g.every(t => files[t])) return;
  out.push({ id: 'B:' + g.join('/'), group: 'B', text: g.join(' / '), seq: g, files: g.map(t => files[t]), rr: g.map(rr).join(' / '), zh: '', why: '依次播放：平音 / 送气音 / 紧音。三个听得出区别吗？（送气音有一股气、调子高；紧音憋紧、没有气）' });
});
// C 单音节抽样（固定种子）
const rng = C.rngFrom(20261211);
const monos = Object.keys(files).filter(t => H.syllables(t).length === 1 && t.length === 1 && C.okForListen(t));
const pickOne = (pred) => { const c = monos.filter(pred).filter(t => !seen.has('C' + t)); return c.length ? c[Math.floor(rng() * c.length)] : null; };
const VOWELS = ['ㅏ', 'ㅓ', 'ㅗ', 'ㅜ', 'ㅡ', 'ㅣ', 'ㅐ', 'ㅔ', 'ㅑ', 'ㅕ', 'ㅛ', 'ㅠ', 'ㅒ', 'ㅖ', 'ㅘ', 'ㅝ', 'ㅙ', 'ㅞ', 'ㅚ', 'ㅟ', 'ㅢ'];
const CONS = ['ㄱ', 'ㄴ', 'ㄷ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅅ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ', 'ㄲ', 'ㄸ', 'ㅃ', 'ㅆ', 'ㅉ'];
VOWELS.forEach(v => { const t = pickOne(x => H.decompose(x).jung === v); if (t) push('C', t, '元音 ' + v); });
CONS.forEach(c => { const t = pickOne(x => H.decompose(x).cho === c); if (t) push('C', t, '辅音 ' + c + '（词首）'); });
Object.keys(W.KO_JONG).forEach(j => { const t = pickOne(x => (C.JONG_REP[H.decompose(x).jong] || '') === j); if (t) push('C', t, '收音 ' + j); });
// D 听音题选项里剩下的非词（可选）
for (const L of W.KO_LESSONS) for (const steps of Object.values(L.stages)) for (const s of steps) (s.set || []).forEach(it => {
  if (it.t !== 'listen') return; it.opts.forEach(o => { if (o !== it.ko && !C.okForListen(o)) push('D', o, '第 ' + L.no + ' 课听音题「' + it.ko + '」的干扰项（非词，目前不播放）'); });
});
const G = { A1: '① 自动修复后仍可疑（最优先）', A2: '② 换过声音 / 语速的（确认新版本）', B: '③ 平音 / 送气音 / 紧音：听得出区别吗', C: '④ 单音节抽样（每个元音、辅音、收音各 1 个）', D: '⑤ 可选：听音题里剩下的非词干扰项（目前不播放）' };
fs.writeFileSync(path.join(ROOT, 'web', 'data', 'audio-check-list.js'), '/* 由 tools/audio-check-list.js 生成，勿手改。web/audio-check.html 的抽听清单。 */\nwindow.KO_AUDIO_CHECK = ' + JSON.stringify({ groups: G, items: out }, null, 0) + ';\n');
const by = {}; out.forEach(x => by[x.group] = (by[x.group] || 0) + 1);
console.log('抽听清单 ' + out.length + ' 条：' + Object.keys(G).map(k => k + ' ' + (by[k] || 0)).join('，'));
