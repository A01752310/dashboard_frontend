import hashlib
from pathlib import Path
import unittest
import zipfile

class PackageLayoutTests(unittest.TestCase):
    def test_runtime_layout_and_native_architecture(self):
        root=Path(__file__).parents[1]
        p=root/'build/lambda-candidate-python313-arm64.zip'
        with zipfile.ZipFile(p) as z:
            for name in ('handler.py','contract.py','repository.py','core.py','contract_handoff/contracts/cloud-telemetry-1.1.schema.json','boto3/__init__.py','botocore/__init__.py'):
                self.assertIn(name,z.namelist())
            self.assertTrue(any('rpds/' in n and 'aarch64' in n and n.endswith('.so') for n in z.namelist()))
            self.assertFalse(any('__pycache__' in n or n.endswith('.pyc') for n in z.namelist()))
        expected=(root/'build/ARTIFACT_SHA256.txt').read_text().split()[0]
        self.assertEqual(hashlib.sha256(p.read_bytes()).hexdigest(),expected)
