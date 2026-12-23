/** The Servicios list of a device with both systems: its panels under a GNU/Linux heading and a Windows one. */
import { subnav } from './forms.ts';
import { t } from '../i18n/t.ts';
import type { SubnavItem } from './forms.ts';
import { panelGroups } from '../net/pkg-units.ts';
import type { AppsDevice } from '../net/device-apps.ts';

const SYSTEM_NAME = { linux: 'GNU/Linux', windows: 'Windows' } as const;

export function systemSubnav(d: AppsDevice, items: readonly SubnavItem[]): HTMLElement {
  // 0.130.0: the configuration files and the logs close the list, after both systems' panels.
  const isTail = (i: SubnavItem): boolean => TAIL.includes(i.id);
  const head = items.filter((i) => !isTail(i));
  const tail = items.filter(isTail);
  const groups = panelGroups(d, head.map((i) => i.id));
  if (!groups) return subnav([...head, ...tail]);
  const grouped = groups.flatMap(([os, ids]) => head.filter((i) => ids.includes(i.id)).map((i) => ({ ...i, group: SYSTEM_NAME[os] })));
  return subnav([...grouped, ...tail.map((i) => ({ ...i, group: t('srv.groupTail') }))]);
}

const TAIL: readonly string[] = ['files', 'log'];
