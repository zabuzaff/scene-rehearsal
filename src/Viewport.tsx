import React, { useEffect, useRef, useState } from 'react'
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { assetClips, defaultRoom, evaluate, ticksPerSecond, type Manifest } from './model'
import { modelInstance } from './model-instance'
import type { Vec, View, Pick } from './view'

function box(parent: T.Object3D, size: Vec, pos: Vec, color: number) {
  const mesh = new T.Mesh(new T.BoxGeometry(...size), new T.MeshStandardMaterial({ color }))
  mesh.position.set(...pos)
  parent.add(mesh)
  return mesh
}

// Stand-in tints for draft boxes, assigned in manifest order so a scene always looks the same.
const standInTints = [0xf1ece2, 0xc9b8ff, 0x8fe6c4, 0xffd59a, 0xabbcff, 0xffb7c9]

// A soft dark disc that grounds a stand-in on the floor.
function contactTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const context = canvas.getContext('2d')!
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32)
  gradient.addColorStop(0, 'rgba(0,0,0,.55)')
  gradient.addColorStop(1, 'rgba(0,0,0,0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, 64, 64)
  return new T.CanvasTexture(canvas)
}

function glowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const context = canvas.getContext('2d')!
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64)
  gradient.addColorStop(0, 'rgba(255,226,176,.16)')
  gradient.addColorStop(1, 'rgba(255,226,176,0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, 128, 128)
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  return texture
}

function primitive(object: Manifest['objects'][number], group: T.Group, tint = 0x778d9c) {
  if ('size' in object) {
    group.scale.fromArray(object.scale)
    group.rotation.set(...object.rotation, 'XYZ')
    if (object.kind === 'box') {
      const mesh = box(group, object.size, [0, 0, 0], tint)
      const [width, height, depth] = object.size.map((length, axis) => length * object.scale[axis])
      // Floors and zones are drawn as glass so they never hide the stand-ins on them.
      const broad = Math.max(width, depth) > 6 && height < Math.max(width, depth) / 4
      mesh.material.roughness = .62
      if (broad) {
        mesh.material.transparent = true
        mesh.material.opacity = .14
        mesh.material.depthWrite = false
      }
      mesh.add(new T.LineSegments(new T.EdgesGeometry(mesh.geometry),
        new T.LineBasicMaterial({ color: broad ? 0xffffff : 0x0b0c14, transparent: true, opacity: broad ? .3 : .28 })))
      group.userData.broad = broad
    } else {
      const marker = new T.Mesh(new T.OctahedronGeometry(.5), new T.MeshStandardMaterial({ color: 0xe3ba78 }))
      marker.scale.fromArray(object.size)
      group.add(marker)
    }
  } else if (object.kind === 'researcher') {
    const color = object.id === 'maya' ? 0x315d79 : 0x9a6042
    const torso = new T.Mesh(new T.CapsuleGeometry(.21, .42, 6, 12), new T.MeshStandardMaterial({ color }))
    torso.position.y = 1.12
    group.add(torso)
    const head = new T.Mesh(new T.SphereGeometry(.19, 18, 12), new T.MeshStandardMaterial({ color: 0xc89b78 }))
    head.position.y = 1.62
    group.add(head)
    for (const x of [-.12, .12]) {
      const leg = box(group, [.16, .65, .17], [x, .43, 0], 0x323e42)
      leg.name = x < 0 ? 'left-leg' : 'right-leg'
    }
  } else if (object.kind === 'chair') {
    box(group, [.6, .13, .59], [0, .49, 0], 0x6a7f77)
    box(group, [.58, .47, .11], [0, .76, .29], 0x6a7f77)
    box(group, [.17, .46, .17], [0, .23, 0], 0x364347)
  } else {
    box(group, [1.7, .12, .82], [0, .82, 0], 0xc4a984)
    for (const x of [-.72, .72]) box(group, [.09, .75, .7], [x, .38, 0], 0x777e70)
    box(group, [.72, .45, .1], [0, 1.18, -.16], 0x253439)
    box(group, [.63, .35, .016], [0, 1.18, -.10], object.kind === 'terminal' ? 0x83b9bd : 0xa7b6a7)
    box(group, [.52, .04, .19], [0, .91, .16], 0x43534e)
  }
}

export default function Viewport({ manifest, scenario, tick, view, onView, onPick, pin, onReady }: {
  manifest: Manifest; scenario: string; tick: number; view: View
  onView?: (v: View) => void; onPick?: (p: Pick, view: View) => void; pin?: Pick; onReady?: (ready: boolean) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const current = useRef({ scenario, tick, onView, onPick, pin, onReady })
  current.current = { scenario, tick, onView, onPick, pin, onReady }
  const controlsRef = useRef<OrbitControls | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const element = host.current!
    current.current.onReady?.(false)
    let renderer
    try { renderer = new T.WebGLRenderer({ antialias: true, alpha: true }) }
    catch { setError('3D rendering is unavailable. Use the object list and event timeline to inspect this rehearsal.'); return }
    setError('')
    const scene = new T.Scene()
    renderer.setClearColor(0x000000, 0)
    if (manifest.version === 3) {
      // Stage lighting: a warm key from above, a cool lavender fill, a dim house.
      scene.add(new T.HemisphereLight(0xdfe3ff, 0x2a2233, 1.5))
      const key = new T.DirectionalLight(0xffe2b0, 2.6)
      key.position.set(4, 10, 6)
      scene.add(key)
      const fill = new T.DirectionalLight(0xb9b0ff, .9)
      fill.position.set(-6, 4, -4)
      scene.add(fill)
    } else {
      scene.add(new T.HemisphereLight(0xffffff, 0x746d60, 2.5))
      const light = new T.DirectionalLight(0xffeed7, 2)
      light.position.set(3, 9, 5)
      scene.add(light)
    }
    const camera = new T.PerspectiveCamera(40, 1, manifest.version === 3 ? .01 : .1, 80)
    camera.position.set(...view.camera)
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.domElement.setAttribute('aria-label', 'Interactive 3D scene')
    element.append(renderer.domElement)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.set(...view.target)
    if (manifest.version !== 3) {
      controls.maxPolarAngle = Math.PI / 2.1
      controls.maxDistance = 27
      controls.minDistance = 3
    }
    controls.update()
    controlsRef.current = controls
    const report = () => current.current.onView?.({ camera: camera.position.toArray(), target: controls.target.toArray() })
    controls.addEventListener('end', report)
    if (manifest.version !== 3) for (const part of manifest.room ?? defaultRoom) {
      const mesh = box(scene, part.size, part.position, part.color)
      if (part.position[1] + part.size[1] / 2 <= 0) {
        mesh.material.color.setHex(0x10121b)
        mesh.material.transparent = true
        mesh.material.opacity = .42
      }
    }
    const groups = new Map<string, T.Group>()
    const mixers = new Map<string, { mixer: T.AnimationMixer; actions: Map<string, T.AnimationAction> }>()
    const dispose = (root: T.Object3D) => root.traverse(node => {
      if (node instanceof T.Mesh || node instanceof T.Line || node instanceof T.LineSegments) {
        node.geometry.dispose()
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
          for (const value of Object.values(material)) if (value instanceof T.Texture) value.dispose()
          material.dispose()
        }
      }
    })
    const detachedScenes: T.Object3D[] = []
    let active = true
    let pending = manifest.objects.filter(object => 'asset' in object && object.asset).length
    let rendered = false
    let tintIndex = 0
    for (const object of manifest.objects) {
      const group = new T.Group()
      group.position.set(...object.position)
      group.userData.id = object.id
      primitive(object, group, manifest.version === 3 && object.kind === 'box' ? standInTints[tintIndex++ % standInTints.length] : undefined)
      scene.add(group)
      groups.set(object.id, group)
      const asset = 'asset' in object ? object.asset : undefined
      if (asset) {
        new GLTFLoader().load('/api/assets/' + asset.hash, async gltf => {
          if (!active) { dispose(gltf.scene); return }
          const names = assetClips(asset)
          const clips = gltf.animations.filter(clip => names.includes(clip.name))
          if (!names.every(name => clips.some(clip => clip.name === name))) {
            dispose(gltf.scene)
            setError('Mapped clip unavailable for ' + object.label)
            return
          }
          let instance
          try { instance = await modelInstance(gltf, asset.node, object.id, names) }
          catch (error) {
            dispose(gltf.scene)
            if (active) setError((error as Error).message)
            return
          }
          const { model, placement } = instance
          if (!active) {
            if (placement !== gltf.scene) dispose(placement)
            dispose(gltf.scene)
            return
          }
          if (placement !== gltf.scene) detachedScenes.push(gltf.scene)
          for (const child of [...group.children]) { group.remove(child); dispose(child) }
          group.add(placement)
          pending -= 1
          if (clips.length) {
            const mixer = new T.AnimationMixer(model)
            const actions = new Map(clips.map(clip => [clip.name, mixer.clipAction(clip).play()]))
            mixers.set(object.id, { mixer, actions })
          }
        }, undefined, () => { if (active) setError('Mapped asset unavailable for ' + object.label) })
      }
    }
    const addRoute = (points: Vec[], height: number) => {
      const geometry = new T.BufferGeometry().setFromPoints(points.map(([x, y, z]) => new T.Vector3(x, y + height, z)))
      // Draft routes are dashed amber cues, like the approved mockup.
      const path = new T.Line(geometry, manifest.version === 3
        ? new T.LineDashedMaterial({ color: 0xffd59a, dashSize: .28, gapSize: .32, transparent: true, opacity: .85 })
        : new T.LineBasicMaterial({ color: 0x4a7789 }))
      path.computeLineDistances()
      scene.add(path)
      return path
    }
    const routes = manifest.version === 3 ? manifest.scenarios.flatMap(s => s.events.flatMap(event =>
      event.route ? [{ scenario: s.id, tick: event.tick, line: addRoute(event.route, .04) }] : [])) : []
    if (manifest.version !== 3) addRoute(manifest.version === 1 ? manifest.route : manifest.outbound.map(p => p.position), .025)
    const draftBounds = manifest.version === 3
      ? new T.Box3().setFromObject(scene).getBoundingSphere(new T.Sphere())
      : undefined
    const span = draftBounds ? Math.min(160, Math.max(20, Math.ceil(draftBounds.radius * 3 / 10) * 10)) : 20
    const floor = new T.Mesh(new T.PlaneGeometry(span, span),
      new T.MeshBasicMaterial({ color: 0x131620, transparent: true, opacity: .44, depthWrite: false }))
    floor.rotation.x = -Math.PI / 2
    floor.position.set(draftBounds?.center.x ?? 0, -.031, draftBounds?.center.z ?? 0)
    floor.renderOrder = -2
    scene.add(floor)
    for (const [divisions, opacity] of [[span, .1], [span / 5, .19]]) {
      const grid = new T.GridHelper(span, divisions, 0xffffff, 0xffffff)
      grid.position.set(floor.position.x, -.03, floor.position.z)
      grid.material.transparent = true
      grid.material.opacity = opacity
      grid.material.depthWrite = false
      grid.renderOrder = -1
      scene.add(grid)
    }
    const shadows: { group: T.Group; mesh: T.Mesh }[] = []
    if (manifest.version === 3 && draftBounds) {
      const glow = new T.Mesh(new T.PlaneGeometry(span * .8, span * .8),
        new T.MeshBasicMaterial({ map: glowTexture(), transparent: true, depthWrite: false }))
      glow.rotation.x = -Math.PI / 2
      glow.position.set(floor.position.x, -.029, floor.position.z)
      glow.renderOrder = -1
      scene.add(glow)
      const texture = contactTexture()
      for (const object of manifest.objects) {
        const group = groups.get(object.id)!
        if (group.userData.broad) continue
        const extent = new T.Box3().setFromObject(group).getSize(new T.Vector3())
        const mesh = new T.Mesh(new T.PlaneGeometry(Math.max(.8, extent.x * 1.9), Math.max(.8, extent.z * 1.9)),
          new T.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }))
        mesh.rotation.x = -Math.PI / 2
        mesh.renderOrder = -1
        scene.add(mesh)
        shadows.push({ group, mesh })
      }
    }
    // Draft stand-ins get glass name pills when there are few enough to stay readable.
    // Only standing stand-ins (people, pillars, props on end) get a pill; flat pads stay quiet.
    const standing = (id: string) => {
      const extent = new T.Box3().setFromObject(groups.get(id)!).getSize(new T.Vector3())
      return extent.y >= .8 && extent.y >= Math.max(extent.x, extent.z) * .8
    }
    const standIns = manifest.version === 3 ? manifest.objects.filter(object => object.kind === 'box' && !groups.get(object.id)!.userData.broad && standing(object.id)) : []
    const labelled = new Set(standIns.length <= 10 ? standIns.map(object => object.id) : [])
    const labels = manifest.objects.flatMap(object => {
      if (object.kind !== 'researcher' && !labelled.has(object.id)) return []
      const label = document.createElement('span')
      label.className = 'actor-label glass'
      // The Objects tab keeps the full name; the pill shows its short form.
      const short = object.label.split(' (')[0]
      label.textContent = short.length > 26 ? short.slice(0, 25).trimEnd() + '…' : short
      label.setAttribute('aria-hidden', 'true')
      element.append(label)
      const group = groups.get(object.id)!
      const lift = object.kind === 'researcher' ? 1.94 : new T.Box3().setFromObject(group).max.y - group.position.y + .35
      return [{ group, label, lift }]
    })
    const labelPoint = new T.Vector3()
    const marker = new T.Mesh(new T.SphereGeometry(.11, 12, 8), new T.MeshBasicMaterial({ color: 0xabbcff }))
    scene.add(marker)
    const resize = new ResizeObserver(() => {
      camera.aspect = element.clientWidth / Math.max(1, element.clientHeight)
      // Preserve room for the cutaway's outer walls in narrow and split viewports.
      const minimumHorizontalFov = T.MathUtils.degToRad(52)
      const verticalFov = 2 * Math.atan(Math.tan(minimumHorizontalFov / 2) / Math.max(.1, camera.aspect))
      camera.fov = Math.max(40, T.MathUtils.radToDeg(verticalFov))
      camera.updateProjectionMatrix()
      renderer.setSize(element.clientWidth, element.clientHeight)
    })
    resize.observe(element)
    let start: [number, number] = [0, 0]
    const down = (event: PointerEvent) => { start = [event.clientX, event.clientY] }
    const pick = (event: PointerEvent) => {
      if (Math.hypot(event.clientX - start[0], event.clientY - start[1]) > 4) return
      const rect = renderer.domElement.getBoundingClientRect()
      const ray = new T.Raycaster()
      ray.setFromCamera(new T.Vector2(2 * (event.clientX - rect.left) / rect.width - 1, 1 - 2 * (event.clientY - rect.top) / rect.height), camera)
      const pickedView = { camera: camera.position.toArray(), target: controls.target.toArray() }
      const hit = ray.intersectObjects([...groups.values()], true)[0]
      if (hit) {
        let node: T.Object3D | null = hit.object
        while (node && groups.get(node.userData.id) !== node) node = node.parent
        if (node) current.current.onPick?.({ object: node.userData.id, point: node.worldToLocal(hit.point).toArray() }, pickedView)
      } else {
        const point = ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0)), new T.Vector3())
        if (point) current.current.onPick?.({ point: point.toArray() }, pickedView)
      }
    }
    renderer.domElement.addEventListener('pointerdown', down)
    renderer.domElement.addEventListener('pointerup', pick)
    let contextAvailable = true
    const contextLost = () => {
      contextAvailable = false
      rendered = false
      current.current.onReady?.(false)
      setError('3D rendering was interrupted. Reload this revision before approving.')
    }
    renderer.domElement.addEventListener('webglcontextlost', contextLost)
    renderer.setAnimationLoop(() => {
      const frame = current.current
      const state = evaluate(manifest, frame.scenario, frame.tick)
      for (const route of routes) route.line.visible = route.scenario === frame.scenario && route.tick <= frame.tick
      const walking = state.activity.startsWith('Walking') || state.activity.startsWith('Returning')
      if (manifest.version === 1) {
        const responder = groups.get(manifest.responder)
        if (responder) {
          const next = evaluate(manifest, frame.scenario, frame.tick + 1).position
          responder.position.fromArray(state.position)
          responder.rotation.y = walking ? Math.atan2(next[0] - state.position[0], next[2] - state.position[2]) : Math.PI
        }
      }
      for (const actor of state.actors) {
        const group = groups.get(actor.id)
        group?.position.fromArray(actor.position)
        if (group) group.rotation.y = actor.heading
      }
      for (const object of manifest.objects) {
        const actor = state.actors.find(actor => actor.id === object.id)
        const moving = actor ? actor.activity === 'outbound' || actor.activity === 'return' :
          manifest.version !== 3 && object.id === manifest.responder && walking
        const group = groups.get(object.id)
        for (const leg of group?.children.filter(node => node.name.endsWith('-leg')) ?? []) {
          leg.rotation.x = moving ? Math.sin(frame.tick * .6) * (leg.name === 'left-leg' ? .45 : -.45) : 0
        }
        const animation = mixers.get(object.id)
        const asset = 'asset' in object ? object.asset : undefined
        if (manifest.version === 3 || !animation || !asset) continue
        const clip = 'clip' in asset ? asset.clip : actor && 'clips' in asset && asset.clips?.[actor.activity]
        const seconds = (actor?.clipTick ?? (object.id !== manifest.responder || walking ? frame.tick : 0)) / ticksPerSecond
        for (const [name, action] of animation.actions) {
          action.enabled = name === clip
          action.paused = true
          const duration = action.getClip().duration
          action.time = duration > 0 ? seconds % duration : 0
        }
        animation.mixer.update(0)
      }
      marker.visible = Boolean(frame.pin)
      if (frame.pin) {
        const anchor = frame.pin.object ? groups.get(frame.pin.object) : undefined
        const point = new T.Vector3(...frame.pin.point)
        marker.position.copy(anchor ? anchor.localToWorld(point) : point)
      }
      if (draftBounds) {
        const far = Math.max(80, camera.position.distanceTo(draftBounds.center) + draftBounds.radius + 1)
        if (far !== camera.far) {
          camera.far = far
          camera.updateProjectionMatrix()
        }
      }
      renderer.render(scene, camera)
      for (const { group, mesh } of shadows) mesh.position.set(group.position.x, -.027, group.position.z)
      for (const { group, label, lift } of labels) {
        labelPoint.copy(group.position)
        labelPoint.y += lift
        labelPoint.project(camera)
        label.hidden = Math.abs(labelPoint.x) > 1 || Math.abs(labelPoint.y) > 1 || Math.abs(labelPoint.z) > 1
        label.style.transform = `translate(${(labelPoint.x + 1) * element.clientWidth / 2}px, ${(1 - labelPoint.y) * element.clientHeight / 2}px) translate(-50%, -50%)`
      }
      if (!rendered && contextAvailable && pending === 0) {
        rendered = true
        current.current.onReady?.(true)
      }
    })
    return () => {
      active = false
      renderer.setAnimationLoop(null)
      resize.disconnect()
      renderer.domElement.removeEventListener('webglcontextlost', contextLost)
      controls.dispose()
      controlsRef.current = null
      for (const { mixer } of mixers.values()) mixer.stopAllAction()
      for (const detached of detachedScenes) dispose(detached)
      dispose(scene)
      renderer.dispose()
      renderer.domElement.remove()
      for (const { label } of labels) label.remove()
    }
  }, [manifest])
  useEffect(() => {
    const controls = controlsRef.current
    if (!controls) return
    const camera = controls.object
    const toTarget = new T.Vector3(...view.target)
    const toCamera = new T.Vector3(...view.camera)
    const fromTarget = controls.target.clone()
    if (camera.position.distanceTo(toCamera) < 1e-4 && fromTarget.distanceTo(toTarget) < 1e-4) return
    // Glide to the new view, orbiting around the target rather than cutting through it.
    const from = new T.Spherical().setFromVector3(camera.position.clone().sub(fromTarget))
    const to = new T.Spherical().setFromVector3(toCamera.clone().sub(toTarget))
    let theta = to.theta - from.theta
    theta = Math.atan2(Math.sin(theta), Math.cos(theta))
    const startedAt = performance.now()
    let frame = 0
    const offset = new T.Spherical()
    const step = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / 650)
      const eased = 1 - (1 - progress) ** 3
      offset.set(from.radius + (to.radius - from.radius) * eased, from.phi + (to.phi - from.phi) * eased, from.theta + theta * eased)
      controls.target.lerpVectors(fromTarget, toTarget, eased)
      camera.position.setFromSpherical(offset).add(controls.target)
      if (progress === 1) { camera.position.copy(toCamera); controls.target.copy(toTarget) }
      controls.update()
      if (progress < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    // The owner's own drag always wins over a glide in progress.
    const stop = () => cancelAnimationFrame(frame)
    controls.addEventListener('start', stop)
    return () => { stop(); controls.removeEventListener('start', stop) }
  }, [view])
  return <div className="viewport"><div className="viewport-host" ref={host}/>{error && <p className="viewport-error" role="status">{error}</p>}</div>
}
