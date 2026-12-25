import { execFile, spawn, type ChildProcess } from 'node:child_process';

export type ExecFailureKind =
  | 'timeout'
  | 'permission'
  | 'missing-executable'
  | 'output-limit'
  | 'connection-refused'
  | 'invalid-option'
  | 'not-found'
  | 'exit'
  | 'other';
export interface ExecFailure {
  kind: ExecFailureKind;
  exitCode: number | null;
}
export interface ExecOptions {
  timeout?: number;
  maxBuffer?: number;
  input?: string | Buffer;
  env?: NodeJS.ProcessEnv;
  message?: string;
  onFailure?: (failure: ExecFailure) => void;
}
function failureKind(
  error: { code?: string | number; killed?: boolean },
  stderr: string,
): ExecFailureKind {
  if (error.code === 'ENOENT') return 'missing-executable';
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'output-limit';
  if (error.killed) return 'timeout';
  if (
    ['EACCES', 'EPERM'].includes(String(error.code)) ||
    /permission denied|operation not permitted|access is denied/i.test(stderr)
  )
    return 'permission';
  if (/connection refused|actively refused/i.test(stderr))
    return 'connection-refused';
  if (
    /unknown (?:flag|option)|unrecognized (?:flag|option)|flag provided but not defined/i.test(
      stderr,
    )
  )
    return 'invalid-option';
  if (/deadline exceeded|timed? out|request timeout/i.test(stderr))
    return 'timeout';
  if (/not found|no such (?:file|session|block)|does not exist/i.test(stderr))
    return 'not-found';
  return typeof error.code === 'number' ? 'exit' : 'other';
}

/** A child must never act on the pane that DeckShep itself was started from. */
const childEnvironment = (env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
  ...process.env,
  ...env,
  REX_SESSION: '',
  REX_BLOCK: '',
  REX_CLIENT: '',
});

/** Bounded, non-shell execution. Error text never includes arguments or output. */
export function exec(
  file: string,
  args: readonly string[],
  options: ExecOptions = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      [...args],
      {
        timeout: options.timeout ?? 1800,
        maxBuffer: options.maxBuffer ?? 32768,
        env: childEnvironment(options.env),
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve(stdout);
          return;
        }
        if (options.onFailure) {
          try {
            options.onFailure({
              kind: failureKind(error, stderr),
              exitCode: typeof error.code === 'number' ? error.code : null,
            });
          } catch {
            /* Optional diagnostics cannot replace the command failure. */
          }
        }
        reject(Error(options.message ?? 'Local command failed'));
      },
    );
    child.stdin?.on('error', () => {});
    if (options.input !== undefined) child.stdin?.end(options.input);
  });
}

export interface LineStream {
  /** One line of output, without its newline. A longer one is dropped whole. */
  line: (text: string) => void;
  /** Once, unless `stop` came first. */
  ended: () => void;
  maxLine: number;
}
/** Follows the output of one long-lived, non-shell reader. It gets no input,
 * its errors are discarded, and it ends with DeckShep. */
export function streamLines(
  file: string,
  args: readonly string[],
  { line, ended, maxLine }: LineStream,
): { stop: () => void } {
  const child: ChildProcess = spawn(file, [...args], {
    env: childEnvironment(),
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  // A child that never started has no ID. Node would then signal whatever its
  // unset ID names, which can be this whole process group.
  const kill = () => {
    if (child.pid !== undefined) child.kill();
  };
  let open = true,
    rest = '',
    dropping = false;
  const close = () => {
    if (!open) return false;
    open = false;
    rest = '';
    process.removeListener('exit', kill);
    // Without a reader, the next write also ends a child that ignores the signal.
    child.stdout?.destroy();
    kill();
    return true;
  };
  const end = () => {
    if (close()) ended();
  };
  process.once('exit', kill);
  child.once('error', end);
  child.once('close', end);
  // Without a free descriptor there is no pipe, and `error` follows.
  child.stdout?.on('error', end);
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop()!;
    for (const text of lines) {
      if (!open) return;
      if (!dropping && text.length <= maxLine) line(text);
      dropping = false;
    }
    if (rest.length > maxLine) dropping = true;
    if (dropping) rest = '';
  });
  return { stop: () => void close() };
}
