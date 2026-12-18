export function positionSelectionPopover(panel: HTMLElement, world: Element, canvas: Element, selected: string, selectedIds: ReadonlySet<string>, selectedFlowIds: ReadonlySet<string>) {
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
      const path = world.querySelector<SVGPathElement>(`[data-edge="${CSS.escape(id)}"] .edge`);
      const transform = path?.getScreenCTM();
      if (!path || !transform) continue;
      const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(transform);
      const rect = new DOMRect(point.x, point.y);
      if (visible(rect)) { anchor = rect; break; }
    }
  }
  panel.hidden = !anchor;
  if (!anchor) return;

  const gap = 12;
  const left = viewport.left + gap;
  const top = viewport.top + 72;
  const right = viewport.right - gap;
  const bottom = viewport.bottom - gap;
  const { offsetWidth: width, offsetHeight: height } = panel;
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
