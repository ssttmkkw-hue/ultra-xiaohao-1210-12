/* 发音：浏览器 speechSynthesis（ko-KR）。没有韩语声音时降级：返回 false，界面显示罗马音 + 口型/近似音说明。 */
(function (root) {
  'use strict';
  var synth = root.speechSynthesis, voice = null, ready = false, listeners = [];
  var forceNoVoice = /[?&]novoice\b/.test(root.location ? root.location.search : ''); // 测试降级用
  function pick() {
    if (!synth || forceNoVoice) return null;
    var vs = synth.getVoices() || [];
    var ko = vs.filter(function (v) { return /^ko([-_]|$)/i.test(v.lang); });
    // 优先本地/Google/Microsoft 的韩语声音
    ko.sort(function (a, b) { return score(b) - score(a); });
    return ko[0] || null;
    function score(v) { return (/Google|Microsoft|Yuna|SunHi|Heami/i.test(v.name) ? 2 : 0) + (v.localService ? 1 : 0); }
  }
  function init() {
    return new Promise(function (resolve) {
      if (!synth) { ready = true; resolve(false); return; }
      voice = pick();
      if (voice) { ready = true; resolve(true); return; }
      var done = false;
      function finish() { if (done) return; done = true; voice = pick(); ready = true; resolve(!!voice); listeners.forEach(function (f) { f(!!voice); }); }
      try { synth.addEventListener('voiceschanged', finish); } catch (e) { synth.onvoiceschanged = finish; }
      setTimeout(finish, 1500); // 有的浏览器永远不触发 voiceschanged
    });
  }
  /* 朗读：返回 Promise<boolean>（true=真的读了） */
  function speak(text, opts) {
    opts = opts || {};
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
  root.KOTTS = { init: init, speak: speak, describe: describe, hasVoice: function () { return !!voice; }, voiceName: function () { return voice ? voice.name : ''; }, onChange: function (f) { listeners.push(f); } };
})(window);
