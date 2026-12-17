import { useCallback, useEffect, useState } from 'react';
import type { PermissionGuide } from '../../shared/permissions';
import type { Live } from '../home/live-value';
import type { PermissionsView } from './permissions-view';

const POLL_MS = 1000;

const cachedGuides = new WeakMap<object, Promise<PermissionGuide>>();

function getGuide(): Promise<PermissionGuide> {
  const bridge = window.codevo;
  let pending = cachedGuides.get(bridge);
  if (pending === undefined) {
    pending = bridge.getPermissionGuide().catch((error: unknown) => {
      cachedGuides.delete(bridge);
      throw error;
    });
    cachedGuides.set(bridge, pending);
  }
  return pending;
}

async function loadPermissions(): Promise<PermissionsView> {
  const [status, hotkeyArmed, guide] = await Promise.all([window.codevo.getPermissions(), window.codevo.isHotkeyArmed(), getGuide()]);
  return { ...status, ...guide, hotkeyArmed };
}

function samePermissions(left: PermissionsView, right: PermissionsView): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function usePermissions(): { permissions: Live<PermissionsView>; refresh: () => void } {
  const [permissions, setPermissions] = useState<Live<PermissionsView>>({ kind: 'loading' });
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((value) => value + 1), []);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = (): void => {
      if (document.visibilityState === 'hidden') {
        return;
      }
      loadPermissions().then(
        (value) => {
          if (!active) return;
          setPermissions((current) => (current.kind === 'ready' && samePermissions(current.value, value) ? current : { kind: 'ready', value }));
        },
        (error: unknown) => {
          console.error('Reading the permissions failed', error);
          if (active) {
            setPermissions((current) => (current.kind === 'failed' ? current : { kind: 'failed' }));
          }
        },
      );
      timer = setTimeout(poll, POLL_MS);
    };
    const onVisibility = (): void => {
      if (document.visibilityState !== 'hidden') {
        clearTimeout(timer);
        poll();
      }
    };
    poll();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [tick]);

  return { permissions, refresh };
}
