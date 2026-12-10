#!/usr/bin/env node
/* 无头浏览器端到端测试（零依赖）：直接用 Chrome DevTools Protocol 驱动本机 Chrome/Chromium。
 *   node tools/e2e.js            # 全部用例
 *   CHROME=/path/to/chrome node tools/e2e.js
 * 用例：
 *   1. 目录页能打开、5 课可点、6~12 课显示规划
 *   2. 每课从头走到下课（file:// 打开，?fast=1 去掉动画）；一部分题故意先答错，覆盖提示/给答案/重出/放慢分支
 *   3. 控制台无报错、无未捕获异常
 *   4. 没有韩语语音时显示降级说明
 *   5. 进度写入 localStorage，目录显示星级；错题本有内容，错题复习能走完
 *   6. 云端 AI：真实请求一次（网络可用时）；坏地址 → 自动降级脚本老师；挂起的服务器 → 超时降级；连续失败自动切回脚本
 *   7. 手机尺寸（390×844）截图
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
  const p = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + dir, '--no-sandbox', '--disable-gpu', '--no-first-run', '--mute-audio', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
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

let cdp, sid; const errors = [], logs = [];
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
    case 'listen': case 'read': {
      var target = it.ko;
      if (wantWrong) { var w = Array.prototype.slice.call(card.querySelectorAll('.opt[data-v]')).filter(function (b) { return b.dataset.v !== it.ko && !b.disabled; })[0]; if (w) target = w.dataset.v; }
      click('.opt[data-v="' + target + '"]'); return it.t + (target === it.ko ? '' : ':wrong');
    }
    case 'build': {
      var d = H.decompose(it.ko), v = d.jung;
      if (wantWrong) v = it.vs.filter(function (x) { return x !== d.jung; })[0];
      click('.tile[data-c="' + d.cho + '"]'); click('.tile[data-v="' + v + '"]'); click('[data-confirm]'); return 'build' + (wantWrong ? ':wrong' : '');
    }
    case 'word': {
      var syl = H.syllables(it.ko); if (wantWrong) syl = syl.slice().reverse(); if (wantWrong && syl.join('') === it.ko) syl = [it.tiles.filter(function (t) { return H.syllables(it.ko).indexOf(t) < 0; })[0]].concat(syl.slice(1));
      card.querySelectorAll('.slot.filled').forEach(function (s) { s.click(); });
      syl.forEach(function (s) { var b = Array.prototype.slice.call(card.querySelectorAll('.tile[data-s]')).filter(function (x) { return x.dataset.s === s && !x.disabled; })[0]; if (b) b.click(); });
      click('[data-confirm]'); return 'word' + (wantWrong ? ':wrong' : '');
    }
    case 'match': {
      var lab = function (k) { return it.by === 'rr' ? H.romanize(k) : window.KO_WORDS[k].zh; };
      var left = Array.prototype.slice.call(card.querySelectorAll('[data-ko]')).filter(function (b) { return !b.disabled; });
      if (!left.length) return 'wait';
      var k = left[0].dataset.ko; left[0].click();
      if (wantWrong) { var wr = Array.prototype.slice.call(card.querySelectorAll('[data-label]')).filter(function (b) { return !b.disabled && b.dataset.label !== lab(k); })[0]; if (wr) { wr.click(); return 'match:wrong'; } }
      var rb = Array.prototype.slice.call(card.querySelectorAll('[data-label]')).filter(function (b) { return b.dataset.label === lab(k) && !b.disabled; })[0]; rb && rb.click(); return 'match';
    }
    case 'shadow': click('[data-self="' + (wantWrong ? 'bad' : 'good') + '"]'); return 'shadow';
    case 'type': {
      var inp = q('.type-in'); if (!inp || inp.disabled) return 'wait';
      inp.value = wantWrong ? 'xx' + H.romanize(it.ko) : H.romanize(it.ko); q('.type-form').requestSubmit(); return 'type' + (wantWrong ? ':wrong' : '');
    }
  }
  return 'unknown:' + it.t;
})`;

async function runLesson(id, wrongEvery, novoice, maxSteps = 3000) {
  await goto(INDEX + '?fast=1' + (novoice ? '&novoice=1' : '') + '#/lesson/' + id);
  await evaluate('window.__solve = null; true');
  const t0 = Date.now(); let steps = 0, last = '', same = 0;
  while (steps++ < maxSteps) {
    const r = await evaluate(STEP + '(' + wrongEvery + ')');
    if (r === 'finished') break;
    if (r === last && (r === 'wait' || r === 'busy')) { if (++same > 400) { const st = await evaluate(`JSON.stringify({ unit: window.__ko.session.unit, chatTail: document.getElementById('chat').innerText.slice(-200) })`); throw new Error(id + ' 卡住了（一直 ' + r + '）' + st.slice(0, 600) + ' errors=' + errors.slice(-3).join(' | ')); } } else same = 0;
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
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') { const e = m.params.entry; (/fcapp\.run|invalid\.invalid|127\.0\.0\.1/.test(e.url || e.text) ? logs : errors).push('log.error: ' + e.text + ' ' + (e.url || '')); }
    });
    await cdp.send('Page.enable', {}, sid); await cdp.send('Runtime.enable', {}, sid); await cdp.send('Log.enable', {}, sid);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false }, sid);

    // 1 目录
    await goto(INDEX + '?fast=1');
    await evaluate('localStorage.clear(); true'); await goto(INDEX + '?fast=1');
    const cat = await evaluate(`({ ready: document.querySelectorAll('a.lesson-card').length, planned: document.querySelectorAll('.lesson-card.planned').length, title: document.title })`);
    ok('目录页打开，5 课可学 + 7 课规划', cat.ready === 5 && cat.planned === 7, JSON.stringify(cat));
    await shot('catalog-desktop', 1280, 860);

    // 4 语音 & 无语音降级（?novoice=1 模拟没有韩语声音的浏览器）
    const realVoice = await evaluate(`new Promise(r => setTimeout(() => r({ has: KOTTS.hasVoice(), name: KOTTS.voiceName() }), 1700))`);
    console.log('   本机韩语语音：' + (realVoice.has ? realVoice.name : '无'));
    await goto(INDEX + '?fast=1&novoice=1');
    const voice = await evaluate(`new Promise(r => setTimeout(() => r({ has: KOTTS.hasVoice(), banner: !document.getElementById('voiceBanner').hidden }), 1700))`);
    ok('没有韩语语音时显示降级横幅', !voice.has && voice.banner, JSON.stringify(voice));

    // 2 五课走完（交替：全对 / 每 3 题先错一次 / 每 2 题先错一次）
    const plan = { L1: 3, L2: 0, L3: 2, L4: 3, L5: 2 }, novoiceRun = { L1: 1, L3: 1, L5: 1 };
    for (const id of Object.keys(plan)) {
      try {
        const r = await runLesson(id, plan[id], novoiceRun[id]);
        ok(`${id} 从热身走到下课（${novoiceRun[id] ? '无语音' : '有语音'}，每 ${plan[id] || '∞'} 题故意错一次）`, true, `小测 ${r.quiz.score}/${r.quiz.total}，★${r.stars}，分支 ${JSON.stringify(r.events)}，${r.steps} 步 ${(r.ms / 1000).toFixed(1)}s`);
        if (id === 'L1') {
          const nv = await evaluate(`document.querySelectorAll('.novoice').length`);
          ok('无语音时听音题附带罗马音/口型说明', nv > 0, 'novoice 提示 ' + nv + ' 处');
        }
      } catch (e) { ok(`${id} 从热身走到下课`, false, e.message); }
    }
    // 中途截图：L3 讲解段
    await goto(INDEX + '?fast=1#/lesson/L3');
    for (let i = 0; i < 40; i++) { const r = await evaluate(STEP + '(0)'); if (await evaluate(`!!document.querySelector('.letter-card')`) && i > 12) break; await sleep(30); }
    await shot('lesson-desktop', 1280, 860);
    await shot('lesson-mobile', 390, 844, true);
    for (let i = 0; i < 300; i++) { await evaluate(STEP + '(2)'); if (await evaluate(`!!document.querySelector('.card.ex:not(.done)')`) && await evaluate(`!!document.querySelector('.msg.branch-hint')`)) break; await sleep(25); }
    await shot('exercise-mobile', 390, 844, true);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false }, sid);

    // 5 进度 & 错题本
    await goto(INDEX + '?fast=1#/');
    const prog = await evaluate(`({ store: JSON.parse(localStorage.getItem('koux12.v1')), done: document.querySelectorAll('.lesson-card.done').length })`);
    ok('进度写入 localStorage，目录显示已完成', prog.done === 5 && Object.keys(prog.store.done).length === 5, `已完成 ${prog.done} 课，错题本 ${prog.store.wrongBook.length} 题，复习卡 ${Object.keys(prog.store.cards).length} 张`);
    await goto(INDEX + '?fast=1#/review');
    await shot('review-desktop', 1280, 860);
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

    // 3 控制台
    ok('控制台无报错 / 无未捕获异常', errors.length === 0, errors.length ? errors.slice(0, 5).join(' | ') : '（云端失败用例产生的网络错误 ' + logs.length + ' 条属预期，已排除）');

    // 密钥检查
    const leak = require('child_process').execSync(`grep -rEn "sk-[A-Za-z0-9]{16,}|api[_-]?key\\s*[:=]\\s*['\\"][A-Za-z0-9]" ${path.join(ROOT, 'web')} || true`).toString().trim();
    ok('网页代码里没有任何 API key', !leak, leak);
  } finally {
    try { proc.kill('SIGKILL'); } catch (e) { }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { }
  }
  const failed = results.filter(r => !r.ok);
  fs.writeFileSync(path.join(ROOT, 'docs', 'e2e-result.json'), JSON.stringify({ at: new Date().toISOString(), chrome: CHROME, results }, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
