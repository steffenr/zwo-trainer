import { inBrowser } from 'vitepress'

/**
 * Zoomable Mermaid diagrams.
 *
 * Every rendered diagram in the docs becomes a button: clicking it (or pressing
 * Enter) opens it full screen, where it zooms with the toolbar, the mouse wheel
 * or +/-, and pans by dragging. The diagram is moved, not copied, so its
 * Mermaid styles and theme colours keep working; it goes back on close.
 */
const MIN_SCALE = 0.1
const MAX_SCALE = 6
const STEP = 1.25
const EDGE = 48

type ZoomState = { scale: number; x: number; y: number }

export function setupMermaidZoom(): void {
  if (!inBrowser) return

  let overlay: HTMLDialogElement | null = null
  let stage: HTMLElement | null = null
  let viewport: HTMLElement | null = null
  let percent: HTMLElement | null = null
  let opener: HTMLElement | null = null
  let moved: { svg: SVGSVGElement; width: string | null; height: string | null; maxWidth: string } | null = null
  let bodyOverflow: string | null = null
  let state: ZoomState = { scale: 1, x: 0, y: 0 }
  let drag: { dx: number; dy: number } | null = null

  // Mermaid renders asynchronously and re-renders on theme changes, so diagrams
  // are marked when their SVG appears; the marker survives later re-renders.
  const enhance = () => {
    document.querySelectorAll<HTMLElement>('.vp-doc .mermaid').forEach((diagram) => {
      if (diagram.closest('.mermaid-zoom-overlay') || diagram.dataset.mzReady) return
      if (!diagram.querySelector('svg')) return
      diagram.dataset.mzReady = 'true'
      diagram.tabIndex = 0
      diagram.setAttribute('role', 'button')
      diagram.setAttribute('aria-label', 'Open the diagram in the zoomed view')
    })
  }

  const apply = () => {
    if (stage) stage.style.transform = `translate(${state.x}px, ${state.y}px) scale(${state.scale})`
    if (percent) percent.textContent = `${Math.round(state.scale * 100)}%`
  }

  const zoomAt = (factor: number, cx?: number, cy?: number) => {
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, state.scale * factor))
    const k = next / state.scale
    const px = cx ?? (viewport ? viewport.clientWidth / 2 : 0)
    const py = cy ?? (viewport ? viewport.clientHeight / 2 : 0)
    state.x = px - (px - state.x) * k
    state.y = py - (py - state.y) * k
    state.scale = next
    apply()
  }

  const fit = () => {
    const svg = stage?.querySelector('svg')
    if (!svg || !viewport) return
    const width = Number(svg.getAttribute('width')) || svg.viewBox.baseVal.width || svg.getBoundingClientRect().width
    const height = Number(svg.getAttribute('height')) || svg.viewBox.baseVal.height || svg.getBoundingClientRect().height
    const scale = Math.min(1, (viewport.clientWidth - EDGE) / width, (viewport.clientHeight - EDGE) / height)
    state = {
      scale,
      x: (viewport.clientWidth - width * scale) / 2,
      y: (viewport.clientHeight - height * scale) / 2,
    }
    apply()
  }

  const build = () => {
    const dialog = document.createElement('dialog')
    dialog.className = 'mermaid-zoom-overlay'
    dialog.setAttribute('aria-label', 'Diagram')
    dialog.innerHTML = `
      <div class="mermaid-zoom-toolbar">
        <button type="button" data-zoom="out" aria-label="Zoom out">&minus;</button>
        <button type="button" data-zoom="reset" aria-label="Reset zoom"><span class="mermaid-zoom-percent">100%</span></button>
        <button type="button" data-zoom="in" aria-label="Zoom in">+</button>
        <button type="button" data-zoom="close" aria-label="Close">&#10005;</button>
      </div>
      <div class="mermaid-zoom-viewport"><div class="mermaid mermaid-zoom-stage"></div></div>
      <p class="mermaid-zoom-hint" aria-hidden="true">Scroll or +/&minus; to zoom &middot; drag to pan &middot; Esc to close</p>`
    document.body.append(dialog)

    overlay = dialog
    stage = dialog.querySelector<HTMLElement>('.mermaid-zoom-stage')
    viewport = dialog.querySelector<HTMLElement>('.mermaid-zoom-viewport')
    percent = dialog.querySelector<HTMLElement>('.mermaid-zoom-percent')
    const vp = viewport as HTMLElement

    dialog.addEventListener('click', (event) => {
      const action = (event.target as Element).closest<HTMLElement>('[data-zoom]')?.dataset.zoom
      if (action === 'in') zoomAt(STEP)
      else if (action === 'out') zoomAt(1 / STEP)
      else if (action === 'reset') fit()
      else if (action === 'close') dialog.close()
    })

    vp.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault()
        const rect = vp.getBoundingClientRect()
        const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1)
        zoomAt(Math.exp(-delta * 0.0015), event.clientX - rect.left, event.clientY - rect.top)
      },
      { passive: false },
    )

    vp.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return
      const rect = vp.getBoundingClientRect()
      drag = { dx: event.clientX - rect.left - state.x, dy: event.clientY - rect.top - state.y }
      vp.setPointerCapture(event.pointerId)
      vp.classList.add('is-dragging')
    })
    vp.addEventListener('pointermove', (event) => {
      if (!drag) return
      const rect = vp.getBoundingClientRect()
      state.x = event.clientX - rect.left - drag.dx
      state.y = event.clientY - rect.top - drag.dy
      apply()
    })
    const endDrag = (event: PointerEvent) => {
      if (!drag) return
      drag = null
      vp.classList.remove('is-dragging')
      if (vp.hasPointerCapture(event.pointerId)) vp.releasePointerCapture(event.pointerId)
    }
    vp.addEventListener('pointerup', endDrag)
    vp.addEventListener('pointercancel', endDrag)
    vp.addEventListener('dblclick', fit)

    dialog.addEventListener('keydown', (event) => {
      if (!dialog.open) return
      const key = event.key
      if (key === '+' || key === '=') {
        zoomAt(STEP)
      } else if (key === '-' || key === '_') {
        zoomAt(1 / STEP)
      } else if (key === '0') {
        fit()
      } else if (key.startsWith('Arrow')) {
        const step = event.shiftKey ? 120 : 40
        if (key === 'ArrowLeft') state.x += step
        else if (key === 'ArrowRight') state.x -= step
        else if (key === 'ArrowUp') state.y += step
        else if (key === 'ArrowDown') state.y -= step
        apply()
      } else {
        return
      }
      event.preventDefault()
    })

    dialog.addEventListener('close', () => {
      if (bodyOverflow !== null) {
        document.body.style.overflow = bodyOverflow
        bodyOverflow = null
      }
      const svg = stage?.querySelector('svg')
      // Put the diagram back where it came from, unless the page re-rendered
      // it (or navigated away) while the overlay was open.
      if (svg && moved && opener?.isConnected && !opener.querySelector('svg')) {
        if (moved.width === null) moved.svg.removeAttribute('width')
        else moved.svg.setAttribute('width', moved.width)
        if (moved.height === null) moved.svg.removeAttribute('height')
        else moved.svg.setAttribute('height', moved.height)
        moved.svg.style.maxWidth = moved.maxWidth
        opener.append(svg)
      }
      moved = null
      stage?.replaceChildren()
      drag = null
      if (opener?.isConnected) opener.focus({ preventScroll: true })
      opener = null
    })
  }

  const open = (diagram: HTMLElement) => {
    const source = diagram.querySelector('svg')
    if (!source || overlay?.open) return
    if (!overlay) build()
    if (!overlay || !stage) return

    const box = source.viewBox?.baseVal
    const rect = source.getBoundingClientRect()
    const width = box?.width || rect.width
    const height = box?.height || rect.height
    moved = { svg: source, width: source.getAttribute('width'), height: source.getAttribute('height'), maxWidth: source.style.maxWidth }
    source.style.maxWidth = 'none'
    source.setAttribute('width', String(width))
    source.setAttribute('height', String(height))
    stage.replaceChildren(source)

    opener = diagram
    overlay.showModal()
    // Body, not <html>: the Mermaid plugin watches <html> attributes and would
    // re-render every diagram (and the one in the dialog) on any change.
    bodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    fit()
    overlay.querySelector<HTMLElement>('[data-zoom="close"]')?.focus()
  }

  document.addEventListener('click', (event) => {
    const diagram = (event.target as Element | null)?.closest<HTMLElement>('.mermaid')
    if (!diagram || diagram.closest('.mermaid-zoom-overlay') || !diagram.querySelector('svg')) return
    open(diagram)
  })

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    if (overlay?.open) return
    const active = document.activeElement
    const diagram = active instanceof Element ? active.closest<HTMLElement>('.mermaid') : null
    if (!diagram) return
    event.preventDefault()
    open(diagram)
  })

  window.addEventListener('popstate', () => {
    if (overlay?.open) overlay.close()
  })

  new MutationObserver(enhance).observe(document.body, { childList: true, subtree: true })
  enhance()
}
