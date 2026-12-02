"""Signed API client using a local AWS CLI session or an EC2 instance role.

Uses the system curl CA trust and SigV4. Credentials stay in process memory
and curl's stdin configuration, never command arguments or project files.
"""
from datetime import datetime, timezone
import json
import subprocess
import threading
import time
from urllib.parse import urlencode

API_ORIGIN = 'https://rg4cpo9xo2.execute-api.us-east-2.amazonaws.com'
REGION = 'us-east-2'
STAGE = 'lab'

class AwsClientError(RuntimeError):
    pass

class TelemetryClient:
    def __init__(self, profile='ciberseguridad'):
        self.profile = profile
        self._cached = None
        self._expires = 0
        self._credential_lock = threading.Lock()
        self._instance_session = None

    def _instance_credentials(self):
        try:
            if self._instance_session is None:
                import boto3
                self._instance_session = boto3.Session()
            provider = self._instance_session.get_credentials()
            if provider is None or provider.method != 'iam-role':
                raise AwsClientError('EC2 instance role credentials unavailable')
            credentials = provider.get_frozen_credentials()
            if not credentials.token:
                raise AwsClientError('EC2 role did not provide a temporary session')
            return {
                'AccessKeyId': credentials.access_key,
                'SecretAccessKey': credentials.secret_key,
                'SessionToken': credentials.token,
            }
        except AwsClientError:
            raise
        except Exception as error:
            raise AwsClientError('Could not load EC2 instance role credentials') from error

    def _credentials(self):
        with self._credential_lock:
            if self.profile is None:
                return self._instance_credentials()
            if self._cached and time.time() < self._expires:
                return self._cached
            try:
                result = subprocess.run(['aws', 'configure', 'export-credentials', '--profile', self.profile, '--format', 'process'],
                                        capture_output=True, text=True, timeout=15)
            except (OSError, subprocess.TimeoutExpired) as error:
                raise AwsClientError('AWS CLI unavailable or timed out') from error
            if result.returncode:
                raise AwsClientError('AWS session unavailable; renew it in your terminal with aws login --profile ' + self.profile)
            try:
                creds = json.loads(result.stdout)
                for field in ('AccessKeyId', 'SecretAccessKey', 'SessionToken'):
                    if not isinstance(creds.get(field), str) or not creds[field] or '\n' in creds[field] or '\r' in creds[field]:
                        raise ValueError('invalid credential')
                expiry = datetime.fromisoformat(creds['Expiration'].replace('Z', '+00:00')).timestamp()
                if expiry <= time.time() + 10:
                    raise ValueError('expired')
            except (ValueError, KeyError, TypeError) as error:
                raise AwsClientError('AWS CLI did not return a valid temporary session') from error
            self._cached = creds
            self._expires = min(time.time() + 60, expiry - 10)
            return creds

    def request(self, method, path, params=None, body=None):
        if (method, path) not in {('GET', '/health'), ('GET', '/telemetry'), ('POST', '/telemetry')}:
            raise ValueError('unsupported telemetry operation')
        if self.profile is None and method != 'GET':
            raise ValueError('the EC2 dashboard client is read-only')
        if params and (set(params) - {'limit', 'run_id'}):
            raise ValueError('unsupported parameter')
        creds = self._credentials()
        url = API_ORIGIN + '/' + STAGE + path
        if params:
            url += '?' + urlencode(sorted(params.items()))
        config = [
            'url = ' + json.dumps(url),
            'request = ' + json.dumps(method),
            'aws-sigv4 = ' + json.dumps('aws:amz:' + REGION + ':execute-api'),
            'user = ' + json.dumps(creds['AccessKeyId'] + ':' + creds['SecretAccessKey']),
            'header = ' + json.dumps('X-Amz-Security-Token: ' + creds['SessionToken']),
            'header = "Accept: application/json"',
            'header = "Content-Type: application/json"'
        ]
        if body is not None:
            encoded = json.dumps(body, ensure_ascii=True, separators=(',', ':'))
            if len(encoded.encode()) > 16384:
                raise ValueError('telemetry payload too large')
            config.append('data-binary = ' + json.dumps(encoded))
        try:
            result = subprocess.run(['curl', '--silent', '--show-error', '--max-time', '8', '--max-filesize', '2000000',
                                     '--config', '-', '--write-out', '\n%{http_code}'],
                                    input='\n'.join(config) + '\n', capture_output=True, text=True, timeout=10)
        except (OSError, subprocess.TimeoutExpired) as error:
            raise AwsClientError('AWS HTTPS client unavailable or timed out') from error
        if result.returncode:
            raise AwsClientError('AWS HTTPS request failed')
        try:
            payload, code = result.stdout.rsplit('\n', 1)
            status = int(code)
            decoded = json.loads(payload)
        except (ValueError, TypeError) as error:
            raise AwsClientError('AWS API returned an invalid response') from error
        return status, decoded

if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description='Query the authenticated IT/OT API')
    parser.add_argument('--profile', default='ciberseguridad')
    parser.add_argument('--run-id', default='INTEGRACION-001')
    args = parser.parse_args()
    try:
        code, data = TelemetryClient(args.profile).request('GET', '/telemetry', {'run_id': args.run_id, 'limit': '50'})
        print(json.dumps({'status': code, 'data': data}, indent=2, ensure_ascii=False))
        raise SystemExit(0 if code == 200 else 1)
    except AwsClientError as error:
        parser.exit(1, str(error) + '\n')
