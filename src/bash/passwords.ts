/**
 * An account's password (0.107.0): /etc/shadow's hash when the system has one (passwd, an extension's useradd), else
 * the host's own (the console account, an SSH account).
 */
import type { HostEnv } from './types.ts';

/** Whether sudo, su and polkit ask `name` for a password. */
export function hasPassword(env: HostEnv, name: string): boolean {
  return env.checkPassword?.(name, '') !== undefined || env.password?.(name) !== undefined;
}

export function passwordMatches(env: HostEnv, name: string, typed: string): boolean {
  const system = env.checkPassword?.(name, typed);
  if (system !== undefined) return system;
  const expected = env.password?.(name);
  return expected !== undefined && typed === expected;
}
