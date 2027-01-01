"use client"

import { useEffect, useRef } from "react"

import { useReducedMotion } from "@/hooks/use-reduced-motion"

const TEXT = [
  "git push origin main",
  "docker compose up -d",
  "npm run build",
  "ssh deploy@staging",
  "tail -f /var/log/app.log",
  "kubectl get pods",
  "grep -rn TODO src",
  "chmod +x run.sh",
  "curl -I localhost:3000",
  "psql -d orders",
  "htop",
  "cd ~/api && ls -la",
]
  .map((command) => `$ ${command}   `)
  .join("")

const CELL_W = 9
const CELL_H = 30
const FRAME_MS = 1000 / 30
const POINTER_RADIUS = 190
// Pixels covered by one cell of the light map.
const LIGHT_CELL = 24

/**
 * Hero backdrop: a wall of faint shell commands with slow waves of light moving through
 * it, brightest around the pointer.
 *
 * The thousands of glyphs are drawn once. Each frame only recomputes a tiny light map, which
 * is stretched over the canvas and cut out by the glyphs, so it stays cheap on slow machines.
 */
export default function ShellField() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const reducedMotion = useReducedMotion()

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext("2d")
    if (!canvas || !ctx) return

    const font = `13px ${getComputedStyle(canvas).fontFamily}`
    const glyphs = document.createElement("canvas")
    const prompts = document.createElement("canvas")
    const light = document.createElement("canvas")
    const lightCtx = light.getContext("2d")
    if (!lightCtx) return
    let lightMap = lightCtx.createImageData(1, 1)

    let width = 0
    let height = 0
    let frame = 0
    let lastDraw = 0
    let visible = false
    // Glow eases toward the pointer, and fades in and out as it enters and leaves.
    const pointer = { x: 0, y: 0, active: false }
    const glow = { x: 0, y: 0, strength: 0 }

    const drawGlyphs = (ratio: number) => {
      for (const [layer, color] of [
        [glyphs, "#fff"],
        [prompts, "rgb(74,222,128)"],
      ] as const) {
        layer.width = canvas.width
        layer.height = canvas.height
        const layerCtx = layer.getContext("2d")
        if (!layerCtx) return
        layerCtx.setTransform(ratio, 0, 0, ratio, 0, 0)
        layerCtx.font = font
        layerCtx.textBaseline = "middle"
        layerCtx.fillStyle = color

        for (let row = 0; row * CELL_H < height; row++) {
          for (let col = 0; col * CELL_W < width; col++) {
            // Each row starts elsewhere in the text, so commands never line up in columns.
            const char = TEXT[(col + row * 47) % TEXT.length]
            if (char === " " || (layer === prompts && char !== "$")) continue
            layerCtx.fillText(char, col * CELL_W, row * CELL_H + CELL_H / 2)
          }
        }
      }
    }

    const draw = (time: number) => {
      if (!width || !height) return

      const t = time / 1000
      glow.x += (pointer.x - glow.x) * 0.15
      glow.y += (pointer.y - glow.y) * 0.15
      glow.strength += ((pointer.active ? 1 : 0) - glow.strength) * 0.08

      for (let i = 0; i < light.width * light.height; i++) {
        const x = (i % light.width) * LIGHT_CELL
        const y = Math.floor(i / light.width) * LIGHT_CELL
        const wave = Math.sin(x * 0.0045 + y * 0.006 - t * 0.55) * Math.sin(x * 0.002 - y * 0.009 + t * 0.35)
        const near = Math.max(0, 1 - Math.hypot(x - glow.x, y - glow.y) / POINTER_RADIUS) * glow.strength
        const green = Math.min(1, near * 3)
        // Blue (140,165,255) shifting to the prompt green (74,222,128) near the pointer.
        lightMap.data[i * 4] = 140 - 66 * green
        lightMap.data[i * 4 + 1] = 165 + 57 * green
        lightMap.data[i * 4 + 2] = 255 - 127 * green
        lightMap.data[i * 4 + 3] = 255 * Math.min(1, 0.11 + Math.max(0, wave) * 0.36 + near * 0.6)
      }
      lightCtx.putImageData(lightMap, 0, 0)

      ctx.globalCompositeOperation = "copy"
      ctx.drawImage(light, 0, 0, light.width * LIGHT_CELL, light.height * LIGHT_CELL)
      ctx.globalCompositeOperation = "destination-in"
      ctx.drawImage(glyphs, 0, 0, width, height)
      ctx.globalCompositeOperation = "source-atop"
      ctx.drawImage(prompts, 0, 0, width, height)
    }

    const loop = (time: number) => {
      frame = requestAnimationFrame(loop)
      if (time - lastDraw < FRAME_MS) return
      lastDraw = time
      draw(time)
    }

    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1)
      width = canvas.clientWidth
      height = canvas.clientHeight
      // Nothing to draw while hidden, and drawing from a zero-sized layer throws.
      if (!width || !height) return
      canvas.width = width * ratio
      canvas.height = height * ratio
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      light.width = Math.ceil(width / LIGHT_CELL) + 1
      light.height = Math.ceil(height / LIGHT_CELL) + 1
      lightMap = lightCtx.createImageData(light.width, light.height)
      drawGlyphs(ratio)
      draw(lastDraw)
    }

    const onPointerMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      // Appear under the pointer rather than sweeping in from wherever it last was.
      if (!pointer.active && glow.strength < 0.05) Object.assign(glow, { x, y })
      Object.assign(pointer, { x, y, active: event.pointerType === "mouse" && y >= 0 && y <= height })
    }
    const onPointerLeave = () => {
      pointer.active = false
    }

    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(canvas)
    if (reducedMotion) return () => resizeObserver.disconnect()

    // Only animates while the hero is on screen.
    const visibility = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting === visible) return
      visible = entry.isIntersecting
      if (visible) frame = requestAnimationFrame(loop)
      else cancelAnimationFrame(frame)
    })
    visibility.observe(canvas)
    window.addEventListener("pointermove", onPointerMove, { passive: true })
    document.documentElement.addEventListener("pointerleave", onPointerLeave)

    return () => {
      cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      visibility.disconnect()
      window.removeEventListener("pointermove", onPointerMove)
      document.documentElement.removeEventListener("pointerleave", onPointerLeave)
    }
  }, [reducedMotion])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="shell-field pointer-events-none absolute inset-x-0 -top-16 h-[calc(100%+12rem)] w-full font-mono"
    />
  )
}
