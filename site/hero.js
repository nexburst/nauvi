// The hero scene: a cluster drawn as a container yard. Each slab is a node,
// each container a pod. Pods get scheduled (drop in), deleted (lift out),
// one crash-loops (red, then restarts) and one stays Pending above a full
// node, the way the app's Overview reports them. Everything is made in code.
// Runs only while the hero is on screen; one still frame under reduced motion.
import * as THREE from "three";
import { RoundedBoxGeometry } from "./vendor/RoundedBoxGeometry.js";

const canvas = document.getElementById("yard");
if (canvas) start(canvas);

function start(canvas) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    renderer.setClearColor(0x0b0e14, 1); // opaque over the still in media/yard.jpg
  } catch {
    return; // no WebGL: the hero keeps its dark ground and the text
  }
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.35;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  // a shader a GPU rejects: drop the canvas so the still (media/yard.jpg) shows
  let failed = false;
  renderer.debug.onShaderError = () => {
    failed = true;
    canvas.classList.remove("on");
    canvas.classList.add("failed");
    renderer.setAnimationLoop(null);
  };
  canvas.addEventListener("webglcontextlost", () => { failed = true; canvas.classList.add("failed"); });

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0b0e14, 26, 58);

  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 200);

  // ---- light: a cool sky, one warm floodlight with soft shadows, a teal rim
  scene.add(new THREE.HemisphereLight(0xb4c6de, 0x0a0d12, 0.9));
  const key = new THREE.DirectionalLight(0xffe2b8, 3.2);
  key.position.set(-14, 22, 10);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -18; key.shadow.camera.right = 18;
  key.shadow.camera.top = 18; key.shadow.camera.bottom = -18;
  key.shadow.camera.near = 1; key.shadow.camera.far = 70;
  key.shadow.bias = -0.0004;
  key.shadow.radius = 4;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x5cd6c6, 1.1);
  rim.position.set(16, 6, -14);
  scene.add(rim);

  // ---- ground
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(160, 160),
    new THREE.MeshStandardMaterial({ color: 0x0d1118, roughness: 0.92, metalness: 0.0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  ground.receiveShadow = true;
  scene.add(ground);

  // floodlights: warm pools on the ground between the nodes, as in a yard at night
  for (const [x, z] of [[0, -2.2], [0, 2.2], [7.6, 0]]) {
    const lamp = new THREE.PointLight(0xffc88a, 18, 9, 1.6);
    lamp.position.set(x, 3.2, z);
    scene.add(lamp);
  }

  // ---- nodes: 6 slabs in 2 rows of 3
  const COLS = 5, ROWS = 3; // pod slots per node
  const SLOT_X = 1.18, SLOT_Z = 0.78;
  const NODE_W = COLS * SLOT_X + 0.5, NODE_D = ROWS * SLOT_Z + 0.5;
  const nodes = [];
  const FULL = 1; // the node with no room left
  const slabGeo = new RoundedBoxGeometry(NODE_W, 0.34, NODE_D, 3, 0.08);
  const slabMat = new THREE.MeshStandardMaterial({ color: 0x1a212c, roughness: 0.62, metalness: 0.35 });
  const edgeMat = new THREE.MeshBasicMaterial({ color: 0x5cd6c6 });
  const nodePos = [
    [-3.6, -2.15], [3.6, -2.15],
    [-3.6, 2.15], [3.6, 2.15],
  ];
  for (const [x, z] of nodePos) {
    const slab = new THREE.Mesh(slabGeo, slabMat);
    slab.position.set(x, 0.17, z);
    slab.castShadow = true; slab.receiveShadow = true;
    scene.add(slab);
    // a status strip along the front edge: the node is Ready
    const strip = new THREE.Mesh(new THREE.BoxGeometry(NODE_W * 0.42, 0.04, 0.04), edgeMat);
    strip.position.set(x - NODE_W * 0.24, 0.3, z + NODE_D / 2 + 0.005);
    scene.add(strip);
    const slots = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      slots.push({ x: x - NODE_W / 2 + 0.25 + SLOT_X * (c + 0.5), z: z - NODE_D / 2 + 0.25 + SLOT_Z * (r + 0.5), pod: null });
    }
    nodes.push({ slots });
    nodeLabel(scene, "worker-" + (nodes.length), x - NODE_W / 2 + 0.3, z < 0 ? z - NODE_D / 2 - 0.45 : z + NODE_D / 2 + 0.75);
  }

  // ---- pods: one instanced mesh of container-shaped boxes
  const POD = { w: 1.02, h: 0.56, d: 0.62 };
  const podGeo = new RoundedBoxGeometry(POD.w, POD.h, POD.d, 2, 0.05);
  // corrugation: a few vertical grooves baked into a tiny canvas texture
  const tex = grooveTexture();
  const podMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.25, map: tex });
  const MAX = nodes.length * COLS * ROWS + 4;
  const pods = new THREE.InstancedMesh(podGeo, podMat, MAX);
  pods.castShadow = true; pods.receiveShadow = true;
  pods.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(pods);

  const RUN = [0x2f7a72, 0x3f9187, 0x2a6068, 0x4fb0a4, 0x34566e, 0x46637d, 0x5a6b7e, 0x7d8a99, 0x2d4a5c];
  const C_RED = new THREE.Color(0xf0646c), C_BRASS = new THREE.Color(0xd8ab63), C_TEAL = new THREE.Color(0x5cd6c6);

  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  const list = []; // {slot, color, state, t0, ...}
  function place(slot, state, t0) {
    const p = { slot, base: new THREE.Color(RUN[Math.floor(rnd() * RUN.length)]), state, t0, yaw: (rnd() - 0.5) * 0.04 };
    slot.pod = p;
    list.push(p);
    return p;
  }
  // fill about 70% of the slots, already landed
  const all = nodes.flatMap((n) => n.slots);
  for (const s of all) if (rnd() < 0.7) place(s, "run", -10);
  // node 2 (index 1) full: the Pending pod has nowhere to go
  for (const s of nodes[FULL].slots) if (!s.pod) place(s, "run", -10);
  // the crash-looping pod lives on node 1, front row
  const crashSlot = nodes[2].slots[COLS * 2 + 1];
  if (!crashSlot.pod) place(crashSlot, "run", -10);
  const crash = crashSlot.pod;
  crash.base = new THREE.Color(0x3a837b);
  // the Pending pod hovers over the full node
  const pending = { slot: { x: nodePos[FULL][0] + 0.2, z: nodePos[FULL][1] + 0.1 }, base: C_BRASS.clone(), state: "pending", t0: 0, yaw: 0 };
  list.push(pending);

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), col = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0);
  const restY = 0.34 + POD.h / 2;
  const ease = (t) => 1 - Math.pow(1 - Math.min(Math.max(t, 0), 1), 3);
  const easeIn = (t) => Math.pow(Math.min(Math.max(t, 0), 1), 2);

  function podState(p, t) {
    let y = restY, s = 1, a = 0;
    col.copy(p.base);
    const dt = t - p.t0;
    if (p.state === "drop") {
      const k = ease(dt / 0.9);
      y = restY + (1 - k) * 6;
      s = 0.6 + 0.4 * k;
      col.lerp(C_TEAL, Math.max(0, 1 - dt / 1.6) * 0.6);
      if (dt > 0.9) p.state = "run";
    } else if (p.state === "lift") {
      const k = easeIn(dt / 0.8);
      y = restY + k * 6;
      s = 1 - k * 0.5;
      if (dt > 0.8) p.state = "gone";
    } else if (p === crash) {
      // a 6 s loop: Running 3 s, Error (red, two beats), then a restart drop
      const c = ((t % 6) + 6) % 6;
      if (c > 3 && c < 4.6) {
        const beat = 0.5 + 0.5 * Math.cos((c - 3) * Math.PI * 2.5);
        col.copy(C_RED).multiplyScalar(0.55 + 0.45 * beat);
        y = restY + 0.04 * Math.sin((c - 3) * 40) * (1 - (c - 3) / 1.6);
      } else if (c >= 4.6 && c < 5.0) {
        const k = easeIn((c - 4.6) / 0.4);
        s = 1 - k * 0.6; col.copy(C_RED).multiplyScalar(0.5);
        y = restY + k * 1.2;
      } else if (c >= 5.0) {
        const k = ease((c - 5.0) / 1.0);
        y = restY + (1 - k) * 4; s = 0.5 + 0.5 * k;
        col.copy(p.base).lerp(C_TEAL, (1 - k) * 0.7);
      }
    } else if (p.state === "pending") {
      y = restY + 2.0 + Math.sin(t * 1.4) * 0.14;
      a = Math.sin(t * 0.7) * 0.08;
      col.copy(C_BRASS).multiplyScalar(0.85 + 0.15 * Math.sin(t * 2.2));
    }
    return { y, s, a, c: col };
  }

  // the scheduler: every ~0.9 s schedule a pod into a free slot or delete one
  let nextEvent = 1.2;
  function schedule(t) {
    if (t < nextEvent) return;
    nextEvent = t + 0.7 + rnd() * 0.6;
    const living = list.filter((p) => p !== crash && p !== pending && p.state === "run" && p.slot.pod === p && !nodes[FULL].slots.includes(p.slot));
    const free = all.filter((s) => !s.pod && !nodes[FULL].slots.includes(s));
    if ((rnd() < 0.5 && free.length) || living.length < 22) {
      if (!free.length) return;
      place(free[Math.floor(rnd() * free.length)], "drop", t);
    } else if (living.length) {
      const p = living[Math.floor(rnd() * living.length)];
      p.state = "lift"; p.t0 = t; p.slot.pod = null;
    }
  }

  // tags: the two pods the app's Overview would report, in the app's words
  const stage = canvas.parentElement;
  const mkTag = () => { const el = document.createElement("div"); el.className = "tag"; stage.appendChild(el); return el; };
  const tagCrash = mkTag(), tagPend = mkTag();
  tagPend.innerHTML = 'default/hungry <span class="wait">Pending</span>';
  const v = new THREE.Vector3();
  let lastPhase = "";
  function placeTag(el, x, y, z) {
    v.set(x, y, z).project(camera);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    el.style.left = ((v.x + 1) / 2) * w + "px";
    el.style.top = ((1 - v.y) / 2) * h - 10 + "px";
  }
  function tags(t) {
    const c = ((t % 6) + 6) % 6;
    const phase = c > 3 && c < 4.6 ? "err" : c >= 4.6 && c < 5.0 ? "loop" : c >= 5.0 ? "start" : "run";
    if (phase !== lastPhase) {
      lastPhase = phase;
      tagCrash.innerHTML = "demo/crashed " + ({
        err: '<span class="bad">Error</span>',
        loop: '<span class="bad">CrashLoopBackOff</span>',
        start: '<span class="ok">ContainerCreating</span>',
        run: '<span class="ok">Running</span>',
      })[phase];
    }
    placeTag(tagCrash, crash.slot.x, restY + 0.6, crash.slot.z);
    placeTag(tagPend, pending.slot.x, restY + 2.55 + Math.sin(t * 1.4) * 0.14, pending.slot.z);
    if (!tagCrash.classList.contains("on") && t > 0.8) { tagCrash.classList.add("on"); tagPend.classList.add("on"); }
  }

  function draw(t) {
    for (let i = list.length - 1; i >= 0; i--) if (list[i].state === "gone") list.splice(i, 1);
    let n = 0;
    for (const p of list) {
      const st = podState(p, t);
      pos.set(p.slot.x, st.y, p.slot.z);
      q.setFromAxisAngle(up, p.yaw + st.a);
      scl.setScalar(st.s);
      m.compose(pos, q, scl);
      pods.setMatrixAt(n, m);
      pods.setColorAt(n, st.c);
      n++;
      if (n >= MAX) break;
    }
    pods.count = n;
    pods.instanceMatrix.needsUpdate = true;
    if (pods.instanceColor) pods.instanceColor.needsUpdate = true;
  }

  // ---- camera: high, looking down across the yard; drifts and follows the pointer a little
  const target = new THREE.Vector3(0, 0, 0.3);
  let px = 0, py = 0, cx = 0, cy = 0;
  addEventListener("pointermove", (e) => {
    px = e.clientX / innerWidth - 0.5;
    py = e.clientY / innerHeight - 0.5;
  }, { passive: true });

  function frameCamera(t) {
    cx += (px - cx) * 0.04; cy += (py - cy) * 0.04;
    const ang = -0.55 + Math.sin(t * 0.07) * 0.1 + cx * 0.14;
    // fit the yard's width: closer on a wide stage, further on a tall one
    const dist = THREE.MathUtils.clamp(27.5 / Math.min(camera.aspect, 1.25), 22, 46);
    const h = dist * 0.56 + cy * 1.5;
    camera.position.set(target.x + Math.sin(ang) * dist, h, target.z + Math.cos(ang) * dist);
    camera.lookAt(target);
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  addEventListener("resize", resize);
  resize();

  let visible = true, first = true;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(canvas);

  const timer = new THREE.Timer();
  timer.connect(document);
  let t = 0;
  function tick() {
    timer.update();
    if (!visible && !first) return;
    t += Math.min(timer.getDelta(), 0.05);
    if (!reduce) schedule(t);
    frameCamera(reduce ? 0 : t);
    draw(reduce ? 2.0 : t);
    tags(reduce ? 2.0 : Math.max(t, 0.9));
    if (failed) return;
    renderer.render(scene, camera);
    if (first && !failed) { first = false; canvas.classList.add("on"); }
  }
  if (reduce) {
    tick();
    addEventListener("resize", () => { frameCamera(0); draw(2); tags(2); renderer.render(scene, camera); });
  } else {
    renderer.setAnimationLoop(tick);
  }
}

function grooveTexture() {
  const c = document.createElement("canvas");
  c.width = 64; c.height = 8;
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, 64, 8);
  for (let x = 0; x < 64; x += 4) { g.fillStyle = x % 8 ? "#d4d8de" : "#bfc5cd"; g.fillRect(x, 0, 1, 8); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

function nodeLabel(scene, text, x, z) {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 64;
  const g = c.getContext("2d");
  const draw = () => {
    g.clearRect(0, 0, 512, 64);
    g.fillStyle = "#8e99ab";
    g.font = '500 40px ui-monospace, "SF Mono", Menlo, monospace';
    g.textBaseline = "middle";
    g.fillText(text, 4, 34);
    t.needsUpdate = true;
  };
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  draw();
  const m = new THREE.Mesh(new THREE.PlaneGeometry(4, 0.5), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(x + 2, 0.01, z);
  scene.add(m);
}
