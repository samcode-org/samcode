/**
 * Builds SamCode release artifacts ([S06] §4–§5, [S04] S1.3).
 *
 *   bun scripts/build-binaries.ts --current          npm bundle + binary for this OS/arch
 *   bun scripts/build-binaries.ts --all              npm bundle + 8 binaries + archives + SHA256SUMS
 *   bun scripts/build-binaries.ts --targets linux-x64,windows-x64
 *   bun scripts/build-binaries.ts --npm-only         only the Node bundle
 *   options: --version x.y.z (default: packages/cli/package.json), --no-npm
 *
 * Output:
 *   dist/npm/{index.js, bin/samcode.js, package.json}   Node >= 22 bundle
 *   dist/bin/samcode-<target>[.exe]                     standalone binaries
 *   dist/release/samcode-<target>.{tar.gz,zip}, SHA256SUMS   (only with --all / --targets)
 */
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

export const TARGETS = [
  'darwin-arm64',
  'darwin-x64',
  'linux-x64',
  'linux-arm64',
  'linux-x64-musl',
  'linux-arm64-musl',
  'windows-x64',
  'windows-arm64',
] as const;
export type Target = (typeof TARGETS)[number];

const ROOT = resolve(import.meta.dir, '..');
const ENTRY = join(ROOT, 'packages/cli/src/index.ts');
const DIST = join(ROOT, 'dist');

export function currentTarget(): Target {
  const os = process.platform === 'win32' ? 'windows' : process.platform;
  const arch = process.arch;
  let musl = false;
  if (os === 'linux') {
    const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined;
    musl = !report?.header?.glibcVersionRuntime;
  }
  const id = `${os}-${arch}${musl ? '-musl' : ''}`;
  if (!(TARGETS as readonly string[]).includes(id)) throw new Error(`No binary target for this machine (${id}).`);
  return id as Target;
}

export function binaryName(target: Target): string {
  return `samcode-${target}${target.startsWith('windows') ? '.exe' : ''}`;
}

function defines(version: string): Record<string, string> {
  return { SAMCODE_VERSION: JSON.stringify(version) };
}

/**
 * Ink imports `react-devtools-core` (an optional dev-only dependency) and only uses it when DEV=true.
 * Marking it external would hoist a static import to the top of the single-file bundle and crash at startup,
 * so it is replaced with an inert stub instead.
 */
const stubDevtools: Bun.BunPlugin = {
  name: 'stub-react-devtools-core',
  setup(build) {
    build.onResolve({ filter: /^react-devtools-core$/ }, () => ({ path: 'react-devtools-core', namespace: 'stub' }));
    build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      contents: 'export default { initialize() {}, connectToDevTools() {} };',
      loader: 'js',
    }));
  },
};

/**
 * `jsonc-parser`'s `main` is a UMD build whose factory calls `require('./impl/format')` at run time;
 * the bundler leaves that call alone, so the Node bundle crashed at startup. Its `module` field
 * (ESM) bundles cleanly, so resolve the package there.
 */
const jsoncParserEsm: Bun.BunPlugin = {
  name: 'jsonc-parser-esm',
  setup(build) {
    build.onResolve({ filter: /^jsonc-parser$/ }, (args) => {
      const pkg = Bun.resolveSync('jsonc-parser/package.json', args.importer);
      return { path: join(dirname(pkg), 'lib/esm/main.js') };
    });
  },
};

function logBuildFailure(what: string, logs: readonly unknown[]): never {
  for (const l of logs) process.stderr.write(`${String(l)}\n`);
  throw new Error(`${what} failed`);
}

/** Bun.build rejects with an AggregateError on failure; print each message with its location. */
async function bunBuild(what: string, config: Bun.BuildConfig): Promise<Bun.BuildOutput> {
  try {
    const result = await Bun.build(config);
    if (!result.success) logBuildFailure(what, result.logs);
    return result;
  } catch (error) {
    type BuildMessage = { message?: string; position?: { file?: string; line?: number } | null };
    const errors: BuildMessage[] = (error as { errors?: BuildMessage[] }).errors ?? [{ message: String(error) }];
    logBuildFailure(
      what,
      errors.map((e) => `${e.message}${e.position?.file ? ` (${e.position.file}:${e.position.line})` : ''}`),
    );
  }
}

async function buildNpm(version: string): Promise<void> {
  const out = join(DIST, 'npm');
  rmSync(out, { recursive: true, force: true });
  await bunBuild('npm bundle', {
    entrypoints: [ENTRY],
    plugins: [stubDevtools, jsoncParserEsm],
    outdir: out,
    target: 'node',
    format: 'esm',
    // Minified and split: lazy `import()`s (providers, the agent loop) become chunks that Node only
    // parses when used, so startup reads a ~0.1 MB entry file ([SAG] rule 6, Task 2.10).
    minify: true,
    splitting: true,
    naming: { entry: 'index.js', chunk: 'chunks/[name]-[hash].[ext]', asset: 'assets/[name]-[hash].[ext]' },
    define: defines(version),
  });
  mkdirSync(join(out, 'bin'), { recursive: true });
  writeFileSync(join(out, 'bin/samcode.js'), "#!/usr/bin/env node\nimport '../index.js';\n");
  chmodSync(join(out, 'bin/samcode.js'), 0o755);
  writeFileSync(
    join(out, 'package.json'),
    `${JSON.stringify(
      {
        name: '@samcode-code/cli',
        version,
        description: 'The open-source coding agent that works with any model.',
        license: 'MIT',
        repository: { type: 'git', url: 'git+https://github.com/samcode-org/samcode.git' },
        type: 'module',
        bin: { samcode: 'bin/samcode.js' },
        files: ['index.js', 'chunks', 'assets', 'bin'],
        engines: { node: '>=22' },
      },
      null,
      2,
    )}\n`,
  );
  copyFileSync(join(ROOT, 'LICENSE'), join(out, 'LICENSE'));
  const chunks = readdirSync(join(out, 'chunks')).length;
  process.stdout.write(`npm bundle  dist/npm/index.js  ${mb(join(out, 'index.js'))} + ${chunks} lazy chunks\n`);
}

async function buildBinary(target: Target, version: string): Promise<string> {
  const outfile = join(DIST, 'bin', binaryName(target));
  await bunBuild(`binary ${target}`, {
    entrypoints: [ENTRY],
    plugins: [stubDevtools],
    format: 'esm', // top-level await in the CLI entry; ESM bytecode needs `compile`
    minify: true,
    bytecode: true,
    define: defines(version),
    compile: {
      target: `bun-${target}` as Bun.Build.CompileTarget,
      outfile,
      // Never pick up .env / bunfig.toml from the user's project folder ([S16] T4): keys come from env/keychain only.
      autoloadDotenv: false,
      autoloadBunfig: false,
    },
  });
  process.stdout.write(`binary      dist/bin/${binaryName(target)}  ${mb(outfile)}\n`);
  return outfile;
}

function run(cmd: string, args: string[], cwd: string): void {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit ${r.status})`);
}

/** Archives each binary as `samcode` / `samcode.exe` (+ LICENSE) and writes SHA256SUMS ([S06] §5). */
function archive(targets: readonly Target[]): void {
  const release = join(DIST, 'release');
  rmSync(release, { recursive: true, force: true });
  mkdirSync(release, { recursive: true });
  const sums: string[] = [];
  for (const target of targets) {
    const stage = join(DIST, 'stage', target);
    rmSync(stage, { recursive: true, force: true });
    mkdirSync(stage, { recursive: true });
    const windows = target.startsWith('windows');
    const exe = windows ? 'samcode.exe' : 'samcode';
    copyFileSync(join(DIST, 'bin', binaryName(target)), join(stage, exe));
    if (!windows) chmodSync(join(stage, exe), 0o755);
    copyFileSync(join(ROOT, 'LICENSE'), join(stage, 'LICENSE'));
    const file = `samcode-${target}.${windows ? 'zip' : 'tar.gz'}`;
    if (windows) {
      if (process.platform === 'win32') {
        run(
          'powershell',
          [
            '-NoProfile',
            '-Command',
            `Compress-Archive -Path '${exe}','LICENSE' -DestinationPath '${join(release, file)}' -Force`,
          ],
          stage,
        );
      } else {
        run('zip', ['-q', '-X', join(release, file), exe, 'LICENSE'], stage);
      }
    } else {
      run('tar', ['-czf', join(release, file), exe, 'LICENSE'], stage);
    }
    sums.push(`${sha256(join(release, file))}  ${file}`);
  }
  rmSync(join(DIST, 'stage'), { recursive: true, force: true });
  writeFileSync(join(release, 'SHA256SUMS'), `${sums.join('\n')}\n`);
  process.stdout.write(`release     dist/release/ (${targets.length} archives + SHA256SUMS)\n`);
}

function sha256(file: string): string {
  return new Bun.CryptoHasher('sha256').update(readFileSync(file)).digest('hex');
}

function mb(file: string): string {
  return `${(statSync(file).size / 1024 / 1024).toFixed(1)} MB`;
}

async function cli(): Promise<void> {
  const { values } = parseArgs({
    options: {
      all: { type: 'boolean' },
      current: { type: 'boolean' },
      targets: { type: 'string' },
      version: { type: 'string' },
      'no-npm': { type: 'boolean' },
      'npm-only': { type: 'boolean' },
    },
  });
  const version =
    values.version ??
    (JSON.parse(readFileSync(join(ROOT, 'packages/cli/package.json'), 'utf8')) as { version: string }).version;

  if (values['npm-only']) {
    await buildNpm(version);
    return;
  }

  let targets: Target[];
  if (values.all) targets = [...TARGETS];
  else if (values.targets) {
    targets = values.targets.split(',').map((t) => {
      if (!(TARGETS as readonly string[]).includes(t))
        throw new Error(`Unknown target ${t}. Known: ${TARGETS.join(', ')}`);
      return t as Target;
    });
  } else if (values.current) targets = [currentTarget()];
  else throw new Error('Pass --current, --all or --targets <list>.');

  process.stdout.write(`SamCode ${version}: building ${targets.join(', ')}\n`);
  if (!values['no-npm']) await buildNpm(version);
  if (!existsSync(join(DIST, 'bin'))) mkdirSync(join(DIST, 'bin'), { recursive: true });
  for (const t of targets) await buildBinary(t, version);
  if (!values.current) archive(targets);
}

if (import.meta.main) {
  cli().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
