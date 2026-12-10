#!/usr/bin/env node
/* LLM 扮演学生的试验：node sim/llm-student.js → sim/llm-student-result.json（报告写在 sim/report-2.md 第 8 节）
 * 1) 「学生」：qwen-plus 扮演 kk（母语中文、会日语、韩语零基础），针对 5 个典型卡点各提一个问题（用自己的话）。
 * 2) 「老师」：用网页同一份 cloud.js 的 system prompt（当前课课件 + 讲法规则），按网页的默认模型 qwen-plus 回答。
 * 3) 检查：core.checkReply 规则核对「韩文（罗马音）」「韩文 [读音]」；长度/是否有日语对照/是否用了未学字母；
 *    再请 qwen4-max 当「审稿人」挑韩语错误（审稿人也可能错，最终结论以人工复核为准，写在报告里）。
 * 只调用项目已有的免费网关（不需要也不写入任何 key）。 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const W = { location: { search: '' } }; W.window = W; vm.createContext(W);
for (const f of ['data/letters.js', 'data/words.js', 'data/lessons.js', 'data/persona.js', 'js/hangul.js', 'js/core.js', 'js/cloud.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'web', f), 'utf8'), W, { filename: f });
const H = W.KOHangul, C = W.KOCore, CL = W.KOCloud, LES = W.KO_LESSONS;
const ENDPOINT = CL.ENDPOINT;
const OUTFILE = process.argv[2] || path.join(__dirname, 'llm-student-result.json');
const JUDGE_MODEL = 'qwen-plus'; // qwen4-max 的免费额度已用完（网关返回 403），审稿改用 qwen-plus

async function chat(model, messages, max_tokens = 400, temperature = 0.4) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, messages, max_tokens, temperature }), signal: AbortSignal.timeout(60000) });
      const j = await r.json(); if (r.ok && j.reply) return j.reply.trim();
    } catch (e) { }
    await new Promise(r => setTimeout(r, 2000));
  }
  return null;
}

const CASES = [
  { lesson: 'L1', topic: 'ㅓ 和 ㅗ 我听起来都是日语的「お」，到底怎么分', unit: '讲解；正在对比 ㅓ（eo）和 ㅗ（o）' },
  { lesson: 'L4', topic: '가 和 카 我都听成「か」，日语里没有这种区别', unit: '讲解；正在对比 平音 和 送气音' },
  { lesson: 'L8', topic: '收音 ㄴ ㅁ ㅇ 我感觉都像日语的「ん」，听不出区别', unit: '讲解；正在讲收音 ㄴ ㅁ ㅇ' },
  { lesson: 'L9', topic: '감사합니다 为什么写 합 却读成 함？입니다 也是这样吗', unit: '讲解；正在讲鼻音化' },
  { lesson: 'L11', topic: '은 和 는 都相当于日语的「は」吗？什么时候用哪个', unit: '讲解；正在讲 은/는' }
];
const STUDENT_SYS = '你在扮演一个叫 kk 的学生：母语中文，日语很好（N1），韩语零基础，正在网页上跟「韩老师」学韩语入门。' +
  '请就给定的困惑，用学生自己的口吻向老师提一个问题：口语化、1～2 句、可以夹一点日语，不要自己给出答案，不要加引号或说明。';
const JUDGE_SYS = '你是严格的韩语教学审稿人。下面是一位老师给会日语的中国学生的回答。请只检查其中关于韩语的事实错误（发音、罗马音（修订罗马字）、拼写、语法、和日语对照是否误导），' +
  '输出 JSON：{"errors":["…"],"ok":true/false}。没有错误就 errors 为空数组。不要评价文风。';

(async () => {
  const out = [];
  for (const c of CASES) {
    const lesson = LES.find(l => l.id === c.lesson);
    const q = await chat('qwen-plus', [{ role: 'system', content: STUDENT_SYS }, { role: 'user', content: '困惑：' + c.topic }], 120, 0.8);
    const sys = CL.systemPrompt({ lesson, letters: W.KO_LETTERS, words: W.KO_WORDS, allowed: C.allowedLetters(LES, lesson.no), unitDesc: c.unit });
    const a = q && await chat('qwen-plus', [{ role: 'system', content: sys }, { role: 'user', content: q }], 300, 0.4);
    const ans = a ? CL.clean(a) : null;
    const checks = ans ? C.checkReply(ans, W.KO_WORDS) : [];
    const allowed = C.allowedLetters(LES, lesson.no);
    const unlearned = ans ? [...new Set((ans.match(/[가-힣]+/g) || []).filter(w => H.jamoSet(w).some(j => !allowed[j])))] : [];
    let judge = null;
    if (ans) { const j = await chat(JUDGE_MODEL, [{ role: 'system', content: JUDGE_SYS }, { role: 'user', content: '学生问：' + q + '\n老师答：' + ans }], 400, 0.1);
      try { judge = JSON.parse(String(j).replace(/^```(json)?|```$/g, '').trim()); } catch (e) { judge = { raw: j }; } }
    const rec = { lesson: c.lesson, topic: c.topic, question: q, answer: ans, length: ans ? ans.length : 0, hasJa: ans ? /[ぁ-ゟ゠-ヿ]|日语/.test(ans) : false, ruleCheck: checks, unlearned, judge };
    out.push(rec);
    console.log('\n[' + c.lesson + '] 学生：' + q + '\n老师：' + ans + '\n规则核对：' + JSON.stringify(checks) + '  未学字母的词：' + unlearned.join(' ') + '\n审稿：' + JSON.stringify(judge));
  }
  fs.writeFileSync(OUTFILE, JSON.stringify({ at: new Date().toISOString(), endpoint: 'project gateway (no key)', teacherModel: 'qwen-plus', studentModel: 'qwen-plus', judgeModel: JUDGE_MODEL, cases: out }, null, 2));
})();
