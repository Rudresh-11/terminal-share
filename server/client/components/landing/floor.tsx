/** The receding grid and drifting lights. Moves with --travel, set by whoever scrolls it. */

// Fixed positions rather than random ones, so server and client render the same markup.
const LIGHTS = Array.from({ length: 26 }, (_, i) => ({
  left: (i * 37 + 11) % 100,
  top: (i * 53 + 7) % 150,
  size: 2 + (i % 3),
  depth: 30 + ((i * 29) % 90),
}))

export default function Floor() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      <div className="landing-floor" />
      {LIGHTS.map((light, i) => (
        <span
          key={i}
          className="absolute rounded-full bg-[#7c9cff] shadow-[0_0_10px_2px_rgba(90,125,255,0.55)]"
          style={{
            left: `${light.left}%`,
            top: `${light.top}%`,
            width: light.size,
            height: light.size,
            opacity: 0.25 + (i % 4) * 0.15,
            transform: `translateY(calc(var(--travel, 0) * -${light.depth}px))`,
          }}
        />
      ))}
    </div>
  )
}
