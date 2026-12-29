"""Frozen 5.1j series. Start the isolated compose project and check tariff first."""
import argparse
import hashlib
import json
import os
import subprocess
import time

import pilot

BUILD = 'b-stage5-1j'
SERIES = 'stage51-stability-j'
PROJECT = 'nexora-stage51'
FILES = ['compose.yaml', 'compose.stage51.yaml']
OUT = pilot.BASE / 'private' / 'vane-lab' / SERIES
MODEL = 'deepseek-v4.1-flash-1214'
CAP = 0.392


def docker(*args):
    return subprocess.check_output(['docker', *args], timeout=60).decode('utf-8').strip()


def run(phase):
    if os.environ.get('VANE_STAGE51') != '1':
        raise RuntimeError('Set VANE_STAGE51=1 before starting')
    OUT.mkdir(parents=True, exist_ok=True)
    pilot.PROJECTS[BUILD] = dict(project=PROJECT, compose=FILES)
    compose = ['compose', '-p', PROJECT, '-f', FILES[0], '-f', FILES[1]]
    lock = OUT / 'frozen.json'
    cases = pilot.vane_run.load_cases()
    image = docker('image', 'inspect', 'nexora-vane:'+BUILD, '--format', '{{.Id}}')
    inputs = [*FILES, 'pilot.py', 'run.py', 'bridge.py', 'stability.py', 'config.json',
              'evidence_cases.json', '../../vane/engines.yml', '../../vane/boot-src.sh']
    frozen = {p:hashlib.sha256((pilot.HERE/p).read_bytes()).hexdigest() for p in inputs}
    frozen.update(image=image, model=MODEL, bridge=docker('inspect','--format','{{.Image}}',PROJECT+'-bridge-1'))
    if not lock.exists():
        with lock.open('x') as f:
            json.dump(frozen,f,indent=2)
    if json.loads(lock.read_text()) != frozen:
        raise RuntimeError('Frozen inputs changed')
    plans = [('aspirin-70','quality')]
    if phase == 'remaining':
        plans = [(case,mode) for case in pilot.PLAN_CASES for mode in pilot.PLAN_MODES
                 if (case,mode) != ('aspirin-70','quality')]
    for case,mode in plans:
        for n in (1,2,3):
            ident=pilot.vane_run.make_attempt_id(SERIES,BUILD,mode,case,n)
            if (OUT/(ident+'.json')).exists():
                continue
            prior=[json.loads(f.read_text('utf8')) for f in OUT.glob('*__r*.json')]
            if len(prior)!=len(list(OUT.glob('*.reserved'))):
                raise RuntimeError('Unaccounted attempt')
            if any(a.get('estimated_cost_usd') is None or a.get('calls_with_usage')!=len(a['calls'])
                   or a.get('actual_model')!=MODEL for a in prior):
                raise RuntimeError('Incomplete usage or wrong model')
            if phase=='remaining' and len(prior)<3:
                raise RuntimeError('Quality series incomplete')
            remaining=CAP-sum(a['estimated_cost_usd'] for a in prior)
            if remaining < 0.01:
                raise RuntimeError('Stop before budget is exhausted')
            docker(*compose,'up','-d','--force-recreate','--no-deps','vane')
            name=PROJECT+'-vane-1'
            if docker('inspect','--format','{{.Image}}',name)!=image:
                raise RuntimeError('Image changed')
            for _ in range(20):
                ready=docker(*compose,'exec','-T','bridge','python','-c',
                    "import socket\ntry:\n for port in [3000,8080]: socket.create_connection(('vane',port),1).close()\n print('ready')\nexcept OSError: pass")
                if ready=='ready':
                    break
                time.sleep(1)
            else:
                raise RuntimeError('Stand not ready')
            print('START',ident,'remaining',round(remaining,6),flush=True)
            pilot.execute_one(SERIES,BUILD,cases[case],mode,n,MODEL,18,OUT,remaining)
            log=docker('logs',name)
            (OUT/(ident+'.log')).write_text('\n'.join(line for line in log.splitlines()
                if line.startswith(('vane_memory ','vane_passages ','vane_units ','vane_evidence ',
                                    'vane_pdf_ms ','vane_research_end '))),encoding='utf8')


if __name__ == '__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('phase',choices=['quality','remaining'])
    run(parser.parse_args().phase)
