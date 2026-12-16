"""Regenerate public/voice/*.mp3 from content/voice-lines.json with Kokoro TTS (voice af_heart).
Needs: pip install kokoro-onnx soundfile, ffmpeg, and kokoro-v1.0.onnx + voices-v1.0.bin from
https://github.com/thewh1teagle/kokoro-onnx/releases (model-files-v1.0) in the current folder.
Usage: python scripts/gen-voice.py <project-root>"""
import json, subprocess, sys, soundfile as sf, os
from kokoro_onnx import Kokoro
root = sys.argv[1] if len(sys.argv) > 1 else '.'
k = Kokoro('kokoro-v1.0.onnx', 'voices-v1.0.bin')
lines = json.load(open(os.path.join(root, 'content/voice-lines.json')))
os.makedirs(os.path.join(root, 'public/voice'), exist_ok=True)
for key, text in lines.items():
    a, sr = k.create(text, voice='af_heart', speed=0.95, lang='en-us')
    sf.write('/tmp/v.wav', a, sr)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', '/tmp/v.wav', '-ac', '1', '-b:a', '64k',
                    os.path.join(root, 'public/voice', key + '.mp3')], check=True)
    print(key)
