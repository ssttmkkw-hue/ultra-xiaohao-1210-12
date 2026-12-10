"""音频回环识别（ASR 异常筛查）：用离线 faster-whisper 把 web/audio/ 里的每条 mp3 识别回文字，
结果写到 tools/asr-raw.json，再由 node tools/audio-qa.js 和目标文本比对、写 docs/audio-qa.md。
用法：
  python3 -m venv /tmp/asrenv && /tmp/asrenv/bin/pip install faster-whisper
  /tmp/asrenv/bin/python tools/audio-asr.py [模型=base] [只识别这些文本的 JSON 清单]
（av 16 与 faster-whisper 1.2.1 不兼容，装 "av<16"。）每条音频前后各补 0.6 秒静音再识别——whisper 对 < 1 秒的片段常输出空或乱码。
说明：ASR 对孤立单音节本来就不准，这里只做「异常筛查」——不一致不等于音频有错。
可重复运行：已识别过的文件（同模型）跳过。模型第一次运行时从 Hugging Face 下载（tiny≈75MB，base≈145MB）。
"""
import json, os, re, sys, time
import numpy as np
from faster_whisper import WhisperModel
from faster_whisper.audio import decode_audio

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MANIFEST = os.path.join(ROOT, 'web', 'data', 'audio-manifest.js')
AUDIO = os.path.join(ROOT, 'web', 'audio')
OUT = os.path.join(ROOT, 'tools', 'asr-raw.json')
MODEL = sys.argv[1] if len(sys.argv) > 1 else 'base'
ONLY = set(json.load(open(sys.argv[2], encoding='utf-8'))) if len(sys.argv) > 2 else None
PAD = np.zeros(int(16000 * 0.6), dtype=np.float32)

src = open(MANIFEST, encoding='utf-8').read()
files = json.loads(re.search(r'window\.KO_AUDIO\s*=\s*(\{.*\});', src, re.S).group(1))['files']
raw = json.load(open(OUT, encoding='utf-8')) if os.path.exists(OUT) else {}
model = WhisperModel(MODEL, device='cpu', compute_type='int8', cpu_threads=os.cpu_count() or 4)
t0, n = time.time(), 0
for text, fn in files.items():
    if ONLY is not None and text not in ONLY:
        continue
    key = MODEL + '|' + fn
    if key in raw and raw[key].get('text') == text and raw[key].get('cfg') == 2:
        continue
    audio = np.concatenate([PAD, decode_audio(os.path.join(AUDIO, fn)), PAD])
    # temperature 固定 0（不做温度回退重试）+ 最多 48 个 token：避免对乱码片段反复重解码
    segs, info = model.transcribe(audio, language='ko', beam_size=5, vad_filter=False, temperature=0.0, max_new_tokens=48,
                                  no_repeat_ngram_size=3, condition_on_previous_text=False, without_timestamps=True)
    hyp = ''.join(s.text for s in segs).strip()
    raw[key] = {'text': text, 'file': fn, 'model': MODEL, 'asr': hyp, 'pad': 0.6, 'cfg': 2}
    n += 1
    if n % 50 == 0:
        json.dump(raw, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
        print('%d 条，%.0f 秒' % (n, time.time() - t0), flush=True)
json.dump(raw, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
print('完成：新识别 %d 条（模型 %s），共 %d 条，用时 %.0f 秒' % (n, MODEL, len([k for k in raw if k.startswith(MODEL + '|')]), time.time() - t0))
