import * as T from 'three'
import { Reflector } from 'three/addons/objects/Reflector.js'

// Each pixel of the auxiliary target stores two independent 16-bit indices.
// RG identifies the visible subject, BA the mirror surface, if any.
// Opaque black (0, 0, 0, 255) is empty. No picking colors reach the canvas.
const mirrorShader = {
    ...Reflector.ReflectorShader,
    uniforms: { ...Reflector.ReflectorShader.uniforms, measuring: { value: false } },
    fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform vec3 color;
        uniform bool measuring;
        varying vec4 vUv;
        void main() {
            vec3 reflected = texture2DProj(tDiffuse, vUv).rgb;
            if (measuring) {
                gl_FragColor = vec4(reflected.rg, color.r, 1.0 - color.g);
            } else {
                gl_FragColor = vec4(reflected * mix(vec3(1.0), color, 0.08), 1.0);
            }
            #include <colorspace_fragment>
        }`,
}

function summarize(objects, data, width, height) {
    const stats = objects.map(() => ({ pixels: 0, directPixels: 0, reflectedPixels: 0, x: 0, y: 0 }))
    function add(id, x, y, reflected) {
        const hit = stats[id - 1]
        hit.pixels++
        if (reflected) hit.reflectedPixels++
        else hit.directPixels++
        hit.x += x
        hit.y += y
    }
    for (let row = 0, i = 0; row < height; row++) {
        const y = height - row - .5
        for (let x = .5; x < width; x++, i += 4) {
            const id = data[i] + 256 * data[i + 1]
            const glass = data[i + 2] + 256 * (255 - data[i + 3])
            if (id) add(id, x, y, glass !== 0)
            if (glass) add(glass, x, y, false)
        }
    }
    const result = Object.create(null)
    stats.forEach((v, i) => {
        if (!v.pixels) return
        v.x /= width * v.pixels
        v.y /= height * v.pixels
        result[objects[i].id] = v
    })
    return result
}

// Flat face shading keeps turns legible without adding landmarks to actors.
function shadedBox() {
    const box = new T.BoxGeometry()
    const colors = []
    for (const intensity of [.8, .8, 1, .6, 1, .7]) {
        for (let v = 0; v < 12; v++) colors.push(intensity)
    }
    box.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    return box
}

// A spline through each row followed by one down each interpolated column.
// Both sampling grids land on every knot, including attachments at the hem.
function fabric(rows) {
    function spline(n) {
        const points = Array.from({ length: n }, () => new T.Vector3())
        const curve = n === 2 ? new T.LineCurve3(...points) : new T.CatmullRomCurve3(points, false, 'catmullrom')
        const steps = (n - 1) * T.MathUtils.clamp(Math.floor(144 / (n - 1)), 8, 16)
        return { points, curve, steps }
    }
    const across = rows.map(row => spline(row.length)), down = spline(rows.length)
    const w = across[0].steps, h = down.steps
    const geometry = new T.PlaneGeometry(1, 1, w, h)
    const position = geometry.getAttribute('position').setUsage(T.DynamicDrawUsage)
    const sample = new T.Vector3()

    // World-space light stays fixed across cuts. A soft grazing highlight
    // separates graphite folds even when the base pigment is nearly black.
    const material = new T.ShaderMaterial({
        side: T.DoubleSide,
        uniforms: { tint: { value: new T.Color() } },
        vertexShader: `
            varying vec3 face, towardEye;
            varying float hem;
            void main() {
                face = normal;
                towardEye = cameraPosition - position;
                hem = uv.y;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }`,
        fragmentShader: `
            uniform vec3 tint;
            varying vec3 face, towardEye;
            varying float hem;
            void main() {
                vec3 n = normalize(face) * (gl_FrontFacing ? 1.0 : -1.0);
                float key = smoothstep(-0.45, 0.95, dot(n, normalize(vec3(-0.85, 0.52, 0.45))));
                float edge = 1.0 - abs(dot(n, normalize(towardEye)));
                vec3 light = tint * (0.28 + 1.12 * key + 0.14 * n.y);
                light += vec3(0.009 * key * key + 0.018 * edge * edge);
                light *= 0.82 + 0.18 * smoothstep(0.01, 0.024, hem);
                gl_FragColor = vec4(light, 1.0);
                #include <colorspace_fragment>
            }`,
    })

    function update(o) {
        material.uniforms.tint.value.set(o.color)
        o.rows.forEach((row, i) => row.forEach((p, j) => across[i].points[j].fromArray(p)))
        for (let x = 0; x <= w; x++) {
            across.forEach(({ curve }, i) => curve.getPoint(x / w, down.points[i]))
            for (let y = 0; y <= h; y++) {
                down.curve.getPoint(y / h, sample)
                position.setXYZ(y * (w + 1) + x, sample.x, sample.y, sample.z)
            }
        }
        position.needsUpdate = true
        geometry.computeVertexNormals()
        geometry.computeBoundingBox()
        geometry.computeBoundingSphere()
    }
    return { material, geometry, update }
}

function topology(o) {
    return o.kind === 'cloth' ? [o.rows.length, o.rows[0].length].join('x') : o.points?.length
}

function createObject(spec, index, shapes, camera) {
    const root = new T.Group()
    const cloth = spec.kind === 'cloth' ? fabric(spec.rows) : null
    const paint = cloth?.material ?? new T.MeshBasicMaterial({ vertexColors: spec.kind !== 'line' })
    const code = index + 1
    const mask = new T.MeshBasicMaterial({ side: paint.side })
    mask.color.setRGB((code & 255) / 255, (code >> 8) / 255, 0)
    const meshes = []
    function add(shape) {
        const mesh = new T.Mesh(shape, paint)
        root.add(mesh)
        meshes.push(mesh)
        return mesh
    }
    let glass
    if (cloth) add(cloth.geometry)
    else if (spec.kind === 'line') {
        for (let i = 1; i < spec.points.length; i++) add(shapes.rod)
    } else {
        add(shapes.box)
        if (spec.kind === 'mirror') {
            glass = new Reflector(shapes.pane, {
                shader: mirrorShader, textureWidth: 1, textureHeight: 1, multisample: 0,
            })
            // Direct views see the reflecting pane. The reflected camera sees
            // only solid objects, including the backing of any other mirror.
            glass.layers.set(1)
            glass.getReflectionCamera(camera).layers.set(0)
            const texture = glass.getRenderTarget().texture
            texture.minFilter = texture.magFilter = T.NearestFilter
            root.add(glass)
        }
    }

    const start = new T.Vector3(), delta = new T.Vector3(), up = new T.Vector3(0, 1, 0)
    function update(o, width, height, overview) {
        root.visible = o.visible
        if (!root.visible) return
        if (cloth) return cloth.update(o)
        paint.color.set(o.color)
        if (o.kind === 'line') {
            meshes.forEach((rod, i) => {
                start.fromArray(o.points[i])
                delta.fromArray(o.points[i + 1]).sub(start)
                const length = delta.length()
                rod.visible = length > 0
                if (!length) return
                rod.scale.set(o.radius, length, o.radius)
                rod.position.copy(start).addScaledVector(delta, .5)
                rod.quaternion.setFromUnitVectors(up, delta.normalize())
            })
            return
        }
        root.position.fromArray(o.p)
        root.rotation.y = T.MathUtils.degToRad(o.yaw)
        const box = meshes[0]
        box.scale.fromArray(o.size)
        if (o.kind === 'actor') {
            box.scale.y = o.height
            box.position.y = o.height / 2
        }
        if (glass) {
            glass.visible = !overview
            glass.scale.set(o.size[0], o.size[1], 1)
            glass.position.z = o.size[2] / 2 + .0002
            glass.getRenderTarget().setSize(width, height)
        }
    }

    function measure(active) {
        const material = active ? mask : paint
        for (const mesh of meshes) mesh.material = material
        if (glass) {
            glass.material.uniforms.measuring.value = active
            glass.material.uniforms.color.value.copy(material.color)
        }
    }

    function dispose() {
        paint.dispose()
        mask.dispose()
        cloth?.geometry.dispose()
        glass?.dispose()
    }
    return { root, update, measure, dispose, kind: spec.kind, topology: topology(spec) }
}

// Orthographic plan view. The center line and two field-of-view rays are
// attached only while inspecting the stage, never to the motion reference.
function overhead(scene, camera, top, guide, look) {
    const eye = camera.position, aim = new T.Vector3(...look)
    const reach = eye.distanceTo(aim)
    const halfWidth = reach * Math.tan(T.MathUtils.degToRad(camera.fov / 2)) * camera.aspect
    const offset = new T.Vector3(halfWidth, 0, 0).applyQuaternion(camera.quaternion)
    const a = aim.clone().add(offset), b = aim.clone().sub(offset)
    const bounds = new T.Box3().setFromPoints([eye, aim, a, b])
    // Invisible props may still hold transforms from a previous seek.
    scene.updateMatrixWorld()
    scene.traverseVisible(mesh => {
        if (!mesh.isMesh) return
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
        bounds.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld))
    })
    const center = bounds.getCenter(new T.Vector3()), size = bounds.getSize(new T.Vector3())
    const h = Math.max(1, size.x / camera.aspect, size.z) * .59
    const w = h * camera.aspect
    Object.assign(top, { left: -w, right: w, top: h, bottom: -h, far: size.y + 10 })
    top.up.set(0, 0, -1)
    top.position.set(center.x, bounds.max.y + 5, center.z)
    top.lookAt(center)
    top.updateProjectionMatrix()

    const r = Math.min(w, h) * .045
    const eyeMark = [[-r,-r], [r,-r], [r,r], [-r,r]].map(([x,z]) =>
        new T.Vector3(eye.x + x, eye.y, eye.z + z))
    const [p, q, u, v] = eyeMark
    guide.geometry.setFromPoints([eye, aim, eye, a, eye, b, a, b, p, q, q, u, u, v, v, p])
    scene.add(guide)
}

export function createWorld(canvas, plan) {
    const renderer = new T.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true })
    let width = plan.width, height = plan.height
    renderer.setSize(width, height, false)
    const scene = new T.Scene()
    scene.background = new T.Color()
    const camera = new T.PerspectiveCamera(45, width / height, .005, 10000)
    camera.layers.enable(1)
    const top = new T.OrthographicCamera()
    const guide = new T.LineSegments(new T.BufferGeometry(),
        new T.LineBasicMaterial({ color: 0xffc336, depthTest: false, depthWrite: false }))
    guide.frustumCulled = false
    guide.renderOrder = 100
    const shapes = { box: shadedBox(), pane: new T.PlaneGeometry(), rod: new T.CylinderGeometry(1, 1, 1, 10) }
    const ids = new T.WebGLRenderTarget(width, height)
    let data, set, nodes = []
    function clear() {
        scene.clear()
        for (const node of nodes) node.dispose()
    }

    function draw(state, { overview = false, measure = false } = {}) {
        if (canvas.width !== width || canvas.height !== height) {
            width = canvas.width
            height = canvas.height
            renderer.setSize(width, height, false)
            ids.setSize(width, height)
            data = undefined
        }
        const { objects, background } = state
        if (set !== state.set || nodes.length !== objects.length ||
            nodes.some((n, i) => n.kind !== objects[i].kind || n.topology !== topology(objects[i]))) {
            clear()
            set = state.set
            nodes = objects.map((o, i) => createObject(o, i, shapes, camera))
            for (const node of nodes) scene.add(node.root)
        }
        nodes.forEach((n, i) => n.update(objects[i], width, height, overview))
        const { eye, look, mm } = state.camera
        camera.position.fromArray(eye)
        camera.up.fromArray(state.camera.up ?? [0, 1, 0])
        camera.lookAt(...look)
        camera.aspect = width / height
        // The long side of the capture gate is 36 mm in either orientation.
        camera.fov = T.MathUtils.radToDeg(2 * Math.atan(18 / Math.max(1, camera.aspect) / mm))
        camera.updateProjectionMatrix()
        if (overview) overhead(scene, camera, top, guide, look)
        const lens = overview ? top : camera
        let stats
        if (measure) {
            data ??= new Uint8Array(width * height * 4)
            scene.background.set(0)
            guide.visible = false
            for (const node of nodes) node.measure(true)
            renderer.setRenderTarget(ids)
            renderer.render(scene, lens)
            renderer.readRenderTargetPixels(ids, 0, 0, width, height, data)
            renderer.setRenderTarget(null)
            stats = summarize(objects, data, width, height)
        }
        scene.background.set(background)
        guide.visible = true
        for (const node of nodes) node.measure(false)
        renderer.render(scene, lens)
        scene.remove(guide)
        return stats
    }

    function dispose() {
        clear()
        for (const shape of Object.values(shapes)) shape.dispose()
        guide.geometry.dispose()
        guide.material.dispose()
        ids.dispose()
        renderer.dispose()
    }
    return { draw, dispose }
}
