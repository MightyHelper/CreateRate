import { potionMixName } from "./recipe-name.ts";

export type Point = { x: number; y: number };

export const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

export const svg = $("#plant-canvas");

export const marquee = document.querySelector<SVGRectElement>("#marquee")!;

export const world = $("#world");

export const interactionPreview = $("#interaction-preview");

export const menuToggle = $("#menu-toggle");

export const menuItems = $("#canvas-menu-items");

export function short(id: string): string { return potionMixName(id) ?? id.split(":").at(-1)!.replaceAll("_", " "); }

export function nextId(prefix: string): string {
  const id = typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${id}`;
}

export function setStatus(message: string) { $("#status").textContent = message; }

export function escapeHtml(value: string): string { return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!); }
