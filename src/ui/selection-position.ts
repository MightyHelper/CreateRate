export function positionSelectionPopover(panel: HTMLElement, world: Element, canvas: Element, selected: string, selectedIds: ReadonlySet<string>, selectedFlowIds: ReadonlySet<string>, summaryLeft?: number) {
  if (!selectedIds.size && !selectedFlowIds.size) { panel.hidden = true; return; }
  const viewport = canvas.getBoundingClientRect();
  const visible = (rect: DOMRect | undefined) => rect && rect.right >= viewport.left && rect.left <= viewport.right
    && rect.bottom >= viewport.top && rect.top <= viewport.bottom;
  let anchor: DOMRect | undefined;
  const ids = selectedIds.size ? selectedIds : selectedFlowIds;
  const candidates = ids.has(selected) ? new Set([selected, ...ids]) : ids;
  if (selectedIds.size) {
    for (const id of candidates) {
      const rect = world.querySelector(`g[data-component="${CSS.escape(id)}"] :is(.process-body, .resource-body, .pool-body)`)?.getBoundingClientRect();
      if (rect && visible(rect)) { anchor = rect; break; }
    }
  } else {
    for (const id of candidates) {
      const path = world.querySelector<SVGPathElement>(`[data-edge="${CSS.escape(id)}"] .edge-hit`);
      const point = path && visibleFlowPoint(path, viewport);
      if (point) { anchor = new DOMRect(point.x, point.y); break; }
    }
  }
  panel.hidden = !anchor;
  if (!anchor) return;

  const gap = 12;
  const left = viewport.left + gap;
  const top = viewport.top + 72;
  const bottom = viewport.bottom - gap;
  const { offsetWidth: width, offsetHeight: height } = panel;
  const rightWithoutSummary = Math.min(summaryLeft ?? viewport.right, viewport.right) - gap;
  const fitsBesideSummary = rightWithoutSummary - left >= width;
  const right = fitsBesideSummary ? rightWithoutSummary : viewport.right - gap;
  panel.style.zIndex = summaryLeft !== undefined && !fitsBesideSummary ? "4" : "";
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
  let x = anchor.right + gap;
  let y = anchor.top;
  if (x + width > right) {
    if (anchor.left - gap - width >= left) x = anchor.left - gap - width;
    else {
      x = (anchor.left + anchor.right - width) / 2;
      y = anchor.bottom + gap + height <= bottom ? anchor.bottom + gap
        : anchor.top - gap - height >= top ? anchor.top - gap - height
          : bottom - anchor.bottom >= anchor.top - top ? bottom - height : top;
    }
  }
  panel.style.transform = `translate(${Math.round(clamp(x, left, right - width) - viewport.left)}px, ${Math.round(clamp(y, top, bottom - height) - viewport.top)}px)`;
}

function visibleFlowPoint(path: SVGPathElement, viewport: DOMRect) {
  const transform = path.getScreenCTM();
  if (!transform) return;
  const screenScaleBound = Math.hypot(transform.a, transform.b, transform.c, transform.d);
  const search = (start: number, end: number): DOMPoint | undefined => {
    const middle = (start + end) / 2;
    const point = path.getPointAtLength(middle).matrixTransform(transform);
    const distance = Math.hypot(
      Math.max(viewport.left - point.x, point.x - viewport.right, 0),
      Math.max(viewport.top - point.y, point.y - viewport.bottom, 0),
    );
    if (distance === 0) return point;
    // An arc cannot reach the viewport if its remaining length is shorter than the gap.
    const reach = (end - start) / 2 * screenScaleBound;
    if (distance > reach || reach < 0.5) return;
    return search(start, middle) ?? search(middle, end);
  };
  return search(0, path.getTotalLength());
}
