import { useCallback, useSyncExternalStore } from 'react';
import type { IpcEventName, IpcEvents } from '../../shared/ipc-contract';

export type Live<T> = { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; value: T };

export function liveValueOr<T>(live: Live<T>, fallback: T): T {
  return live.kind === 'ready' ? live.value : fallback;
}

type ChannelStore<T> = {
  snapshot: Live<T>;
  listeners: Set<() => void>;
  unsubscribe: (() => void) | null;
  loaded: boolean;
  pushed: boolean;
};

const LOADING: Live<never> = { kind: 'loading' };

const storesByBridge = new WeakMap<object, Map<IpcEventName, ChannelStore<unknown>>>();

function getStore<E extends IpcEventName>(event: E): ChannelStore<IpcEvents[E]> {
  const bridge = window.codevo;
  let map = storesByBridge.get(bridge);
  if (map === undefined) {
    map = new Map();
    storesByBridge.set(bridge, map);
  }
  let store = map.get(event) as ChannelStore<IpcEvents[E]> | undefined;
  if (store === undefined) {
    store = { snapshot: LOADING, listeners: new Set(), unsubscribe: null, loaded: false, pushed: false };
    map.set(event, store);
  }
  return store;
}

function notify<T>(store: ChannelStore<T>, next: Live<T>): void {
  store.snapshot = next;
  store.listeners.forEach((listener) => listener());
}

export function useLiveValue<E extends IpcEventName>(event: E, load: () => Promise<IpcEvents[E]>): Live<IpcEvents[E]> {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const store = getStore(event);
      store.listeners.add(onStoreChange);
      if (store.unsubscribe === null) {
        store.unsubscribe = window.codevo.on(event, (value) => {
          store.pushed = true;
          store.loaded = true;
          notify(store, { kind: 'ready', value });
        });
      }
      if (!store.loaded) {
        store.loaded = true;
        load().then(
          (value) => {
            if (store.pushed) {
              return;
            }
            notify(store, { kind: 'ready', value });
          },
          (error: unknown) => {
            console.error(`Loading ${event} data failed`, error);
            if (store.pushed) {
              return;
            }
            store.loaded = false;
            notify(store, { kind: 'failed' });
          },
        );
      }
      return () => {
        store.listeners.delete(onStoreChange);
        if (store.listeners.size === 0 && store.unsubscribe !== null) {
          store.unsubscribe();
          store.unsubscribe = null;
          store.loaded = false;
          store.pushed = false;
          store.snapshot = LOADING;
        }
      };
    },
    [event, load],
  );

  const getSnapshot = useCallback((): Live<IpcEvents[E]> => getStore(event).snapshot, [event]);

  return useSyncExternalStore(subscribe, getSnapshot);
}
