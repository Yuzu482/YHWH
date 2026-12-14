"""Exercise the installer transport without calling WSL or installing software."""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
PWSH = os.environ.get("YHWH_TEST_PWSH") or shutil.which("pwsh")
TAR = shutil.which("tar.exe" if os.name == "nt" else "tar")
# Sorted root/source pairs from the 49-entry pre-batch installer, each ending in LF.
LEGACY = "a613be293ebc5d05791fd5c1141f3bb3a2f0534e71588a8494788c56f57f1557"
PROBE = b'''set -eu
test "$PI_KETHER_HARDEN_DISTRO" = 1
test -f "$PWD/binary.dat"
printf '%s\\n' "$PWD" > "$PROBE_MARKER"
exit "$PROBE_EXIT"
'''

# Keep the real ProcessStartInfo, stream, native tar, exit handling and argument
# boundaries. Only the child executable is a recorder, never the real wsl.exe.
HOST = r'''
$ErrorActionPreference = 'Stop'
. (Join-Path $env:TEST_INSTALL 'WslPayload.ps1')
$send = ${function:Send-WslPayloadStream}
function Send-WslPayloadStream($StartInfo,$Archive) {
  $StartInfo.ArgumentList.Insert(0, '--capture')
  $StartInfo.ArgumentList.Insert(0, $env:TEST_SELF)
  & $send $StartInfo $Archive
}
$files = Get-WslPayloadFiles -PackageRoot $env:TEST_PACKAGE -PluginRoot $env:TEST_PLUGIN
if ($env:TEST_PACK_FAIL -eq '1') {
  function Write-WslPayloadArchive($Stage) {
    if (!$Stage -or !$Stage.Exists) { throw 'Expected a staging directory for Unicode paths' }
    throw 'Simulated pack failure'
  }
}
Invoke-WslProvisioning -Files $files -WslExe $env:TEST_PYTHON -TarExe $env:TEST_TAR -Distro 'YHWH Test Distro'
'''

def sha(data):
    return hashlib.sha256(data).hexdigest()

def capture(folder, args):
    # Exclusive creation also detects an unexpected second launch.
    with (folder / 'args.json').open('x', encoding='utf8') as f:
        json.dump(args, f)
    (folder / 'payload.tgz').write_bytes(sys.stdin.buffer.read())
    return int(os.environ['TEST_EXIT'])

class TransferTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='YHWH batch 传输 ')
        self.addCleanup(temp.cleanup)
        self.temp = Path(temp.name)
        self.package = self.temp / 'source with spaces'
        self.plugin = self.temp / 'installed plugin'
        (self.package / 'install').mkdir(parents=True)
        (self.plugin / 'scripts').mkdir(parents=True)
        self.manifest = self.package / 'install/wsl-payload.json'
        self.inputs = {'package': ['install/provision-wsl.sh'], 'plugin': ['scripts/binary.dat']}
        self.manifest.write_text(json.dumps(self.inputs))
        shutil.copyfile(HERE / 'receive-wsl.sh', self.package / 'install/receive-wsl.sh')
        (self.package / 'install/provision-wsl.sh').write_bytes(PROBE)
        (self.plugin / 'scripts/binary.dat').write_bytes(bytes(range(256)) * 257 + b'\x00\r\n')
        self.marker = self.temp / 'ran'

    def send(self, package=None, plugin=None, exit_code=0, expect_error=None, pack_fail=False):
        env = dict(os.environ, TEST_INSTALL=str(HERE), TEST_PACKAGE=str(package or self.package),
                   TEST_PLUGIN=str(plugin or self.plugin), TEST_TAR=TAR, TEST_PYTHON=sys.executable,
                   TEST_SELF=str(Path(__file__).resolve()), TEST_OUTPUT=str(self.temp), TEST_EXIT=str(exit_code),
                   TEMP=str(self.temp), TMP=str(self.temp), TMPDIR=str(self.temp), TEST_PACK_FAIL=str(int(pack_fail)))
        result = subprocess.run([PWSH, '-NoProfile', '-NonInteractive', '-Command', HOST],
                                env=env, capture_output=True, timeout=40)
        output = (result.stdout + result.stderr).decode('utf8', errors='replace')
        self.assertEqual(list(self.temp.glob('yhwh-wsl-*')), [], 'host staging directory not cleaned')
        path = self.temp / 'args.json'
        if expect_error:
            self.assertNotEqual(result.returncode, 0, output)
            self.assertIn(expect_error, output)
            self.assertEqual(path.exists(), bool(exit_code))
            return
        self.assertEqual(result.returncode, 0, output)
        args = json.loads(path.read_bytes())
        self.assertEqual(args[:7], ['-d', 'YHWH Test Distro', '-u', 'root', '--exec', '/bin/bash', '-c'])
        self.assertEqual(args[7], (HERE / 'receive-wsl.sh').read_text(encoding='utf8'))
        self.assertEqual(args[8], 'yhwh-receive')
        archive = (self.temp / 'payload.tgz').read_bytes()
        self.assertEqual(args[9:12], [sha(archive), str(len(archive)), str(len(args) - 12)])
        with tarfile.open(fileobj=io.BytesIO(archive), mode='r:gz') as reader:
            members = reader.getmembers()
            self.assertTrue(all(m.isfile() and '/' not in m.name for m in members))
            files = {m.name: reader.extractfile(m).read() for m in members}
            self.assertEqual(len(files), len(members))
        self.assertCountEqual(args[12:], [sha(b) + ':' + name for name,b in files.items()])
        return args, archive, files

    def test_original_inputs_and_one_binary_stream(self):
        groups = json.loads((HERE / 'wsl-payload.json').read_bytes())
        pairs = sorted(group + '/' + name for group in groups for name in groups[group])
        self.assertEqual(sha(('\n'.join(pairs)+'\n').encode()), LEGACY)
        # Distinguish the deployed copy from same-name files in the package.
        for rel in groups['plugin']:
            dest = self.plugin / rel
            dest.parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(REPO / 'payload/pi-dispatch' / rel, dest)
        (self.plugin / 'extensions/audit-log.js').write_bytes(b'deployed fixture\r\n')
        _, _, files = self.send(REPO, self.plugin)
        self.assertEqual(len(files), 49)
        for group, root in [('package', REPO), ('plugin', self.plugin)]:
            for rel in groups[group]:
                self.assertEqual(files[Path(rel).name], (root / rel).read_bytes())
        provision = (HERE / 'provision-wsl.sh').read_text(encoding='utf8')
        required = set(re.findall(r'"\$stage/([^"]+)"', provision))
        self.assertEqual(set(files), required | {'provision-wsl.sh'})
        self.assertNotIn('/tmp/pi-kether-install/', provision)
        installer = (HERE / 'Install-PiKether.ps1').read_text(encoding='utf8')
        self.assertEqual(installer.count('Invoke-WslProvisioning '), 1)
        self.assertNotIn('Copy-ToWsl', installer)
        self.assertLess(installer.index('if ($PlanOnly)'), installer.index('Get-WslPayloadFiles'))
        self.assertLess(installer.index('Invoke-WslProvisioning '), installer.index('--terminate'))

    def test_direct_package_inputs(self):
        # CI checks out to an ASCII-only path. Exercise the direct -C path too.
        _, _, files = self.send(REPO, REPO / 'payload/pi-dispatch')
        self.assertEqual(len(files), 49)
        self.assertEqual(files['audit-log.js'], (REPO / 'payload/pi-dispatch/extensions/audit-log.js').read_bytes())

    def test_invalid_inputs_stop_before_transfer(self):
        for bad, error in [('scripts/provision-wsl.sh','Duplicate WSL payload name'),
                           ('../scripts/binary.dat','Invalid WSL payload path'),
                           ('scripts/missing.dat','missing.dat')]:
            with self.subTest(path=bad):
                self.manifest.write_text(json.dumps(dict(self.inputs, plugin=[bad])))
                self.send(expect_error=error)

    def test_packing_failure_cleans_unicode_stage_before_transfer(self):
        self.send(pack_fail=True, expect_error='Simulated pack failure')

    def test_nonzero_child_is_a_failed_install(self):
        self.send(exit_code=27, expect_error='exit 27')

    @unittest.skipIf(os.name == 'nt', 'Symlink creation can require extra Windows privileges')
    def test_linked_input_stops_before_transfer(self):
        path = self.plugin / 'scripts/binary.dat'
        path.unlink()
        path.symlink_to(self.manifest)
        self.send(expect_error='Linked WSL payload path')

    @unittest.skipIf(os.name == 'nt', 'Receiver runs in the Linux CI job')
    def test_receiver_and_cleanup(self):
        args, archive, files = self.send()
        self.assertEqual(files['provision-wsl.sh'], PROBE)
        self.assertEqual(files['binary.dat'], (self.plugin / 'scripts/binary.dat').read_bytes())
        for code in (0, 23):
            self.marker.unlink(missing_ok=True)
            result = self.receive(args, archive, code)
            self.assertEqual(result.returncode, code, result.stderr)
            stage = Path(self.marker.read_text().strip()).parent
            self.assertTrue(stage.name.startswith('pi-kether-install.'))
            self.assertFalse(stage.exists())

    def receive(self, args, data, code=0):
        # No real provisioner: both archive members are local test fixtures.
        env = dict(os.environ, PROBE_MARKER=str(self.marker), PROBE_EXIT=str(code))
        return subprocess.run(args[5:], input=data, env=env, capture_output=True, timeout=15)

    @unittest.skipIf(os.name == 'nt', 'Receiver runs in the Linux CI job')
    def test_corrupt_or_incomplete_transfer_never_provisions(self):
        args, archive, files = self.send()
        self.assertEqual(files['provision-wsl.sh'], PROBE)
        wrong = args.copy()
        wrong[-1] = '0' * 64 + ':binary.dat'
        duplicate = args[:-1] + [args[-2]]
        corrupt = bytes([archive[0] ^ 1]) + archive[1:]
        for name, command, data in [
                ('short', args, archive[:-1]), ('extra bytes', args, archive + b'x'),
                ('corrupt', args, corrupt), ('file hash', wrong, archive),
                ('duplicate descriptor', duplicate, archive),
                ('unexpected member', args[:11] + ['1', args[12]], archive),
                ('missing descriptor', args[:-1], archive)]:
            with self.subTest(failure=name):
                result = self.receive(command, data)
                self.assertNotEqual(result.returncode, 0, result.stderr)
                self.assertFalse(self.marker.exists())

    @unittest.skipIf(os.name == 'nt', 'Receiver runs in the Linux CI job')
    def test_nonregular_or_unextractable_inputs_never_provision(self):
        args, _, files = self.send()
        self.assertEqual(files['provision-wsl.sh'], PROBE)
        buffer = io.BytesIO()
        with tarfile.open(mode='w:gz', fileobj=buffer) as tar:
            fixture = tarfile.TarInfo('provision-wsl.sh')
            fixture.size = len(PROBE)
            tar.addfile(fixture, io.BytesIO(PROBE))
            link = tarfile.TarInfo('binary.dat')
            link.type = tarfile.SYMTYPE
            link.linkname = 'provision-wsl.sh'
            tar.addfile(link)
        for data in (buffer.getvalue(), b'invalid gzip'):
            # Both hashes would pass if the receiver followed the link.
            command = args[:9] + [sha(data), str(len(data)), '2',
                                  sha(PROBE) + ':provision-wsl.sh', sha(PROBE) + ':binary.dat']
            result = self.receive(command, data)
            self.assertNotEqual(result.returncode, 0, result.stderr)
            self.assertFalse(self.marker.exists())

if __name__ == '__main__':
    if sys.argv[1:2] == ['--capture']:
        sys.exit(capture(Path(os.environ['TEST_OUTPUT']), sys.argv[2:]))
    unittest.main(verbosity=2)
