import json
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import Mock, patch
from aws_backend.client import TelemetryClient, AwsClientError

class AwsClientTests(unittest.TestCase):
    def credentials(self):
        return {'AccessKeyId':'TEST_ACCESS','SecretAccessKey':'TEST_SECRET','SessionToken':'TEST_SESSION',
                'Expiration':(datetime.now(timezone.utc)+timedelta(hours=1)).isoformat()}
    def test_credentials_only_on_stdin_and_cached(self):
        calls=[]
        def run(command, **kwargs):
            calls.append((command,kwargs))
            if command[0]=='aws':return SimpleNamespace(returncode=0,stdout=json.dumps(self.credentials()))
            self.assertNotIn('TEST_SECRET',' '.join(command))
            self.assertNotIn('TEST_SESSION',' '.join(command))
            self.assertIn('TEST_SECRET',kwargs['input'])
            self.assertIn('aws-sigv4',kwargs['input'])
            self.assertIn('run_id=INTEGRACION-001',kwargs['input'])
            return SimpleNamespace(returncode=0,stdout='[]\n200')
        with patch('aws_backend.client.subprocess.run',side_effect=run):
            c=TelemetryClient();self.assertEqual(c.request('GET','/telemetry',{'run_id':'INTEGRACION-001'}),(200,[]))
            c.request('GET','/telemetry',{'run_id':'INTEGRACION-001'})
        self.assertEqual(sum(command[0]=='aws' for command,_ in calls),1)
    def test_no_arbitrary_routes_or_query_parameters(self):
        c=TelemetryClient()
        with self.assertRaises(ValueError):c.request('GET','https://example.com')
        with self.assertRaises(ValueError):c.request('DELETE','/telemetry')
        with self.assertRaises(ValueError):c.request('GET','/telemetry',{'host':'example.com'})
    def test_session_errors_do_not_echo_credential_output(self):
        with patch('aws_backend.client.subprocess.run',return_value=SimpleNamespace(returncode=1,stdout='SECRET',stderr='SECRET')):
            with self.assertRaises(AwsClientError) as error:TelemetryClient().request('GET','/health')
        self.assertNotIn('SECRET',str(error.exception))
    def test_http_denial_preserved_not_replaced_with_fixture(self):
        replies=[SimpleNamespace(returncode=0,stdout=json.dumps(self.credentials())),SimpleNamespace(returncode=0,stdout='{"message":"Forbidden"}\n403')]
        with patch('aws_backend.client.subprocess.run',side_effect=replies):
            self.assertEqual(TelemetryClient().request('GET','/health'),(403,{'message':'Forbidden'}))
    def test_ec2_mode_refreshes_and_requires_instance_role_credentials(self):
        client = TelemetryClient(profile=None)
        provider = Mock(method='iam-role')
        provider.get_frozen_credentials.side_effect = [
            SimpleNamespace(access_key='FIRST', secret_key='TEST_SECRET', token='ONE'),
            SimpleNamespace(access_key='SECOND', secret_key='TEST_SECRET', token='TWO'),
        ]
        client._instance_session = Mock()
        client._instance_session.get_credentials.return_value = provider
        with patch('aws_backend.client.subprocess.run',
                   return_value=SimpleNamespace(returncode=0, stdout='[]\n200')) as run:
            self.assertEqual(client.request('GET', '/telemetry'), (200, []))
            self.assertEqual(client.request('GET', '/telemetry'), (200, []))
            self.assertEqual([call.args[0][0] for call in run.call_args_list], ['curl', 'curl'])
            self.assertIn('X-Amz-Security-Token: ONE', run.call_args_list[0].kwargs['input'])
            self.assertIn('X-Amz-Security-Token: TWO', run.call_args_list[1].kwargs['input'])
            with self.assertRaises(ValueError):
                client.request('POST', '/telemetry')
            provider.method = 'env'
            with self.assertRaises(AwsClientError):
                client.request('GET', '/telemetry')
            self.assertEqual(run.call_count, 2)
