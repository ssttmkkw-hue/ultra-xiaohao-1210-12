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
        if (!r.ok || typeof j.reply !== 'string' || !j.reply.trim()) throw new Error('上游 ' + r.status + (j.err ? '：' + j.err : ''));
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
    var words = Object.keys(o.words).filter(function (w) { return lesson && o.words[w].L === lesson.no; }).map(function (w) { var x = o.words[w]; return w + ' ' + x.rr + ' ' + x.zh + (x.hanja ? '（' + x.hanja + '，日语音读 ' + x.jaOn + '）' : ''); }).join('；');
    var learned = Object.keys(o.allowed || {}).join(' ');
    return [
      '你是「韩老师」，在网页里一对一教 kk 韩语入门。kk 母语中文，会日语，韩语零基础。',
      '讲法规则：',
      '1. 用中文回答，不超过 120 字、最多 4 句。一次只讲一个点，不要说教，不要用标题和列表。',
      '2. 先给直觉或日语对照（kk 会日语：助词、语序、汉字词音读都可类比；但 ㅓ/ㅗ、ㅡ/ㅜ、平音/送气音/紧音是日语没有的区别），再给具体口型或操作方法。',
      '3. 学生答错时：先指出错在哪个部位（辅音/元音/顺序/音节数），给一个提示，不要直接说出完整答案。',
      '4. 举例只用已学字母：' + (learned || '（本课字母）') + '。需要新内容就说「后面会学」。',
      '5. 韩语必须准确：罗马音用修订罗马字法（ㅓ=eo，ㅡ=eu，ㅈ=j，ㅊ=ch，紧音双写）。拿不准的内容直接说「这点我不确定」，不要编造。',
      '6. 学生问与韩语学习无关的问题，礼貌地拉回本课。',
      '',
      '当前课：第 ' + (lesson ? lesson.no : '-') + ' 课《' + (lesson ? lesson.title : '复习') + '》',
      '本课目标：' + (lesson ? lesson.goals.join('；') : ''),
      '本课字母：\n' + letterLines,
      '本课例词：' + words,
      o.unitDesc ? '当前环节：' + o.unitDesc : ''
    ].join('\n');
  }

  root.KOCloud = { ENDPOINT: ENDPOINT, MODELS: MODELS, chat: chat, clean: clean, systemPrompt: systemPrompt };
})(window);
