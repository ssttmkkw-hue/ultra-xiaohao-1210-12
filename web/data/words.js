/* 例词库（课件类型 C：例词）
 * rr 修订罗马字（人工标注，validate.js 用规则转写复核）；zh 中文；ja 日语对照；
 * hanja + jaOn：汉字词及其日语音读（只给确定是汉字词的）；L：首次出现的课，validate.js 检查只用到该课及以前学过的字母。
 */
window.KO_WORDS = {
  // 第 1 课：只有元音 + ㅇ
  '아이': { rr: 'ai', zh: '孩子', ja: '子ども', L: 1 },
  '오이': { rr: 'oi', zh: '黄瓜', ja: 'きゅうり', L: 1 },
  '이': { rr: 'i', zh: '二；牙齿', ja: '二・歯', L: 1 },
  '오': { rr: 'o', zh: '五', ja: '五', hanja: '五', jaOn: 'ご', L: 1 },

  // 第 2 课：ㄴ ㅁ ㄹ
  '나': { rr: 'na', zh: '我（平语）', ja: '僕・私（ため口）', L: 2 },
  '너': { rr: 'neo', zh: '你（平语）', ja: '君', L: 2 },
  '누나': { rr: 'nuna', zh: '姐姐（男生叫）', ja: '（男性から見た）姉', L: 2 },
  '나무': { rr: 'namu', zh: '树', ja: '木', L: 2 },
  '머리': { rr: 'meori', zh: '头；头发', ja: '頭・髪', L: 2 },
  '어머니': { rr: 'eomeoni', zh: '母亲', ja: 'お母さん', L: 2 },
  '우리': { rr: 'uri', zh: '我们', ja: '私たち', L: 2 },
  '오리': { rr: 'ori', zh: '鸭子', ja: 'アヒル', L: 2 },
  '나이': { rr: 'nai', zh: '年龄', ja: '年齢', L: 2 },
  '나라': { rr: 'nara', zh: '国家', ja: '国', L: 2 },
  '이마': { rr: 'ima', zh: '额头', ja: '額', L: 2 },
  '너무': { rr: 'neomu', zh: '太；非常', ja: 'とても', L: 2 },
  '무': { rr: 'mu', zh: '萝卜', ja: '大根', L: 2 },

  // 第 3 课：ㄱ ㄷ ㅂ ㅅ ㅈ
  '가구': { rr: 'gagu', zh: '家具', ja: '家具', hanja: '家具', jaOn: 'かぐ', L: 3 },
  '고기': { rr: 'gogi', zh: '肉', ja: '肉', L: 3 },
  '바다': { rr: 'bada', zh: '海', ja: '海', L: 3 },
  '바지': { rr: 'baji', zh: '裤子', ja: 'ズボン', L: 3 },
  '지도': { rr: 'jido', zh: '地图', ja: '地図', hanja: '地圖', jaOn: 'ちず', L: 3 },
  '도시': { rr: 'dosi', zh: '城市', ja: '都市', hanja: '都市', jaOn: 'とし', L: 3 },
  '구두': { rr: 'gudu', zh: '皮鞋', ja: '革靴', L: 3 },
  '가수': { rr: 'gasu', zh: '歌手', ja: '歌手', hanja: '歌手', jaOn: 'かしゅ', L: 3 },
  '사자': { rr: 'saja', zh: '狮子', ja: 'ライオン', hanja: '獅子', jaOn: 'しし', L: 3 },
  '다리': { rr: 'dari', zh: '腿；桥', ja: '脚・橋', L: 3 },
  '모자': { rr: 'moja', zh: '帽子', ja: '帽子', hanja: '帽子', jaOn: 'ぼうし', L: 3 },
  '아버지': { rr: 'abeoji', zh: '父亲', ja: 'お父さん', L: 3 },
  '두부': { rr: 'dubu', zh: '豆腐', ja: '豆腐', hanja: '豆腐', jaOn: 'とうふ', L: 3 },
  '거기': { rr: 'geogi', zh: '那里', ja: 'そこ', L: 3 },
  '비': { rr: 'bi', zh: '雨', ja: '雨', L: 3 },
  '어디': { rr: 'eodi', zh: '哪里', ja: 'どこ', L: 3 },
  '지구': { rr: 'jigu', zh: '地球', ja: '地球', hanja: '地球', jaOn: 'ちきゅう', L: 3 },
  '사다': { rr: 'sada', zh: '买', ja: '買う', L: 3 },
  '자다': { rr: 'jada', zh: '睡觉', ja: '寝る', L: 3 },

  // 第 4 课：ㅋ ㅌ ㅍ ㅊ ㅎ
  '코': { rr: 'ko', zh: '鼻子', ja: '鼻', L: 4 },
  '차': { rr: 'cha', zh: '茶；车', ja: 'お茶・車', L: 4 },
  '커피': { rr: 'keopi', zh: '咖啡', ja: 'コーヒー', L: 4 },
  '토마토': { rr: 'tomato', zh: '西红柿', ja: 'トマト', L: 4 },
  '피아노': { rr: 'piano', zh: '钢琴', ja: 'ピアノ', L: 4 },
  '기차': { rr: 'gicha', zh: '火车', ja: '汽車・列車', hanja: '汽車', jaOn: 'きしゃ', L: 4 },
  '고추': { rr: 'gochu', zh: '辣椒', ja: '唐辛子', L: 4 },
  '포도': { rr: 'podo', zh: '葡萄', ja: 'ぶどう', hanja: '葡萄', jaOn: 'ぶどう', L: 4 },
  '하나': { rr: 'hana', zh: '一（个）', ja: '一つ', L: 4 },
  '허리': { rr: 'heori', zh: '腰', ja: '腰', L: 4 },
  '오후': { rr: 'ohu', zh: '下午', ja: '午後', hanja: '午後', jaOn: 'ごご', L: 4 },
  '크다': { rr: 'keuda', zh: '大', ja: '大きい', L: 4 },
  '치마': { rr: 'chima', zh: '裙子', ja: 'スカート', L: 4 },
  '투수': { rr: 'tusu', zh: '投手', ja: '投手', hanja: '投手', jaOn: 'とうしゅ', L: 4 },
  '파도': { rr: 'pado', zh: '波浪', ja: '波', hanja: '波濤', jaOn: 'はとう', L: 4 },
  '키': { rr: 'ki', zh: '个子；钥匙', ja: '背・鍵', L: 4 },
  '차다': { rr: 'chada', zh: '冷；踢', ja: '冷たい・蹴る', L: 4 },
  '호수': { rr: 'hosu', zh: '湖', ja: '湖', hanja: '湖水', jaOn: 'こすい', L: 4 },

  // 第 5 课：ㄲ ㄸ ㅃ ㅆ ㅉ
  '꼬리': { rr: 'kkori', zh: '尾巴', ja: 'しっぽ', L: 5 },
  '토끼': { rr: 'tokki', zh: '兔子', ja: 'うさぎ', L: 5 },
  '아빠': { rr: 'appa', zh: '爸爸', ja: 'パパ', L: 5 },
  '오빠': { rr: 'oppa', zh: '哥哥（女生叫）', ja: '（女性から見た）兄', L: 5 },
  '싸다': { rr: 'ssada', zh: '便宜', ja: '安い', L: 5 },
  '비싸다': { rr: 'bissada', zh: '贵', ja: '高い', L: 5 },
  '짜다': { rr: 'jjada', zh: '咸', ja: 'しょっぱい', L: 5 },
  '가짜': { rr: 'gajja', zh: '假的；冒牌货', ja: '偽物', L: 5 },
  '아저씨': { rr: 'ajeossi', zh: '大叔', ja: 'おじさん', L: 5 },
  '뿌리': { rr: 'ppuri', zh: '根', ja: '根', L: 5 },
  '바쁘다': { rr: 'bappeuda', zh: '忙', ja: '忙しい', L: 5 },
  '기쁘다': { rr: 'gippeuda', zh: '高兴', ja: '嬉しい', L: 5 },
  '아까': { rr: 'akka', zh: '刚才', ja: 'さっき', L: 5 },
  '또': { rr: 'tto', zh: '又；再', ja: 'また', L: 5 },
  '따다': { rr: 'ttada', zh: '摘', ja: '摘む', L: 5 },
  '이따가': { rr: 'ittaga', zh: '待会儿', ja: '後で', L: 5 }
};

/* 「今日一句」：整句先听先模仿，不要求拆解（字母还没学全）。rr 由 validate.js 复核。 */
window.KO_CHUNKS = {
  '안녕하세요': { rr: 'annyeonghaseyo', zh: '你好（敬语，任何时间都能用）', ja: 'こんにちは' },
  '감사합니다': { rr: 'gamsahamnida', zh: '谢谢（正式）', ja: 'ありがとうございます', say: '감사합니다 写成 합니다，读起来是 [함니다]——这是第 9 课的「鼻音化」，先照着听到的说。' },
  '네': { rr: 'ne', zh: '是／好的', ja: 'はい' },
  '아니요': { rr: 'aniyo', zh: '不是', ja: 'いいえ' },
  '맛있어요': { rr: 'masisseoyo', zh: '好吃', ja: 'おいしいです' },
  '괜찮아요': { rr: 'gwaenchanayo', zh: '没关系／还好', ja: '大丈夫です' }
};
