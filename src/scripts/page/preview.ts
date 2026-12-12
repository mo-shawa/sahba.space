import { gsap } from 'gsap'

/** On computers, an interview's artwork follows the cursor over its row. */
export function initializePreview() {
	const frame = document.querySelector<HTMLElement>('[data-preview-frame]')
	const image = frame?.querySelector('img')
	if (!frame || !image || !window.matchMedia('(hover: hover)').matches) return

	const position = { x: 0, y: 0 }
	const target = { x: 0, y: 0 }
	const paint = () => {
		frame.style.transform = `translate3d(${position.x + 24}px, ${position.y}px, 0) translateY(-50%)`
	}
	// Ease by time, not frame count, for the same trail at 60 and 120 Hz.
	const follow = (_time: number, deltaMs: number) => {
		const dx = target.x - position.x
		const dy = target.y - position.y
		if (Math.abs(dx) < 0.1 && Math.abs(dy) < 0.1) return
		const fraction = 1 - Math.pow(0.84, deltaMs / (1000 / 60))
		position.x += dx * fraction
		position.y += dy * fraction
		paint()
	}

	document.querySelectorAll<HTMLElement>('[data-preview]').forEach((link) => {
		link.addEventListener('pointerenter', (event) => {
			if (!frame.getClientRects().length) return
			image.src = link.dataset.preview!
			frame.style.setProperty('--ratio', link.dataset.previewRatio ?? '1.6')
			position.x = target.x = event.clientX
			position.y = target.y = event.clientY
			paint()
			gsap.ticker.add(follow)
			frame.style.opacity = '1'
			frame.style.scale = '1'
		})
		link.addEventListener('pointermove', (event) => {
			target.x = event.clientX
			target.y = event.clientY
		})
		link.addEventListener('pointerleave', () => {
			gsap.ticker.remove(follow)
			frame.style.opacity = '0'
			frame.style.scale = '0.92'
		})
	})
}
