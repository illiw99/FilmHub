"use client";
import { useLayoutEffect, type RefObject } from "react";

// Move only the inner list: scrollIntoView would also push the player off screen.
export function usePlaylistPosition(
  list: RefObject<HTMLElement | null>,
  active: RefObject<HTMLElement | null>,
  id: string | undefined,
  index: number,
  position?: RefObject<number>,
) {
  useLayoutEffect(() => {
    const container = list.current;
    const row = active.current;
    if (!container || !row) return;
    if (position) container.scrollTop = position.current;
    function reveal() {
      if (!container || !row || !container.clientHeight) return;
      const frame = container.getBoundingClientRect();
      const bounds = row.getBoundingClientRect();
      const header = container.querySelector("thead")?.getBoundingClientRect().height ?? 0;
      const top = frame.top + container.clientTop + header;
      const bottom = frame.top + container.clientTop + container.clientHeight;
      if (bounds.top < top) container.scrollTop += bounds.top - top;
      else if (bounds.bottom > bottom) container.scrollTop += bounds.bottom - bottom;
    }
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(container);
    observer.observe(row);
    return () => observer.disconnect();
  }, [list, active, id, index, position]);
}
