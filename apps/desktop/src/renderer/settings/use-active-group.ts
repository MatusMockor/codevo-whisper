import { useEffect, useState, type RefObject } from 'react';
import { pickActiveGroup, type GroupPosition } from './active-group';
import type { SettingsGroupId } from './settings-catalog';

const SPY_LINE = 96;

const END_SLACK = 2;

function groupPositions(root: HTMLElement): GroupPosition<SettingsGroupId>[] {
  return [...root.querySelectorAll<HTMLElement>('.set-group[data-section]')]
    .filter((element) => !element.hidden)
    .map((element) => ({ id: element.dataset.section as SettingsGroupId, top: element.getBoundingClientRect().top }));
}

export function useActiveGroup(root: RefObject<HTMLElement | null>, revision: string): SettingsGroupId | null {
  const [active, setActive] = useState<SettingsGroupId | null>(null);
  useEffect(() => {
    const element = root.current;
    const scroller = element?.closest<HTMLElement>('.panel');
    if (element === null || element === undefined || scroller === null || scroller === undefined) {
      return;
    }
    let raf = 0;
    const update = (): void => {
      raf = 0;
      const atEnd = scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - END_SLACK;
      const next = pickActiveGroup(groupPositions(element), scroller.getBoundingClientRect().top + SPY_LINE, atEnd);
      setActive((current) => (current === next ? current : next));
    };
    const onScroll = (): void => {
      if (raf === 0) {
        raf = requestAnimationFrame(update);
      }
    };
    update();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (raf !== 0) {
        cancelAnimationFrame(raf);
      }
    };
  }, [root, revision]);
  return active;
}
