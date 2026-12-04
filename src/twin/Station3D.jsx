import React, { useEffect, useRef } from 'react'
import * as T from 'three'

function makeTextTexture(lines, bg) {
  const c = document.createElement('canvas')
  c.width = 512; c.height = 192
  const ctx = c.getContext('2d')
  ctx.fillStyle = bg; ctx.fillRect(0, 0, 512, 192)
  ctx.fillStyle = '#111'
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  if (lines.length === 1) {
    ctx.font = 'bold 96px sans-serif'
    ctx.fillText(lines[0], 256, 96, 465)
  } else {
    ctx.font = 'bold 72px sans-serif'
    ctx.fillText(lines[0], 256, 68)
    ctx.font = 'bold 56px monospace'
    ctx.fillText(lines[1], 256, 136)
  }
  const tex = new T.CanvasTexture(c)
  tex.colorSpace = T.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

export default function Station3D({ frame, onReady, onError }) {
  const hostRef = useRef(null)
  const stateRef = useRef(null)
  const frameRef = useRef(frame)
  frameRef.current = frame

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let renderer
    try {
      renderer = new T.WebGLRenderer({ antialias: true, alpha: true })
    } catch (e) { onError && onError(e); return }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    const canvas = renderer.domElement
    canvas.style.display = 'block'
    host.appendChild(canvas)

    const scene = new T.Scene()
    scene.background = new T.Color(0x0b1830)
    const camera = new T.PerspectiveCamera(45, 1, 0.1, 100)
    camera.position.set(0.6, 4.7, 6)
    camera.lookAt(-0.7, 0.6, 0)
    scene.add(new T.AmbientLight(0xffffff, 0.55))
    const d1 = new T.DirectionalLight(0xffffff, 1.1); d1.position.set(3, 6, 4); scene.add(d1)
    const d2 = new T.DirectionalLight(0x93b4ff, 0.5); d2.position.set(-4, 3, -3); scene.add(d2)

    const metal = new T.MeshStandardMaterial({ color: 0x8a95a5, metalness: 0.9, roughness: 0.35 })
    const dark = new T.MeshStandardMaterial({ color: 0x1c2536, metalness: 0.4, roughness: 0.6 })
    const bench = new T.Mesh(new T.BoxGeometry(11, 0.25, 5), new T.MeshStandardMaterial({ color: 0x2a3548, metalness: 0.8, roughness: 0.4 }))
    bench.position.set(-0.5, -0.125, 0.3); scene.add(bench)
    for (const z of [-1.6, 1.9]) {
      const guide = new T.Mesh(new T.BoxGeometry(10, 0.04, 0.06), dark)
      guide.position.set(-0.5, 0.02, z); scene.add(guide)
    }

    const housing = new T.Group()
    scene.add(housing)
    const shellMat = new T.MeshStandardMaterial({ color: 0xe8e4d8, roughness: 0.55, metalness: 0.05 })
    const box = new T.Mesh(new T.BoxGeometry(1.2, 0.65, 0.9), shellMat)
    box.position.y = 0.325; housing.add(box)
    const seamMat = new T.MeshStandardMaterial({ color: 0xc9c4b6, roughness: 0.7 })
    const seam = new T.Mesh(new T.BoxGeometry(1.18, 0.02, 0.02), seamMat)
    seam.position.set(0, 0.5, 0.451); housing.add(seam)
    for (const x of [-0.45, 0.45]) {
      const term = new T.Mesh(new T.BoxGeometry(0.18, 0.16, 0.06), metal)
      term.position.set(x, 0.35, 0.451); housing.add(term)
    }

    const sealMat = new T.MeshBasicMaterial({ side: T.DoubleSide, toneMapped: false })
    const serialMat = new T.MeshBasicMaterial({ side: T.DoubleSide, toneMapped: false })
    const markGeo = new T.PlaneGeometry(0.49, 0.23)
    const sealMesh = new T.Mesh(markGeo, sealMat)
    sealMesh.rotation.x = -Math.PI / 2
    sealMesh.position.set(-0.3, 0.651, 0)
    sealMesh.visible = false
    housing.add(sealMesh)
    const serialMesh = new T.Mesh(markGeo, serialMat)
    serialMesh.rotation.x = -Math.PI / 2
    serialMesh.position.set(0.3, 0.651, 0)
    serialMesh.visible = false
    housing.add(serialMesh)
    let sealTex = null
    let serialTex = null
    let serialId = null

    const rodGeo = new T.CylinderGeometry(0.07, 0.07, 1, 16)
    const rod = new T.Mesh(rodGeo, metal)
    rod.rotation.z = -Math.PI / 2
    scene.add(rod)
    const p1Body = new T.Mesh(new T.CylinderGeometry(0.11, 0.11, 0.5, 16), metal)
    p1Body.rotation.z = -Math.PI / 2
    p1Body.position.set(-3.7, 0.37, 0); scene.add(p1Body)

    const plungers = [0.2, 0.8].map((x) => {
      const body = new T.Mesh(new T.CylinderGeometry(0.08, 0.08, 0.8, 16), metal)
      body.position.set(x, 2.15, 0); scene.add(body)
      const tip = new T.Mesh(new T.CylinderGeometry(0.11, 0.11, 0.1, 16), dark)
      scene.add(tip)
      const shaft = new T.Mesh(rodGeo, metal)
      shaft.scale.set(0.6, 1, 0.6)
      scene.add(shaft)
      return { body, tip, shaft }
    })

    stateRef.current = { renderer, scene, camera, housing, rod, plungers, sealMesh, serialMesh, sealMat, serialMat }

    const paint = () => {
      const f = frameRef.current
      if (!f) return
      const S = stateRef.current
      const a = f.strokes[0], b = f.strokes[1], c = f.strokes[2]
      S.housing.position.x = -2 + 2.5 * f.placement
      const tipX = -2.6 + 2.5 * a
      S.rod.scale.y = tipX + 3.45
      S.rod.position.set((tipX - 3.45) / 2, 0.37, 0)

      const tipP2 = 1.70 + (0.653 - 1.70) * b
      const tipP3 = 1.70 + (0.653 - 1.70) * c
      const p2 = S.plungers[0], p3 = S.plungers[1]
      p2.tip.position.set(0.2, tipP2 + 0.05, 0)
      p3.tip.position.set(0.8, tipP3 + 0.05, 0)
      const topP2 = tipP2 + 0.10
      const len2 = 1.75 - topP2
      p2.shaft.position.set(0.2, topP2 + len2 / 2, 0)
      p2.shaft.scale.set(len2 > 0 ? 0.6 : 0.001, Math.max(len2, 0.001), len2 > 0 ? 0.6 : 0.001)
      const topP3 = tipP3 + 0.10
      const len3 = 1.75 - topP3
      p3.shaft.position.set(0.8, topP3 + len3 / 2, 0)
      p3.shaft.scale.set(len3 > 0 ? 0.6 : 0.001, Math.max(len3, 0.001), len3 > 0 ? 0.6 : 0.001)

      S.sealMesh.visible = !!f.sealed
      if (f.sealed && !sealTex) {
        sealTex = makeTextTexture(['SELLO'], '#f2d12b')
        S.sealMat.map = sealTex; S.sealMat.needsUpdate = true
      } else if (!f.sealed && sealTex) {
        sealTex.dispose(); sealTex = null; S.sealMat.map = null; S.sealMat.needsUpdate = true
      }
      const hasSerial = Boolean(f.serial)
      S.serialMesh.visible = hasSerial
      if (hasSerial && serialId !== f.serial) {
        if (serialTex) serialTex.dispose()
        serialId = f.serial
        serialTex = makeTextTexture([String(serialId)], '#ffffff')
        S.serialMat.map = serialTex; S.serialMat.needsUpdate = true
      } else if (!hasSerial && serialTex) {
        serialTex.dispose(); serialTex = null; S.serialMat.map = null; S.serialMat.needsUpdate = true; serialId = null
      }

      S.renderer.render(S.scene, S.camera)
      const hv = S.housing.position.x
      const rodTip = S.rod.position.x + S.rod.scale.y / 2
      const fmt = (n) => n.toFixed(4)
      const ds = canvas.dataset
      ds.placement = fmt((hv + 2) / 2.5)
      ds.seal = S.sealMesh.visible ? 'true' : 'false'
      ds.serial = S.serialMesh.visible && serialId ? String(serialId) : ''
      ds.strokes = [(rodTip + 2.6) / 2.5, ...[p2, p3].map(({ tip }) => (1.75 - tip.position.y) / (1.70 - 0.653))]
        .map((value) => fmt(Math.max(0, Math.min(1, value)))).join(',')
      ds.housingX = fmt(hv)
      ds.housingLeft = fmt(hv - 0.6)
      ds.pusherTipX = fmt(rodTip)
      ds.housingTop = fmt(box.position.y + box.geometry.parameters.height / 2)
      ds.sealToolY = fmt(p2.tip.position.y - 0.05)
      ds.markToolY = fmt(p3.tip.position.y - 0.05)
    }

    stateRef.current.paint = paint
    const ro = new ResizeObserver(() => {
      const w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight)
      renderer.setSize(w, h, false)
      canvas.style.width = '100%'; canvas.style.height = '100%'
      camera.aspect = w / h; camera.updateProjectionMatrix()
      paint()
    })
    ro.observe(host)

    const onLost = (e) => { e.preventDefault(); onError && onError(new Error('WebGL context lost')) }
    canvas.addEventListener('webglcontextlost', onLost, false)

    const w0 = Math.max(1, host.clientWidth), h0 = Math.max(1, host.clientHeight)
    renderer.setSize(w0, h0, false)
    canvas.style.width = '100%'; canvas.style.height = '100%'
    camera.aspect = w0 / h0; camera.updateProjectionMatrix()
    paint()
    onReady && onReady()

    return () => {
      canvas.removeEventListener('webglcontextlost', onLost, false)
      ro.disconnect()
      if (sealTex) sealTex.dispose()
      if (serialTex) serialTex.dispose()
      scene.traverse((o) => { if (o.geometry) o.geometry.dispose() })
      ;[metal, dark, shellMat, seamMat, sealMat, serialMat].forEach((m) => m.dispose())
      bench.material.dispose()
      renderer.dispose()
      stateRef.current = null
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas)
    }
  }, [onReady, onError])

  useEffect(() => {
    if (!frame) return
    const s = stateRef.current
    const paintNow = s && s.paint
    if (!paintNow) return
    try {
      paintNow()
    } catch (err) {
      onError?.(err)
    }
  }, [frame])

  return <div ref={hostRef} style={{ width: '100%', height: '100%' }} />
}
