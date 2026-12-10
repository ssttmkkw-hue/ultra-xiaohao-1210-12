/* 入学小测 + 结业测验（第 3 轮新增；课件类型 E 的延伸）
 *
 * 入学小测（3～4 分钟）：
 *   listen 听辨：不需要认识韩文。pair = 连放两个音，问「一样 / 不一样」（AX）；seq = 先放三个音，再放一个，问「是第几个」（ABX）。
 *          每题 tag = 考的易混点。错了 → 预置进错题本 / 弱项，热身和讲到这一对时老师会点名。
 *   read 认读（可选：完全不认识韩文的人跳过）：看字选罗马音，带「不认识」选项。lesson = 认对了说明哪课可以跳。
 *   怎么用结果：core.scorePlacement → 每课建议「完整 / 快速版 / 跳过」（学生可改），见 research/04-conclusions.md。
 *
 * 结业测验 = research/00-curriculum.md 第 5 节的出口检查：
 *   A 认读 20 个音节（从 sylPool 随机抽，含收音、紧音、复合元音）≥ 18 对
 *   B 10 组最小对立听辨（三选一）≥ 70%
 *   C 한국어 / 감사합니다 / 입니다 的实际读音（三题全对）
 *   D 不看提示写出 3 句自我介绍（韩文或罗马音）
 * validate.js 会检查：音节池字母合法、每个音节能生成 ≥ 2 个罗马音不同的干扰项、三元组只差一个字母且读音不同、读音题答案 = 规则推出的读音。
 */
window.KO_PLACEMENT = {
  listen: [
    { id: 'P1', t: 'choice', sec: 'listen', pair: ['어', '오'], q: '听两个音：一样还是不一样？', opts: ['一样', '不一样'], ans: '不一样', ko: '어', target: '어', tag: 'eo-o', keepOrder: true },
    { id: 'P2', t: 'choice', sec: 'listen', pair: ['으', '우'], q: '听两个音：一样还是不一样？', opts: ['一样', '不一样'], ans: '不一样', ko: '으', target: '으', tag: 'eu-u', keepOrder: true },
    { id: 'P3', t: 'choice', sec: 'listen', pair: ['오', '오'], q: '听两个音：一样还是不一样？', opts: ['一样', '不一样'], ans: '一样', ko: '오', target: '오', tag: 'eo-o', keepOrder: true },
    { id: 'P4', t: 'choice', sec: 'listen', pair: ['여', '요'], q: '听两个音：一样还是不一样？', opts: ['一样', '不一样'], ans: '不一样', ko: '여', target: '여', tag: 'yeo-yo', keepOrder: true },
    { id: 'P5', t: 'choice', sec: 'listen', pair: ['나', '라'], q: '听两个音：一样还是不一样？', opts: ['一样', '不一样'], ans: '不一样', ko: '라', target: '라', tag: 'n-r', keepOrder: true },
    { id: 'P6', t: 'choice', sec: 'listen', pair: ['우', '우'], q: '听两个音：一样还是不一样？', opts: ['一样', '不一样'], ans: '一样', ko: '우', target: '우', tag: 'eu-u', keepOrder: true },
    { id: 'P7', t: 'choice', sec: 'listen', pair: ['산', '상'], q: '听两个音：一样还是不一样？（注意结尾）', opts: ['一样', '不一样'], ans: '不一样', ko: '산', target: '산', tag: 'jong-nasal', keepOrder: true },
    { id: 'P8', t: 'choice', sec: 'listen', pair: ['감', '간'], q: '听两个音：一样还是不一样？（注意结尾）', opts: ['一样', '不一样'], ans: '不一样', ko: '감', target: '감', tag: 'jong-nasal', keepOrder: true },
    { id: 'P9', t: 'choice', sec: 'listen', seq: ['가', '카', '까'], play: '카', q: '先听 1、2、3 三个音，再听一个：它是第几个？', opts: ['第 1 个', '第 2 个', '第 3 个'], ans: '第 2 个', ko: '카', target: '카', tag: 'lax-asp', keepOrder: true },
    { id: 'P10', t: 'choice', sec: 'listen', seq: ['따', '타', '다'], play: '다', q: '先听 1、2、3 三个音，再听一个：它是第几个？', opts: ['第 1 个', '第 2 个', '第 3 个'], ans: '第 3 个', ko: '다', target: '다', tag: 'lax-tense', keepOrder: true },
    { id: 'P11', t: 'choice', sec: 'listen', seq: ['빠', '파', '바'], play: '빠', q: '先听 1、2、3 三个音，再听一个：它是第几个？', opts: ['第 1 个', '第 2 个', '第 3 个'], ans: '第 1 个', ko: '빠', target: '빠', tag: 'asp-tense', keepOrder: true }
  ],
  read: [
    { id: 'R1', t: 'choice', sec: 'read', lesson: 'L1', q: '「어」怎么读？', opts: ['eo', 'o', 'u', '不认识'], ans: 'eo', ko: '어', why: '认读：判断能不能跳课', keepOrder: true },
    { id: 'R2', t: 'choice', sec: 'read', lesson: 'L1', q: '「으」怎么读？', opts: ['u', 'eu', 'o', '不认识'], ans: 'eu', ko: '으', why: '认读：判断能不能跳课', keepOrder: true },
    { id: 'R3', t: 'choice', sec: 'read', lesson: 'L2', q: '「나무」怎么读？', opts: ['namu', 'nemu', 'mamu', '不认识'], ans: 'namu', ko: '나무', why: '认读：判断能不能跳课', keepOrder: true },
    { id: 'R4', t: 'choice', sec: 'read', lesson: 'L3', q: '「바다」怎么读？', opts: ['bada', 'pada', 'mada', '不认识'], ans: 'bada', ko: '바다', why: '认读：判断能不能跳课', keepOrder: true },
    { id: 'R5', t: 'choice', sec: 'read', lesson: 'L4', q: '「커피」怎么读？', opts: ['kopi', 'keopi', 'geobi', '不认识'], ans: 'keopi', ko: '커피', why: '认读：判断能不能跳课', keepOrder: true },
    { id: 'R6', t: 'choice', sec: 'read', lesson: 'L8', q: '「한국어」怎么读？', opts: ['hangukeo', 'hangugeo', 'hanggukeo', '不认识'], ans: 'hangugeo', ko: '한국어', why: '认读：判断能不能跳课（连音）', keepOrder: true }
  ]
};

window.KO_EXIT = {
  readN: 20, listenN: 10,
  pass: { A: 0.9, B: 0.7, C: 1, D: 1 },
  /* A 认读音节池：收音 / 紧音 / 复合元音 / Y 系元音 / 基本音节混合 */
  sylPool: ['각', '낫', '덥', '맘', '방', '빵', '꽃', '떡', '쌀', '짬', '왕', '권', '쇠', '뭘', '귤', '된', '밥', '집', '옷', '밭',
    '앞', '국', '감', '곰', '산', '삼', '강', '물', '책', '학', '몇', '광', '돼', '귀', '쥐', '꿈', '딸', '뿔', '짝', '칼',
    '탑', '팔', '춤', '형', '결', '별', '편', '콩', '휴', '료'],
  /* B 最小对立三元组（ㅓ/ㅗ/ㅜ、ㅡ/ㅜ、平/送气/紧、收音） */
  listen: [['어', '오', '우'], ['으', '우', '어'], ['거', '고', '구'], ['서', '소', '수'], ['가', '카', '까'], ['다', '타', '따'],
    ['바', '파', '빠'], ['자', '차', '짜'], ['산', '삼', '상'], ['밥', '박', '밭'], ['여', '요', '유'], ['달', '딸', '탈']],
  /* C 实际读音（不播放音频：考的是知道规则，不是听出来） */
  said: [
    { q: '「한국어」实际读作？', opts: ['[한구거]', '[한국어]', '[항구거]'], ans: '[한구거]', ko: '한국어' },
    { q: '「감사합니다」实际读作？', opts: ['[감사합니다]', '[감사함니다]', '[감사한니다]'], ans: '[감사함니다]', ko: '감사합니다' },
    { q: '「입니다」实际读作？', opts: ['[인니다]', '[입니다]', '[임니다]'], ans: '[임니다]', ko: '입니다' }
  ],
  /* D 不看提示写出 3 句自我介绍（名字随便写） */
  intro: { q: '不看提示，用韩语写出 3 句自我介绍：问候 / 我是___ / 很高兴见到你。韩文或罗马音都可以，名字随意。', ko: '안녕하세요. 저는 케이케이입니다. 반갑습니다.',
    need: [
      { label: '问候（안녕하세요）', re: ['안녕하세요', 'annyeonghaseyo'] },
      { label: '저는 ___입니다', re: ['저는.+입니다', 'jeoneun.+(imnida|ipnida|ibnida)'] },
      { label: '반갑습니다（或 처음 뵙겠습니다）', re: ['반갑습니다|처음뵙겠습니다', 'bangapseumnida|bangapsseumnida|cheoeumboepgetseumnida'] }
    ] }
};
