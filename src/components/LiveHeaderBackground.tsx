// Ported from MaxBirdN HeaderWallpaperModels.kt LiveHeaderBackground and its
// 7 interactive canvases + CustomCodeWallpaperCanvas. Same phase loop (16s),
// static phase 0.8 when animation is off, touch energy/ripple behaviour,
// custom-image dim gradient and bottom vignette. Pointer events are passive
// and never block clicks on header content above the canvas.
import { useEffect, useRef } from 'react'
import type { HeaderWallpaperConfig } from '../lib/preferences'
import {
  parseThemeCode,
  resolveEffectiveWallpaperType,
  type ImportedWallpaperTheme,
} from '../lib/wallpaper'

interface TouchState {
  pointer: { x: number; y: number } | null
  energy: number
  rippleOrigin: { x: number; y: number } | null
  rippleProgress: number
}

type Ctx = CanvasRenderingContext2D

function rgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '')
  const value = Number.parseInt(clean.length === 8 ? clean.slice(2) : clean, 16)
  const r = (value >> 16) & 255
  const g = (value >> 8) & 255
  const b = value & 255
  return `rgba(${r},${g},${b},${Math.min(1, Math.max(0, alpha))})`
}

function linear(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, stops: Array<[number, string]>) {
  const gradient = ctx.createLinearGradient(x0, y0, x1, y1)
  stops.forEach(([offset, color]) => gradient.addColorStop(offset, color))
  return gradient
}

function radial(ctx: Ctx, x: number, y: number, radius: number, stops: Array<[number, string]>) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, Math.max(1, radius))
  stops.forEach(([offset, color]) => gradient.addColorStop(offset, color))
  return gradient
}

function circle(ctx: Ctx, x: number, y: number, radius: number, fill: string | CanvasGradient) {
  ctx.beginPath()
  ctx.arc(x, y, Math.max(0.1, radius), 0, Math.PI * 2)
  ctx.fillStyle = fill
  ctx.fill()
}

function line(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, stroke: string | CanvasGradient, width: number) {
  ctx.beginPath()
  ctx.moveTo(x0, y0)
  ctx.lineTo(x1, y1)
  ctx.strokeStyle = stroke
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.stroke()
}

/** DrawScope.drawFlowingRibbon(). */
function ribbon(
  ctx: Ctx, w: number, h: number, phase: number, baseYRatio: number,
  amplitude: number, colorStart: string, colorEnd: string,
) {
  const baseY = h * baseYRatio
  ctx.beginPath()
  ctx.moveTo(0, h)
  const steps = 28
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    const y = baseY + Math.sin(t * 2 * Math.PI + phase) * amplitude
      + Math.cos(t * 4 * Math.PI - phase) * amplitude * 0.35
    ctx.lineTo(w * t, y)
  }
  ctx.lineTo(w, h)
  ctx.closePath()
  ctx.fillStyle = linear(ctx, 0, 0, w, 0, [[0, colorStart], [1, colorEnd]])
  ctx.fill()
}

function rippleRing(ctx: Ctx, w: number, h: number, origin: { x: number; y: number }, progress: number, color: string) {
  const alpha = Math.min(1, Math.max(0, 1 - progress)) * 0.55
  ctx.beginPath()
  ctx.arc(origin.x, origin.y, 14 + progress * Math.min(w, h) * 0.72, 0, Math.PI * 2)
  ctx.strokeStyle = rgba(color, alpha)
  ctx.lineWidth = Math.max(0.8, 2.6 * (1 - progress * 0.6))
  ctx.stroke()
}

function auraAndRipple(ctx: Ctx, w: number, h: number, touch: TouchState, primary: string, secondary: string) {
  if (!touch.pointer) return
  const radius = Math.min(w, h) * (0.48 + 0.18 * touch.energy)
  circle(ctx, touch.pointer.x, touch.pointer.y, radius, radial(ctx, touch.pointer.x, touch.pointer.y, radius, [
    [0, rgba(primary, 0.36 * touch.energy)],
    [0.55, rgba(secondary, 0.16 * touch.energy)],
    [1, 'rgba(0,0,0,0)'],
  ]))
  if (touch.rippleOrigin && touch.rippleProgress < 1) {
    rippleRing(ctx, w, h, touch.rippleOrigin, touch.rippleProgress, primary)
  }
}

function drawCosmic(ctx: Ctx, w: number, h: number, phase: number, glow: number, touch: TouchState) {
  const tp = touch.pointer
  const te = touch.energy
  ctx.fillStyle = linear(ctx, 0, 0, w, h, [[0, '#030816'], [0.5, '#0A1936'], [1, '#172554']])
  ctx.fillRect(0, 0, w, h)
  const orb1Base = { x: w * (0.76 + 0.08 * Math.cos(phase)), y: h * (0.34 + 0.1 * Math.sin(phase)) }
  const orb1 = tp && te > 0.01
    ? { x: orb1Base.x + (tp.x - orb1Base.x) * 0.24 * te, y: orb1Base.y + (tp.y - orb1Base.y) * 0.24 * te }
    : orb1Base
  const orb1Radius = w * (0.54 + 0.08 * te)
  circle(ctx, orb1.x, orb1.y, orb1Radius, radial(ctx, orb1.x, orb1.y, orb1Radius, [
    [0, rgba('#38BDF8', (0.44 + 0.18 * te) * glow)], [0.55, rgba('#6366F1', 0.22 * glow)], [1, 'rgba(0,0,0,0)'],
  ]))
  const orb2 = { x: w * (0.24 + 0.07 * Math.sin(phase)), y: h * (0.68 + 0.09 * Math.cos(phase)) }
  circle(ctx, orb2.x, orb2.y, w * 0.48, radial(ctx, orb2.x, orb2.y, w * 0.48, [
    [0, rgba('#A855F7', 0.36 * glow)], [0.55, rgba('#3B82F6', 0.14)], [1, 'rgba(0,0,0,0)'],
  ]))
  ribbon(ctx, w, h, phase + te * 0.6, 0.54, h * (0.11 + 0.03 * te), rgba('#38BDF8', 0.2 + 0.1 * te), rgba('#C084FC', 0.24 + 0.08 * te))
  ribbon(ctx, w, h, -phase + 1.4, 0.72, h * 0.08, rgba('#6366F1', 0.22), rgba('#22D3EE', 0.18))
  const stars: Array<[number, number, number]> = [
    [0.08, 0.22, 2.2], [0.2, 0.16, 2.8], [0.34, 0.32, 1.8], [0.48, 0.18, 2.4],
    [0.62, 0.26, 3], [0.76, 0.2, 2.3], [0.89, 0.34, 2.1], [0.84, 0.66, 2.6],
    [0.66, 0.72, 2], [0.44, 0.68, 2.4], [0.26, 0.78, 1.9], [0.14, 0.54, 2.2],
    [0.56, 0.48, 2.1], [0.38, 0.48, 1.9],
  ]
  const positions = stars.map(([rx, ry, rad], idx) => {
    const baseX = w * rx + Math.cos(phase + idx * 0.9) * 6
    const baseY = h * ry + Math.sin(phase + idx * 0.9) * 4
    let sx = baseX
    let sy = baseY
    if (tp && te > 0.01) {
      const dx = tp.x - baseX
      const dy = tp.y - baseY
      const dist = Math.max(1, Math.hypot(dx, dy))
      if (dist < w * 0.42) {
        const pull = (1 - dist / (w * 0.42)) * 28 * te
        sx += (dx / dist) * pull
        sy += (dy / dist) * pull
      }
    }
    return { x: sx, y: sy, rad, idx }
  })
  if (tp && te > 0.02) {
    auraAndRipple(ctx, w, h, touch, '#38BDF8', '#C084FC')
    positions.forEach((pos) => {
      const d = Math.hypot(tp.x - pos.x, tp.y - pos.y)
      if (d < w * 0.3) line(ctx, tp.x, tp.y, pos.x, pos.y, rgba('#7DD3FC', (1 - d / (w * 0.3)) * 0.55 * te), 1.2)
    })
  } else if (touch.rippleOrigin && touch.rippleProgress < 1) {
    rippleRing(ctx, w, h, touch.rippleOrigin, touch.rippleProgress, '#7DD3FC')
  }
  positions.forEach(({ x, y, rad, idx }) => {
    const twinkle = (Math.sin(phase * 2 + idx * 1.15) + 1) * 0.5
    circle(ctx, x, y, rad * (0.85 + twinkle * 0.45), rgba('#FFFFFF', 0.32 + twinkle * 0.68))
    if (idx % 3 === 0) {
      const flare = rad * (2.2 + 1.8 * twinkle)
      line(ctx, x - flare, y, x + flare, y, rgba('#BAE6FD', 0.42 * twinkle), 1.2)
      line(ctx, x, y - flare, x, y + flare, rgba('#BAE6FD', 0.42 * twinkle), 1.2)
    }
  })
}

function drawAurora(ctx: Ctx, w: number, h: number, phase: number, glow: number, touch: TouchState) {
  const tp = touch.pointer
  const te = touch.energy
  const touchRatioY = tp && h > 0 ? (tp.y / h - 0.5) * 0.16 * te : 0
  ctx.fillStyle = linear(ctx, 0, 0, 0, h, [[0, '#021017'], [0.5, '#04282E'], [1, '#064E3B']])
  ctx.fillRect(0, 0, w, h)
  const baseOrb = { x: w * (0.75 + 0.08 * Math.sin(phase)), y: h * (0.28 + 0.06 * Math.cos(phase)) }
  const orb = tp && te > 0.01
    ? { x: baseOrb.x * (1 - 0.45 * te) + tp.x * 0.45 * te, y: baseOrb.y * (1 - 0.45 * te) + tp.y * 0.45 * te }
    : baseOrb
  const orbRadius = w * (0.55 + 0.1 * te)
  circle(ctx, orb.x, orb.y, orbRadius, radial(ctx, orb.x, orb.y, orbRadius, [
    [0, rgba('#34D399', (0.4 + 0.2 * te) * glow)], [0.55, rgba('#06B6D4', 0.18)], [1, 'rgba(0,0,0,0)'],
  ]))
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
  ribbon(ctx, w, h, phase + te * 0.8, clamp(0.34 + touchRatioY, 0.18, 0.52), h * (0.13 + 0.05 * te),
    rgba('#10B981', (0.42 + 0.18 * te) * glow), rgba('#06B6D4', (0.36 + 0.18 * te) * glow))
  ribbon(ctx, w, h, -phase + 1.8 - te * 0.5, clamp(0.5 - touchRatioY * 0.6, 0.32, 0.68), h * (0.1 + 0.04 * te),
    rgba('#34D399', 0.3 * glow), rgba('#A855F7', (0.28 + 0.16 * te) * glow))
  ribbon(ctx, w, h, phase * 2 + 0.9, 0.64, h * 0.07, rgba('#2DD4BF', 0.24), rgba('#38BDF8', 0.22))
  if (tp && te > 0.02) {
    auraAndRipple(ctx, w, h, touch, '#34D399', '#22D3EE')
    for (let r = -2; r <= 2; r += 1) {
      const rx = tp.x + r * 26
      line(ctx, rx, 0, rx, h * 0.78, linear(ctx, 0, 0, 0, h * 0.78, [
        [0, 'rgba(0,0,0,0)'], [0.5, rgba('#6EE7B7', 0.34 * te)], [1, 'rgba(0,0,0,0)'],
      ]), 3.5)
    }
  } else if (touch.rippleOrigin && touch.rippleProgress < 1) {
    rippleRing(ctx, w, h, touch.rippleOrigin, touch.rippleProgress, '#34D399')
  }
  ctx.beginPath()
  ctx.moveTo(0, h)
  ;[[0, 0.82], [0.18, 0.68], [0.34, 0.79], [0.55, 0.63], [0.76, 0.77], [0.9, 0.69], [1, 0.78]].forEach(
    ([rx, ry]) => ctx.lineTo(w * rx, h * ry),
  )
  ctx.lineTo(w, h)
  ctx.closePath()
  ctx.fillStyle = rgba('#021619', 0.72)
  ctx.fill()
}

function drawOcean(ctx: Ctx, w: number, h: number, phase: number, glow: number, touch: TouchState) {
  const tp = touch.pointer
  const te = touch.energy
  ctx.fillStyle = linear(ctx, 0, 0, 0, h, [[0, '#020C1B'], [0.5, '#062844'], [1, '#0C4A6E']])
  ctx.fillRect(0, 0, w, h)
  const moon = { x: w * (0.76 + 0.04 * Math.cos(phase)), y: h * (0.24 + 0.04 * Math.sin(phase)) }
  circle(ctx, moon.x, moon.y, w * 0.52, radial(ctx, moon.x, moon.y, w * 0.52, [
    [0, rgba('#22D3EE', 0.36 * glow)], [0.55, rgba('#0284C7', 0.18)], [1, 'rgba(0,0,0,0)'],
  ]))
  ribbon(ctx, w, h, phase, 0.48, h * (0.1 + 0.04 * te), rgba('#06B6D4', 0.34 * glow), rgba('#38BDF8', 0.28 * glow))
  ribbon(ctx, w, h, -phase + 2.1, 0.66, h * (0.09 + 0.03 * te), rgba('#0EA5E9', 0.3), rgba('#2DD4BF', 0.36 * glow))
  ribbon(ctx, w, h, phase * 2 + 0.7, 0.8, h * 0.06, rgba('#67E8F9', 0.24), rgba('#0284C7', 0.26))
  for (let i = 0; i < 16; i += 1) {
    const seed = i * 0.44
    let bx = w * Math.min(0.96, Math.max(0.04, i * 0.062 + 0.04)) + Math.sin(phase + seed) * 14
    let by = h * (0.2 + ((i * 0.19) % 0.68)) + Math.cos(phase + seed) * 12
    let boost = 0
    if (tp && te > 0.01) {
      const dx = bx - tp.x
      const dy = by - tp.y
      const dist = Math.max(1, Math.hypot(dx, dy))
      if (dist < w * 0.36) {
        boost = (1 - dist / (w * 0.36)) * te
        bx += (dx / dist) * boost * 20
        by += (dy / dist) * boost * 14
      }
    }
    const shimmer = (Math.sin(phase * 2 + seed) + 1) * 0.5
    const glowRadius = 10 + boost * 14
    circle(ctx, bx, by, glowRadius, radial(ctx, bx, by, glowRadius, [
      [0, rgba('#67E8F9', (0.45 + 0.45 * boost) * (0.5 + 0.5 * shimmer))], [1, 'rgba(0,0,0,0)'],
    ]))
    circle(ctx, bx, by, 2.2 + (i % 3) * 0.9 + boost * 1.5, rgba('#E0F2FE', 0.55 + 0.45 * shimmer))
  }
  if (tp && te > 0.02) {
    auraAndRipple(ctx, w, h, touch, '#22D3EE', '#38BDF8')
  } else if (touch.rippleOrigin && touch.rippleProgress < 1) {
    rippleRing(ctx, w, h, touch.rippleOrigin, touch.rippleProgress, '#67E8F9')
    const second = Math.min(1, Math.max(0, touch.rippleProgress - 0.18))
    if (second > 0) rippleRing(ctx, w, h, touch.rippleOrigin, second, '#22D3EE')
  }
}

function drawCyber(ctx: Ctx, w: number, h: number, phase: number, unitCycle: number, glow: number, touch: TouchState) {
  const tp = touch.pointer
  const te = touch.energy
  ctx.fillStyle = linear(ctx, 0, 0, 0, h, [[0, '#070210'], [0.5, '#1F0638'], [1, '#4A044E']])
  ctx.fillRect(0, 0, w, h)
  const horizonY = h * 0.56
  const sun = { x: w * (0.78 + 0.02 * Math.cos(phase)), y: horizonY - h * (0.06 + 0.02 * Math.sin(phase)) }
  const sunRadius = h * (0.27 + 0.015 * Math.sin(phase) + 0.03 * te)
  circle(ctx, sun.x, sun.y, sunRadius, linear(ctx, 0, sun.y - sunRadius, 0, sun.y + sunRadius, [
    [0, rgba('#FDE047', 0.88)], [0.5, rgba('#F97316', 0.86)], [1, rgba('#EC4899', 0.92)],
  ]))
  line(ctx, 0, horizonY, w, horizonY, rgba('#22D3EE', (0.82 + 0.18 * te) * glow), 2.5 + 1.2 * te)
  const baseVanishX = w * (0.5 + 0.03 * Math.sin(phase))
  const vanishX = tp && te > 0.01 ? baseVanishX + (tp.x - baseVanishX) * 0.35 * te : baseVanishX
  for (let i = -6; i <= 6; i += 1) {
    line(ctx, vanishX + i * w * 0.03, horizonY, vanishX + i * w * 0.14, h, rgba('#EC4899', 0.34 + 0.16 * te), 1.4)
  }
  const gridCount = 6
  for (let i = 0; i < gridCount; i += 1) {
    const p = ((i + unitCycle * gridCount) / gridCount) % 1
    const y = horizonY + (h - horizonY) * p * p
    const alpha = Math.min(1, Math.max(0, Math.sin(p * Math.PI))) * (0.6 + 0.25 * te)
    line(ctx, 0, y, w, y, rgba('#22D3EE', alpha), 1.6)
  }
  if (tp && te > 0.02) {
    auraAndRipple(ctx, w, h, touch, '#22D3EE', '#EC4899')
    line(ctx, tp.x, 0, tp.x, h, rgba('#22D3EE', 0.38 * te), 1.2)
  } else if (touch.rippleOrigin && touch.rippleProgress < 1) {
    rippleRing(ctx, w, h, touch.rippleOrigin, touch.rippleProgress, '#22D3EE')
  }
}

function drawFirefly(ctx: Ctx, w: number, h: number, phase: number, glow: number, touch: TouchState) {
  const tp = touch.pointer
  const te = touch.energy
  ctx.fillStyle = linear(ctx, 0, 0, 0, h, [[0, '#03110E'], [0.5, '#062920'], [1, '#0B3B2D']])
  ctx.fillRect(0, 0, w, h)
  const moon = { x: w * (0.82 + 0.04 * Math.cos(phase)), y: h * (0.24 + 0.04 * Math.sin(phase)) }
  circle(ctx, moon.x, moon.y, w * 0.55, radial(ctx, moon.x, moon.y, w * 0.55, [
    [0, rgba('#34D399', 0.28 * glow)], [1, 'rgba(0,0,0,0)'],
  ]))
  ribbon(ctx, w, h, phase, 0.68, h * 0.08, rgba('#10B981', 0.22), rgba('#84CC16', 0.18))
  if (tp && te > 0.02) auraAndRipple(ctx, w, h, touch, '#FDE047', '#84CC16')
  else if (touch.rippleOrigin && touch.rippleProgress < 1) rippleRing(ctx, w, h, touch.rippleOrigin, touch.rippleProgress, '#FDE047')
  const seeds: Array<[number, number, number]> = [
    [0.1, 0.68, 0.2], [0.22, 0.42, 1.1], [0.34, 0.74, 2.3], [0.46, 0.36, 3.4],
    [0.58, 0.64, 4.2], [0.7, 0.46, 5.1], [0.82, 0.7, 0.8], [0.91, 0.38, 2.7],
    [0.16, 0.28, 3.9], [0.52, 0.8, 1.6], [0.66, 0.26, 4.8], [0.4, 0.54, 5.7],
    [0.78, 0.28, 2.1], [0.28, 0.58, 3.1],
  ]
  seeds.forEach(([seedX, seedY, offset], index) => {
    let fx = w * seedX + Math.sin(phase + offset) * w * 0.055 + Math.cos(phase * 2 + offset) * w * 0.02
    let fy = h * seedY + Math.cos(phase + offset) * h * 0.12 + Math.sin(phase * 2 + offset) * h * 0.05
    let excited = 0
    if (tp && te > 0.01) {
      const orbitAngle = phase * 3 + index * 0.7
      const targetX = tp.x + Math.cos(orbitAngle) * (24 + (index % 4) * 14)
      const targetY = tp.y + Math.sin(orbitAngle) * (18 + (index % 3) * 12)
      const dist = Math.hypot(tp.x - fx, tp.y - fy)
      if (dist < w * 0.52) {
        const pull = (1 - dist / (w * 0.52)) * 0.58 * te
        fx += (targetX - fx) * pull
        fy += (targetY - fy) * pull
        excited = pull
      }
    }
    const pulse = (Math.sin(phase * 2 + index * 0.9) + 1) * 0.5
    const alpha = Math.min(1, 0.42 + 0.58 * pulse + 0.2 * excited)
    const haloRadius = 15 + excited * 12
    circle(ctx, fx, fy, haloRadius, radial(ctx, fx, fy, haloRadius, [
      [0, rgba('#FDE047', alpha * 0.82)], [0.55, rgba('#84CC16', alpha * 0.28)], [1, 'rgba(0,0,0,0)'],
    ]))
    circle(ctx, fx, fy, 2.8 + excited * 1.4, rgba('#FEF08A', alpha))
  })
}

function drawSakura(ctx: Ctx, w: number, h: number, phase: number, glow: number, touch: TouchState) {
  const tp = touch.pointer
  const te = touch.energy
  ctx.fillStyle = linear(ctx, 0, 0, 0, h, [[0, '#1A0826'], [0.5, '#4A1259'], [1, '#831843']])
  ctx.fillRect(0, 0, w, h)
  const sun = { x: w * (0.78 + 0.05 * Math.cos(phase)), y: h * (0.3 + 0.05 * Math.sin(phase)) }
  circle(ctx, sun.x, sun.y, w * 0.48, radial(ctx, sun.x, sun.y, w * 0.48, [
    [0, rgba('#F9A8D4', 0.42 * glow)], [0.55, rgba('#F43F5E', 0.16)], [1, 'rgba(0,0,0,0)'],
  ]))
  ribbon(ctx, w, h, phase + te * 0.7, 0.62, h * (0.09 + 0.03 * te),
    rgba('#F472B6', 0.24 + 0.12 * te), rgba('#C084FC', 0.22 + 0.1 * te))
  if (tp && te > 0.02) auraAndRipple(ctx, w, h, touch, '#F9A8D4', '#F472B6')
  else if (touch.rippleOrigin && touch.rippleProgress < 1) rippleRing(ctx, w, h, touch.rippleOrigin, touch.rippleProgress, '#F9A8D4')
  for (let i = 0; i < 16; i += 1) {
    const seed = i * 0.52
    const baseX = Math.min(0.96, Math.max(0.04, i * 0.064 + 0.04))
    const baseY = ((i * 0.13) % 0.76) + 0.12
    let px = w * baseX + Math.sin(phase + seed) * w * 0.06 + Math.cos(phase * 2 + seed) * w * 0.025
    let py = h * baseY + Math.cos(phase + seed) * h * 0.1
    if (tp && te > 0.01) {
      const dx = px - tp.x
      const dy = py - tp.y
      const dist = Math.max(1, Math.hypot(dx, dy))
      if (dist < w * 0.44) {
        const swirl = (1 - dist / (w * 0.44)) * 34 * te
        px += (-dy / dist) * swirl + (dx / dist) * swirl * 0.35
        py += (dx / dist) * swirl + (dy / dist) * swirl * 0.35
      }
    }
    const shimmer = 0.55 + 0.45 * Math.sin(phase * 2 + seed)
    ctx.beginPath()
    ctx.ellipse(px + (10 + (i % 3) * 3) / 2, py + (6 + (i % 2) * 2) / 2,
      (10 + (i % 3) * 3) / 2, (6 + (i % 2) * 2) / 2, 0, 0, Math.PI * 2)
    ctx.fillStyle = rgba(i % 2 === 0 ? '#FBCFE8' : '#F472B6', Math.min(1, 0.78 * shimmer + 0.18 * te))
    ctx.fill()
  }
}

function drawRoyal(ctx: Ctx, w: number, h: number, phase: number, glow: number, touch: TouchState) {
  const tp = touch.pointer
  const te = touch.energy
  ctx.fillStyle = linear(ctx, 0, 0, 0, h, [[0, '#090704'], [0.5, '#1C1308'], [1, '#33200A']])
  ctx.fillRect(0, 0, w, h)
  const orbBase = { x: w * (0.78 + 0.06 * Math.cos(phase)), y: h * (0.28 + 0.06 * Math.sin(phase)) }
  const orb = tp && te > 0.01
    ? { x: orbBase.x + (tp.x - orbBase.x) * 0.32 * te, y: orbBase.y + (tp.y - orbBase.y) * 0.32 * te }
    : orbBase
  const orbRadius = w * (0.55 + 0.08 * te)
  circle(ctx, orb.x, orb.y, orbRadius, radial(ctx, orb.x, orb.y, orbRadius, [
    [0, rgba('#F59E0B', (0.38 + 0.22 * te) * glow)], [0.55, rgba('#B45309', 0.16)], [1, 'rgba(0,0,0,0)'],
  ]))
  ribbon(ctx, w, h, phase + te * 0.5, 0.46, h * (0.11 + 0.03 * te),
    rgba('#FBBF24', (0.34 + 0.16 * te) * glow), rgba('#D97706', 0.22))
  ribbon(ctx, w, h, -phase + 1.5, 0.66, h * 0.09, rgba('#FDE68A', 0.24 * glow), rgba('#92400E', 0.3))
  if (tp && te > 0.02) auraAndRipple(ctx, w, h, touch, '#FDE68A', '#F59E0B')
  else if (touch.rippleOrigin && touch.rippleProgress < 1) rippleRing(ctx, w, h, touch.rippleOrigin, touch.rippleProgress, '#FDE68A')
  for (let i = 0; i < 14; i += 1) {
    const seed = i * 0.62
    let gx = w * (0.06 + i * 0.066) + Math.sin(phase + seed) * 16
    let gy = h * (0.22 + (i % 3) * 0.24) + Math.cos(phase + seed) * 12
    let sparkleBoost = 0
    if (tp && te > 0.01) {
      const dx = tp.x - gx
      const dy = tp.y - gy
      const dist = Math.max(1, Math.hypot(dx, dy))
      if (dist < w * 0.38) {
        const pull = (1 - dist / (w * 0.38)) * te
        gx += dx * 0.18 * pull
        gy += dy * 0.18 * pull
        sparkleBoost = pull
      }
    }
    const twinkle = (Math.sin(phase * 2 + seed) + 1) * 0.5
    const r = 2.2 + (i % 2) * 1.2 + sparkleBoost * 2.2
    circle(ctx, gx, gy, r, rgba('#FDE68A', Math.min(1, 0.35 + 0.55 * twinkle + 0.25 * sparkleBoost)))
    if (sparkleBoost > 0.25) {
      const ray = r * 2.6
      line(ctx, gx - ray, gy, gx + ray, gy, rgba('#FEF3C7', 0.7 * sparkleBoost), 1.2)
      line(ctx, gx, gy - ray, gx, gy + ray, rgba('#FEF3C7', 0.7 * sparkleBoost), 1.2)
    }
  }
}

function drawCustomCode(
  ctx: Ctx, w: number, h: number, theme: ImportedWallpaperTheme,
  phase: number, unitCycle: number, glow: number, touch: TouchState,
) {
  const colors = [theme.primaryHex, theme.secondaryHex, theme.accentHex]
  const particle = theme.particleHex
  const speed = Math.min(3, Math.max(1, theme.speedMultiplier))
  ctx.fillStyle = linear(ctx, 0, 0, 0, h, [[0, colors[0]], [0.5, colors[1]], [1, colors[2]]])
  ctx.fillRect(0, 0, w, h)
  const effPhase = phase * speed
  const orb = { x: w * (0.76 + 0.06 * Math.cos(effPhase)), y: h * (0.32 + 0.06 * Math.sin(effPhase)) }
  circle(ctx, orb.x, orb.y, w * 0.55, radial(ctx, orb.x, orb.y, w * 0.55, [
    [0, rgba(colors[2], 0.42 * glow)], [1, 'rgba(0,0,0,0)'],
  ]))
  if (touch.pointer && touch.energy > 0.02) auraAndRipple(ctx, w, h, touch, particle, colors[2])
  else if (touch.rippleOrigin && touch.rippleProgress < 1) rippleRing(ctx, w, h, touch.rippleOrigin, touch.rippleProgress, particle)
  const style = theme.effectStyle.toUpperCase()
  if (style === 'MATRIX') {
    for (let c = 0; c < 10; c += 1) {
      const p = (unitCycle * speed + c * 0.1) % 1
      const env = Math.min(1, Math.max(0, Math.sin(p * Math.PI)))
      const x = w * (0.08 + c * 0.09)
      const headY = h * p
      line(ctx, x, Math.max(0, headY - h * 0.3), x, headY, rgba(particle, 0.65 * env), 2.4)
    }
  } else if (style === 'GALAXY' || style === 'PLASMA') {
    for (let i = 0; i < 10; i += 1) {
      const angle = effPhase + i * 0.62
      circle(ctx,
        w * 0.72 + Math.cos(angle) * (w * 0.08 + i * 10),
        h * 0.42 + Math.sin(angle) * (h * 0.08 + i * 5),
        2.5 + (i % 3), rgba(particle, 0.7))
    }
    ribbon(ctx, w, h, effPhase, 0.64, h * 0.1, rgba(colors[2], 0.32), rgba(particle, 0.24))
  } else if (style === 'SAKURA' || style === 'FIREFLY') {
    for (let i = 0; i < 12; i += 1) {
      const seed = i * 0.55
      const pulse = 0.45 + 0.55 * ((Math.sin(effPhase * 2 + seed) + 1) * 0.5)
      circle(ctx,
        w * (0.08 + i * 0.075) + Math.sin(effPhase + seed) * 16,
        h * (0.28 + (i % 3) * 0.22) + Math.cos(effPhase + seed) * 14,
        3.2, rgba(particle, 0.85 * pulse))
    }
  } else {
    ribbon(ctx, w, h, effPhase, 0.48, h * 0.12, rgba(colors[2], 0.36 * glow), rgba(particle, 0.26))
    ribbon(ctx, w, h, -effPhase + 1.4, 0.68, h * 0.09, rgba(particle, 0.22), rgba(colors[2], 0.24))
  }
}

export default function LiveHeaderBackground({
  config,
  className = '',
  interactive = true,
}: {
  config: HeaderWallpaperConfig
  className?: string
  interactive?: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const touchRef = useRef<TouchState>({ pointer: null, energy: 0, rippleOrigin: null, rippleProgress: 1 })
  const touchingRef = useRef(false)
  const rippleStartRef = useRef(0)
  const configRef = useRef(config)
  const interactiveRef = useRef(interactive)
  useEffect(() => {
    configRef.current = config
    interactiveRef.current = interactive
  })

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let frame = 0
    let visible = true
    let width = 0
    let height = 0
    const startedAt = performance.now()
    let energy = 0
    let lastTick = performance.now()

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      width = Math.max(1, rect.width)
      height = Math.max(1, rect.height)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(canvas)
    const visibilityObserver = new IntersectionObserver((entries) => {
      visible = entries[0]?.isIntersecting ?? true
    })
    visibilityObserver.observe(canvas)

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw)
      if (!visible || document.hidden || width < 2 || height < 2) {
        lastTick = now
        return
      }
      const current = configRef.current
      const phase = current.isAnimationEnabled
        ? (((now - startedAt) % 16000) / 16000) * Math.PI * 2
        : 0.8
      const unitCycle = Math.min(1, Math.max(0, phase / (Math.PI * 2)))
      const glow = 0.76 + 0.22 * Math.sin(phase)
      // Touch energy tween: 180ms in, 950ms out (Android animateFloatAsState).
      const dt = Math.min(100, now - lastTick)
      lastTick = now
      const target = touchingRef.current && interactiveRef.current ? 1 : 0
      const rate = target > energy ? dt / 180 : dt / 950
      energy += Math.sign(target - energy) * Math.min(Math.abs(target - energy), rate)
      const rippleProgress = rippleStartRef.current
        ? Math.min(1, (now - rippleStartRef.current) / 820)
        : 1
      const touch: TouchState = {
        pointer: interactiveRef.current ? touchRef.current.pointer : null,
        energy: interactiveRef.current ? energy : 0,
        rippleOrigin: interactiveRef.current ? touchRef.current.rippleOrigin : null,
        rippleProgress: interactiveRef.current ? rippleProgress : 1,
      }
      const effectiveType = resolveEffectiveWallpaperType(current.type)
      ctx.clearRect(0, 0, width, height)
      switch (effectiveType) {
        case 'custom_image':
          // Image itself is rendered by the <img> below; canvas only carries
          // the vignette so pointer interaction still ripples over it.
          if (touch.pointer && touch.energy > 0.02) auraAndRipple(ctx, width, height, touch, '#38BDF8', '#C084FC')
          else if (touch.rippleOrigin && touch.rippleProgress < 1) rippleRing(ctx, width, height, touch.rippleOrigin, touch.rippleProgress, '#7DD3FC')
          break
        case 'custom_code': {
          const parsed = current.customThemeCode ? parseThemeCode(current.customThemeCode) : null
          if (parsed?.ok) drawCustomCode(ctx, width, height, parsed.theme, phase, unitCycle, glow, touch)
          else drawCosmic(ctx, width, height, phase, glow, touch)
          break
        }
        case 'preset_aurora':
        case 'preset_nature':
          drawAurora(ctx, width, height, phase, glow, touch)
          break
        case 'preset_deep_ocean':
          drawOcean(ctx, width, height, phase, glow, touch)
          break
        case 'preset_cyberpunk_matrix':
        case 'preset_matrix_stream':
        case 'preset_crystal_prism':
          drawCyber(ctx, width, height, phase, unitCycle, glow, touch)
          break
        case 'preset_firefly_forest':
          drawFirefly(ctx, width, height, phase, glow, touch)
          break
        case 'preset_sakura_breeze':
        case 'preset_sunset':
          drawSakura(ctx, width, height, phase, glow, touch)
          break
        case 'preset_royal_velvet':
        case 'preset_cyber':
        case 'preset_solar_eclipse':
        case 'preset_volcanic_ember':
          drawRoyal(ctx, width, height, phase, glow, touch)
          break
        default:
          drawCosmic(ctx, width, height, phase, glow, touch)
      }
      // Bottom vignette for text readability (all presets).
      ctx.fillStyle = linear(ctx, 0, 0, 0, height, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.22)']])
      ctx.fillRect(0, 0, width, height)
    }
    frame = requestAnimationFrame(draw)
    // Non-blocking interactivity: listen on the header host element so
    // buttons/links above the canvas keep working (Android uses
    // PointerEventPass.Initial for the same reason).
    const host = canvas.parentElement?.parentElement
    const onPointer = (event: PointerEvent) => {
      if (!interactiveRef.current) return
      const rect = canvas.getBoundingClientRect()
      const pos = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      if (event.type === 'pointerdown' && !touchingRef.current) {
        touchRef.current.rippleOrigin = pos
        rippleStartRef.current = performance.now()
      }
      if (event.buttons > 0 || event.type === 'pointerdown' || event.pointerType === 'mouse') {
        touchRef.current.pointer = pos
        touchingRef.current = event.buttons > 0 || event.type === 'pointerdown'
      }
    }
    const endPointer = () => { touchingRef.current = false }
    host?.addEventListener('pointerdown', onPointer, { passive: true })
    host?.addEventListener('pointermove', onPointer, { passive: true })
    host?.addEventListener('pointerup', endPointer, { passive: true })
    host?.addEventListener('pointercancel', endPointer, { passive: true })
    host?.addEventListener('pointerleave', endPointer, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      visibilityObserver.disconnect()
      host?.removeEventListener('pointerdown', onPointer)
      host?.removeEventListener('pointermove', onPointer)
      host?.removeEventListener('pointerup', endPointer)
      host?.removeEventListener('pointercancel', endPointer)
      host?.removeEventListener('pointerleave', endPointer)
    }
  }, [])

  const showCustomImage = config.type === 'custom_image' && Boolean(config.customUri)
  const clampDim = Math.min(0.85, Math.max(0.05, config.dimOpacity))

  return (
    <div aria-hidden="true" className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}>
      {showCustomImage ? (
        <>
          <img decoding="async" alt="" className="absolute inset-0 h-full w-full object-cover" src={config.customUri ?? ''} />
          <div
            className="absolute inset-0"
            style={{
              background: `linear-gradient(rgba(2,6,23,${Math.min(0.9, clampDim * 0.85)}), rgba(2,6,23,${Math.min(0.92, Math.max(0.15, clampDim * 1.25))}))`,
            }}
          />
        </>
      ) : null}
      <canvas className="absolute inset-0 h-full w-full" ref={canvasRef} />
    </div>
  )
}
