/**
 * nc's data modes (0.109.0), over Netfix's TCP of one message and its reply per connection: `nc HOST PORT` sends its
 * standard input and prints the reply; `nc -l [-k] [-p] PORT` waits for a connection (in a terminal, until Ctrl+C or
 * -w), prints what it brings and answers with its own standard input (a file or a pipe; nothing from a terminal).
 * -k keeps listening. Scripts build chats and services on them, as with netcat-openbsd.
 */
import type { Ctx, Gen } from '../bash/types.ts';
import type { Host } from '../devices/host.ts';
import { waitFor } from '../net/live-wait.ts';
import { stepsIn } from './live-steps.ts';
import { programNet, type NetError } from './program-net.ts';

const DEFAULT_SEND_MS = 5000;
/** Without -w, a listener waits a day of simulated time (Ctrl+C ends it before). */
const LISTEN_MS = 86_400_000;
const MESSAGES: Readonly<Record<NetError, string>> = { refused: 'failed: Connection refused', unreachable: 'failed: No route to host', timeout: 'timed out: Operation now in progress', unresolved: '' };

export interface NcOptions {
  readonly listen: boolean;
  readonly keep: boolean;
  readonly timeoutMs: number | null;
  readonly operands: readonly string[];
}

/** Standard input as the message or the reply: nothing when it is the terminal (it is not waited for). */
function* input(ctx: Ctx): Gen<string> {
  return ctx.fds.get(0)?.read?.kind === 'tty' ? '' : yield* ctx.readAll();
}

/** nc HOST PORT: the message goes, the reply is printed. */
export function* ncSend(host: Host, ctx: Ctx, o: NcOptions): Gen<number> {
  const [target = '', portText = ''] = o.operands;
  const port = Number(portText);
  const text = yield* input(ctx);
  const r = programNet(host, 'nc').send(target, port, text, o.timeoutMs ?? DEFAULT_SEND_MS);
  if ('reply' in r) {
    ctx.out(r.reply);
    return 0;
  }
  ctx.err(r.error === 'unresolved' ? `nc: getaddrinfo for host "${target}" port ${port}: Name or service not known\n` : `nc: connect to ${target} port ${port} (tcp) ${MESSAGES[r.error]}\n`);
  return 1;
}

/** nc -l PORT: each connection's text is printed and answered with standard input. */
export function* ncListen(host: Host, ctx: Ctx, o: NcOptions): Gen<number> {
  const port = Number(o.operands[o.operands.length - 1]);
  if (!(port > 0 && port < 65536)) { ctx.err('nc: missing port number\n'); return 1; }
  const reply = yield* input(ctx);
  const net = programNet(host, 'nc');
  const got: string[] = [];
  if (!net.listen(port, (text) => { got.push(text); return reply; })) {
    ctx.err(port < 1024 ? 'nc: Permission denied\n' : 'nc: Address already in use\n');
    return 1;
  }
  let ended = false; // after Ctrl+C a live wait still polls: it stops when nc has ended
  try {
    let shown = 0;
    do {
      yield* stepsIn(host.hooks, waitFor(() => ended || got.length > shown, o.timeoutMs ?? LISTEN_MS), ctx.sh.liveWaits, true);
      if (got.length === shown) return 1; // -w passed with no connection
      for (; shown < got.length; shown++) ctx.out(got[shown] ?? '');
    } while (o.keep);
    return 0;
  } finally {
    ended = true;
    net.unlisten(port);
  }
}
