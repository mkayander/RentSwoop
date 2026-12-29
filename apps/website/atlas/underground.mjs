// Source geometry is horizontal. The depth and widths are visual conventions,
// not surveyed tunnel depths. Stencil 1 is the visible building silhouette.
export function underground(T, rail, world) {
  const vertices = [],
    colors = [];
  for (const line of rail) {
    const c = new T.Color(line.color);
    function vertex(x, z) {
      vertices.push(x, -18, z);
      colors.push(c.r, c.g, c.b);
    }
    for (const points of line.paths) {
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1],
          b = points[i];
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        if (len < 0.1) continue;
        const u = ((b.z - a.z) * 11) / len,
          v = ((a.x - b.x) * 11) / len;
        vertex(a.x + u, a.z + v);
        vertex(a.x - u, a.z - v);
        vertex(b.x + u, b.z + v);
        vertex(a.x - u, a.z - v);
        vertex(b.x - u, b.z - v);
        vertex(b.x + u, b.z + v);
      }
    }
    for (const s of line.stations) {
      for (let i = 0; i < 16; i++) {
        const pt = (k) =>
          vertex(
            s.x + Math.cos((k * Math.PI) / 8) * 23,
            s.z + Math.sin((k * Math.PI) / 8) * 23,
          );
        vertex(s.x, s.z);
        pt(i);
        pt(i + 1);
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  const group = new T.Group();
  for (const o of [world.scene.children[1], world.landmarks])
    o.traverse((item) => {
      if (item.isMesh)
        Object.assign(item.material, {
          stencilWrite: true,
          stencilRef: 1,
          stencilZPass: T.ReplaceStencilOp,
        });
    });
  for (const [stencilRef, opacity] of [
    [0, 0.57],
    [1, 0.235],
  ]) {
    const material = new T.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity,
      side: T.DoubleSide,
      depthWrite: false,
      depthFunc: T.GreaterDepth,
      stencilWrite: true,
      stencilWriteMask: 0,
      stencilFunc: T.EqualStencilFunc,
      stencilRef,
    });
    material.forceSinglePass = true;
    group.add(new T.Mesh(geometry, material));
  }
  world.scene.add(group);
  return group;
}
