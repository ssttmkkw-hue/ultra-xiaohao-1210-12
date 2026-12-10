/* 云端 AI 老师（可选）。网关不需要密钥——仓库和网页里都不放任何 key。
 * 请求：POST ENDPOINT {model, messages, temperature, max_tokens} → {reply}
 * 任何失败（网络、跨域、超时、非 2xx、没有 reply）都 reject，由 app.js 降级到脚本老师。
 */
(function (root) {
  'use strict';
  var ENDPOINT = 'https://aliyun-ee-quota-wbvmebudhe.cn-hangzhou.fcapp.run';
  var MODELS = { 'qwen-plus': { label: 'qwen-plus（快）', timeout: 20000 }, 'qwen4-max': { label: 'qwen4-max（强）', timeout: 45000 } };

  function chat(opts) {
    var model = opts.model || 'qwen-plus';
    var timeout = opts.timeoutMs || root.KO_CLOUD_TIMEOUT || (MODELS[model] ? MODELS[model].timeout : 20000);
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer;
    var timeoutP = new Promise(function (_, reject) { timer = setTimeout(function () { if (ctrl) ctrl.abort(); reject(new Error('超时（' + Math.round(timeout / 1000) + ' 秒）')); }, timeout); });
    var req = fetch(opts.endpoint || root.KO_CLOUD_ENDPOINT || ENDPOINT, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: model, messages: opts.messages, temperature: opts.temperature == null ? 0.4 : opts.temperature, max_tokens: opts.max_tokens || 300 }),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || typeof j.reply !== 'string' || !j.reply.trim()) {
          var e = new Error('上游 ' + r.status + (j.err ? '：' + j.err : ''));
          // 网关把上游的 403（免费额度用完）包在 503 里：识别出来，网页据此隐藏这个模型
          e.quota = r.status === 403 || /403|quota|额度/i.test(String(j.lastError || '') + String(j.err || ''));
          throw e;
        }
        return clean(j.reply);
      });
    }, function (e) { throw new Error(e && e.name === 'AbortError' ? '超时' : '网络或跨域失败'); });
    return Promise.race([req, timeoutP]).then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
  }

  /* 回复整形：去 markdown 标记，限制长度（老师一次只讲一个点） */
  function clean(s) {
    s = String(s).replace(/```[\s\S]*?```/g, '').replace(/^#+\s*/gm, '').replace(/\*\*/g, '').replace(/^\s*[-*]\s+/gm, '· ').trim();
    if (s.length > 260) { var cut = s.slice(0, 260); var p = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？')); s = (p > 120 ? cut.slice(0, p + 1) : cut + '…'); }
    return s;
  }

  /* system prompt：老师人设 + 讲法规则 + 当前课课件 + 当前环节 */
  function systemPrompt(o) {
    var H = root.KOHangul, L = o.letters, lesson = o.lesson;
    var letterLines = (lesson ? lesson.letters : []).map(function (ch) { var x = L[ch]; return x ? ch + ' ' + (x.rr || '(不发音)') + '：' + x.mouth + ' 日语对照：' + x.ja : ch; }).join('\n');
    var words = Object.keys(o.words).filter(function (w) { return lesson && o.words[w].L === lesson.no; }).slice(0, 25).map(function (w) { var x = o.words[w]; return w + ' ' + x.rr + ' ' + x.zh + (x.hanja ? '（' + x.hanja + '，日语音读 ' + x.jaOn + '）' : ''); }).join('；');
    var learned = Object.keys(o.allowed || {}).join(' ');
    return [
      '你是「韩老师」，在网页里一对一教 kk 韩语入门。kk 母语中文，会日语，韩语零基础。',
      '讲法规则：',
      '1. 用中文回答，不超过 120 字、最多 4 句。一次只讲一个点，不要说教，不要用标题和列表。',
      '2. 先给直觉或日语对照（kk 会日语：助词、语序、汉字词音读都可类比；但 ㅓ/ㅗ、ㅡ/ㅜ、平音/送气音/紧音是日语没有的区别），再给具体口型或操作方法。',
      '3. 学生答错时：先指出错在哪个部位（辅音/元音/顺序/音节数），给一个提示，不要直接说出完整答案。',
      '4. 举例只用已学字母：' + (learned || '（本课字母）') + '。需要新内容就说「后面会学」。',
      '5. 韩语必须准确：罗马音用修订罗马字法（ㅓ=eo，ㅡ=eu，ㅈ=j，ㅊ=ch，紧音双写，收音 ㄱㄷㅂㄹ=k t p l），按实际读音转写（한국어=hangugeo）。拿不准的内容直接说「这点我不确定」，不要编造。',
      '   需要标音时只用两种格式：「韩文（罗马音）」或「韩文 [实际读音的韩文]」，网页会用规则自动核对。',
      '   举例优先用下面「本课例词 / 规则示例」里现成的词，不要临时编新例子；说某个字的收音、某个音变「ㄱ+ㄴ」时，先逐字拆开核对再说。',
      '   不要编造日语对照：只用课件里给出的对照（如 ん 的三种读法、っ、は≈은/는、です≈입니다）。',
      '6. 学生问与韩语学习无关的问题，礼貌地拉回本课。',
      '',
      '当前课：第 ' + (lesson ? lesson.no : '-') + ' 课《' + (lesson ? lesson.title : '复习') + '》',
      '本课目标：' + (lesson ? lesson.goals.join('；') : ''),
      '本课字母：\n' + (letterLines || '（本课没有新字母）'),
      lesson && lesson.stages && lesson.stages.wrapup ? '本课要点：' + [].concat.apply([], lesson.stages.wrapup.filter(function (s) { return s.summary; }).map(function (s) { return s.summary; })).join('；') : '',
      '本课例词：' + words,
      ruleLines(o, lesson),
      o.unitDesc ? '当前环节：' + o.unitDesc : ''
    ].join('\n');
  }

  /* 本课涉及的收音/音变：直接把「写法 → 读音、哪个收音碰到哪个辅音」算好给模型，减少它自己拆错 */
  function ruleLines(o, lesson) {
    var H = root.KOHangul; if (!lesson || !H) return '';
    var ws = Object.keys(o.words).filter(function (w) { return o.words[w].L === lesson.no && /[가-힣]/.test(w); }).slice(0, 12);
    Object.keys(lesson.stages || {}).forEach(function (st) { lesson.stages[st].forEach(function (s) { // 课里出现的整句（감사합니다 等）也算进来
      [s.play, s.chunk].concat(s.words || []).forEach(function (x) { if (x && /^[가-힣]+$/.test(x) && ws.indexOf(x) < 0 && ws.length < 16) ws.push(x); }); }); });
    var withJong = ws.filter(function (w) { return H.syllables(w).some(function (s) { return H.decompose(s).jong; }); });
    if (!withJong.length) return '';
    return '规则示例（由程序按标准发音规则算出，可直接引用）：' + withJong.map(function (w) {
      var sy = H.syllables(w).map(H.decompose), said = H.pronounce(w).map(function (d) { return H.compose(d.cho, d.jung, d.jong); }).join('');
      var parts = sy.map(function (d, i) { return d.jong ? H.syllables(w)[i] + ' 的收音 ' + d.jong + (sy[i + 1] ? '，后接初声 ' + sy[i + 1].cho : '') : null; }).filter(Boolean).join('；');
      return w + ' → 读作 [' + said + ']（' + H.romanize(w) + '；' + parts + '）';
    }).join('；');
  }

  /* 探测某个模型现在能不能用（1 个 token 的请求）：resolve 'ok' | 'quota' | 'error' */
  function probe(model) {
    return chat({ model: model, messages: [{ role: 'user', content: '好' }], max_tokens: 1, temperature: 0, timeoutMs: 15000 })
      .then(function () { return 'ok'; }, function (e) { return e && e.quota ? 'quota' : 'error'; });
  }
  root.KOCloud = { ENDPOINT: ENDPOINT, MODELS: MODELS, chat: chat, clean: clean, systemPrompt: systemPrompt, probe: probe };
})(window);
