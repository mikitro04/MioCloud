// Visualizzatore 3D (STL, OBJ, 3MF, G-code) basato su three.js (MIT, da CDN, versione fissa).
// Il file viene scaricato dal cloud e disegnato nel browser: non passa da nessun servizio esterno.
// Caricato solo quando si apre un file 3D (import dinamico da preview.js).

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { GCodeLoader } from 'three/addons/loaders/GCodeLoader.js';

const MAX_BYTES = 200 * 1024 * 1024;   // oltre 200 MB il browser del telefono rischia di bloccarsi
const MODEL_COLOR = 0xa78bfa;          // viola chiaro, come il resto del sito
const GCODE_COLOR = 0xc084fc;

let current = null;   // { renderer, controls, frame, resizeObserver, scene }

export function dispose3D() {
    if (!current) return;
    cancelAnimationFrame(current.frame);
    current.resizeObserver.disconnect();
    current.controls.dispose();
    current.scene.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) [].concat(o.material).forEach(m => m.dispose());
    });
    current.renderer.dispose();
    current.renderer.forceContextLoss();
    current = null;
}

function setStatus(box, html) {
    const el = box.querySelector('.v3d-status');
    if (el) el.innerHTML = html;
}

// Scarica il file mostrando l'avanzamento
async function download(url, box) {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`Il server ha risposto ${res.status}`);
    const total = Number(res.headers.get('Content-Length')) || 0;
    if (total > MAX_BYTES) throw new Error('File troppo grande per l\'anteprima (oltre 200 MB): scaricalo.');
    if (!res.body || !total) return res.arrayBuffer();
    const reader = res.body.getReader();
    const chunks = [];
    let loaded = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.length;
        setStatus(box, `Caricamento… ${Math.round(loaded / total * 100)}%`);
    }
    const buf = new Uint8Array(loaded);
    let offset = 0;
    for (const c of chunks) { buf.set(c, offset); offset += c.length; }
    return buf.buffer;
}

// Dal contenuto del file all'oggetto 3D
function parse(ext, buffer) {
    const material = new THREE.MeshStandardMaterial({ color: MODEL_COLOR, metalness: 0.1, roughness: 0.55, flatShading: false });
    if (ext === 'stl') {
        const geometry = new STLLoader().parse(buffer);
        geometry.computeVertexNormals();
        const mesh = new THREE.Mesh(geometry, material);
        mesh.rotation.x = -Math.PI / 2;   // STL delle stampanti: asse Z verso l'alto
        return { object: mesh, kind: 'mesh' };
    }
    if (ext === '3mf') {
        const group = new ThreeMFLoader().parse(buffer);
        group.traverse(o => { if (o.isMesh) { o.material = material; o.geometry = flatNormals(o.geometry); } });
        group.rotation.x = -Math.PI / 2;  // anche il 3MF ha l'asse Z verso l'alto
        return { object: group, kind: 'mesh' };
    }
    const text = new TextDecoder().decode(buffer);
    if (ext === 'obj') {
        const group = new OBJLoader().parse(text);
        group.traverse(o => {
            if (!o.isMesh) return;
            o.material = material;
            if (!o.geometry.attributes.normal) o.geometry = flatNormals(o.geometry);
        });
        return { object: group, kind: 'mesh' };
    }
    // G-code: si mostrano solo le linee stampate, non gli spostamenti a vuoto
    const group = new GCodeLoader().parse(text);
    let layers = 0;
    group.traverse(o => {
        if (!o.isLineSegments) return;
        if (o.material.name === 'path') o.visible = false;
        else { o.material.color.set(GCODE_COLOR); layers++; }
    });
    return { object: group, kind: 'gcode' };
}

// Normali per faccia: spigoli netti (un cubo resta un cubo). Su file molto fini sembrano comunque lisci.
function flatNormals(geometry) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (g !== geometry) geometry.dispose();
    g.computeVertexNormals();
    return g;
}

// Ingombro delle sole parti visibili (nel G-code esclude gli spostamenti a vuoto, che sono nascosti)
function visibleBox(object) {
    object.updateMatrixWorld(true);
    const box = new THREE.Box3();
    object.traverse(o => {
        if (!o.geometry || !o.visible) return;
        o.geometry.computeBoundingBox();
        box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld));
    });
    return box.isEmpty() ? new THREE.Box3().setFromObject(object) : box;
}

function countTriangles(object) {
    let n = 0;
    object.traverse(o => {
        if (!o.isMesh) return;
        const g = o.geometry;
        n += g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    });
    return Math.round(n);
}

const fmtMm = (v) => v.toLocaleString('it-IT', { maximumFractionDigits: v < 10 ? 2 : 1 });

export async function open3D(box, url, ext) {
    dispose3D();
    box.innerHTML = `
        <div class="v3d relative w-full h-[72vh] rounded-lg overflow-hidden bg-[#08040d]">
            <div class="v3d-status absolute inset-0 flex items-center justify-center text-sm text-purple-300/70">Caricamento…</div>
            <div class="v3d-bar absolute left-2 right-2 bottom-2 hidden flex-wrap items-center justify-between gap-2 pointer-events-none">
                <span class="v3d-info text-[11px] sm:text-xs text-purple-200/90 bg-[#160c24]/85 border border-purple-800/60 rounded-lg px-2.5 py-1.5 tabular-nums"></span>
                <span class="flex items-center gap-1.5 pointer-events-auto">
                    <button class="v3d-btn" data-act="wire" title="Mostra i triangoli">Griglia</button>
                    <button class="v3d-btn" data-act="reset" title="Torna alla vista iniziale">Centra</button>
                </span>
            </div>
            <div class="v3d-help absolute top-2 left-2 hidden text-[11px] text-purple-300/60 pointer-events-none">${matchMedia('(pointer: coarse)').matches
                ? 'Trascina per ruotare · pizzica per lo zoom · due dita per spostare'
                : 'Trascina per ruotare · rotella per lo zoom · tasto destro per spostare'}</div>
        </div>`;
    const wrap = box.querySelector('.v3d');

    let parsed;
    try {
        const buffer = await download(url, wrap);
        setStatus(wrap, 'Preparazione del modello…');
        await new Promise(r => setTimeout(r, 30));   // lascia aggiornare il messaggio prima del calcolo
        parsed = parse(ext, buffer);
    } catch (err) {
        setStatus(wrap, `<div class="text-center px-4"><p class="text-rose-300 mb-3">Impossibile mostrare il modello.</p><p class="text-xs text-purple-300/60">${String(err.message || err).replace(/</g, '&lt;')}</p></div>`);
        return;
    }
    if (!box.contains(wrap)) return;   // nel frattempo l'anteprima è stata chiusa

    // Scena, luci e piano di appoggio
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x08040d);
    scene.add(new THREE.HemisphereLight(0xf5f3ff, 0x1a0e2b, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    scene.add(sun);
    const object = parsed.object;
    scene.add(object);

    // Il modello viene appoggiato sul piano e centrato
    const bbox = visibleBox(object);
    const size = bbox.getSize(new THREE.Vector3());
    const center = bbox.getCenter(new THREE.Vector3());
    object.position.sub(new THREE.Vector3(center.x, bbox.min.y, center.z));
    const radius = Math.max(size.x, size.y, size.z) || 1;
    const grid = new THREE.GridHelper(radius * 2.4, 24, 0x7c3aed, 0x2e1065);
    grid.material.transparent = true;
    grid.material.opacity = 0.55;
    scene.add(grid);

    const camera = new THREE.PerspectiveCamera(40, 1, radius / 1000, radius * 100);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    wrap.prepend(renderer.domElement);
    renderer.domElement.classList.add('block', 'w-full', 'h-full', 'touch-none');

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    const home = () => {
        const target = new THREE.Vector3(0, size.y / 2, 0);
        const dist = radius * 2.3;
        camera.position.set(target.x + dist * 0.75, target.y + dist * 0.6, target.z + dist * 0.9);
        controls.target.copy(target);
        controls.update();
    };
    home();

    const resize = () => {
        const w = wrap.clientWidth, h = wrap.clientHeight;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(wrap);
    resize();

    current = { renderer, controls, scene, resizeObserver, frame: 0 };
    const loop = () => {
        current.frame = requestAnimationFrame(loop);
        controls.update();
        sun.position.copy(camera.position);   // luce "dalla camera": il lato visto è sempre illuminato
        renderer.render(scene, camera);
    };
    loop();

    // Informazioni e pulsanti
    wrap.querySelector('.v3d-status').remove();
    const dims = `${fmtMm(size.x)} × ${fmtMm(size.z)} × ${fmtMm(size.y)} mm`;
    const extra = parsed.kind === 'mesh' ? ` · ${countTriangles(object).toLocaleString('it-IT')} triangoli` : '';
    wrap.querySelector('.v3d-info').innerText = dims + extra;
    const bar = wrap.querySelector('.v3d-bar');
    bar.classList.remove('hidden');
    bar.classList.add('flex');
    wrap.querySelector('.v3d-help').classList.remove('hidden');
    const wireBtn = wrap.querySelector('[data-act="wire"]');
    if (parsed.kind !== 'mesh') wireBtn.remove();
    else wireBtn.onclick = () => {
        object.traverse(o => { if (o.isMesh) o.material.wireframe = !o.material.wireframe; });
        wireBtn.classList.toggle('v3d-on');
    };
    wrap.querySelector('[data-act="reset"]').onclick = home;
}
