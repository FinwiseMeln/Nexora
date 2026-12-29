#!/bin/sh
# Disposable diagnostic container only. Same local encoder as 5.1m.
set -eu
cd /home/vane
python3 -B - <<'PY'
from pathlib import Path
import hashlib


def adapt(source):
    key = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
    replacements = [
        ('{name:"all-MiniLM-L6-v2",key:"Xenova/all-MiniLM-L6-v2"}',
         '{name:"MiniLM L12 Q8",key:"' + key + '"}'),
        ('return await a("feature-extraction",this.config.model,{dtype:"fp32"})',
         '''const model=this.config.model;
            if(model!=="%s")return a("feature-extraction",model,{dtype:"fp32"});
            const slot=Symbol.for("iishko.vane.minilm-l12-q8");
            return globalThis[slot]??=a("feature-extraction",model,{dtype:"q8"})
                .catch(error=>{delete globalThis[slot];throw error})''' % key),
    ]
    for old, new in replacements:
        if source.count(old) != 1:
            raise RuntimeError('Unexpected embedding adapter anchor')
        source = source.replace(old, new)
    return source


def install(path, digest):
    original = path.read_bytes()
    if hashlib.sha256(original).hexdigest() != digest:
        raise RuntimeError('Unexpected original digest for ' + path.name)
    path.write_bytes(adapt(original.decode()).encode())


if __name__ == '__main__':
    install(Path('.next/server/chunks/136.js'), 'e0e4d54cead921e33871a1311a3225e5591bca21f75e9e1bf690f1b1fa1b8d20')
    install(Path('.next/server/chunks/68.js'), '2bd63e7efb8fd6a2a34316bdf7ae299b95699243154b609223cc0fdfd766ec14')
PY
cp /lab/config.json data/config.json
cat /lab/engines.yml > /etc/searxng/settings.yml
printf '\nserver:\n  secret_key: "%s"\n' "$(cat /proc/sys/kernel/random/uuid)" >> /etc/searxng/settings.yml
exec /home/vane/entrypoint.sh
