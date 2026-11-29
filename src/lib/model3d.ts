// 3D preview: glTF/GLB, OBJ and MagicaVoxel models in a small orbit viewer (drag to rotate,
// scroll to zoom). Loaded on demand so three.js only downloads when someone previews a model.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { api } from './api';
import { readVox } from './formats';

export async function mountModel(host: HTMLElement, path: string, onInfo?: (s: string) => void): Promise<() => void> {
  const W = host.clientWidth, H = host.clientHeight;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio); renderer.setSize(W, H);
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, W / H, 0.01, 5000);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(3, 5, 4); scene.add(sun);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.autoRotate = true; controls.autoRotateSpeed = 1.2;
  renderer.domElement.addEventListener('pointerdown', () => { controls.autoRotate = false; }, { once: true });

  const ext = path.split('.').pop()!.toLowerCase();
  let obj: THREE.Object3D;
  if (ext === 'vox') {
    const v = await readVox(path);
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85 });
    const mesh = new THREE.InstancedMesh(geo, mat, v.voxels.length);
    const m = new THREE.Matrix4(), col = new THREE.Color();
    v.voxels.forEach((p, i) => { m.setPosition(p.x, p.z, -p.y); mesh.setMatrixAt(i, m); mesh.setColorAt(i, col.setHex(v.palette[(p.c - 1) & 255])); });
    mesh.computeBoundingBox?.(); mesh.computeBoundingSphere?.();
    obj = mesh;
    (obj as any).__bounds = new THREE.Box3(new THREE.Vector3(-0.5, -0.5, -v.size[1] + 0.5), new THREE.Vector3(v.size[0] - 0.5, v.size[2] - 0.5, 0.5));
    onInfo?.(`${v.size.join('×')} voxels · ${v.voxels.length} filled`);
  } else if (ext === 'obj') {
    obj = new OBJLoader().parse(await (await fetch(api.fileUrl(path, Date.now()))).text());
    obj.traverse((c: any) => { if (c.isMesh && (!c.material || Array.isArray(c.material) === false && !c.material.map)) c.material = new THREE.MeshStandardMaterial({ color: 0xc8c8d0, roughness: 0.7 }); });
  } else {
    const gltf = await new GLTFLoader().loadAsync(api.fileUrl(path, Date.now()));
    obj = gltf.scene;
    if (gltf.animations.length) {
      const mixer = new THREE.AnimationMixer(obj); mixer.clipAction(gltf.animations[0]).play();
      const clock = new THREE.Clock(); (obj as any).__tick = () => mixer.update(clock.getDelta());
    }
  }
  scene.add(obj);
  // frame the model
  const box: THREE.Box3 = (obj as any).__bounds || new THREE.Box3().setFromObject(obj); const size = box.getSize(new THREE.Vector3()); const center = box.getCenter(new THREE.Vector3());
  obj.position.sub(center);
  const r = Math.max(size.x, size.y, size.z) || 1;
  camera.position.set(r * 1.3, r * 0.9, r * 1.6); camera.near = r / 100; camera.far = r * 100; camera.updateProjectionMatrix();
  controls.target.set(0, 0, 0);
  if (ext !== 'vox') { let tris = 0; obj.traverse((c: any) => { if (c.isMesh) tris += (c.geometry.index ? c.geometry.index.count : c.geometry.attributes.position.count) / 3; }); onInfo?.(`${Math.round(tris).toLocaleString()} triangles · ${size.x.toFixed(2)} × ${size.y.toFixed(2)} × ${size.z.toFixed(2)}`); }

  let raf = 0;
  const loop = () => { controls.update(); (obj as any).__tick?.(); renderer.render(scene, camera); raf = requestAnimationFrame(loop); };
  loop();
  return () => { cancelAnimationFrame(raf); controls.dispose(); renderer.dispose(); renderer.domElement.remove(); };
}
