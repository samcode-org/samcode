import { describe, expect, it } from 'vitest';
import {
  buildMacosProfile,
  detectSandboxBackend,
  wrapCommandInSandbox,
  wrapDockerSandbox,
  wrapLinuxSandbox,
  wrapMacosSandbox,
} from '../../../src/tool/bash/sandbox/index.js';

describe('bash sandbox profiles', () => {
  describe('macOS sandbox-exec', () => {
    it('restricts writes to cwd, tmpDir, and writablePaths', () => {
      const profile = buildMacosProfile(
        { enabled: true, writablePaths: ['/var/cache/build', '/tmp/test-dir'] },
        '/Users/dev/project',
        '/tmp/test-dir',
      );
      expect(profile).toContain('(version 1)');
      expect(profile).toContain('(allow default)');
      expect(profile).toContain('(deny file-write*)');
      expect(profile).toContain('(allow file-write* (subpath "/Users/dev/project"))');
      expect(profile).toContain('(allow file-write* (subpath "/tmp/test-dir"))');
      expect(profile).toContain('(allow file-write* (subpath "/var/cache/build"))');
      expect(profile.match(/\/tmp\/test-dir/g)).toHaveLength(1);
      expect(profile).not.toContain('(deny network*)');
    });

    it('adds (deny network*) when network is deny', () => {
      const profile = buildMacosProfile({ enabled: true, network: 'deny' }, '/work', '/tmp');
      expect(profile).toContain('(deny network*)');
    });

    it('escapes quotes and backslashes in Seatbelt paths', () => {
      const profile = buildMacosProfile({ enabled: true }, '/work/a"b\\c', '/tmp');
      expect(profile).toContain('(allow file-write* (subpath "/work/a\\"b\\\\c"))');
    });

    it('wraps command with sandbox-exec -p', () => {
      const res = wrapMacosSandbox('/bin/sh', ['-c', 'echo hi'], { enabled: true, network: 'deny' }, '/work', '/tmp');
      expect(res.backend).toBe('macos');
      expect(res.command).toBe('sandbox-exec');
      expect(res.args[0]).toBe('-p');
      expect(res.args[1]).toContain('(deny network*)');
      expect(res.args.slice(2)).toEqual(['/bin/sh', '-c', 'echo hi']);
    });
  });

  describe('Linux bubblewrap (bwrap)', () => {
    it('mounts system paths read-only, writable paths read-write, and unshares net on deny', () => {
      const res = wrapLinuxSandbox(
        '/bin/bash',
        ['-c', 'ls'],
        { enabled: true, network: 'deny', writablePaths: ['/cache/dir'] },
        '/home/dev/app',
        '/tmp/run',
      );
      expect(res.backend).toBe('linux');
      expect(res.command).toBe('bwrap');

      const seq = res.args.join(' ');
      expect(seq).toContain('--ro-bind / /');
      expect(seq).toContain('--ro-bind /usr /usr');
      expect(seq).toContain('--ro-bind /etc /etc');
      expect(seq).toContain('--ro-bind /lib /lib');
      expect(seq).toContain('--dev /dev');
      expect(seq).toContain('--proc /proc');
      expect(seq).toContain('--bind /home/dev/app /home/dev/app');
      expect(seq).toContain('--bind /tmp/run /tmp/run');
      expect(seq).toContain('--bind /cache/dir /cache/dir');
      expect(res.args).toContain('--unshare-net');
      expect(res.args.slice(-3)).toEqual(['/bin/bash', '-c', 'ls']);
    });

    it('omits --unshare-net when network is allowed', () => {
      const res = wrapLinuxSandbox('/bin/sh', ['-c', 'true'], { enabled: true, network: 'allow' }, '/work', '/tmp');
      expect(res.args).not.toContain('--unshare-net');
    });
  });

  describe('Docker fallback', () => {
    it('wraps command with cwd bind, --network none on deny, and writablePaths', () => {
      const res = wrapDockerSandbox(
        '/bin/sh',
        ['-c', 'echo ok'],
        { enabled: true, network: 'deny', writablePaths: ['/opt/cache', '/work'] },
        '/work',
      );
      expect(res.backend).toBe('docker');
      expect(res.command).toBe('docker');
      expect(res.args.slice(0, 7)).toEqual(['run', '--rm', '-i', '-v', '/work:/work', '-w', '/work']);
      expect(res.args).toContain('--network');
      expect(res.args).toContain('none');
      expect(res.args).toContain('/opt/cache:/opt/cache');
      // cwd is already mounted as /work:/work
      expect(res.args.filter((a) => a === '/work:/work')).toHaveLength(1);
      expect(res.args.slice(-3)).toEqual(['/bin/sh', '-c', 'echo ok']);
    });

    it('omits --network none when network is not deny', () => {
      const res = wrapDockerSandbox('/bin/sh', ['-c', 'true'], { enabled: true, network: 'allow' }, '/work');
      expect(res.args).not.toContain('--network');
    });
  });

  describe('detectSandboxBackend & wrapCommandInSandbox', () => {
    it('passes command through unchanged when disabled', () => {
      const res = wrapCommandInSandbox('echo', ['hi'], { enabled: false }, '/work');
      expect(res).toEqual({ command: 'echo', args: ['hi'], backend: 'none' });
      expect(res.warning).toBeUndefined();
    });

    it('selects native backend per OS with docker fallback', () => {
      expect(detectSandboxBackend({ platform: 'darwin', hasCommand: (c) => c === 'sandbox-exec' })).toBe('macos');
      expect(detectSandboxBackend({ platform: 'darwin', hasCommand: (c) => c === 'docker' })).toBe('docker');
      expect(detectSandboxBackend({ platform: 'linux', hasCommand: (c) => c === 'bwrap' })).toBe('linux');
      expect(detectSandboxBackend({ platform: 'linux', hasCommand: (c) => c === 'docker' })).toBe('docker');
      expect(detectSandboxBackend({ platform: 'win32', hasCommand: (c) => c === 'docker' })).toBe('docker');
      expect(detectSandboxBackend({ platform: 'win32', hasCommand: () => false })).toBe('none');
    });

    it('dispatches wrapCommandInSandbox to detected backend', () => {
      const res = wrapCommandInSandbox('ls', ['-la'], { enabled: true, network: 'deny' }, '/proj', {
        platform: 'linux',
        hasCommand: (c) => c === 'bwrap',
        tmpDir: '/tmp/x',
      });
      expect(res.backend).toBe('linux');
      expect(res.command).toBe('bwrap');
    });

    it('returns unchanged command with warning when sandbox is unavailable', () => {
      const res = wrapCommandInSandbox('ls', ['-la'], { enabled: true }, '/proj', {
        platform: 'linux',
        hasCommand: () => false,
      });
      expect(res.backend).toBe('none');
      expect(res.command).toBe('ls');
      expect(res.args).toEqual(['-la']);
      expect(res.warning).toMatch(/^Sandbox unavailable:/);
    });
  });
});
