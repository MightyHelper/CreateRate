import type { Resource } from "../core/index.ts";
import { renderResourceIcon } from "./canvas.ts";
import { $, escapeHtml } from "./editor-dom.ts";
import { canvasState } from "./editor-render.ts";

export function bindTagPreview() {
  const tagPreview = $("#tag-preview");
  let tagPreviewIdentity = "";
  let tagPreviewHideTimer = 0;
  document.addEventListener("pointerover", (event) => {
    const target = (event.target as Element).closest<HTMLElement>("[data-tag-alternatives]");
    if (!target) return;
    window.clearTimeout(tagPreviewHideTimer);
    const tagId = target.dataset.tagId;
    const type = target.dataset.tagType === "fluid" ? "fluid" : "item";
    let alternatives: unknown;
    try { alternatives = JSON.parse(target.dataset.tagAlternatives ?? "[]"); } catch { return; }
    if (!tagId || !Array.isArray(alternatives) || !alternatives.every((id) => typeof id === "string")) return;
    const identity = `${type}:${tagId}:${alternatives.join("|")}`;
    if (identity !== tagPreviewIdentity) {
      tagPreviewIdentity = identity;
      tagPreview.innerHTML = `<strong class="tag-preview-title">${escapeHtml(tagId)} · ${alternatives.length} matching resources</strong><div class="tag-preview-items">${alternatives.map((id) => {
        const resource = { type, id } as Resource;
        const icon = renderResourceIcon(resource, canvasState(), 28);
        return `<span class="tag-preview-item" title="${escapeHtml(id)}"><span class="tag-preview-icon">${icon ? `<svg viewBox="0 0 28 28">${icon}</svg>` : `<span class="tag-preview-fallback">${escapeHtml(tagFallback(id))}</span>`}</span><span>${escapeHtml(id)}</span></span>`;
      }).join("")}</div>`;
    }
    if (!tagPreview.matches(":popover-open")) tagPreview.showPopover();
    tagPreview.setAttribute("aria-hidden", "false");
    positionTagPreview(event);
  });
  document.addEventListener("pointermove", (event) => {
    if (tagPreview.matches(":popover-open")) positionTagPreview(event);
  });
  document.addEventListener("pointerout", (event) => {
    const target = (event.target as Element).closest<HTMLElement>("[data-tag-alternatives]");
    if (!target) return;
    if (event.relatedTarget instanceof Element && target.contains(event.relatedTarget)) return;
    window.clearTimeout(tagPreviewHideTimer);
    tagPreviewHideTimer = window.setTimeout(() => {
      if (tagPreview.matches(":popover-open")) tagPreview.hidePopover();
      tagPreview.setAttribute("aria-hidden", "true");
      tagPreviewIdentity = "";
    }, 80);
  });
  function tagFallback(id: string): string { return id.split(":").at(-1)?.slice(0, 3).toUpperCase() ?? "?"; }
  function positionTagPreview(event: PointerEvent) {
    const margin = 10, gap = 14;
    const bounds = tagPreview.getBoundingClientRect();
    const left = event.clientX + gap + bounds.width <= window.innerWidth - margin ? event.clientX + gap : event.clientX - gap - bounds.width;
    const top = event.clientY + gap + bounds.height <= window.innerHeight - margin ? event.clientY + gap : event.clientY - gap - bounds.height;
    tagPreview.style.left = `${Math.max(margin, Math.min(left, window.innerWidth - bounds.width - margin))}px`;
    tagPreview.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - bounds.height - margin))}px`;
  }
}
