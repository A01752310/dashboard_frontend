"""Import smoke test. Run under target Python 3.13 Linux ARM64, no AWS access."""
import hashlib
import json
from pathlib import Path
import platform
import subprocess
import sys
import tempfile
import zipfile

ROOT=Path(__file__).resolve().parent
artifact=ROOT/'build/lambda-candidate-python313-arm64.zip'
if sys.version_info[:2] != (3,13) or platform.system()!='Linux' or platform.machine() not in ('aarch64','arm64'):
    raise SystemExit('BLOCKED: requires Python 3.13 Linux ARM64; no simulated success')
with tempfile.TemporaryDirectory() as work:
    with zipfile.ZipFile(artifact) as z: z.extractall(work)
    code="""
import sys,json, pathlib
sys.path.insert(0,sys.argv[1])
import handler, contract, repository, core, boto3, botocore, rpds
assert callable(handler.handler)
assert len(contract.SCHEMA['required']) == 18
for module in (handler,contract,repository,core,boto3,botocore,rpds):
    assert pathlib.Path(module.__file__).is_relative_to(pathlib.Path(sys.argv[1]))
print('PACKAGED_IMPORT_PASS Python 3.13 Linux ARM64; SDK and native deps loaded from artifact')
"""
    subprocess.run([sys.executable,'-I','-c',code,work],check=True)
