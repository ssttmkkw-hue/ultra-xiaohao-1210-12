/* 发音：降级顺序 mp3（预生成，web/audio/ + data/audio-manifest.js）→ 浏览器 speechSynthesis（ko-KR）→ 文字说明。
 * - mp3：edge-tts 生成的神经网络女声，单音节也清楚。启动时试加载一个文件，失败（比如删掉了 audio 目录）就整体改用 speechSynthesis。
 * - 单个文件缺失/播放失败：这一句退回 speechSynthesis。
 * - 两者都没有：speak() 返回 false，界面显示罗马音 + 口型/近似音说明。
 * 测试参数：?novoice=1 两者都禁用；?nomp3=1 只禁用 mp3；?audiobase=xxx/ 改音频目录（用来模拟目录被删）。
 */
(function (root) {
  'use strict';
  var search = root.location ? root.location.search : '';
  var forceNoVoice = /[?&]novoice\b/.test(search);
  var noMp3 = forceNoVoice || /[?&]nomp3\b/.test(search);
  var baseM = search.match(/[?&]audiobase=([^&]*)/), BASE = baseM ? decodeURIComponent(baseM[1]) : 'audio/';
  var MAN = root.KO_AUDIO && root.KO_AUDIO.files || {};
  var synth = root.speechSynthesis, voice = null, listeners = [];
  var mp3Ok = false, el = null, log = root.__ttsLog = [], pendingFin = null;

  function fileFor(text) {
    var t = String(text || '').trim();
    return MAN[t] || MAN[t.replace(/[.?!]+$/, '')] || MAN[t + '?'] || null;
  }

  /* ── mp3 ── */
  function probeMp3() {
    return new Promise(function (resolve) {
      var keys = Object.keys(MAN);
      if (noMp3 || !keys.length || typeof Audio === 'undefined') return resolve(false);
      var a = new Audio(), done = false;
      function fin(ok) { if (done) return; done = true; a.removeAttribute('src'); resolve(ok); }
      a.preload = 'auto';
      a.addEventListener('loadedmetadata', function () { fin(true); });
      a.addEventListener('error', function () { fin(false); });
      setTimeout(function () { fin(false); }, 2500);
      a.src = BASE + MAN[keys[0]];
      try { a.load(); } catch (e) { fin(false); }
    });
  }
  function playMp3(file, opts) {
    return new Promise(function (resolve) {
      try {
        if (!el) el = new Audio();
        if (pendingFin) pendingFin(true); // 新的一句打断上一句：上一句的 Promise 立即结束，不让上课流程干等
        el.pause();
        var done = false, t;
        var fin = function (ok) { if (done) return; done = true; clearTimeout(t); if (pendingFin === fin) pendingFin = null; el.onended = el.onerror = el.onloadedmetadata = null; resolve(ok); };
        pendingFin = fin;
        el.onended = function () { fin(true); };
        el.onerror = function () { fin(false); };
        el.onloadedmetadata = function () { // 按音频实际时长设兜底超时（个别浏览器不触发 ended）
          if (isFinite(el.duration) && el.duration > 0) { clearTimeout(t); t = setTimeout(function () { fin(true); }, el.duration * 1000 / el.playbackRate + 1200); }
        };
        el.src = BASE + file;
        el.playbackRate = opts.slow ? 0.7 : 1;
        if ('preservesPitch' in el) el.preservesPitch = true;
        t = setTimeout(function () { fin(true); }, 8000);
        var p = el.play();
        if (p && p.catch) p.catch(function (e) { fin(e && e.name === 'NotAllowedError' ? 'blocked' : false); });
      } catch (e) { resolve(false); }
    });
  }

  /* ── speechSynthesis ── */
  function pick() {
    if (!synth || forceNoVoice) return null;
    var vs = synth.getVoices() || [];
    var ko = vs.filter(function (v) { return /^ko([-_]|$)/i.test(v.lang); });
    ko.sort(function (a, b) { return score(b) - score(a); });
    return ko[0] || null;
    function score(v) { return (/Google|Microsoft|Yuna|SunHi|Heami/i.test(v.name) ? 2 : 0) + (v.localService ? 1 : 0); }
  }
  function initSpeech() {
    return new Promise(function (resolve) {
      if (!synth || forceNoVoice) { resolve(false); return; }
      voice = pick();
      if (voice) { resolve(true); return; }
      var done = false;
      function finish() { if (done) return; done = true; voice = pick(); resolve(!!voice); listeners.forEach(function (f) { f(hasVoice()); }); }
      try { synth.addEventListener('voiceschanged', finish); } catch (e) { synth.onvoiceschanged = finish; }
      setTimeout(finish, 1500); // 有的浏览器永远不触发 voiceschanged
    });
  }
  function speakSynth(text, opts) {
    return new Promise(function (resolve) {
      if (!synth || !voice) { resolve(false); return; }
      try {
        synth.cancel();
        var u = new SpeechSynthesisUtterance(text);
        u.lang = 'ko-KR'; u.voice = voice; u.rate = opts.slow ? 0.55 : (opts.rate || 0.85); u.pitch = 1;
        var t = setTimeout(function () { resolve(true); }, 1500 + text.length * 600);
        u.onend = function () { clearTimeout(t); resolve(true); };
        u.onerror = function () { clearTimeout(t); resolve(false); };
        synth.speak(u);
      } catch (e) { resolve(false); }
    });
  }

  function init() {
    return Promise.all([probeMp3(), initSpeech()]).then(function (r) {
      mp3Ok = r[0];
      return hasVoice();
    });
  }
  /* 朗读：返回 Promise<boolean>（true = 真的发出了声音） */
  function speak(text, opts) {
    opts = opts || {};
    var file = mp3Ok ? fileFor(text) : null;
    var viaSynth = function () { return speakSynth(text, opts).then(function (ok) { log.push({ text: text, src: ok ? 'speech' : 'none' }); return ok; }); };
    if (!file) return viaSynth();
    try { if (synth) synth.cancel(); } catch (e) { }
    return playMp3(file, opts).then(function (ok) {
      if (ok === true) { log.push({ text: text, src: 'mp3' }); return true; }
      if (ok === 'blocked') { log.push({ text: text, src: 'blocked' }); return true; } // 浏览器拦了自动播放：用户点 🔊 就能听，不算没声音
      return viaSynth();
    });
  }
  function stop() { try { if (pendingFin) pendingFin(true); if (el) el.pause(); } catch (e) { } try { if (synth) synth.cancel(); } catch (e) { } }
  function hasVoice() { return mp3Ok || !!voice; }
  function source() { return mp3Ok ? 'mp3' : voice ? 'speech' : 'none'; }

  /* 无声时的文字说明：每个音节给罗马音 + 本课最关键的口型 */
  function describe(text, letters, knowsJa) {
    var H = root.KOHangul;
    return H.syllables(text).map(function (s) {
      var d = H.decompose(s), parts = [];
      [d.cho, d.jung].forEach(function (j) {
        var L = letters[j]; if (!L || (j === 'ㅇ')) return;
        parts.push(j + ' ' + (knowsJa && L.ja ? L.ja.split(/[，。：]/)[0] : L.zh));
      });
      return s + ' = ' + H.romanize(s) + (parts.length ? '（' + parts.join('；') + '）' : '');
    }).join('　');
  }
  root.KOTTS = { init: init, speak: speak, stop: stop, describe: describe, hasVoice: hasVoice, source: source,
    voiceName: function () { return mp3Ok ? '预生成 mp3（' + ((root.KO_AUDIO || {}).voice || 'edge-tts') + '）' : voice ? voice.name : ''; },
    hasFile: function (t) { return !!fileFor(t); }, onChange: function (f) { listeners.push(f); } };
})(window);
