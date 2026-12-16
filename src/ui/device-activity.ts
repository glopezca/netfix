/**
 * 0.113.0: what a device runs, drawn over its icon on the canvas — a program running (a twinkling ▶) or paused (a still
 * ⏸). An extension says it for its devices (a program left running in a terminal of its own, say); the canvas asks on
 * every redraw, which in real time is every tick. 0.114.0: `registerDeviceRuns` gives the programs themselves, which the
 * canvas marks and the device's menu pauses, resumes and stops (Netfix's own terminals are one such source).
 */
import type { NetDevice } from '../net/network.ts';

export type DeviceActivity = 'running' | 'paused';
export type DeviceActivitySource = (device: NetDevice) => DeviceActivity | null;

const sources: DeviceActivitySource[] = [];

/**
 * 0.114.0: a program on a device: its state (null: ended), pausing it (absent, or `canPause` false: it cannot be now —
 * cmd.exe's, a live ping) and Ctrl+C.
 */
export interface DeviceRun {
  state(): DeviceActivity | null;
  setPaused?(on: boolean): void;
  canPause?(): boolean;
  stop(): void;
}
export type DeviceRunsSource = (device: NetDevice) => readonly DeviceRun[];

const runSources: DeviceRunsSource[] = [];

export function registerDeviceRuns(source: DeviceRunsSource): void {
  runSources.push(source);
}

/** The device's programs running or paused. */
export function deviceRuns(device: NetDevice): DeviceRun[] {
  return runSources.flatMap((s) => s(device)).filter((r) => r.state() !== null);
}

export function registerDeviceActivity(source: DeviceActivitySource): void {
  sources.push(source);
}

/** The device's activity: running if any source says so, else paused if one does, else none. */
export function deviceActivity(device: NetDevice): DeviceActivity | null {
  let found: DeviceActivity | null = null;
  for (const run of deviceRuns(device)) {
    const a = run.state();
    if (a === 'running') return a;
    found ??= a;
  }
  for (const source of sources) {
    const a = source(device);
    if (a === 'running') return a;
    found ??= a;
  }
  return found;
}
