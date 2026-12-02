"""Offline deterministic packaging. Does not deploy or call AWS."""
import hashlib
from pathlib import Path
import zipfile

ROOT=Path(__file__).resolve().parent

def digest(path): return hashlib.sha256(path.read_bytes()).hexdigest()

def write_zip(output, entries):
    with zipfile.ZipFile(output,'w',compression=zipfile.ZIP_STORED) as z:
        for name,data in sorted(entries.items()):
            info=zipfile.ZipInfo(name,date_time=(2026,1,1,0,0,0))
            info.create_system=3; info.external_attr=0o100644 << 16
            z.writestr(info,data)


def main():
    lock=ROOT/'WHEELS_SHA256SUMS'
    for line in lock.read_text().splitlines():
        expected,name=line.split('  ',1)
        if digest(ROOT/name)!=expected: raise RuntimeError('wheel_hash_mismatch')
    entries={}
    for wheel in sorted((ROOT/'build/wheels').glob('*.whl')):
        with zipfile.ZipFile(wheel) as z:
            for name in z.namelist():
                if name.endswith('/'): continue
                if name.startswith('/') or '..' in Path(name).parts: raise RuntimeError('unsafe_wheel')
                if name in entries: raise RuntimeError('duplicate_wheel_path')
                entries[name]=z.read(name)
    for name in ('handler.py','contract.py','core.py','repository.py'):
        entries[name]=(ROOT/name).read_bytes()
    schema='contract_handoff/contracts/cloud-telemetry-1.1.schema.json'
    entries[schema]=(ROOT/schema).read_bytes()
    output=ROOT/'build/lambda-candidate-python313-arm64.zip'
    write_zip(output,entries)
    (ROOT/'build/ARTIFACT_SHA256.txt').write_text(digest(output)+'  '+output.name+'\n')
    print(digest(output),output.name)

if __name__=='__main__': main()
