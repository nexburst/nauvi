// The hero scene: a cluster drawn as a container yard. Each slab is a node,
// each container a pod. One pod crash-loops on worker-4 (clear of the headline)
// while default/hungry waits Pending above a full node. Calm ambient scheduling,
// subtle pointer parallax, and an always-reachable pause/play control.
import * as THREE from "three";
import { RoundedBoxGeometry } from "./vendor/RoundedBoxGeometry.js";

const canvas = document.getElementById("yard");
if (canvas) start(canvas);
else document.documentElement.dataset.ready = "1";

function start(canvas) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    renderer.setClearColor(0x0b0e14, 1);
  } catch {
    document.documentElement.dataset.ready = "1";
    return;
  }
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.35;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  let failed = false;
  const onFail = () => {
    failed = true;
    canvas.classList.remove("on");
    canvas.classList.add("failed");
    renderer.setAnimationLoop(null);
    document.documentElement.dataset.ready = "1";
  };
  renderer.debug.onShaderError = onFail;
  canvas.addEventListener("webglcontextlost", onFail);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0b0e14, 30, 68);
  const camera = new THREE.PerspectiveCamera(27, 1, 0.1, 200);

  scene.add(new THREE.HemisphereLight(0xb4c6de, 0x0a0d12, 0.94));
  const key = new THREE.DirectionalLight(0xffe2b8, 3.2);
  key.position.set(-14, 22, 10);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -18; key.shadow.camera.right = 18;
  key.shadow.camera.top = 18; key.shadow.camera.bottom = -18;
  key.shadow.camera.near = 1; key.shadow.camera.far = 70;
  key.shadow.bias = -0.0005;
  key.shadow.radius = 4;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x5cd6c6, 1.2);
  rim.position.set(16, 6, -14);
  scene.add(rim);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(180, 180),
    new THREE.MeshStandardMaterial({ color: 0x0d1118, roughness: 0.92, metalness: 0.0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  ground.receiveShadow = true;
  scene.add(ground);

  for (const [x, z] of [[0, -2.2], [0, 2.2], [7.6, 0]]) {
    const lamp = new THREE.PointLight(0xffc88a, 18, 9, 1.6);
    lamp.position.set(x, 3.2, z);
    scene.add(lamp);
  }

  const COLS = 5, ROWS = 3;
  const SLOT_X = 1.18, SLOT_Z = 0.78;
  const NODE_W = COLS * SLOT_X + 0.5, NODE_D = ROWS * SLOT_Z + 0.5;
  const nodes = [];
  const FULL = 1;
  const slabGeo = new RoundedBoxGeometry(NODE_W, 0.34, NODE_D, 3, 0.08);
  const slabMat = new THREE.MeshStandardMaterial({ color: 0x1a212c, roughness: 0.62, metalness: 0.35 });
  const stripMat = new THREE.MeshBasicMaterial({ color: 0x5cd6c6 });
  const nodePos = [
    [-3.6, -2.15], [3.6, -2.15],
    [-3.6, 2.15], [3.6, 2.15],
  ];
  for (const [x, z] of nodePos) {
    const slab = new THREE.Mesh(slabGeo, slabMat);
    slab.position.set(x, 0.17, z);
    slab.castShadow = true; slab.receiveShadow = true;
    scene.add(slab);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(NODE_W * 0.42, 0.04, 0.04), stripMat);
    strip.position.set(x - NODE_W * 0.24, 0.3, z + NODE_D / 2 + 0.005);
    scene.add(strip);
    const slots = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      slots.push({ x: x - NODE_W / 2 + 0.25 + SLOT_X * (c + 0.5), z: z - NODE_D / 2 + 0.25 + SLOT_Z * (r + 0.5), pod: null });
    }
    nodes.push({ slots });
    nodeLabel(scene, "worker-" + nodes.length, x - NODE_W / 2 + 0.3, z < 0 ? z - NODE_D / 2 - 0.45 : z + NODE_D / 2 + 0.75);
  }

  const beamMat = new THREE.MeshBasicMaterial({ color: 0xd8ab63, transparent: true, opacity: 0.16, depthWrite: false });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.28, 2.0, 16, 1, true), beamMat);
  beam.position.set(nodePos[FULL][0] + 0.2, 1.35, nodePos[FULL][1] + 0.1);
  scene.add(beam);

  const POD = { w: 1.02, h: 0.56, d: 0.62 };
  const podGeo = new RoundedBoxGeometry(POD.w, POD.h, POD.d, 2, 0.05);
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

  const list = [];
  function place(slot, state, t0) {
    const p = { slot, base: new THREE.Color(RUN[Math.floor(rnd() * RUN.length)]), state, t0, yaw: (rnd() - 0.5) * 0.04 };
    slot.pod = p;
    list.push(p);
    return p;
  }
  const all = nodes.flatMap((n) => n.slots);
  for (const s of all) if (rnd() < 0.7) place(s, "run", -10);
  for (const s of nodes[FULL].slots) if (!s.pod) place(s, "run", -10);

  // Place demo/crashed on worker-4 (front-right slab) so its badge stays cleanly
  // in the right half of the frame and never overlaps the hero headline.
  const crashSlot = nodes[3].slots[COLS * 2 + 1];
  if (!crashSlot.pod) place(crashSlot, "run", -10);
  const crash = crashSlot.pod;
  crash.base = new THREE.Color(0x3a837b);

  const pending = { slot: { x: nodePos[FULL][0] + 0.2, z: nodePos[FULL][1] + 0.1 }, base: C_BRASS.clone(), state: "pending", t0: 0, yaw: 0 };
  list.push(pending);

  const spCrash = makeBadgeSprite(scene, "demo/crashed", "CrashLoopBackOff", "#f0646c");
  const spPend = makeBadgeSprite(scene, "default/hungry", "Pending", "#d8ab63");
  let lastPhase = "";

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
      y = restY + (1 - k) * 5.2;
      s = 0.7 + 0.3 * k;
      col.lerp(C_TEAL, Math.max(0, 1 - dt / 1.4) * 0.5);
      if (dt > 0.9) p.state = "run";
    } else if (p.state === "lift") {
      const k = easeIn(dt / 0.8);
      y = restY + k * 5.2;
      s = 1 - k * 0.4;
      if (dt > 0.8) p.state = "gone";
    } else if (p === crash) {
      // Calm 8s explanatory restart cycle: holds CrashLoopBackOff/Error for most of the loop
      const c = ((t % 8) + 8) % 8;
      if (c < 5.2) {
        col.copy(C_RED);
      } else if (c < 5.8) {
        const k = easeIn((c - 5.2) / 0.6);
        s = 1 - k * 0.55;
        col.copy(C_RED).multiplyScalar(0.65);
        y = restY + k * 1.3;
      } else if (c < 6.8) {
        const k = ease((c - 5.8) / 1.0);
        y = restY + (1 - k) * 3.8;
        s = 0.55 + 0.45 * k;
        col.copy(p.base).lerp(C_TEAL, (1 - k) * 0.65);
      }
    } else if (p.state === "pending") {
      y = restY + 1.85 + Math.sin(t * 1.1) * 0.08;
      col.copy(C_BRASS);
    }
    return { y, s, a, c: col };
  }

  let nextEvent = 3.0;
  function schedule(t) {
    if (t < nextEvent) return;
    nextEvent = t + 2.8 + rnd() * 2.2;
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

  function updateBadges(t) {
    const c = ((t % 8) + 8) % 8;
    const phase = c < 5.2 ? "loop" : c < 5.8 ? "err" : c < 6.8 ? "start" : "run";
    if (phase !== lastPhase) {
      lastPhase = phase;
      const meta = {
        err: ["Error", "#f0646c"],
        loop: ["CrashLoopBackOff", "#f0646c"],
        start: ["ContainerCreating", "#5cd6c6"],
        run: ["Running", "#5cd6c6"],
      }[phase];
      spCrash.draw("demo/crashed", meta[0], meta[1]);
    }
    spCrash.sprite.position.set(crash.slot.x + 0.35, restY + 1.25, crash.slot.z);
    spPend.sprite.position.set(pending.slot.x, restY + 2.75 + Math.sin(t * 1.1) * 0.08, pending.slot.z);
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

  // Shift target left so the yard sits comfortably in the right 55% of desktop screens
  const target = new THREE.Vector3(-4.6, 0.55, 0.4);
  let px = 0, py = 0, cx = 0, cy = 0;
  addEventListener("pointermove", (e) => {
    px = e.clientX / innerWidth - 0.5;
    py = e.clientY / innerHeight - 0.5;
  }, { passive: true });

  function frameCamera() {
    const wide = innerWidth >= 1024;
    target.set(wide ? -4.6 : 0.2, wide ? 0.55 : -3.4, wide ? 0.4 : 0.6);
    cx += (px - cx) * 0.04; cy += (py - cy) * 0.04;
    const ang = -0.46 + cx * 0.08;
    const dist = wide
      ? THREE.MathUtils.clamp(31 / Math.min(camera.aspect, 1.55), 25, 36)
      : THREE.MathUtils.clamp(22 / Math.min(camera.aspect, 1.0), 26, 42);
    const h = dist * (wide ? 0.54 : 0.52) + cy * 0.9;
    const camDist = Math.hypot(dist, h);
    scene.fog.near = camDist + 6;
    scene.fog.far = camDist + 46;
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

  let visible = true, first = true, paused = reduce;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(canvas);

  const pauseBtn = document.getElementById("yard-pause");
  const ICON_PAUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4.25" y="3.25" width="2.75" height="9.5" rx="0.9"/><rect x="9" y="3.25" width="2.75" height="9.5" rx="0.9"/></svg>';
  const ICON_PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.25 3.7v8.6c0 .62.68 1 1.2.66l6.5-4.3c.47-.31.47-1 0-1.32l-6.5-4.3c-.52-.34-1.2.04-1.2.66Z"/></svg>';
  if (pauseBtn) {
    pauseBtn.addEventListener("click", () => {
      paused = !paused;
      pauseBtn.setAttribute("aria-pressed", paused ? "true" : "false");
      pauseBtn.setAttribute("aria-label", (paused ? "Play" : "Pause") + " container yard scene");
      pauseBtn.title = pauseBtn.getAttribute("aria-label");
      pauseBtn.innerHTML = paused ? ICON_PLAY : ICON_PAUSE;
    });
  }

  const timer = new THREE.Timer();
  timer.connect(document);
  // Start at t=1.2 so demo/crashed begins in its recognizable CrashLoopBackOff state
  let t = 1.2;
  function tick() {
    timer.update();
    if ((!visible || paused) && !first) return;
    if (!first) t += Math.min(timer.getDelta(), 0.05);
    if (!reduce && !paused) schedule(t);
    frameCamera();
    draw(reduce ? 1.2 : t);
    updateBadges(reduce ? 1.2 : t);
    if (failed) return;
    renderer.render(scene, camera);
    if (first && !failed) {
      first = false;
      canvas.classList.add("on");
      document.documentElement.dataset.ready = "1";
    }
  }
  if (reduce) {
    tick();
    addEventListener("resize", () => { frameCamera(); draw(1.2); updateBadges(1.2); renderer.render(scene, camera); });
  } else {
    renderer.setAnimationLoop(tick);
  }
}

function makeBadgeSprite(scene, name, status, color) {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 84;
  const g = c.getContext("2d");
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(4.1, 0.68, 1);
  sprite.renderOrder = 10;
  scene.add(sprite);

  const draw = (nm, st, col) => {
    g.clearRect(0, 0, c.width, c.height);
    g.font = '500 24px ui-monospace, "SF Mono", Menlo, monospace';
    const w1 = g.measureText(nm + " ").width;
    const w2 = g.measureText(st).width;
    const padX = 22;
    const boxW = Math.min(504, w1 + w2 + padX * 2);
    const x0 = (512 - boxW) / 2;
    g.fillStyle = "rgba(11, 14, 20, 0.92)";
    g.strokeStyle = "#334055";
    g.lineWidth = 2;
    roundRect(g, x0, 12, boxW, 56, 10);
    g.fill(); g.stroke();
    g.textBaseline = "middle";
    g.fillStyle = "#e3e8f0";
    g.fillText(nm + " ", x0 + padX, 41);
    g.fillStyle = col;
    g.fillText(st, x0 + padX + w1, 41);
    tex.needsUpdate = true;
  };
  draw(name, status, color);
  return { sprite, draw };
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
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
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  g.clearRect(0, 0, 512, 64);
  g.fillStyle = "#8e99ab";
  g.font = '500 40px ui-monospace, "SF Mono", Menlo, monospace';
  g.textBaseline = "middle";
  g.fillText(text, 4, 34);
  t.needsUpdate = true;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(4, 0.5), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(x + 2, 0.01, z);
  scene.add(m);
}
