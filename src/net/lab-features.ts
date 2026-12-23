/**
 * Per-lab device features (Configuración → Laboratorio actual): which settings each kind of device shows. «Equipo»
 * (host name) and «Interfaces» are always there. Saved with the topology, only as differences from the defaults.
 */
import type { DeviceKind } from './topology.ts';
import { BUILTIN_DEVICE_KINDS, isBuiltinKind, type BuiltinDeviceKind } from './device-kinds.ts';

/**
 * The service panels of a Server or Linux router, each switched on its own. Samba is a lab feature of PCs too, but its
 * box in a device follows the samba package (apt or the box install it), not the device's list of panels; the Windows
 * sharing («winshare», PC and Server) follows its own box (win-shares.ts).
 */
export const SERVICE_IDS = ['ssh', 'dhcp', 'dns', 'http', 'mail', 'files', 'log'] as const;
export const FEATURE_IDS = ['ip', 'apps', 'browser', 'sftp', 'explorer', ...SERVICE_IDS, 'samba', 'winshare', 'sysctl', 'firewall', 'vpn', 'cli', 'web', 'linux', 'windows'] as const;
export type FeatureId = (typeof FEATURE_IDS)[number];
export type LabFeatures = Readonly<Partial<Record<DeviceKind, readonly FeatureId[]>>>;

/** What can be switched on each kind, in the order the settings list them. */
export const FEATURES_BY_KIND: Readonly<Record<BuiltinDeviceKind, readonly FeatureId[]>> = {
  pc: ['ip', 'apps', 'samba', 'winshare', 'linux', 'windows'],
  server: ['ip', ...SERVICE_IDS, 'samba', 'winshare', 'sysctl', 'firewall', 'linux', 'windows'],
  linuxrouter: ['sysctl', 'firewall', 'vpn', ...SERVICE_IDS, 'samba', 'winshare', 'linux', 'windows'],
  router: ['cli', 'web'],
  switch: ['cli', 'web'],
  cloud: [],
};
/** A registered kind (net/device-kinds.ts) has no features to switch. */
const catalogue = (kind: DeviceKind): readonly FeatureId[] => (isBuiltinKind(kind) ? FEATURES_BY_KIND[kind] : []);

/** On by default, except the Linux router's Windows terminal (each device then decides: device-apps.ts). */
const DEFAULT_OFF: Readonly<Partial<Record<DeviceKind, readonly FeatureId[]>>> = {
  linuxrouter: ['windows'],
};

const KINDS = BUILTIN_DEVICE_KINDS;

function defaults(kind: DeviceKind): FeatureId[] {
  return catalogue(kind).filter((f) => !(DEFAULT_OFF[kind] ?? []).includes(f));
}

/** A longer list in a file is not a list of features (each kind has at most a handful). */
const MAX_LIST = 64;

function sameAsDefault(kind: DeviceKind, list: readonly FeatureId[]): boolean {
  const d = defaults(kind);
  return list.length === d.length && list.every((f, i) => f === d[i]);
}

/** The features on for a kind, in catalogue order. */
export function featuresOf(features: LabFeatures, kind: DeviceKind): readonly FeatureId[] {
  return features[kind] ?? defaults(kind);
}

export function featureOn(features: LabFeatures, kind: DeviceKind, id: FeatureId): boolean {
  return featuresOf(features, kind).includes(id);
}

/** A copy with one feature switched; a kind back to its defaults is left out. */
export function setFeature(features: LabFeatures, kind: DeviceKind, id: FeatureId, on: boolean): LabFeatures {
  if (!catalogue(kind).includes(id)) return features;
  const current = new Set(featuresOf(features, kind));
  if (on) current.add(id);
  else current.delete(id);
  const next = catalogue(kind).filter((f) => current.has(f));
  const rest = Object.fromEntries(Object.entries(features).filter(([k]) => k !== kind)) as LabFeatures;
  return sameAsDefault(kind, next) ? rest : { ...rest, [kind]: next };
}

/** A feature on (a list saved before it existed) or off for every kind that has it. */
function switchAll(features: LabFeatures, id: FeatureId, on: boolean): LabFeatures {
  return KINDS.filter((k) => catalogue(k).includes(id)).reduce((f, k) => setFeature(f, k, id, on), features);
}

/** The `features` of a topology file (untrusted): known kinds, known features of that kind, no repeats. */
const isService = (f: FeatureId): boolean => (SERVICE_IDS as readonly string[]).includes(f);

export function parseFeatures(data: unknown): LabFeatures {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return {};
  const out: Partial<Record<DeviceKind, readonly FeatureId[]>> = {};
  for (const kind of KINDS) {
    const list: unknown = (data as Record<string, unknown>)[kind];
    if (!Array.isArray(list) || list.length > MAX_LIST) continue;
    /** Up to v0.24.0 one «services» switch stood for every service panel. */
    const legacy = list.includes('services');
    const on = catalogue(kind).filter((f) => list.includes(f) || (legacy && isService(f)));
    if (!sameAsDefault(kind, on)) out[kind] = on;
  }
  return out;
}

/** The `featuresV` of a file whose lists know Samba (2, v0.35), the Windows sharing (3, v0.37) and its router box (4, v0.39). */
export const FEATURES_V = 4;
const SAMBA_V = 2;
const WINSHARE_V = 3;

/**
 * The lab settings of a file. A list never names a feature that did not exist yet when it was saved: Samba (before
 * v0.35) and the Windows sharing (before v0.37) stay on, unless the file says «sambaOff» (v0.34's single switch), which
 * turns Samba off for every kind.
 */
export function fileFeatures(data: unknown, version: unknown, sambaOff: unknown): LabFeatures {
  const parsed = parseFeatures(data);
  const v = typeof version === 'number' ? version : 0;
  const withSamba = v >= SAMBA_V ? parsed : switchAll(parsed, 'samba', true);
  const withShare = v >= WINSHARE_V ? withSamba : switchAll(withSamba, 'winshare', true);
  const known = v >= FEATURES_V ? withShare : setFeature(withShare, 'linuxrouter', 'winshare', true);
  return sambaOff === true ? switchAll(known, 'samba', false) : known;
}
