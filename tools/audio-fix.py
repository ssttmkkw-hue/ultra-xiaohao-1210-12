"""对 ASR 筛查里「两个模型都差得多」的音频尝试自动修复：换声音 / 语速 / 加句号，重新生成后再用两个 ASR 模型复筛。
用法（三步，见 tools/audio-fix.js）：
  node tools/audio-fix.js                          # ① 列出可疑条目和候选变体 → tools/audio-fix-list.json
  /tmp/asrenv/bin/python tools/audio-fix.py        # ② 生成候选（edge-tts）+ small/base 识别 → tools/audio-fix-raw.json
  node tools/audio-fix.js --pick                   # ③ 选出两个模型都识别一致的变体 → tools/audio-overrides.json
然后重跑 gen-audio.py（会按 overrides 生成）、audio-asr.py、audio-qa.js。
环境：/tmp/asrenv 里装 faster-whisper "av<16" edge-tts。候选 mp3 放在 /tmp/audiofix/（不进仓库）。
说明：多试几个变体再挑「ASR 认得出」的，本身有选择偏差——ASR 一致只说明「没有明显读错」，不等于发音地道。
"""
import asyncio, hashlib, json, os, sys
import numpy as np
import edge_tts
from faster_whisper import WhisperModel
from faster_whisper.audio import decode_audio

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIST = os.path.join(ROOT, 'tools', 'audio-fix-list.json')
OUTJ = os.path.join(ROOT, 'tools', 'audio-fix-raw.json')
TMP = '/tmp/audiofix'
PAD = np.zeros(int(16000 * 0.6), dtype=np.float32)

def fname(v):
    return hashlib.md5((v['voice'] + '|' + v['rate'] + '|' + v['say']).encode('utf-8')).hexdigest()[:10] + '.mp3'

async def gen(v, sem):
    fp = os.path.join(TMP, fname(v))
    if os.path.exists(fp) and os.path.getsize(fp) > 500: return
    async with sem:
        for attempt in range(4):
            try:
                await edge_tts.Communicate(v['say'], v['voice'], rate=v['rate']).save(fp)
                if os.path.getsize(fp) > 500: return
            except Exception:
                pass
            await asyncio.sleep(1.5 * (attempt + 1))

async def main_gen(items):
    sem = asyncio.Semaphore(6)
    await asyncio.gather(*[gen(v, sem) for it in items for v in it['variants']])

items = json.load(open(LIST, encoding='utf-8'))
os.makedirs(TMP, exist_ok=True)
asyncio.run(main_gen(items))
raw = json.load(open(OUTJ, encoding='utf-8')) if os.path.exists(OUTJ) else {}
for model_name in ('small', 'base'):
    model = WhisperModel(model_name, device='cpu', compute_type='int8', cpu_threads=os.cpu_count() or 4)
    for it in items:
        for v in it['variants']:
            fn = fname(v); key = model_name + '|' + fn; fp = os.path.join(TMP, fn)
            if key in raw or not os.path.exists(fp): continue
            audio = np.concatenate([PAD, decode_audio(fp), PAD])
            segs, _ = model.transcribe(audio, language='ko', beam_size=5, vad_filter=False, temperature=0.0, max_new_tokens=48,
                                       no_repeat_ngram_size=3, condition_on_previous_text=False, without_timestamps=True)
            raw[key] = {'text': it['text'], 'file': fn, 'model': model_name, 'asr': ''.join(s.text for s in segs).strip(), **v}
    json.dump(raw, open(OUTJ, 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    print('识别完成：', model_name, flush=True)
