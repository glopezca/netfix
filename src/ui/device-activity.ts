/**
 * 0.113.0: what a device runs, drawn over its icon on the canvas — a program running (a twinkling ▶) or paused (a still
 * ⏸). An extension says it for its devices (a program left running in a terminal of its own, say); the canvas asks on
 * every redraw, which in real time is every tick.
 */
import type { NetDevice } from '../net/network.ts';

export type DeviceActivity = 'running' | 'paused';
export type DeviceActivitySource = (device: NetDevice) => DeviceActivity | null;

const sources: DeviceActivitySource[] = [];

export function registerDeviceActivity(source: DeviceActivitySource): void {
  sources.push(source);
}

/** The device's activity: running if any source says so, else paused if one does, else none. */
export function deviceActivity(device: NetDevice): DeviceActivity | null {
  let found: DeviceActivity | null = null;
  for (const source of sources) {
    const a = source(device);
    if (a === 'running') return a;
    found ??= a;
  }
  return found;
}
