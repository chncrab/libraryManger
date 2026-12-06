import { useEffect, useRef } from 'react'
import { loadJson, saveJson } from '../store'

const MIN_SCALE = 1
const MAX_SCALE = 3
const ZOOM_SENSITIVITY = 0.0015
const ANIMATION_MS = 200
const EASE = 'cubic-bezier(0.22, 0.61, 0.36, 1)'
const MIN_SHIFT_PX = 0.5

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function readStoredScale(storageKey: string): number {
  const saved = loadJson<unknown>(storageKey, MIN_SCALE)
  return typeof saved === 'number' && Number.isFinite(saved)
    ? clamp(saved, MIN_SCALE, MAX_SCALE)
    : MIN_SCALE
}

function normalizeWheelDelta(event: WheelEvent): number {
  if (event.deltaMode === 1) return event.deltaY * 16
  if (event.deltaMode === 2) return event.deltaY * 400
  return event.deltaY
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function toElements(children: HTMLCollection): HTMLElement[] {
  return Array.from(children).filter((child): child is HTMLElement => child instanceof HTMLElement)
}

export function useShelfZoom(baseWidth: number, storageKey = 'shelfZoom') {
  const shelfRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const shelf = shelfRef.current
    if (!shelf || !(baseWidth > 0)) return

    const target = (shelf.closest('.scroll') as HTMLElement | null) ?? shelf
    let scale = readStoredScale(storageKey)
    if (scale !== MIN_SCALE) {
      const width = clamp(baseWidth * scale, baseWidth * MIN_SCALE, baseWidth * MAX_SCALE)
      shelf.style.setProperty('--shelf-track', `${width}px`)
    }
    const tracked = new Set<Animation>()

    const cancelAnimations = () => {
      for (const animation of tracked) animation.cancel()
      tracked.clear()
    }

    const animateBack = (children: HTMLElement[], before: DOMRect[]) => {
      // Force the new layout before measuring the post-resize positions.
      void shelf.offsetWidth

      children.forEach((element, index) => {
        const after = element.getBoundingClientRect()
        const previous = before[index]
        if (!previous) return

        const dx = previous.left - after.left
        const dy = previous.top - after.top
        if (Math.abs(dx) < MIN_SHIFT_PX && Math.abs(dy) < MIN_SHIFT_PX) return
        const base = element.style.transform
        const from = `translate(${dx}px, ${dy}px)${base ? ` ${base}` : ''}`
        const to = base || 'none'

        const animation = element.animate(
          [
            { transform: from },
            { transform: to },
          ],
          { duration: ANIMATION_MS, easing: EASE, fill: 'none' },
        )

        tracked.add(animation)
        animation.onfinish = () => tracked.delete(animation)
      })
    }

    const applyScale = (nextScale: number) => {
      const children = prefersReducedMotion() ? [] : toElements(shelf.children)
      // Screen positions are read while the previous animations are still live,
      // so the visual state is continuous across rapid re-targeting.
      const before = children.map((element) => element.getBoundingClientRect())

      cancelAnimations()

      const width = clamp(baseWidth * nextScale, baseWidth * MIN_SCALE, baseWidth * MAX_SCALE)
      shelf.style.setProperty('--shelf-track', `${width}px`)

      if (children.length) animateBack(children, before)
    }

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return
      event.preventDefault()

      const factor = Math.exp(-normalizeWheelDelta(event) * ZOOM_SENSITIVITY)
      const nextScale = clamp(scale * factor, MIN_SCALE, MAX_SCALE)
      if (nextScale === scale) return

      scale = nextScale
      saveJson(storageKey, nextScale)
      applyScale(nextScale)
    }

    target.addEventListener('wheel', onWheel, { passive: false })

    return () => {
      target.removeEventListener('wheel', onWheel)
      cancelAnimations()
    }
  }, [baseWidth, storageKey])

  return shelfRef
}
