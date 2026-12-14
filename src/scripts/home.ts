/*
 * In motion, everything visual is a function of one number, the scroll
 * position: each frame, the chapters' text and the particle scene are set
 * from it, in a single loop that also drives the smooth scrolling.
 */
import Lenis from 'lenis'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import type { CosmosFrame } from './cosmos'
import { placeBeats, readBeats, readPassages, type Beat } from './page/beats'
import { curtainCovered, liftArrivalCurtain } from './page/curtain'
import { reducedMotion, root } from './page/env'
import { warmImages } from './page/images'
import { layoutHeld, onRelayout } from './page/layout'
import { initializeDisclosures, initializeShowMore } from './page/lists'
import { initializeNavigation, landOnArrival } from './page/navigation'
import { initializePreview } from './page/preview'
import { initializeFilters, initializePublicationHover } from './page/publications'
import { introduceName, revealOnScroll, settleInView } from './page/reveal'

gsap.registerPlugin(ScrollTrigger)

/* -------------------------------------------------------------------------- */
/* Chapters: sticky, scroll-scrubbed scenes over the particle canvas.          */
/* -------------------------------------------------------------------------- */

interface Chapter {
	element: HTMLElement
	name: string
	start: number
	height: number
	/** Scroll distance while the stage is pinned */
	length: number
	/** Text choreography, set from the chapter's progress. */
	beats: Beat[]
}

const clamp = (value: number) => Math.min(Math.max(value, 0), 1)
/** Maps `value` from [a, b] onto [0, 1], clamped. */
const span = (value: number, a: number, b: number) => clamp((value - a) / (b - a))

/** Use the same track in both modes, including when mobile browser chrome collapses. */
function pinnedLength(chapter: HTMLElement) {
	const stage = chapter.firstElementChild as HTMLElement
	return Math.max(chapter.offsetHeight - stage.offsetHeight, 1)
}

/** Each sticky stage holds a single still. Scroll selects the passage, and a
 * short opacity fade finishes even if the reader stops right on the cue. */
function initializeStills() {
	root.classList.add('js', 'stills')
	const chapters = Array.from(document.querySelectorAll<HTMLElement>('[data-chapter]'), (element) => {
		const image = new Image()
		image.alt = ''
		image.className = 'chapter__still'
		if (element.id === 'top') image.fetchPriority = 'high'
		image.src = `/stills/${element.dataset.chapter}.webp`
		element.querySelector('.chapter__stage')!.prepend(image)
		return { element, image, passages: readPassages(element), start: 0, height: 0, length: 1 }
	})

	const nav = document.querySelector<HTMLElement>('.nav')!
	let previousY = window.scrollY
	function update(instant = false) {
		const y = window.scrollY
		const height = nav.offsetHeight
		// Direct links and large jumps land on the destination immediately.
		const fade = !instant && Math.abs(y - previousY) < window.innerHeight / 2
		previousY = y
		let night = false
		let crossing = false
		for (const chapter of chapters) {
			const top = chapter.start - y
			const bottom = top + chapter.height
			const p = clamp(-top / chapter.length)
			for (const { element, enter, exit } of chapter.passages) {
				const inactive = p < enter || (exit < 1 && p >= exit)
				if (!fade) element.classList.remove('fade')
				if (element.inert === inactive) continue
				if (fade) element.classList.add('fade')
				element.inert = inactive
			}
			if (top >= height || bottom <= 0) continue
			night = true
			crossing = top > 0 || bottom < height
			if (crossing) {
				nav.style.setProperty('--night-top', `${Math.max(0, top)}px`)
				nav.style.setProperty('--night-bottom', `${Math.min(height, bottom)}px`)
			}
		}
		root.classList.toggle('on-paper', !night)
		nav.classList.toggle('crossing', crossing)
	}
	const place = () => {
		for (const chapter of chapters) {
			const rect = chapter.element.getBoundingClientRect()
			chapter.start = rect.top + window.scrollY
			chapter.height = rect.height
			chapter.length = pinnedLength(chapter.element)
		}
		update(true)
	}
	const relayout = () => {
		place()
		ScrollTrigger.refresh()
	}
	place()
	window.addEventListener('scroll', () => update(), { passive: true })
	onRelayout(relayout)
	new ResizeObserver(relayout).observe(document.body)

	const ready = Promise.allSettled([document.fonts.ready, ...chapters.map(({ image }) => image.decode())])
	liftArrivalCurtain(ready, null, () => {
		landOnArrival(null)
		place()
	})
	// A link can both expand a list and jump to a chapter before the next
	// scroll event. Place the destination synchronously, before it can paint.
	initializeNavigation(null, place)
}

async function initializeAnimation() {
	// Keep Three.js and the particle data out of the still edition entirely.
	// If the renderer chunk fails, retain the normal text-only fallback.
	const renderer = await import('./cosmos').catch(() => null)
	const canvas = document.querySelector<HTMLCanvasElement>('canvas.cosmos')
	const cosmos = canvas && renderer ? renderer.createCosmos(canvas) : null
	if (!cosmos) root.classList.add('no-webgl')

	const chapters: Chapter[] = Array.from(
		document.querySelectorAll<HTMLElement>('[data-chapter]'),
		(element) => ({
			element,
			name: element.dataset.chapter ?? '',
			start: 0,
			height: 0,
			length: 1,
			beats: readBeats(element),
		})
	)
	root.classList.add('js')
	const byName = (name: string) => chapters.find((c) => c.name === name)
	const cosmosChapter = byName('cosmos')
	const earth = byName('earth')
	const ground = byName('ground')
	const moon = byName('moon')
	const home = byName('home')

	let dirty = true
	const invalidate = () => { dirty = true }
	window.addEventListener('resize', invalidate)
	canvas?.addEventListener('webglcontextrestored', invalidate)

	const measure = () => {
		invalidate()
		chapters.forEach((chapter) => {
			chapter.start = chapter.element.getBoundingClientRect().top + window.scrollY
			chapter.height = chapter.element.offsetHeight
			chapter.length = pinnedLength(chapter.element)
		})
	}
	measure()
	const relayout = () => {
		measure()
		cosmos?.resize()
		ScrollTrigger.refresh()
	}
	onRelayout(relayout)
	new ResizeObserver(() => {
		if (!layoutHeld()) relayout()
	}).observe(document.body)

	const progress = (chapter: Chapter | undefined, y: number) =>
		chapter ? clamp((y - chapter.start) / chapter.length) : 0

	/** The whole scene as a pure function of scroll position. */
	const frame: CosmosFrame = { intro: 0, stage: 0, earthTurn: 0, groundTravel: 0, moonTurn: 0 }

	function compose(y: number) {
		const pEarth = progress(earth, y)
		const pGround = progress(ground, y)
		const pMoon = progress(moon, y)
		const pHome = progress(home, y)
		// Morphs begin as the chapter slides into view, so they're never missed.
		const arriving = (chapter: Chapter | undefined) =>
			!!chapter && y >= chapter.start - window.innerHeight

		// The galaxy finishes winding just before About slides over it.
		frame.intro = span(progress(cosmosChapter, y), 0.1, 0.9)
		if (arriving(home)) frame.stage = 3 + span(pHome, 0, 0.6)
		else if (arriving(moon)) frame.stage = 2 + span(pMoon, 0, 0.45)
		else if (arriving(ground)) frame.stage = 1 + span(pGround, 0, 0.45)
		else if (arriving(earth)) frame.stage = span(pEarth, 0, 0.4)
		else frame.stage = 0
		frame.earthTurn = arriving(ground) ? 1 : span(pEarth, 0.25, 0.9)
		frame.groundTravel = span(pGround, 0.35, 1)
		frame.moonTurn = span(pMoon, 0.2, 1)

		chapters.forEach((chapter) => placeBeats(chapter.beats, progress(chapter, y)))

		// The nav reads dark on paper and light over the night chapters.
		const probe = y + 30
		root.classList.toggle(
			'on-paper',
			!chapters.some((c) => probe >= c.start && probe < c.start + c.height)
		)
	}

	// Section links land on rounded scroll positions. A fractional sliver of
	// the previous chapter shouldn't keep the canvas running behind paper.
	const chapterVisible = (y: number) =>
		chapters.some(
			(chapter) =>
				y + window.innerHeight - chapter.start >= 1 && chapter.start + chapter.height - y >= 1
		)

	/* ---------------------------------------------------------------------- */
	/* One loop: smooth scroll → scroll-driven animation → WebGL               */
	/* ---------------------------------------------------------------------- */

	const lenis = new Lenis({ lerp: 0.1, smoothWheel: true })
	lenis.on('scroll', ScrollTrigger.update)

	// The arrival curtain waits for the first frame to be drawn.
	let firstFrameDrawn: (() => void) | null = null
	const firstFrame = new Promise<void>((resolve) => (firstFrameDrawn = resolve))

	let last = performance.now()
	let y = window.scrollY
	let lastY = y
	let settling = false
	let sceneVisible = false
	gsap.ticker.add(() => {
		const now = performance.now()
		const delta = Math.min((now - last) / 1000, 0.1)
		last = now

		lenis.raf(now)
		// Lenis glides in fractions of a pixel, but the browser rounds its scroll
		// position to device pixels, which would turn the end of every glide into
		// steps. Follow Lenis instead, and finish its last fraction of a pixel
		// (which it snaps) at the same rate rather than in one jump.
		if (lenis.isScrolling === 'smooth') {
			y = lenis.animatedScroll
			settling = true
		} else if (settling && Math.abs(window.scrollY - y) < 1) {
			y += (window.scrollY - y) * (1 - Math.exp(-6 * delta))
			if (Math.abs(window.scrollY - y) < 0.002) settling = false
		} else {
			y = window.scrollY
			settling = false
		}
		if (curtainCovered() || document.hidden) return
		const moving = y !== lastY
		const changed = moving || dirty
		if (changed) {
			compose(y)
			sceneVisible = chapterVisible(y)
			lastY = y
			dirty = false
		}
		if (cosmos && sceneVisible) {
			cosmos.render(frame, delta, moving)
		}
		if (firstFrameDrawn) {
			const drawn = firstFrameDrawn
			firstFrameDrawn = null
			requestAnimationFrame(() => drawn())
		}
	})
	gsap.ticker.lagSmoothing(0)

	revealOnScroll()
	// At the top her name rises as the sky shows; arriving further down (a link
	// to a section, a reload), what's on screen is simply there.
	liftArrivalCurtain(Promise.all([document.fonts.ready, firstFrame]), lenis, () => {
		landOnArrival(lenis)
		if (window.scrollY > window.innerHeight * 0.5) settleInView()
		else introduceName()
	})
	document.fonts?.ready.then(() => {
		measure()
		ScrollTrigger.refresh()
	})
	initializePreview()
	initializeNavigation(lenis, settleInView)
}

if (reducedMotion) initializeStills()
else await initializeAnimation()
warmImages()
initializeShowMore()
initializeFilters()
initializePublicationHover()
initializeDisclosures()
