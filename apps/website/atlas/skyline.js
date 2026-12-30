import * as T from "three";

// One scaled, rotated box per distant building, one draw per visible tile.
// Keep positions in the same east/south axes as the detailed geometry.
export function skylineMesh(packed, blend, roofs, night) {
  const geo = new T.InstancedBufferGeometry();
  const box = new T.BoxGeometry(1, 1, 1);
  // Batch 128 prisms per instance. Sending tens of thousands of tiny
  // instances is especially expensive on software WebGL implementations.
  const batch = 128;
  const indices = [];
  const positions = [],
    normals = [];
  for (let i = 0; i < batch; i++) {
    const offset = positions.length / 3;
    positions.push(...box.attributes.position.array);
    normals.push(...box.attributes.normal.array);
    for (const [j, index] of box.index.array.entries()) {
      if (j < 18 || j >= 24) indices.push(offset + index); // omit underside
    }
  }
  geo.setIndex(indices);
  geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
  // Two RGBA texels per building. All 24 bits of a roof color are
  // representable exactly in a float. Each texture row holds one batch.
  const stride = 8;
  const blocks = packed.map((records) => {
    const values = new Float32Array((records.length / 7) * stride);
    for (let i = 0, j = 0; i < records.length; i += 7, j += stride) {
      const angle = (records[i + 4] * Math.PI) / 180;
      const c = Math.cos(angle),
        s = Math.sin(angle),
        w = records[i + 2],
        d = records[i + 3];
      const roof = roofs[records[i + 6]];
      values.set(
        [
          records[i],
          records[i + 1],
          records[i + 5] / 10 + (i % 17) * 0.016,
          roof,
          c * w,
          s * w,
          -s * d,
          c * d,
        ],
        j,
      );
    }
    return values;
  });
  const rows = Math.max(
    1,
    Math.ceil(blocks.reduce((sum, b) => sum + b.length, 0) / (batch * stride)),
  );
  const pixels = new Float32Array(rows * batch * stride);
  const texture = new T.DataTexture(
    pixels,
    2 * batch,
    rows,
    T.RGBAFormat,
    T.FloatType,
  );
  geo.addEventListener("dispose", () => texture.dispose());
  const count = { value: 0 };
  let last;
  function show(mask) {
    if (last === mask) return;
    last = mask;
    let offset = 0;
    for (const [id, block] of blocks.entries()) {
      if (!(mask & (1 << id))) continue;
      pixels.set(block, offset);
      offset += block.length;
    }
    count.value = offset / stride;
    geo.instanceCount = Math.ceil(count.value / batch);
    mesh.visible = offset > 0;
    texture.needsUpdate = true;
  }
  const mat = new T.ShaderMaterial({
    ...blend,
    uniforms: {
      amount: { value: 1 },
      dusk: night,
      blocks: { value: texture },
      count,
    },
    vertexShader: `uniform highp sampler2D blocks;uniform int count;
      uniform float dusk;varying vec3 tint;
      void main(){
        int slot=gl_VertexID/24;
        if(gl_InstanceID*${batch}+slot>=count){gl_Position=vec4(2.,2.,2.,1.);return;}
        vec4 centerHeight=texelFetch(blocks,ivec2(2*slot,gl_InstanceID),0);
        vec4 axes=texelFetch(blocks,ivec2(2*slot+1,gl_InstanceID),0);
        int color=int(centerHeight.w);
        vec3 roof=vec3(color>>16,(color>>8)&255,color&255)/255.;
        vec2 xz=centerHeight.xy+axes.xy*position.x+axes.zw*position.z;
        float y=centerHeight.z*(position.y+.5);
        vec2 n=normalize(axes.xy)*normal.x+normalize(axes.zw)*normal.z;
        float lighting=(.82+.17*dot(n,vec2(-.81,.55)))*(.89+.22*position.y);
        vec3 wall=mix(vec3(.94,.86,.77),vec3(.20,.25,.40),dusk)*lighting;
        tint=mix(wall,mix(roof,vec3(.275,.333,.467),dusk),normal.y);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(xz.x,y,xz.y,1.);
      }`,
    fragmentShader: `varying vec3 tint;uniform float amount;
      void main(){gl_FragColor=vec4(tint,amount);}`,
  });
  const mesh = new T.Mesh(geo, mat);
  // The selector already culled against the world bounds of the tile.
  mesh.frustumCulled = false;
  return { mesh, show };
}
