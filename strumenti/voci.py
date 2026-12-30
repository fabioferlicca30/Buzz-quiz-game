#!/usr/bin/env python3
"""Genera i file audio del presentatore (public/voce) e il loro elenco (server/data/voci.json).

Fa solo quelli che mancano e toglie quelli che non servono più. Ogni battuta viene riascoltata da un
riconoscitore vocale: se non si capisce, la rifà e tiene la versione migliore.

  pip install sherpa-onnx numpy        (serve anche ffmpeg)
  python3 strumenti/voci.py --modelli CARTELLA

CARTELLA contiene i due modelli, da https://github.com/k2-fsa/sherpa-onnx/releases :
  tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2
  asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2
"""
import argparse, json, os, re, subprocess, sys, unicodedata
import numpy as np
import sherpa_onnx as so

ap = argparse.ArgumentParser()
ap.add_argument('--modelli', required=True)
ap.add_argument('--parte', default='0/1', help='per dividere il lavoro tra più processi: 0/2, 1/2')
ap.add_argument('--solo-elenco', action='store_true')
opt = ap.parse_args()
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'voce')
os.makedirs(OUT, exist_ok=True)
VOICE, SPEED, STEPS = 6, 1.08, 12
todo = json.loads(subprocess.check_output(['node', os.path.join(ROOT, 'strumenti', 'elenco-voci.js')]))

# Come si pronuncia ciò che scritto si legge in un altro modo.
SAY = {'wi-fi': 'uai fai', 'Fase 1 ': 'Fase uno ', '0 a 0': 'zero a zero', 'VAR': 'var', 'CERN': 'cern', 'URSS': 'Unione Sovietica', "'82": 'ottantadue', '2022': 'duemilaventidue',
       '2005': 'duemilacinque', "'45": 'quarantacinque', '’45': 'quarantacinque', 'CALDO': 'caldo', 'ROCK': 'rock', 'FINIVA': 'finiva', 'Kevin': 'Chèvin'}
def pronounce(t):
    for a, b in SAY.items():
        t = t.replace(a, b)
    return t

def trim(a, sr, tail):
    env = np.convolve(np.abs(a), np.ones(441) / 441, 'same')
    on = np.where(env > 0.012)[0]
    if not len(on):
        return a
    a = a[max(0, on[0] - int(.02 * sr)):min(len(a), on[-1] + int(.06 * sr))].copy()
    n = int(.012 * sr); a[:n] *= np.linspace(0, 1, n); a[-n:] *= np.linspace(1, 0, n)
    return np.concatenate([a, np.zeros(int(tail * sr), dtype=np.float32)])

def level(a):
    loud = np.abs(a)[np.abs(a) > .02]
    g = .13 / max(1e-4, np.sqrt((loud ** 2).mean())) if len(loud) else 1
    a = a * g
    return np.tanh(a * 1.05) * .97  # i picchi si arrotondano invece di gracchiare

def write(cid, a, sr):
    # Tutti con gli stessi parametri e senza intestazioni: così si possono attaccare uno all'altro.
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(sr), '-ac', '1', '-i', '-', '-ar', '32000', '-b:a', '56k', '-write_xing', '0', '-id3v2_version', '0',
                    '-map_metadata', '-1', os.path.join(OUT, cid + '.mp3')], input=a.astype(np.float32).tobytes(), check=True)

def words(s):
    s = ''.join(c for c in unicodedata.normalize('NFD', s.lower()) if not unicodedata.combining(c))
    return re.sub(r'[^a-z0-9 ]', ' ', s).split()

def error(a, b):
    a, b = words(a), words(b); d = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        p = d[:]; d[0] = i
        for j, y in enumerate(b, 1):
            d[j] = min(p[j] + 1, d[j - 1] + 1, p[j - 1] + (x != y))
    return d[-1] / max(1, len(a))

if not opt.solo_elenco:
    S = os.path.join(opt.modelli, 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11', '')
    P = os.path.join(opt.modelli, 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8', '')
    tts = so.OfflineTts(so.OfflineTtsConfig(model=so.OfflineTtsModelConfig(num_threads=1, supertonic=so.OfflineTtsSupertonicModelConfig(
        duration_predictor=S + 'duration_predictor.int8.onnx', text_encoder=S + 'text_encoder.int8.onnx', vector_estimator=S + 'vector_estimator.int8.onnx',
        vocoder=S + 'vocoder.int8.onnx', tts_json=S + 'tts.json', unicode_indexer=S + 'unicode_indexer.bin', voice_style=S + 'voice.bin'))))
    asr = so.OfflineRecognizer.from_transducer(encoder=P + 'encoder.int8.onnx', decoder=P + 'decoder.int8.onnx', joiner=P + 'joiner.int8.onnx', tokens=P + 'tokens.txt',
                                               num_threads=1, model_type='nemo_transducer')
    def speak(text):
        g = so.GenerationConfig(); g.sid = VOICE; g.num_steps = STEPS; g.speed = SPEED; g.extra = {'lang': 'it'}
        au = tts.generate(text, g)
        return np.array(au.samples, dtype=np.float32), au.sample_rate
    def hear(a, sr):
        s = asr.create_stream(); s.accept_waveform(sr, a); asr.decode_stream(s); return s.result.text

    k, n = map(int, opt.parte.split('/'))
    jobs = [(cid, t, 'line') for cid, t in todo['lines'].items()]
    jobs += [(cid, t, 'line') for cid, t in todo['phone'].items()]
    jobs += [(v['id'], v['text'] + ',', 'name') for v in todo['names'].values()]
    for kind, list_ in todo['strangers'].items():
        jobs += [(f'x-{kind}-{i}', t + ',', 'name') for i, t in enumerate(list_)]
    jobs = [j for j in jobs if not os.path.exists(os.path.join(OUT, j[0] + '.mp3'))][k::n]
    for i, (cid, text, kind) in enumerate(jobs):
        said = pronounce(text); best = None
        for attempt in range(1 if kind == 'name' else 4):
            a, sr = speak(said)
            e = 0 if kind == 'name' else error(said, hear(a, sr))
            if best is None or e < best[0]:
                best = (e, a, sr)
            if e <= .08:
                break
        e, a, sr = best
        write(cid, level(trim(a, sr, .05 if kind == 'name' else .15)), sr)
        if e > .15:
            print(f'DUBBIA {e:.2f} {cid} {text}', flush=True)
        if i % 50 == 0:
            print(f'{i}/{len(jobs)}', flush=True)

have = {f[:-4] for f in os.listdir(OUT) if f.endswith('.mp3')}
lines = sorted(c for c in todo['lines'] if c in have)
names = {k: {'id': v['id'], 'f': v['f']} for k, v in todo['names'].items() if v['id'] in have}
strangers = {kind: [f'x-{kind}-{i}' for i in range(len(l)) if f'x-{kind}-{i}' in have] for kind, l in todo['strangers'].items()}
if opt.parte == '0/1':
    keep = set(lines) | {v['id'] for v in names.values()} | set(sum(strangers.values(), [])) | set(todo['phone'])
    for f in have - keep:
        os.remove(os.path.join(OUT, f + '.mp3'))
    with open(os.path.join(ROOT, 'server', 'data', 'voci.json'), 'w') as fh:
        json.dump({'lines': lines, 'names': names, 'strangers': strangers}, fh, indent=0)
        fh.write('\n')
    print(f"{len(lines)}/{len(todo['lines'])} battute, {len(names)}/{len(todo['names'])} nomi")
