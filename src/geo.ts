import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Box whose UVs are scaled to world size so tiling textures keep a constant texel density. */
export function boxGeo(w: number, h: number, d: number, tile = 1): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const dims: [number, number][] = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    for (let i = 0; i < 4; i++) {
      const k = f * 4 + i;
      uv.setXY(k, (uv.getX(k) * dims[f][0]) / tile, (uv.getY(k) * dims[f][1]) / tile);
    }
  }
  return g;
}

/** Cylinder with UVs scaled by circumference / height. */
export function cylGeo(rTop: number, rBottom: number, h: number, seg = 10, tile = 1, open = false): THREE.CylinderGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBottom, h, seg, 1, open);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const circ = Math.PI * (rTop + rBottom);
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (uv.getX(i) * circ) / tile, (uv.getY(i) * h) / tile);
  }
  return g;
}

export function sphereGeo(r: number, ws = 10, hs = 8): THREE.SphereGeometry {
  return new THREE.SphereGeometry(r, ws, hs);
}

export function mat4(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
  return m;
}

/**
 * Collects geometry per material and merges it into one mesh per material.
 * Cuts draw calls for the many static world pieces.
 */
export class Builder {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(mat: THREE.Material, geo: THREE.BufferGeometry, m?: THREE.Matrix4): this {
    if (m) geo.applyMatrix4(m);
    const flat = geo.index ? geo.toNonIndexed() : geo;
    // Drop attributes that would stop mergeGeometries from combining buffers.
    for (const name of Object.keys(flat.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') flat.deleteAttribute(name);
    }
    if (!flat.attributes.uv) {
      const count = flat.attributes.position.count;
      flat.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (!flat.attributes.normal) flat.computeVertexNormals();
    let arr = this.parts.get(mat);
    if (!arr) {
      arr = [];
      this.parts.set(mat, arr);
    }
    arr.push(flat);
    return this;
  }

  addAt(mat: THREE.Material, geo: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): this {
    return this.add(mat, geo, mat4(x, y, z, rx, ry, rz, sx, sy, sz));
  }

  build(parent: THREE.Object3D, castShadow: boolean, receiveShadow: boolean): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const [mat, arr] of this.parts) {
      if (arr.length === 0) continue;
      const merged = arr.length === 1 ? arr[0] : mergeGeometries(arr, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      parent.add(mesh);
      out.push(mesh);
    }
    this.parts.clear();
    return out;
  }
}
