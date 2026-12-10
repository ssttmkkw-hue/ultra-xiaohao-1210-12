/* 韩文音节分解/组合 + 修订罗马字法（Revised Romanization, 2000）转写
 * 浏览器里挂到 window.KOHangul，Node 里 module.exports，课件校验和模拟器共用同一份逻辑。
 * Unicode：音节 = 0xAC00 + (初声*21 + 中声)*28 + 终声
 */
(function (root) {
  'use strict';
  var BASE = 0xac00, LAST = 0xd7a3;
  var CHO = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
  var JUNG = ['ㅏ','ㅐ','ㅑ','ㅒ','ㅓ','ㅔ','ㅕ','ㅖ','ㅗ','ㅘ','ㅙ','ㅚ','ㅛ','ㅜ','ㅝ','ㅞ','ㅟ','ㅠ','ㅡ','ㅢ','ㅣ'];
  var JONG = ['','ㄱ','ㄲ','ㄳ','ㄴ','ㄵ','ㄶ','ㄷ','ㄹ','ㄺ','ㄻ','ㄼ','ㄽ','ㄾ','ㄿ','ㅀ','ㅁ','ㅂ','ㅄ','ㅅ','ㅆ','ㅇ','ㅈ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];

  // 修订罗马字法
  var RR_CHO = { 'ㄱ':'g','ㄲ':'kk','ㄴ':'n','ㄷ':'d','ㄸ':'tt','ㄹ':'r','ㅁ':'m','ㅂ':'b','ㅃ':'pp','ㅅ':'s','ㅆ':'ss','ㅇ':'','ㅈ':'j','ㅉ':'jj','ㅊ':'ch','ㅋ':'k','ㅌ':'t','ㅍ':'p','ㅎ':'h' };
  var RR_JUNG = { 'ㅏ':'a','ㅐ':'ae','ㅑ':'ya','ㅒ':'yae','ㅓ':'eo','ㅔ':'e','ㅕ':'yeo','ㅖ':'ye','ㅗ':'o','ㅘ':'wa','ㅙ':'wae','ㅚ':'oe','ㅛ':'yo','ㅜ':'u','ㅝ':'wo','ㅞ':'we','ㅟ':'wi','ㅠ':'yu','ㅡ':'eu','ㅢ':'ui','ㅣ':'i' };
  // 收音 7 个代表音
  var REP = { '':'', 'ㄱ':'ㄱ','ㄲ':'ㄱ','ㅋ':'ㄱ','ㄳ':'ㄱ','ㄺ':'ㄱ', 'ㄴ':'ㄴ','ㄵ':'ㄴ','ㄶ':'ㄴ',
    'ㄷ':'ㄷ','ㅅ':'ㄷ','ㅆ':'ㄷ','ㅈ':'ㄷ','ㅊ':'ㄷ','ㅌ':'ㄷ','ㅎ':'ㄷ', 'ㄹ':'ㄹ','ㄼ':'ㄹ','ㄽ':'ㄹ','ㄾ':'ㄹ','ㅀ':'ㄹ',
    'ㅁ':'ㅁ','ㄻ':'ㅁ', 'ㅂ':'ㅂ','ㅍ':'ㅂ','ㅄ':'ㅂ','ㄿ':'ㅂ', 'ㅇ':'ㅇ' };
  var RR_JONG = { '':'', 'ㄱ':'k','ㄴ':'n','ㄷ':'t','ㄹ':'l','ㅁ':'m','ㅂ':'p','ㅇ':'ng' };

  // 辅音分类：用来做「三分对立」等诊断
  var SERIES = { // 发音部位 -> [平音, 送气音, 紧音]
    velar: ['ㄱ','ㅋ','ㄲ'], alveolar: ['ㄷ','ㅌ','ㄸ'], bilabial: ['ㅂ','ㅍ','ㅃ'], affricate: ['ㅈ','ㅊ','ㅉ'], sibilant: ['ㅅ', null, 'ㅆ']
  };
  var PHONATION = {};
  Object.keys(SERIES).forEach(function (k) {
    SERIES[k].forEach(function (c, i) { if (c) PHONATION[c] = { place: k, kind: ['lax','aspirated','tense'][i] }; });
  });
  PHONATION['ㅎ'] = { place: 'glottal', kind: 'aspirated' };

  function isSyllable(ch) { var c = ch.charCodeAt(0); return c >= BASE && c <= LAST; }
  function decompose(ch) {
    if (!ch || !isSyllable(ch)) return null;
    var c = ch.charCodeAt(0) - BASE;
    return { cho: CHO[Math.floor(c / 588)], jung: JUNG[Math.floor((c % 588) / 28)], jong: JONG[c % 28] };
  }
  function compose(cho, jung, jong) {
    var a = CHO.indexOf(cho), b = JUNG.indexOf(jung), d = JONG.indexOf(jong || '');
    if (a < 0 || b < 0 || d < 0) return null;
    return String.fromCharCode(BASE + (a * 21 + b) * 28 + d);
  }
  function syllables(word) { return Array.from(word == null ? '' : String(word)).filter(isSyllable); }
  /* 一个词用到的全部「知识点」：字母（初声 ㅇ 也算，因为要先学会它不发音）+ 有收音时加一个「받침」标记。
   * 收音在第 8 课才学：哪怕 ㄴ 在第 2 课就学过，난 也要等第 8 课才能出现在练习里。 */
  var JONG_TOKEN = '받침';
  function jamoSet(word) {
    var s = {};
    syllables(word).forEach(function (sy) { var d = decompose(sy); s[d.cho] = 1; s[d.jung] = 1; if (d.jong) { s[d.jong] = 1; s[JONG_TOKEN] = 1; } });
    return Object.keys(s);
  }

  /* 按标准发音做最常见的音变，返回「发音用的」音节结构数组。
   * 覆盖：连音（收音移到下一个 ㅇ 初声）、收音代表音、鼻音化（k/t/p + ㄴ/ㅁ）、ㄹ 的流音化（ㄴ+ㄹ / ㄹ+ㄴ → ㄹㄹ）、
   *      ㄹ 后 ㄴ 初声。没覆盖：紧音化（罗马字法本来就不标）、ㅎ 的送气化细节、ㄴ 添加、腭化等——这些出现时校验器会要求人工给 rr。
   */
  function pronounce(word) {
    var arr = syllables(word).map(decompose).map(function (d) { return { cho: d.cho, jung: d.jung, jong: d.jong }; });
    for (var i = 0; i < arr.length; i++) {
      var cur = arr[i], nxt = arr[i + 1];
      if (nxt && cur.jong && nxt.cho === 'ㅇ') {
        // 连音：双收音留前一个、移后一个；ㅇ 收音不移；ㅎ 收音脱落
        if (cur.jong === 'ㅇ') { /* 不移 */ }
        else if (cur.jong === 'ㅎ') { cur.jong = ''; }
        else {
          var split = { 'ㄳ':['ㄱ','ㅆ'],'ㄵ':['ㄴ','ㅈ'],'ㄶ':['ㄴ',''],'ㄺ':['ㄹ','ㄱ'],'ㄻ':['ㄹ','ㅁ'],'ㄼ':['ㄹ','ㅂ'],'ㄽ':['ㄹ','ㅆ'],'ㄾ':['ㄹ','ㅌ'],'ㄿ':['ㄹ','ㅍ'],'ㅀ':['ㄹ',''],'ㅄ':['ㅂ','ㅆ'] }[cur.jong];
          if (split) { cur.jong = split[0]; nxt.cho = split[1] || 'ㅇ'; }
          else { nxt.cho = cur.jong; cur.jong = ''; }
        }
      }
    }
    for (var j = 0; j < arr.length; j++) {
      var c2 = arr[j], n2 = arr[j + 1];
      c2.jong = REP[c2.jong] !== undefined ? REP[c2.jong] : c2.jong;
      if (!n2) continue;
      // ㄹ 跟在 ㄱㄷㅂㅁㅇ 收音后读 [ㄴ]（독립 [동닙]、왕십리 [왕심니]），再参与下面的鼻音化
      if (n2.cho === 'ㄹ' && /[ㄱㄷㅂ]/.test(c2.jong)) n2.cho = 'ㄴ';
      if (c2.jong === 'ㄱ' && (n2.cho === 'ㄴ' || n2.cho === 'ㅁ')) c2.jong = 'ㅇ';
      else if (c2.jong === 'ㄷ' && (n2.cho === 'ㄴ' || n2.cho === 'ㅁ')) c2.jong = 'ㄴ';
      else if (c2.jong === 'ㅂ' && (n2.cho === 'ㄴ' || n2.cho === 'ㅁ')) c2.jong = 'ㅁ';
      if (c2.jong === 'ㄴ' && n2.cho === 'ㄹ') c2.jong = 'ㄹ';
      else if (c2.jong === 'ㄹ' && n2.cho === 'ㄴ') n2.cho = 'ㄹ';
      else if ((c2.jong === 'ㅁ' || c2.jong === 'ㅇ') && n2.cho === 'ㄹ') n2.cho = 'ㄴ';
    }
    return arr;
  }

  /* 修订罗马字法。ㄹ：元音前 r、收音/辅音前 l、ㄹㄹ 写 ll。 */
  function romanize(word) {
    // 按「词」处理，空格和标点原样保留
    return word.split(/(\s+|[^가-힣]+)/).map(function (seg) {
      if (!seg || !/[가-힣]/.test(seg)) return seg;
      var p = pronounce(seg), s = '';
      for (var i = 0; i < p.length; i++) {
        var d = p[i], prev = p[i - 1];
        var ini = RR_CHO[d.cho];
        if (d.cho === 'ㄹ' && prev && prev.jong === 'ㄹ') ini = 'l';
        s += ini + RR_JUNG[d.jung];
        if (d.jong) s += RR_JONG[d.jong];
      }
      return s;
    }).join('');
  }

  /* 比较两个等长韩文串，给出第一个不同音节的差异（老师纠错用） */
  function diff(a, b) {
    var A = syllables(a), B = syllables(b);
    if (A.length !== B.length) return { lengthMismatch: true, a: A.length, b: B.length };
    for (var i = 0; i < A.length; i++) {
      if (A[i] === B[i]) continue;
      var x = decompose(A[i]), y = decompose(B[i]);
      return { index: i, a: A[i], b: B[i], cho: x.cho !== y.cho ? [x.cho, y.cho] : null, jung: x.jung !== y.jung ? [x.jung, y.jung] : null, jong: x.jong !== y.jong ? [x.jong, y.jong] : null };
    }
    return null;
  }

  var api = { JONG_TOKEN: JONG_TOKEN, CHO: CHO, JUNG: JUNG, JONG: JONG, RR_CHO: RR_CHO, RR_JUNG: RR_JUNG, PHONATION: PHONATION, SERIES: SERIES,
    isSyllable: isSyllable, decompose: decompose, compose: compose, syllables: syllables, jamoSet: jamoSet,
    pronounce: pronounce, romanize: romanize, diff: diff };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.KOHangul = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
