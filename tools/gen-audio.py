"""用 edge-tts（微软神经网络语音，免费、无需 key）预生成课件音频。
用法：
  python3 -m venv /tmp/ttsenv && /tmp/ttsenv/bin/pip install edge-tts
  node tools/audio-list.js            # 先列出需要朗读的文本 → tools/audio-list.json
  /tmp/ttsenv/bin/python tools/gen-audio.py
输出：web/audio/<md5 前 10 位>.mp3（24kHz 48kbps 单声道）+ web/data/audio-manifest.js（文本 → 文件名）。
可重复运行：已存在的文件跳过。声音：ko-KR-SunHiNeural（女声）。
第 4 轮：tools/audio-overrides.json（tools/audio-fix.js 选出来的）里的文本改用指定的声音 / 语速 / 朗读文本（例如加句号、男声 InJoon）；
tools/audio-fix-result.json 里修不好的条目写进 manifest 的 suspect（引擎不拿它们出听音题，audio-check.html 优先抽听）。
"""
import asyncio, hashlib, json, os, sys
import edge_tts

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIST = os.path.join(ROOT, 'tools', 'audio-list.json')
OUT = os.path.join(ROOT, 'web', 'audio')
MANIFEST = os.path.join(ROOT, 'web', 'data', 'audio-manifest.js')
VOICE = 'ko-KR-SunHiNeural'
RATE = '-10%'   # 入门学习者：比默认稍慢

OVR_PATH = os.path.join(ROOT, 'tools', 'audio-overrides.json')
FIX_PATH = os.path.join(ROOT, 'tools', 'audio-fix-result.json')
OVR = json.load(open(OVR_PATH, encoding='utf-8')) if os.path.exists(OVR_PATH) else {}

def spec(text):
    o = OVR.get(text) or {}
    return o.get('voice', VOICE), o.get('rate', RATE), o.get('say', text)

def fname(text):
    v, r, say = spec(text)
    return hashlib.md5((v + '|' + r + '|' + say).encode('utf-8')).hexdigest()[:10] + '.mp3'

async def one(text, sem, manifest, fails):
    fn = fname(text); fp = os.path.join(OUT, fn); voice, rate, say = spec(text)
    if os.path.exists(fp) and os.path.getsize(fp) > 500:
        manifest[text] = fn; return
    async with sem:
        for attempt in range(4):
            try:
                await edge_tts.Communicate(say, voice, rate=rate).save(fp)
                if os.path.getsize(fp) > 500:
                    manifest[text] = fn; return
            except Exception as e:  # 网络抖动：重试
                err = e
            await asyncio.sleep(1.5 * (attempt + 1))
        fails.append(text)
        if os.path.exists(fp): os.remove(fp)

async def main():
    texts = json.load(open(LIST, encoding='utf-8'))
    os.makedirs(OUT, exist_ok=True)
    manifest, fails = {}, []
    sem = asyncio.Semaphore(8)
    await asyncio.gather(*[one(t, sem, manifest, fails) for t in texts])
    keep = set(manifest.values())
    for f in os.listdir(OUT):  # 清理课件里已不用的旧文件
        if f.endswith('.mp3') and f not in keep: os.remove(os.path.join(OUT, f))
    fix = json.load(open(FIX_PATH, encoding='utf-8')) if os.path.exists(FIX_PATH) else []
    suspect = sorted(x['text'] for x in fix if not x.get('fixed') and x['text'] in manifest)
    other = {t: {'voice': o['voice'], 'rate': o['rate']} for t, o in sorted(OVR.items()) if t in manifest}
    data = {'voice': VOICE, 'rate': RATE, 'files': dict(sorted(manifest.items())), 'overrides': other, 'suspect': suspect}
    with open(MANIFEST, 'w', encoding='utf-8') as f:
        f.write('/* 由 tools/gen-audio.py 生成，勿手改。文本 → web/audio/ 下的 mp3（edge-tts ' + VOICE + '）。 */\n')
        f.write('window.KO_AUDIO = ' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n')
    size = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT))
    print('生成 %d 条，失败 %d 条，总计 %.1f MB' % (len(manifest), len(fails), size / 1e6))
    if fails: print('失败：', fails[:20])

asyncio.run(main())
