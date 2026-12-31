import { useEffect } from "react"

/**
 * Runs a callback at most once per animation frame while the page scrolls or resizes,
 * and once on mount. Pass a stable callback (useCallback), or it re-subscribes.
 */
export function useScrollFrame(onFrame: () => void) {
  useEffect(() => {
    let frame = 0
    const run = () => {
      frame = 0
      onFrame()
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(run)
    }

    schedule()
    window.addEventListener("scroll", schedule, { passive: true })
    window.addEventListener("resize", schedule)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("scroll", schedule)
      window.removeEventListener("resize", schedule)
    }
  }, [onFrame])
}
