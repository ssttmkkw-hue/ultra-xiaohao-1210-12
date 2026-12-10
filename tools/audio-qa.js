#!/usr/bin/env node
/* 音频 ASR 回环筛查报告：node tools/audio-qa.js → docs/audio-qa.md + docs/audio-qa.json
 * 输入：tools/asr-raw.json（tools/audio-asr.py 用离线 faster-whisper 识别 web/audio/ 的结果）。
 * 分三类看（ASR 自带语言模型，会把不是真词的音「纠正」成真词，孤立单音节本来就识别不准——所以这只是异常筛查）：
 *   ① 课件里的真词 / 整句（例词、今日一句、对话、解锁、题干播放）：应该大多识别一致；不一致的逐条列出，给人工抽听
 *   ② 多音节干扰项（程序生成的「差一个字母」的非词）：统计被 ASR「纠正」成目标真词的比例——这是 ASR 的偏置，不是音频错误
 *   ③ 单音节：只比元音 / 初声 / 收音各自对不对，看有没有「整类」系统性失败（例如所有 ㅓ 都被听成 ㅗ）
 * 「一致」的判定：去掉标点空格后相同；或与规则读音相同（连音、鼻音化）；或只差首尔话已合并的 ㅐ/ㅔ、紧音化。 */
'use strict';
const fs = require('fs'), path = require('path');
const { W, H, ROOT, hang, said, same, cer, collapse, TENSE } = require('./asr-judge');
const C = W.KOCore, LESSONS = W.KO_LESSONS;
const RAW = path.join(__dirname, 'asr-raw.json');
if (!fs.existsSync(RAW)) { console.log('没有 tools/asr-raw.json：先运行 tools/audio-asr.py'); process.exit(2); }
const raw = JSON.parse(fs.readFileSync(RAW, 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/audio-manifest.js'), 'utf8').replace(/^[\s\S]*?window\.KO_AUDIO\s*=\s*/, '').replace(/;\s*$/, '')).files;
// 主模型 small（全量）；base 作为第二意见。base 对 < 1 秒的片段经常输出空、英文或「… …」，单独用它会高估问题。
const MODEL = process.env.ASR_MODEL || 'small', MODEL2 = process.env.ASR_MODEL2 || 'base';
const rows = Object.values(raw).filter(r => r.model === MODEL && r.pad && manifest[r.text] === r.file);
const second = {}; Object.values(raw).forEach(r => { if (r.model === MODEL2 && r.pad && manifest[r.text] === r.file) second[r.text] = r.asr; });

// ── 课件里明确出现的真词 / 句子 ──
const real = new Set();
const addR = s => { if (typeof s === 'string' && /[가-힣]/.test(s)) real.add(s.trim()); };
Object.keys(W.KO_WORDS).forEach(addR); Object.keys(W.KO_CHUNKS).forEach(addR);
Object.values(W.KO_RULES).forEach(r => r.ex.forEach(x => addR(x.ko)));
Object.values(W.KO_JONG).forEach(j => (j.ex || []).forEach(addR));
for (const L of LESSONS) for (const steps of Object.values(L.stages)) for (const s of steps) {
  addR(s.play); addR(s.chunk); (s.words || []).forEach(addR);
  if (s.dialog) s.dialog.lines.forEach(l => addR(l.ko)); if (s.unlock) s.unlock.items.forEach(x => addR(x.ko));
  (s.set || []).forEach(it => { if (it.t !== 'listen' && it.t !== 'read' && it.t !== 'build') addR(it.ko); addR(it.play); });
}

const P = x => Math.round(x * 100) + '%';

const cat = { real: [], distract: [], mono: [] };
for (const r of rows) {
  const n = H.syllables(hang(r.text)).length;
  const e = { text: r.text, asr: r.asr, file: r.file, ok: same(r.text, r.asr), cer: cer(r.text, r.asr), garbage: !/[가-힣]/.test(r.asr || '') };
  if (second[r.text] != null) { e.asr2 = second[r.text]; e.ok2 = same(r.text, e.asr2); }
  if (n === 1) cat.mono.push(e); else if (real.has(r.text)) cat.real.push(e); else cat.distract.push(e);
}
// ② 干扰项：被识别成哪个真词？是不是正好「纠正」成它要冒充的那个目标词
const realList = [...real].filter(x => H.syllables(hang(x)).length > 1);
cat.distract.forEach(e => {
  const a = hang(e.asr); e.snapReal = !!a && realList.some(w => hang(w) === a || said(hang(w)) === said(a));
  e.snapNear = e.snapReal && realList.some(w => (hang(w) === a || said(hang(w)) === said(a)) && H.syllables(hang(w)).length === H.syllables(hang(e.text)).length && cer(e.text, w) <= 0.34);
});
// ③ 单音节：元音 / 初声 / 收音分别对不对（ASR 输出取第一个音节）
const byV = {}, parts = { cho: 0, jung: 0, jong: 0, n: 0 };
cat.mono.forEach(e => {
  const t = H.decompose(hang(e.text)), a0 = H.syllables(hang(e.asr))[0], a = a0 && H.decompose(a0);
  const v = byV[t.jung] = byV[t.jung] || { n: 0, ok: 0, to: {} }; v.n++; parts.n++;
  if (!a) { v.to['（无）'] = (v.to['（无）'] || 0) + 1; return; }
  if (a.jung === t.jung || ({ 'ㅐ': 'ㅔ', 'ㅔ': 'ㅐ' })[t.jung] === a.jung) { v.ok++; parts.jung++; } else v.to[a.jung] = (v.to[a.jung] || 0) + 1;
  if (a.cho === t.cho || TENSE[a.cho] === t.cho || TENSE[t.cho] === a.cho) parts.cho++;
  if ((C.JONG_REP[a.jong] || '') === (C.JONG_REP[t.jong] || '')) parts.jong++;
});

const okR = cat.real.filter(e => e.ok).length, nearR = cat.real.filter(e => !e.ok && e.cer <= 0.25).length;
const badR = cat.real.filter(e => !e.ok && e.cer > 0.25).sort((a, b) => b.cer - a.cer);
// 一个值得注意的模式：词首平音被听成送气音（두부 → 투보）。现代首尔话词首平音本来就带一点气，ASR 偏向送气音
const ASP = { 'ㄱ': 'ㅋ', 'ㄷ': 'ㅌ', 'ㅂ': 'ㅍ', 'ㅈ': 'ㅊ' };
const laxAsp = cat.real.concat(cat.mono).filter(e => { if (e.ok) return false; const t0 = H.syllables(hang(e.text))[0], a0 = H.syllables(hang(e.asr))[0]; if (!t0 || !a0) return false; return ASP[H.decompose(t0).cho] && H.decompose(a0).cho === ASP[H.decompose(t0).cho]; });
const laxAll = cat.real.concat(cat.mono).filter(e => ASP[H.decompose(H.syllables(hang(e.text))[0]).cho]).length;
const has2 = cat.real.filter(e => e.asr2 != null).length, okEither = cat.real.filter(e => e.ok || e.ok2).length;
const bothBad = cat.real.filter(e => !e.ok && e.asr2 != null && !e.ok2 && cer(e.text, e.asr2) > 0.25);
const snap = cat.distract.filter(e => e.snapNear).length, okD = cat.distract.filter(e => e.ok).length;
const garb = rows.map(r => r).filter(r => !/[가-힣]/.test(r.asr || ''));
const garbMulti = cat.real.concat(cat.distract).filter(e => e.garbage);

// ── 第 4 轮：可疑音频自动修复结果（tools/audio-fix.js）——放在报告最前面 ──
const FIXR = path.join(__dirname, 'audio-fix-result.json'), OVRP = path.join(__dirname, 'audio-overrides.json');
const OVR = fs.existsSync(OVRP) ? JSON.parse(fs.readFileSync(OVRP, 'utf8')) : {};
function fixSection() {
  if (!fs.existsSync(FIXR)) return [];
  const res = JSON.parse(fs.readFileSync(FIXR, 'utf8')), A = W.KO_AUDIO || {};
  const left = res.filter(r => !r.fixed), fixedN = res.filter(r => r.fixed).length, noise = res.filter(r => r.unchanged).length;
  const where = t => { // 这个词在课件里怎么用：仍可疑的不当听音 / 听写题干（validate.js 检查）
    const uses = new Set();
    for (const L of LESSONS) for (const steps of Object.values(L.stages)) for (const st of steps) (st.set || []).forEach(it => { if (it.ko === t) uses.add('L' + L.no + ' ' + it.t); });
    return [...uses].join('、') || '—';
  };
  const out = ['## 0. 第 4 轮：可疑音频的自动修复（先看这里）', '',
    `第 3 轮「small 和 base 两个模型都差得多」的真词/整句共 **${res.length} 条**。对每条试了最多 7 种生成方式（原声加句号、原声 -25% 更慢、男声 InJoon、男声加句号、原声正常语速、InJoon 更慢、男声 Hyunsu），每种都用两个模型重新识别，选**偏好顺序里第一个两个模型都识别一致的**（\`tools/audio-fix.js\` → \`tools/audio-overrides.json\` → \`gen-audio.py\` 按它生成）。`, '',
    `- **两个模型都一致：${fixedN} 条**（其中 ${noise} 条原音频不变：同一个文件再识别一次就一致，说明第一次是 ASR 误报）。`,
    `- **只有一个模型一致（部分修复，已换成那一版）：${res.filter(r => r.partly).length} 条**：${res.filter(r => r.partly).map(r => r.text).join('、') || '无'}。`,
    `- **试遍 7 种都不一致（保留原音频）：${res.filter(r => !r.fixed && !r.partly).length} 条**：${res.filter(r => !r.fixed && !r.partly).map(r => r.text).join('、') || '无'}。`, '',
    '**仍有问题的条目和处理**（它们写进 `web/data/audio-manifest.js` 的 `suspect`：引擎不拿它们出听音 / 听写题，`validate.js` 检查课件里也没有；它们排在 `web/audio-check.html` 抽听清单最前面）：', '',
    '| 文本 | 状态 | 各版本识别（small / base） | 课件里怎么用 |', '|---|---|---|---|'];
  left.forEach(r => out.push(`| ${r.text} | ${r.partly ? '部分（' + r.pick + '）' : '未修复'} | ${r.tries.map(t => t.tag + '：' + (t.small || '（空）') + ' / ' + (t.base || '（空）')).join('；')} | ${where(r.text)} |`));
  out.push('', '读法：지구、직업 在 3 种声音下都被识别成「치고」，싸다 都被识别成「사다」——三种声音一致，更像是 ASR 对「词首平音带气」「紧音」的系统性偏差，而不是某个声音读错；但 AI 判断不了，所以按「可疑」处理，等人耳确认（audio-check.html）。', '',
    '| 文本 | 结果 | 选用 |', '|---|---|---|');
  res.filter(r => r.fixed).forEach(r => out.push(`| ${r.text} | ✓ 两个模型一致 | ${r.pick} |`));
  out.push('', '注意：多试几个版本、挑 ASR 认得出的那个，本身有选择偏差——「ASR 一致」只说明没有明显读错，不说明发音地道；而且部分词换成了男声（同一课里会出现两种声音）。', '');
  return out;
}
const md = ['# 音频自动筛查（ASR 回环识别）', '',
  `生成：\`/tmp/asrenv/bin/python tools/audio-asr.py ${MODEL}\` → \`node tools/audio-qa.js\`。识别模型：faster-whisper **${MODEL}**（离线、CPU、int8，language=ko，beam 5）。共 ${rows.length} 条 mp3（edge-tts ko-KR-SunHiNeural，-10% 语速；第 4 轮有 ${Object.keys(OVR).length} 条按自动修复结果改用别的声音 / 语速 / 加句号，见第 0 节）。`, '',
  '> **这不是人耳验证。** 我（AI）听不了音频；这里用离线语音识别把每条 mp3 识别回文字，和目标文本比对，只用来**筛查异常**（例如某条音频是空的、读成了别的句子、某一类音整体出问题）。ASR 自带语言模型，会把「不是真词」的音节「纠正」成最像的真词；孤立单音节对 ASR 来说上下文太少，本来就识别不准。所以「不一致」≠「音频有错」，只有**多数条目一致失败**或**真词/整句明显读错**才值得怀疑音频本身。', '',
  ...fixSection(),
  '## 结论', '',
  `1. **课件里的真词和整句（${cat.real.length} 条）**：${MODEL} 模型 ${okR} 条识别一致（${P(okR / cat.real.length)}，按读音规则比对：连音、鼻音化、ㅐ/ㅔ 合并、紧音化都算一致），另有 ${nearR} 条只差 1 个字母左右（字母级差异 ≤ 25%）。` +
    (has2 ? `再用 ${MODEL2} 模型做第二意见：两个模型里至少一个识别一致的 ${okEither} 条（${P(okEither / cat.real.length)}）；**两个模型都差得多的 ${bothBad.length} 条**是最值得人工抽听的清单（第 1 节加粗）。` : `差得多的 ${badR.length} 条逐条列在第 1 节——这是最值得人工抽听的清单。`),
  `2. **多音节干扰项（${cat.distract.length} 条，程序生成的非词，如 감사함니다、어머노）**：ASR 识别成和目标文本一致的只有 ${okD} 条（${P(okD / cat.distract.length)}）；${snap} 条（${P(snap / cat.distract.length)}）被「纠正」成了**它冒充的那个真词**（例如 감서합니다 → 감사합니다）。这是 ASR 语言模型的偏置，**不能说明音频读错**，但也意味着：这些非词干扰项的读音**没有被任何自动手段验证过**。风险最高的是听音题里的非词干扰项（뫄、궈、뵈 这类真实韩语里不存在的音节），edge-tts 可能按「最像的真词」去读——建议人工抽听，或把听音题的干扰项尽量换成真词。`,
  `3. **单音节（${cat.mono.length} 条）**：整体一致 ${cat.mono.filter(e => e.ok).length} 条（${P(cat.mono.filter(e => e.ok).length / cat.mono.length)}）——符合预期地低。拆开看：元音对 ${P(parts.jung / parts.n)}，初声对（平/紧不分）${P(parts.cho / parts.n)}，收音代表音对 ${P(parts.jong / parts.n)}。下面第 3 节按元音列出 ASR 把它听成了什么，用来看有没有「某个元音整体失败」。`,
  `4. **空输出 / 非韩文输出**（${MODEL}）：${garb.length} 条（其中多音节 ${garbMulti.length} 条）。whisper 对 1 秒左右的短片段常输出空、英文或「… …」（已在每条前后补 0.6 秒静音缓解）。第一次只用 base 模型跑时，连「감사합니다」都识别成「… … …」——这是 ASR 的问题，不是音频的问题；所以主报告改用 small。`,
  `5. **一个值得注意的模式**：词首是平音 ㄱㄷㅂㅈ 的条目里，有 ${laxAsp.length} 条（共 ${laxAll} 条）被 ${MODEL} 听成了对应的送气音（${laxAsp.slice(0, 6).map(e => e.text + ' → ' + e.asr).join('、')}）。这和语音事实一致：现代首尔话词首平音本身就带气，和送气音主要靠后面元音的音调区分——第 3 课的讲法（「词首要把音调压低」）正是为此。但它也提示：**听音题里「词首 다/타、가/카」这类对立，合成音频是否够清楚，值得母语者专门听一遍**。`,
  `6. 方法上的教训：**同一批音频，换个 ASR 模型、改一下解码参数，「一致率」能差很多**（base 不补静音：真词一致 129/197；base 补静音 + 贪心解码：122/197；small：见上）。所以这类筛查只能找「明显异常」，不能当成发音质量的分数。`, '',
  `**判断**：没有发现「多数条目一致失败」的模式——真词/整句大部分能识别回来，说明音频文件不是空的、不是别的语言、没有错位（文本和文件对得上）。单音节和非词干扰项的读音质量，自动手段证明不了，**仍需要人耳抽听**（建议顺序：听音题里出现的非词干扰项 → 285+ 个单音节 → 其余）。`, ''];

md.push('## 1. 课件真词 / 整句：' + MODEL + ' 识别差异较大的条目', '', '加粗 = 两个模型都差得多，优先人工抽听。不加粗的多半是 ASR 的问题（另一个模型识别对了，或者只是空输出）。', '', '| 目标文本 | ' + MODEL + ' 识别 | 字母级差异 | ' + MODEL2 + ' 第二意见 | 文件 |', '|---|---|---|---|---|');
badR.forEach(e => { const both = bothBad.includes(e); md.push(`| ${both ? '**' + e.text + '**' : e.text} | ${e.asr || '（空）'} | ${P(e.cer)} | ${e.asr2 == null ? '—' : (e.asr2 || '（空）') + (e.ok2 ? ' ✓' : '')} | ${e.file} |`); });
if (!badR.length) md.push('| （无） | | | |');
md.push('', `另有 ${nearR} 条只差 1 个字母左右（多为 ASR 改写成更常见的拼写，例如加了标点、把非标准读音改回标准拼写），不逐条列出，见 docs/audio-qa.json。`, '');
md.push('## 2. 多音节干扰项：ASR 偏置示例（前 30 条「被纠正成目标真词」）', '', '| 干扰项（非词） | ASR 识别 |', '|---|---|');
cat.distract.filter(e => e.snapNear).slice(0, 30).forEach(e => md.push(`| ${e.text} | ${e.asr} |`));
md.push('', '## 3. 单音节：按元音看 ASR 听成了什么', '', '| 元音 | 条数 | 元音识别对 | 主要被听成 |', '|---|---|---|---|');
Object.keys(byV).sort((a, b) => byV[b].n - byV[a].n).forEach(v => { const x = byV[v], top = Object.entries(x.to).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => k + ' ×' + n).join('、');
  md.push(`| ${v} | ${x.n} | ${P(x.ok / x.n)} | ${top || '—'} |`); });
md.push('', '读法：如果某个元音「识别对」明显低于其他元音、而且总被听成同一个（例如 ㅓ 总被听成 ㅗ），可能是该元音的合成音有系统性问题，值得优先人工听。孤立单音节 ASR 本来就会偏向常见音节，所以单看这一张表不能下结论。', '');
if (garbMulti.length) { md.push('## 4. 多音节但 ASR 没输出韩文的条目', '', '| 目标文本 | ASR 输出 | 文件 |', '|---|---|---|'); garbMulti.forEach(e => md.push(`| ${e.text} | ${e.asr || '（空）'} | ${e.file} |`)); md.push(''); }
md.push('## 怎么复现', '', '```bash', 'python3 -m venv /tmp/asrenv && /tmp/asrenv/bin/pip install faster-whisper "av<16"   # av 16 与 faster-whisper 1.2.1 不兼容（metadata_errors 参数）',
  `/tmp/asrenv/bin/python tools/audio-asr.py ${MODEL}     # 第一次会从 Hugging Face 下载模型（small ≈ 480 MB）；8 核 CPU 约 20 分钟`,
  `/tmp/asrenv/bin/python tools/audio-asr.py ${MODEL2}      # 第二意见（base，约 9 分钟）`, 'node tools/audio-qa.js', '```', '');
fs.writeFileSync(path.join(ROOT, 'docs', 'audio-qa.md'), md.join('\n'));
fs.writeFileSync(path.join(ROOT, 'docs', 'audio-qa.json'), JSON.stringify({ model: MODEL, total: rows.length,
  real: { n: cat.real.length, ok: okR, near: nearR, far: badR.map(e => ({ text: e.text, asr: e.asr, cer: +e.cer.toFixed(2) })), suspects: bothBad.map(e => e.text), nearList: cat.real.filter(e => !e.ok && e.cer <= 0.25).map(e => ({ text: e.text, asr: e.asr })) },
  distract: { n: cat.distract.length, ok: okD, snapToTarget: snap }, mono: { n: cat.mono.length, ok: cat.mono.filter(e => e.ok).length, parts, byVowel: byV }, garbage: garb.map(r => ({ text: r.text, asr: r.asr })) }, null, 1));
console.log(`真词/整句 ${okR}/${cat.real.length} 一致（+${nearR} 接近，${badR.length} 差异大）；干扰项 ${okD}/${cat.distract.length} 一致，${snap} 被纠正成目标真词；单音节 ${cat.mono.filter(e => e.ok).length}/${cat.mono.length}；非韩文输出 ${garb.length}（多音节 ${garbMulti.length}）`);
