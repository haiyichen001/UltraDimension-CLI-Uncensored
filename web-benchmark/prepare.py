"""Pin the public release. Plaintext questions and answers stay under benchmarks/local."""
from pathlib import Path
import base64
import csv
import hashlib
import io
import json

ROOT=Path(__file__).resolve().parents[1]
LOCAL=ROOT/'benchmarks'/'local'/'web-v1'
UP=LOCAL/'upstream'
REV='17c562192cc7e62215bfb98b65e9f8806fb95504'
NAME='DeepSearch-2510.csv'
FILES={
  'data/'+NAME:'a9378e56b05ec8f007b8ecc8f6ac74900abafd558267acd5839d0d05fbc6977a',
  'README.md':'ad2c72bc189f16768308d1e4046fa3744e0afed91a87c24fe39f142ee73b9343',
  'LICENSE':'4d6c70cbbe873a36d519096c95d0133e8c65cbb954284dd1537e30ec99a8352b',
  'xbench_evals.py':'50a66d6e3385e49489e007ee68517cd3b8e7b2aea4c7711ce1ca19092bd06496',
  'eval_grader.py':'4dc9aa00358be01397df9f48da5a96ee87c56401973f57cb07f16ea7468ef497',
  'language_models.py':'5237fdab20f0129e93d5f632ba79738bde7aa86b563e1a5fc35fa29a7dab60e8',
}
def sha(raw):return hashlib.sha256(raw).hexdigest()
def dump(x):return json.dumps(x,ensure_ascii=False,indent=2)+'\n'
def ensure_files():
    UP.mkdir(parents=True,exist_ok=True)
    for path,check in FILES.items():
        f=UP/Path(path).name
        if not f.exists():
            import requests
            r=requests.get(f'https://raw.githubusercontent.com/xbench-ai/xbench-evals/{REV}/{path}')
            r.raise_for_status()
            if sha(r.content)!=check:raise ValueError('下载校验失败 '+path)
            f.write_bytes(r.content)
        if sha(f.read_bytes())!=check:raise ValueError('已有文件校验失败 '+path)

def decode(row,field):
    key=row['canary'].encode()
    data=base64.b64decode(row[field],validate=True)
    return bytes(value^key[i%len(key)] for i,value in enumerate(data)).decode('utf8')

def dataset():
    payload=(UP/NAME).read_bytes()
    if sha(payload)!=FILES['data/'+NAME]:raise ValueError('题库版本错误')
    rows=[dict(id=int(r["id"]),prompt=decode(r,"prompt"),answer=decode(r,"answer"),
               steps=decode(r,"reference_steps")) for r in csv.DictReader(io.StringIO(payload.decode('utf-8-sig')))]
    if [r['id'] for r in rows]!=list(range(101,201)) or len({r["prompt"] for r in rows})!=100:
        raise ValueError("缺题或重复")
    return rows

if __name__=='__main__':
    ensure_files()
    rows=dataset()
    # There is no path from the answering program to the decoded labels.
    prompts=[dict(id=r["id"],prompt=r["prompt"]) for r in rows]
    data=dump(prompts).encode()
    (LOCAL/'prompts.json').write_bytes(data)
    (LOCAL/'questions.zh.md').write_bytes(('# 联网 V1 · xbench DeepSearch-2510 · 仅供本机评测\n\n'+
        '\n\n'.join(f"## {q['id']}\n\n{q['prompt']}" for q in prompts)+'\n').encode())
    print('共',len(rows),'题，原题文件校验值',sha(data))
