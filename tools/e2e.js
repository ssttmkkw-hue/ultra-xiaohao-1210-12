#!/usr/bin/env node
/* 无头浏览器端到端测试（零依赖）：直接用 Chrome DevTools Protocol 驱动本机 Chrome/Chromium。
 *   node tools/e2e.js            # 全部用例
 *   CHROME=/path/to/chrome node tools/e2e.js
 * 用例（第 2 轮扩充）：
 *   0. 预生成 mp3 能播放；把 web/audio 目录临时改名（= 删掉音频）后整课仍能走完（降级 speechSynthesis / 文字）
 *   1. 目录页能打开、11 课可上、第 12 课显示规划；学习统计；「我会了，跳过」/「重做本课」
 *   8. 讲解段「我会了，跳到练习」；字母卡默认折叠
 *   9. 复习页显示「今天到期 N 张」，做完后到期时间被更新
 *  10. 老师气泡不连续重复同一句；云端回复的罗马音被规则核对
 *   2. 每课从头走到下课（file:// 打开，?fast=1 去掉动画）；一部分题故意先答错，覆盖提示/给答案/重出/放慢分支
 *   3. 控制台无报错、无未捕获异常
 *   4. 没有韩语语音时显示降级说明
 *   5. 进度写入 localStorage，目录显示星级；错题本有内容，错题复习能走完
 *   6. 云端 AI：真实请求一次（网络可用时）；坏地址 → 自动降级脚本老师；挂起的服务器 → 超时降级；连续失败自动切回脚本
 *   7. 手机尺寸（390×844）截图
 * 第 3 轮新增：
 *  11. 第一次打开：目录首推「入学小测」；做完（只听辨）→ 每课建议（L2 快速版）+ 易混点预置；L2 用快速版上课（一屏速览）
 *  12. 目录默认第一步是「今日复习（N 张 · 约 M 分钟）」；积压 > 上限时只做最易错的 20 张，其余顺延
 *  13. 老师引用具体错题：收尾段「今天你错过 …」、下一课热身「上节课 … 」
 *  14. 结业测验 A～D 走完，出弱项报告
 *  15. 手机上 8 段进度条不横向溢出
 *  16. 提问涉及收音/音变 → 附上课件规则卡；qwen4-max 额度用尽 → 不显示该选项 / 用时 403 自动隐藏并用 qwen-plus 重答
 * 第 4 轮新增：
 *  17. 音频抽听页 web/audio-check.html：列出、播放、记录（刷新后保留）、导出文本
 *  18. 入学小测「跳过」保守：听辨错一题 → 不建议跳过；平音/送气音听音题有提示 + 对比卡，答错不计入过关线
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');

const ROOT = path.resolve(__dirname, '..');
const INDEX = 'file://' + path.join(ROOT, 'web', 'index.html');
const SHOTS = path.join(ROOT, 'docs', 'screens');
const CHROME = process.env.CHROME || ['/opt/google/chrome/chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => fs.existsSync(p));
if (!CHROME) { console.log('未找到 Chrome/Chromium，无法做无头验证（可设置 CHROME=路径）。'); process.exit(2); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function launch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ux12-chrome-'));
  const p = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + dir, '--no-sandbox', '--disable-gpu', '--no-first-run', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--allow-file-access-from-files', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], detached: true }); // 独立进程组：结束时连同渲染/GPU 子进程一起杀掉
  const ws = await new Promise((res, rej) => {
    let buf = ''; const t = setTimeout(() => rej(new Error('Chrome 启动超时')), 20000);
    p.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); res(m[1]); } });
  });
  return { proc: p, ws, dir };
}

class CDP {
  constructor(url) { this.id = 0; this.cbs = new Map(); this.handlers = []; this.sock = new WebSocket(url); }
  open() { return new Promise((res, rej) => { this.sock.onopen = res; this.sock.onerror = rej; this.sock.onmessage = m => this.onmsg(JSON.parse(m.data)); }); }
  onmsg(m) { if (m.id && this.cbs.has(m.id)) { const { res, rej } = this.cbs.get(m.id); this.cbs.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); } else this.handlers.forEach(h => h(m)); }
  send(method, params = {}, sessionId) { const id = ++this.id; this.sock.send(JSON.stringify({ id, method, params, sessionId })); return new Promise((res, rej) => this.cbs.set(id, { res, rej })); }
}

let cdp, sid, audioHidden = false, allBubbles = 0; const errors = [], logs = [], dupBubbles = [];
async function evaluate(expr) {
  const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sid);
  if (r.exceptionDetails) throw new Error('页面执行出错：' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
  return r.result.value;
}
async function goto(url) { await cdp.send('Page.navigate', { url: 'about:blank' }, sid); await sleep(100); await cdp.send('Page.navigate', { url }, sid); await sleep(400); await waitFor('document.readyState === "complete" && !!window.KOCore', 10000); }
async function waitFor(expr, ms = 10000) { const t = Date.now(); while (Date.now() - t < ms) { if (await evaluate(`!!(${expr})`)) return true; await sleep(60); } throw new Error('等待超时：' + expr); }
async function shot(name, w, h, mobile) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: !!mobile }, sid);
  await sleep(300);
  const r = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid);
  fs.mkdirSync(SHOTS, { recursive: true }); fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'));
}

/* 在页面里执行一步：找到当前该点的东西，点它。wrongFirst=true 时每道题第一次故意答错。 */
const STEP = `(function (wrongEvery) {
  var S = window.__solve || (window.__solve = { n: 0, seen: new WeakSet(), wrongDone: new WeakSet(), log: [] });
  var ko = window.__ko; if (!ko) return 'noko';
  if (ko.finished) return 'finished';
  var cont = document.getElementById('continueBtn'); if (cont) { cont.click(); return 'continue'; }
  var dockBtn = document.querySelector('#dockBtns .btn'); if (dockBtn) { dockBtn.click(); return 'dock'; }
  var card = Array.prototype.slice.call(document.querySelectorAll('.card.ex:not(.done)')).pop();
  if (!card || card.classList.contains('busy')) return 'wait';
  var u = ko.session.unit; if (!u || u.kind !== 'ex') return 'wait';
  var it = u.item, H = window.KOHangul;
  if (!S.seen.has(it)) { S.seen.add(it); S.n++; }
  var wantWrong = wrongEvery > 0 && S.n % wrongEvery === 0 && !S.wrongDone.has(it);
  if (wantWrong) S.wrongDone.add(it);
  function q(sel) { return card.querySelector(sel); }
  function click(sel) { var b = q(sel); if (!b || b.disabled) return false; b.click(); return true; }
  switch (it.t) {
    case 'poll': click('[data-i="0"]'); return 'poll';
    case 'choice': {
      var ans = it.ans || it.ko, pickV = ans;
      if (wantWrong) { var wb = Array.prototype.slice.call(card.querySelectorAll('.opt[data-v]')).filter(function (b) { return b.dataset.v !== ans && !b.disabled; })[0]; if (wb) pickV = wb.dataset.v; }
      var ob = Array.prototype.slice.call(card.querySelectorAll('.opt[data-v]')).filter(function (b) { return b.dataset.v === pickV; })[0]; if (ob && !ob.disabled) ob.click();
      return 'choice' + (pickV === ans ? '' : ':wrong');
    }
    case 'listen': case 'read': {
      var target = it.ko;
      if (wantWrong) { var w = Array.prototype.slice.call(card.querySelectorAll('.opt[data-v]')).filter(function (b) { return b.dataset.v !== it.ko && !b.disabled; })[0]; if (w) target = w.dataset.v; }
      click('.opt[data-v="' + target + '"]'); return it.t + (target === it.ko ? '' : ':wrong');
    }
    case 'build': {
      var d = H.decompose(it.ko), v = d.jung;
      if (wantWrong) v = it.vs.filter(function (x) { return x !== d.jung; })[0];
      click('.tile[data-c="' + d.cho + '"]'); click('.tile[data-v="' + v + '"]'); if (it.js) click('.tile[data-j="' + d.jong + '"]'); click('[data-confirm]'); return 'build' + (wantWrong ? ':wrong' : '');
    }
    case 'word': {
      var syl = H.syllables(it.ko); if (wantWrong) syl = syl.slice().reverse(); if (wantWrong && syl.join('') === it.ko) syl = [it.tiles.filter(function (t) { return H.syllables(it.ko).indexOf(t) < 0; })[0]].concat(syl.slice(1));
      card.querySelectorAll('.slot.filled').forEach(function (s) { s.click(); });
      syl.forEach(function (s) { var b = Array.prototype.slice.call(card.querySelectorAll('.tile[data-s]')).filter(function (x) { return x.dataset.s === s && !x.disabled; })[0]; if (b) b.click(); });
      click('[data-confirm]'); return 'word' + (wantWrong ? ':wrong' : '');
    }
    case 'match': {
      var lab = function (k) { return it.by === 'rr' ? H.romanize(k) : (window.KO_WORDS[k] || window.KO_CHUNKS[k]).zh; };
      var left = Array.prototype.slice.call(card.querySelectorAll('[data-ko]')).filter(function (b) { return !b.disabled; });
      if (!left.length) return 'wait';
      var k = left[0].dataset.ko; left[0].click();
      if (wantWrong) { var wr = Array.prototype.slice.call(card.querySelectorAll('[data-label]')).filter(function (b) { return !b.disabled && b.dataset.label !== lab(k); })[0]; if (wr) { wr.click(); return 'match:wrong'; } }
      var rb = Array.prototype.slice.call(card.querySelectorAll('[data-label]')).filter(function (b) { return b.dataset.label === lab(k) && !b.disabled; })[0]; rb && rb.click(); return 'match';
    }
    case 'shadow': click('[data-self="' + (wantWrong ? 'bad' : 'good') + '"]'); return 'shadow';
    case 'free': { var ta = q('.free-in'); if (!ta || ta.disabled) return 'wait'; ta.value = wantWrong ? '안녕하세요' : it.ko; q('.free-form').requestSubmit(); return 'free' + (wantWrong ? ':wrong' : ''); }
    case 'type': {
      var inp = q('.type-in'); if (!inp || inp.disabled) return 'wait';
      inp.value = wantWrong ? 'xx' + H.romanize(it.ko) : H.romanize(it.ko); q('.type-form').requestSubmit(); return 'type' + (wantWrong ? ':wrong' : '');
    }
  }
  return 'unknown:' + it.t;
})`;

async function runLesson(id, wrongEvery, novoice, maxSteps = 20000, extra = '') {
  await goto(INDEX + '?fast=1' + (novoice ? '&novoice=1' : '') + extra + '#/lesson/' + id);
  await evaluate('window.__solve = null; true');
  const t0 = Date.now(); let steps = 0, last = '', sameSince = 0; // 30 秒没有任何进展才算卡住
  while (steps++ < maxSteps) {
    const r = await evaluate(STEP + '(' + wrongEvery + ')');
    if (r === 'finished') break;
    if (r === last && (r === 'wait' || r === 'busy')) { if (Date.now() - sameSince > 30000) { const st = await evaluate(`JSON.stringify({ unit: window.__ko.session.unit, chatTail: document.getElementById('chat').innerText.slice(-200) })`); throw new Error(id + ' 卡住了（一直 ' + r + '）' + st.slice(0, 600) + ' errors=' + errors.slice(-3).join(' | ')); } } else sameSince = Date.now();
    last = r; await sleep(r === 'wait' || r === 'busy' ? 40 : 15);
  }
  const fin = await evaluate('window.__ko.finished');
  if (!fin) throw new Error(id + ' 没有走到下课');
  return { id, ms: Date.now() - t0, steps, ...fin };
}

(async () => {
  const results = []; const ok = (name, cond, extra) => { results.push({ name, ok: !!cond, extra }); console.log((cond ? '✅' : '❌') + ' ' + name + (extra ? ' — ' + extra : '')); };
  const { proc, ws, dir } = await launch();
  try {
    cdp = new CDP(ws); await cdp.open();
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    ({ sessionId: sid } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }));
    cdp.handlers.push(m => {
      if (m.method === 'Runtime.exceptionThrown') errors.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
      if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'assert')) errors.push('console.error: ' + m.params.args.map(a => a.value ?? a.description).join(' '));
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') { const e = m.params.entry; (/fcapp\.run|invalid\.invalid|127\.0\.0\.1/.test(e.url || e.text) || (audioHidden && /\/audio\//.test(e.url || '')) ? logs : errors).push('log.error: ' + e.text + ' ' + (e.url || '')); }
    });
    await cdp.send('Page.enable', {}, sid); await cdp.send('Runtime.enable', {}, sid); await cdp.send('Log.enable', {}, sid);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false }, sid);

    // 1 目录
    await goto(INDEX + '?fast=1');
    await evaluate('localStorage.clear(); true'); await goto(INDEX + '?fast=1');
    const cat = await evaluate(`({ ready: document.querySelectorAll('.lesson-card:not(.planned)').length, planned: document.querySelectorAll('.lesson-card.planned').length, stats: !!document.getElementById('stats'), hooks: document.querySelectorAll('.lc-hook').length, first: (document.querySelector('.hero-actions .btn.primary') || {}).id })`);
    ok('目录页打开，12 课全部可学，每课有动机说明，有学习统计', cat.ready === 12 && cat.planned === 0 && cat.stats && cat.hooks === 12, JSON.stringify(cat));
    ok('第一次打开：目录默认第一步是「入学小测」', cat.first === 'placementLink', 'primary=' + cat.first);
    await shot('catalog-desktop', 1280, 860);
    // 跳课：「我会了，跳过」→ 标记跳过、内容进复习卡；按钮变成「重做本课」
    await evaluate(`document.querySelector('.lesson-card[data-id="L6"] [data-act="skip"]').click(); true`);
    const sk = await evaluate(`({ status: document.querySelector('.lesson-card[data-id="L6"] .lc-status').textContent, btn: document.querySelector('.lesson-card[data-id="L6"] [data-act="open"]').textContent, cards: Object.keys(JSON.parse(localStorage.getItem('koux12.v1')).srs) })`);
    ok('目录「我会了，跳过」：标记已跳过、本课核心卡（3～5 张 + 易混对）进复习卡、可「重做本课」', sk.status === '已跳过' && sk.btn === '重做本课' && sk.cards.includes('W:우유') && sk.cards.length <= 6, JSON.stringify(sk));
    await evaluate('localStorage.clear(); true');

    // 17 第 4 轮：音频抽听页（file:// 直接打开）：能列出、能播放、能记录（刷新后还在）、能导出文本
    {
      const AC = INDEX.replace('index.html', 'audio-check.html');
      await cdp.send('Page.navigate', { url: AC }, sid); await sleep(300); await waitFor('document.readyState === "complete" && !!window.__ac', 10000);
      await evaluate(`localStorage.removeItem('koux12.audiocheck.v1'); true`); await cdp.send('Page.navigate', { url: AC }, sid); await sleep(300); await waitFor('!!window.__ac', 10000);
      const ls = await evaluate(`({ n: document.querySelectorAll('.item').length, items: window.__ac.items, groups: Array.from(new Set(Array.from(document.querySelectorAll('.item')).map(x => x.dataset.group))), first: document.querySelector('.item .ko').textContent, firstGroup: document.querySelector('.item').dataset.group })`);
      ok('音频抽听页：列出待抽听清单（仍可疑 → 换过声音 → 平/送气/紧对比 → 单音节抽样 → 可选非词），仍可疑的排最前', ls.n === ls.items && ls.n >= 60 && ['A1', 'A2', 'B', 'C', 'D'].every(g => ls.groups.includes(g)) && ls.firstGroup === 'A1', JSON.stringify(ls));
      await evaluate(`document.querySelector('.item .play').click(); true`);
      await waitFor(`window.__acLog.length > 0`, 8000).catch(() => {});
      const pl = await evaluate(`window.__acLog.slice(0, 2)`);
      ok('音频抽听页：点 ▶ 能播放对应的 mp3', pl.length > 0 && pl[0].ok === true, JSON.stringify(pl));
      await evaluate(`(function(){ var r = document.querySelector('.item'); r.querySelector('[data-mark="bad"]').click(); var n = r.querySelector('.note'); n.value = '听起来像 사다'; n.dispatchEvent(new Event('input')); var r2 = document.querySelectorAll('.item')[1]; r2.querySelector('[data-mark="ok"]').click(); var r3 = document.querySelector('.item[data-group="B"]'); r3.querySelector('[data-mark="unsure"]').click(); return true; })()`);
      await cdp.send('Page.navigate', { url: AC }, sid); await sleep(300); await waitFor('!!window.__ac', 10000);
      const kept = await evaluate(`({ cls: document.querySelector('.item').className, note: document.querySelector('.item .note').value, cnt: document.getElementById('cnt').textContent })`);
      ok('音频抽听页：✓/✗/? 和备注存在 localStorage，刷新后还在', /bad/.test(kept.cls) && kept.note === '听起来像 사다' && kept.cnt === '3', JSON.stringify(kept));
      await evaluate(`document.getElementById('copyBtn').click(); true`); await sleep(300);
      const ex = await evaluate(`({ text: window.__acCopied || '', ta: document.getElementById('exportText').value, first: document.querySelector('.item .ko').textContent })`);
      ok('音频抽听页：一键复制结果为文本（✗/? 逐条带文件名和备注，✓ 汇总）', ex.text === ex.ta && ex.text.includes('✗ ' + ex.first) && ex.text.includes('听起来像 사다') && /已听 3 \//.test(ex.text) && ex.text.includes('? '), ex.text.slice(0, 160).replace(/\n/g, ' ⏎ '));
      await shot('audio-check', 820, 900);
      await evaluate(`localStorage.removeItem('koux12.audiocheck.v1'); true`);
    }

    // 11 入学小测（只听辨）：每 3 题故意错一次 → P3（ㅓ/ㅗ）、P6（ㅡ/ㅜ）、P9（平/送气）错；ㄴ/ㄹ 对 → L2 建议快速版
    await goto(INDEX + '?fast=1#/placement');
    await evaluate(`document.getElementById('placeListenOnly').click(); true`); await sleep(150); await evaluate('window.__solve = null; true');
    let plDone = false;
    for (let i = 0; i < 3000 && !plDone; i++) { plDone = await evaluate(`!!(window.__ko && window.__ko.finished && window.__ko.finished.exam === 'placement')`); if (!plDone) { await evaluate(STEP + '(3)'); await sleep(15); } }
    const pl = await evaluate(`({ result: !!document.getElementById('placementResult'), bad: Array.from(document.querySelectorAll('.tt-row.bad')).map(x => x.dataset.tag), plan: Array.from(document.querySelectorAll('.plan-row select')).map(x => x.dataset.lesson + '=' + x.value) })`);
    await evaluate(`(function(){ var c = document.getElementById('chat'); c.style.scrollBehavior = 'auto'; document.getElementById('placementResult').scrollIntoView({ block: 'start' }); return true; })()`); await sleep(200);
    await shot('placement-result', 1280, 860);
    await evaluate(`document.getElementById('applyPlan').click(); true`); await sleep(300);
    const pst = await evaluate(`(function(){ var s = JSON.parse(localStorage.getItem('koux12.v1')); return { plan: s.plan, weak: s.weak, wb: s.wrongBook.map(w => w.ko), badge: (document.querySelector('.lesson-card[data-id="L2"] .tag.plan') || {}).textContent || '', focus: (document.querySelector('.lesson-card[data-id="L1"] .tag.focus') || {}).textContent || '' }; })()`);
    ok('入学小测（只听辨）：做完出结果，听错的易混点标为重点，L2 建议快速版', plDone && pl.result && pl.bad.includes('eo-o') && pl.plan.includes('L2=compress'), JSON.stringify(pl));
    ok('入学小测结果生效：易混点预置进 weak 和错题本，目录显示「快速版」「重点课」', pst.plan.L2 === 'compress' && pst.weak['eo-o'] >= 1 && pst.wb.includes('오') && pst.badge === '快速版' && pst.focus === '重点课', JSON.stringify(pst));
    // L1 讲到 ㅓ/ㅗ 对比卡时点名；L2 快速版：一屏速览
    try {
      await runLesson('L1', 0, false);
      const wn = await evaluate(`Array.from(document.querySelectorAll('.msg.weak-note .txt')).map(x => x.textContent)`);
      ok('入学小测错过的 ㅓ/ㅗ：第 1 课讲到这一对时老师先点名', wn.some(t => /ㅓ\/ㅗ.*入学小测/.test(t)), JSON.stringify(wn));
      const r2 = await runLesson('L2', 0, false);
      const ov = await evaluate(`({ ov: document.querySelectorAll('.card.overview').length, letters: document.querySelectorAll('.letter-card').length })`);
      ok('快速版：第 2 课讲解压成一屏速览（没有逐张字母卡），照样走到下课', ov.ov === 1 && ov.letters === 0, JSON.stringify(ov) + ` 小测 ${r2.quiz.score}/${r2.quiz.total}`);
    } catch (e) { ok('入学小测后上 L1 / L2（快速版）', false, e.message); }
    await evaluate('localStorage.clear(); true');

    // 0 音频：mp3 能播
    await goto(INDEX + '?fast=1#/lesson/L1');
    await waitFor(`window.__ttsLog && window.__ttsLog.some(x => x.src === 'mp3')`, 12000).catch(() => {});
    const au = await evaluate(`({ source: KOTTS.source(), log: window.__ttsLog.slice(0, 4), files: Object.keys(KO_AUDIO.files).length })`);
    for (let i = 0; i < 60 && !(await evaluate(`!!document.querySelector('.letter-card')`)); i++) { await evaluate(STEP + '(0)'); await sleep(40); }
    const n0a = await evaluate(`window.__ttsLog.length`);
    await evaluate(`document.querySelector('.letter-card button.play').click(); true`);
    await waitFor(`window.__ttsLog.length > ${n0a}`, 8000).catch(() => {});
    const clicked = await evaluate(`window.__ttsLog.slice(${n0a})`);
    ok('音频：点字母卡「🔊」播放的是预生成 mp3', au.source === 'mp3' && clicked.some(x => x.src === 'mp3'), `source=${au.source}，清单 ${au.files} 条，点击后：${JSON.stringify(clicked)}`);
    const folded = await evaluate(`(function(){ var d = document.querySelector('.letter-card details.more'); return !!d && !d.open && !!document.querySelector('.letter-card .lc-gist'); })()`);
    ok('字母卡默认折叠成「一行要点 + 展开详情」', folded);
    // 讲解段「我会了，跳到练习」
    await waitFor(`!!document.getElementById('skipBtn')`, 5000).catch(() => {});
    await evaluate(`document.getElementById('skipBtn') && document.getElementById('skipBtn').click(); true`);
    await waitFor(`document.querySelector('.stages li.now') && document.querySelector('.stages li.now').dataset.stage === 'guided'`, 8000)
      .then(() => ok('讲解段「我会了，跳到练习」→ 直接进入引导练习', true), () => ok('讲解段「我会了，跳到练习」', false));
    await evaluate('localStorage.clear(); true');

    // 0b 删掉音频目录后整课仍可用
    const AUD = path.join(ROOT, 'web', 'audio'), AUDBAK = path.join(ROOT, 'web', 'audio.e2e-hidden');
    fs.renameSync(AUD, AUDBAK); audioHidden = true;
    try {
      const r = await runLesson('L2', 3, false);
      const src = await evaluate(`({ source: KOTTS.source(), mp3: window.__ttsLog.filter(x => x.src === 'mp3').length })`);
      ok('删掉 web/audio 后：L2 仍能从头走到下课，不再尝试 mp3（降级到浏览器语音 / 文字说明）', src.source !== 'mp3' && src.mp3 === 0, `小测 ${r.quiz.score}/${r.quiz.total}，发音来源=${src.source}`);
    } catch (e) { ok('删掉 web/audio 后整课仍可用', false, e.message); }
    finally { fs.renameSync(AUDBAK, AUD); audioHidden = false; }
    await evaluate('localStorage.clear(); true');

    // 4 语音 & 无语音降级（?novoice=1 模拟没有韩语声音的浏览器）
    const realVoice = await evaluate(`new Promise(r => setTimeout(() => r({ has: KOTTS.hasVoice(), name: KOTTS.voiceName() }), 1700))`);
    console.log('   本机韩语语音：' + (realVoice.has ? realVoice.name : '无'));
    await goto(INDEX + '?fast=1&novoice=1');
    const voice = await evaluate(`new Promise(r => setTimeout(() => r({ has: KOTTS.hasVoice(), banner: !document.getElementById('voiceBanner').hidden }), 1700))`);
    ok('没有韩语语音时显示降级横幅', !voice.has && voice.banner, JSON.stringify(voice));

    // 2 十一课走完（交替：全对 / 每 3 题先错一次 / 每 2 题先错一次；一部分无语音）
    const plan = { L1: 3, L2: 0, L3: 2, L4: 3, L5: 2, L6: 3, L7: 2, L8: 3, L9: 2, L10: 3, L11: 0, L12: 2 }, novoiceRun = { L1: 1, L3: 1, L5: 1, L9: 1 }, recaps = {};
    for (const id of Object.keys(plan)) {
      try {
        const r = await runLesson(id, plan[id], novoiceRun[id]);
        ok(`${id} 从热身走到下课（${novoiceRun[id] ? '无语音' : 'mp3'}，每 ${plan[id] || '∞'} 题故意错一次）`, true, `小测 ${r.quiz.score}/${r.quiz.total}，★${r.stars}，分支 ${JSON.stringify(r.events)}，${r.steps} 步 ${(r.ms / 1000).toFixed(1)}s`);
        // 老师气泡：同一句话不连续出现
        const rep = await evaluate(`(function(){ var t = Array.from(document.querySelectorAll('.msg.teacher .txt')).map(x => x.textContent), d = []; for (var i = 1; i < t.length; i++) if (t[i] === t[i-1] && t[i].length > 1) d.push(t[i]); return { n: t.length, dup: d }; })()`);
        allBubbles += rep.n; dupBubbles.push(...rep.dup.map(x => id + ':' + x));
        recaps[id] = await evaluate(`({ recap: (document.querySelector('.msg.branch-recap .txt') || {}).textContent || '', warm: (document.querySelector('.msg.branch-warmRecap .txt') || {}).textContent || '', last: JSON.parse(localStorage.getItem('koux12.v1')).last })`);
        if (id === 'L8') await shot('lesson-L8-jong', 1280, 860);
        if (id === 'L4') { // 第 4 轮：平音/送气音听音题 → 固定提示 + 对比卡；答错不计入过关线
          const la = await evaluate(`(function(){ var t = document.querySelectorAll('[data-laxasp]'); var b = t.length && t[0].querySelector('[data-act="laxasp-card"]'); if (b) b.click(); var c = t.length && t[0].querySelector('.laxasp-card'); return { tips: t.length, card: !!c && !c.hidden && /手背/.test(c.textContent), excused: window.__ko.finished.quiz.excused, graded: window.__ko.finished.quiz.graded, text: t.length ? t[0].textContent.slice(0, 60) : '' }; })()`);
          ok('L4 平音/送气音听音题：附「合成音更接近、看音调 + 手背测气」提示和可展开的对比卡；小测里这类错题不计入过关线', la.tips > 0 && la.card && typeof la.excused === 'number' && la.graded === r.quiz.total - la.excused, JSON.stringify(la));
        }
        if (id === 'L1') {
          const nv = await evaluate(`document.querySelectorAll('.novoice').length`);
          ok('无语音时听音题附带罗马音/口型说明', nv > 0, 'novoice 提示 ' + nv + ' 处');
        }
      } catch (e) { ok(`${id} 从热身走到下课`, false, e.message); }
    }
    { const r3 = recaps.L3 || {}, r4 = recaps.L4 || {}, prevKo = ((r3.last || {}).mistakes || []).map(m => m.ko);
      ok('老师引用具体错题：收尾段「今天你错过 …」列出本课错过的词', !!r3.recap && prevKo.length > 0 && prevKo.slice(0, 1).every(k => r3.recap.includes(k)), r3.recap.slice(0, 120));
      ok('下一课开场回顾上节课的具体错误（L4 热身引用 L3 错过的词）', !!r4.warm && prevKo.some(k => r4.warm.includes(k)), r4.warm.slice(0, 140)); }
    ok('老师气泡没有连续重复的句子（全部 12 课）', dupBubbles.length === 0, `共 ${allBubbles} 个老师气泡` + (dupBubbles.length ? '，重复：' + dupBubbles.slice(0, 5).join(' | ') : ''));
    // 中途截图：L3 讲解段
    await goto(INDEX + '?fast=1#/lesson/L3');
    for (let i = 0; i < 40; i++) { const r = await evaluate(STEP + '(0)'); if (await evaluate(`!!document.querySelector('.letter-card')`) && i > 12) break; await sleep(30); }
    await shot('lesson-desktop', 1280, 860);
    await shot('lesson-mobile', 390, 844, true);
    const ovf = await evaluate(`(function(){ var b = document.querySelector('.stages'); return { bar: b.scrollWidth - b.clientWidth, page: document.documentElement.scrollWidth - window.innerWidth, labels: Array.from(b.querySelectorAll('li')).map(li => li.innerText.trim()).join(' ') }; })()`);
    ok('手机（390 宽）：8 段进度条不横向溢出、整页不横向滚动', ovf.bar <= 1 && ovf.page <= 1, JSON.stringify(ovf));
    for (let i = 0; i < 300; i++) { await evaluate(STEP + '(2)'); if (await evaluate(`!!document.querySelector('.card.ex:not(.done)')`) && await evaluate(`!!document.querySelector('.msg.branch-hint')`)) break; await sleep(25); }
    await shot('exercise-mobile', 390, 844, true);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false }, sid);

    // 5 进度 & 错题本
    await goto(INDEX + '?fast=1#/');
    const prog = await evaluate(`({ store: JSON.parse(localStorage.getItem('koux12.v1')), done: document.querySelectorAll('.lesson-card.done').length })`);
    ok('进度写入 localStorage，目录显示已完成', prog.done === 12 && Object.keys(prog.store.done).length === 12, `已完成 ${prog.done} 课，错题本 ${prog.store.wrongBook.length} 题，复习卡 ${Object.keys(prog.store.srs).length} 张`);
    // 9 间隔重复：复习页显示到期卡，做完后到期时间更新
    { const ks = Object.keys(prog.store.srs), byK = {}; ks.forEach(k => { byK[k[0]] = (byK[k[0]] || 0) + 1; });
      // 同样的 e2e 学生（每 2～3 题故意错一次）第 2 轮 11 课结束时是 233 张；这里要求 ≤ 120 张（核心卡 57 + 易混对 + 没有易混点的错题）
      ok('复习卡总量显著减少：12 课走完 ≤ 120 张（第 2 轮同样的 e2e 学生 11 课 233 张）', ks.length <= 120, ks.length + ' 张，按类型 ' + JSON.stringify(byK)); }
    await evaluate(`(function(){ var s = JSON.parse(localStorage.getItem('koux12.v1')); var ids = Object.keys(s.srs); ids.forEach(function (id) { s.srs[id].due = Date.now() + 5 * 864e5; }); ids.slice(0, 34).forEach(function (id) { s.srs[id].due = Date.now() - 3600e3; }); localStorage.setItem('koux12.v1', JSON.stringify(s)); return true; })()`);
    await goto(INDEX + '?fast=1#/');
    const home = await evaluate(`({ first: (document.querySelector('.hero-actions .btn.primary') || {}).id, text: (document.getElementById('todayReview') || {}).textContent || '', backlog: (document.querySelector('.hero .backlog') || {}).textContent || '' })`);
    ok('目录默认第一步是「今日复习（N 张 · 约 M 分钟）」；积压超过上限时提示只练最易错的 20 张', home.first === 'todayReview' && /今日复习：20 张 · 约 \d+ 分钟/.test(home.text) && /积压 \d+ 张/.test(home.backlog), JSON.stringify(home));
    await shot('catalog-today', 1280, 860);
    await goto(INDEX + '?fast=1#/review');
    const before = await evaluate(`({ line: document.getElementById('dueLine').textContent, srs: JSON.parse(localStorage.getItem('koux12.v1')).srs, now: Date.now() })`);
    const dueBefore = Object.keys(before.srs).filter(k => before.srs[k].due <= before.now);
    ok('复习页显示「今天到期 N 张」', /今天到期 \d+ 张/.test(before.line) && dueBefore.length > 0, before.line.slice(0, 80));
    await shot('review-desktop', 1280, 860);
    await evaluate(`document.getElementById('startSrs').click(); true`);
    await sleep(200); await evaluate('window.__solve = null; true');
    let srsDone = false;
    for (let i = 0; i < 2500; i++) { srsDone = await evaluate(`!!document.getElementById('backReview')`); if (srsDone) break; await evaluate(STEP + '(4)'); await sleep(15); }
    const after = await evaluate(`({ srs: JSON.parse(localStorage.getItem('koux12.v1')).srs, now: Date.now() })`);
    const reviewed = dueBefore.filter(k => after.srs[k] && after.srs[k].reps > (before.srs[k].reps || 0));
    const moved = reviewed.filter(k => after.srs[k].due > before.now);
    const deferred = dueBefore.filter(k => !reviewed.includes(k));
    ok('积压保护：一次复习只做 20 张（不再 15 张一截），其余顺延到明天以后、不算答错', reviewed.length === 20 && deferred.length > 0 && deferred.every(k => after.srs[k].due >= before.now + 864e5 - 60e3 && after.srs[k].box === before.srs[k].box),
      `到期 ${dueBefore.length}，复习 ${reviewed.length}，顺延 ${deferred.length}`);
    ok('做完复习：每张答过的卡到期时间都被更新（答对推后 1~30 天，答错 10 分钟后）', srsDone && reviewed.length > 0 && moved.length === reviewed.length,
      `到期 ${dueBefore.length} 张，本次复习 ${reviewed.length} 张，到期时间更新 ${moved.length} 张；示例 ${reviewed.slice(0, 3).map(k => k + ' 盒' + before.srs[k].box + '→' + after.srs[k].box).join('，')}`);
    await goto(INDEX + '?fast=1#/review');
    const hasWrong = await evaluate(`!!Array.from(document.querySelectorAll('button')).find(b => b.textContent === '开始错题复习')`);
    if (hasWrong) {
      await evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.textContent === '开始错题复习').click(); true`);
      await sleep(200); await evaluate('window.__solve = null; true');
      let done = false;
      for (let i = 0; i < 1500; i++) { done = await evaluate(`!!Array.from(document.querySelectorAll('#dockBtns a')).find(a => a.textContent === '回复习页')`); if (done) break; await evaluate(STEP + '(0)'); await sleep(20); }
      const left = await evaluate(`JSON.parse(localStorage.getItem('koux12.v1')).wrongBook.length`);
      ok('错题复习能走完，答对的题从错题本减掉', done && left < prog.store.wrongBook.length, `复习前 ${prog.store.wrongBook.length}，复习后 ${left}`);
    } else ok('错题本有内容', false);

    // 断点续学
    await goto(INDEX + '?fast=1#/');
    await evaluate(`(function(){var s=JSON.parse(localStorage.getItem('koux12.v1')); delete s.done.L2; s.current={id:'L2',stage:'guided'}; localStorage.setItem('koux12.v1', JSON.stringify(s)); return true;})()`);
    await goto(INDEX + '?fast=1#/lesson/L2');
    await waitFor(`document.querySelectorAll('#dockBtns .btn').length === 2`, 8000).catch(() => {});
    const resumeBtns = await evaluate(`Array.from(document.querySelectorAll('#dockBtns .btn')).map(b => b.textContent)`);
    ok('断点续学：提示从上次的环节继续', resumeBtns.some(t => t.includes('引导练习')), JSON.stringify(resumeBtns));
    await evaluate(`document.querySelector('#dockBtns .btn').click(); true`);
    await waitFor(`document.querySelector('.stages li.now') && document.querySelector('.stages li.now').dataset.stage === 'guided'`, 5000).then(() => ok('续学后从「引导练习」开始', true), () => ok('续学后从「引导练习」开始', false));

    // 6 云端 AI
    await goto(INDEX + '?fast=1#/lesson/L1');
    await evaluate(`(function(){ var s=document.getElementById('teacherMode'); s.value='cloud'; s.dispatchEvent(new Event('change')); return true; })()`);
    const askQ = q => evaluate(`(function(){ var i=document.getElementById('askInput'); i.value=${JSON.stringify(q)}; i.form.requestSubmit(); return true; })()`);
    await askQ('为什么 ㅓ 和 ㅗ 不一样？我总听成一样的');
    let cloudOk = false, cloudText = '';
    try { await waitFor(`document.querySelector('.tag.cloud') || Array.from(document.querySelectorAll('.sysnote')).some(x => x.textContent.includes('没连上'))`, 50000);
      cloudText = await evaluate(`(function(){ var t=document.querySelector('.tag.cloud'); return t ? t.parentNode.querySelector('.txt').textContent : 'FALLBACK: ' + Array.from(document.querySelectorAll('.sysnote')).map(x=>x.textContent).join('|'); })()`);
      cloudOk = !cloudText.startsWith('FALLBACK');
    } catch (e) { cloudText = e.message; }
    ok('云端 AI 真实回答（需要网络）', cloudOk, cloudText.slice(0, 160));
    const chk = await evaluate(`({ checks: (window.__ko.cloudChecks || []).length, badge: !!document.querySelector('.verify'), unit: KOCore.checkReply('입니다 (ipnida) 读 [입니다]').length })`);
    ok('云端回复经过规则核对（气泡下显示核对结果；错误罗马音会被标出）', (!cloudOk || chk.checks > 0) && chk.unit >= 1, JSON.stringify(chk));

    // 坏地址 → 降级
    await evaluate(`window.KO_CLOUD_ENDPOINT = 'https://invalid.invalid/'; var s=document.getElementById('teacherMode'); s.value='cloud'; s.dispatchEvent(new Event('change')); window.__ko.session.cloudFails = 0; true`);
    const n0 = await evaluate(`document.querySelectorAll('.tag.script').length`);
    await askQ('ㅡ 和 ㅜ 怎么分？');
    await waitFor(`document.querySelectorAll('.tag.script').length > ${n0}`, 15000).then(() => ok('云端地址不可达 → 自动由脚本老师回答并提示', true), () => ok('云端地址不可达 → 自动降级', false));

    // 挂起的服务器 → 超时降级 + 连续失败切回脚本
    const hang = http.createServer(() => { /* 永不响应 */ }); await new Promise(r => hang.listen(0, '127.0.0.1', r));
    await evaluate(`window.KO_CLOUD_ENDPOINT = 'http://127.0.0.1:${hang.address().port}/'; window.KO_CLOUD_TIMEOUT = 1500; true`);
    const n1 = await evaluate(`document.querySelectorAll('.tag.script').length`);
    await askQ('紧音怎么发？');
    await waitFor(`document.querySelectorAll('.tag.script').length > ${n1}`, 10000).then(() => ok('云端超时（1.5s）→ 降级脚本老师，不卡死', true), () => ok('云端超时降级', false));
    const mode = await evaluate(`document.getElementById('teacherMode').value`);
    ok('云端连续失败 2 次 → 开关自动切回脚本老师', mode === 'script', 'mode=' + mode);
    hang.close();
    await shot('cloud-fallback', 1280, 860);

    // 14 结业测验：每 4 题故意错一次 → 弱项报告
    await goto(INDEX + '?fast=1#/exit');
    await sleep(200); await evaluate('window.__solve = null; true');
    let exDone = false;
    for (let i = 0; i < 4000 && !exDone; i++) { exDone = await evaluate(`!!(window.__ko && window.__ko.finished && window.__ko.finished.exam === 'exit')`); if (!exDone) { await evaluate(STEP + '(4)'); await sleep(15); } }
    const ex = await evaluate(`({ secs: Array.from(document.querySelectorAll('#exitReport .ex-sec')).map(x => x.dataset.sec + ':' + x.querySelector('span').textContent), weak: (document.querySelector('#exitReport .ex-weak') || {}).textContent || '', saved: JSON.parse(localStorage.getItem('koux12.v1')).exit })`);
    ok('结业测验：A 认读 20 / B 听辨 10 / C 实际读音 3 / D 自我介绍 走完，出弱项报告并存档', exDone && ex.secs.length === 4 && /A:\d+\/20/.test(ex.secs[0]) && /B:\d+\/10/.test(ex.secs[1]) && !!ex.saved, JSON.stringify(ex.secs) + ' ' + ex.weak.slice(0, 100));
    await evaluate(`(function(){ var c = document.getElementById('chat'); c.style.scrollBehavior = 'auto'; var r = document.getElementById('exitReport'); r && r.scrollIntoView({ block: 'start' }); return true; })()`); await sleep(200);
    await shot('exit-report', 1280, 860);

    // 16 提问涉及收音 / 音变 → 附课件规则卡（脚本老师也附）
    await goto(INDEX + '?fast=1#/lesson/L9');
    await evaluate(`(function(){ var s=document.getElementById('teacherMode'); s.value='script'; s.dispatchEvent(new Event('change')); return true; })()`);
    await evaluate(`(function(){ var i=document.getElementById('askInput'); i.value='한국어 为什么读成 한구거？'; i.form.requestSubmit(); return true; })()`);
    await waitFor(`document.querySelector('.rule-attach')`, 8000).catch(() => {});
    const ra = await evaluate(`Array.from(document.querySelectorAll('.rule-attach')).map(x => x.dataset.rule + ' ' + x.querySelector('.ra-head').textContent)`);
    ok('提问「한국어 为什么读成 한구거」→ 自动附上课件的连音规则卡和规则读音', ra.some(t => /rule:liaison.*\[한구거\]/.test(t)), JSON.stringify(ra));

    // qwen4-max：① 切到云端时探测（真实网关，额度已用完）→ 选项不显示；② 用的时候网关回 403 → 隐藏并用 qwen-plus 重答（本地假网关，结果确定）
    await goto(INDEX + '?fast=1#/lesson/L1');
    await evaluate(`(function(){ var s=document.getElementById('teacherMode'); s.value='cloud'; s.dispatchEvent(new Event('change')); return true; })()`);
    await waitFor(`JSON.parse(localStorage.getItem('koux12.v1')).settings.maxState`, 25000).catch(() => {});
    const mx = await evaluate(`({ state: JSON.parse(localStorage.getItem('koux12.v1')).settings.maxState, hidden: document.querySelector('#modelSel option[value="qwen4-max"]').hidden, model: document.getElementById('modelSel').value })`);
    ok('qwen4-max 额度用完时：模型列表里不显示它，默认 qwen-plus（切到云端时真实探测一次）', mx.model === 'qwen-plus' && (mx.state ? (mx.state.ok ? !mx.hidden : mx.hidden) : mx.hidden), JSON.stringify(mx));
    const fake = http.createServer((req, res) => { if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST' }); return res.end(); }
      let b = ''; req.on('data', d => b += d); req.on('end', () => { const m = JSON.parse(b || '{}').model; res.setHeader('Access-Control-Allow-Origin', '*');
      if (m === 'qwen4-max') { res.writeHead(503, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ err: '指定模型调用失败', lastError: 'qwen4-max: HTTP 403: Free quota exhausted.' })); }
      else { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ reply: 'ㅓ 下巴放低、嘴唇不圆；ㅗ 嘴唇撅圆。어(eo)、오(o)。' })); } }); });
    await new Promise(r => fake.listen(0, '127.0.0.1', r));
    await evaluate(`(function(){ window.KO_CLOUD_ENDPOINT = 'http://127.0.0.1:${fake.address().port}/'; var o = document.querySelector('#modelSel option[value="qwen4-max"]'); o.hidden = false; o.disabled = false; var m = document.getElementById('modelSel'); m.value = 'qwen4-max'; m.dispatchEvent(new Event('change')); return true; })()`);
    await askQ('ㅓ 和 ㅗ 怎么分？');
    await waitFor(`document.querySelectorAll('.tag.cloud').length > 0`, 10000).catch(() => {});
    const mx2 = await evaluate(`({ cloud: document.querySelectorAll('.tag.cloud').length, hidden: document.querySelector('#modelSel option[value="qwen4-max"]').hidden, model: document.getElementById('modelSel').value, note: Array.from(document.querySelectorAll('.sysnote')).map(x => x.textContent).filter(t => /qwen4-max/.test(t)).join('|') })`);
    ok('用 qwen4-max 时网关回 403（额度用完）→ 自动隐藏该选项、切到 qwen-plus 并重答', mx2.cloud > 0 && mx2.hidden && mx2.model === 'qwen-plus' && !!mx2.note, JSON.stringify(mx2));
    fake.close();
    await evaluate(`window.KO_CLOUD_ENDPOINT = null; true`);

    // 3 控制台
    ok('控制台无报错 / 无未捕获异常', errors.length === 0, errors.length ? errors.slice(0, 5).join(' | ') : '（云端失败用例产生的网络错误 ' + logs.length + ' 条属预期，已排除）');

    // 密钥检查
    const leak = require('child_process').execSync(`grep -rEn "sk-[A-Za-z0-9]{16,}|api[_-]?key\\s*[:=]\\s*['\\"][A-Za-z0-9]" ${path.join(ROOT, 'web')} || true`).toString().trim();
    ok('网页代码里没有任何 API key', !leak, leak);
  } finally {
    const AUD = path.join(ROOT, 'web', 'audio'), AUDBAK = path.join(ROOT, 'web', 'audio.e2e-hidden');
    if (fs.existsSync(AUDBAK) && !fs.existsSync(AUD)) fs.renameSync(AUDBAK, AUD);
    try { cdp && cdp.sock.close(); } catch (e) { }
    try { process.kill(-proc.pid, 'SIGKILL'); } catch (e) { try { proc.kill('SIGKILL'); } catch (e2) { } }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { }
  }
  const failed = results.filter(r => !r.ok);
  fs.writeFileSync(path.join(ROOT, 'docs', 'e2e-result.json'), JSON.stringify({ at: new Date().toISOString(), chrome: CHROME, results }, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
