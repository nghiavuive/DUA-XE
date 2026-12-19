// Off-Road Online: Three.js cho hình ảnh (đồ hoạ cao: đổ bóng thật, tone mapping, địa hình gồ ghề),
// Net (WebSocket) cho nhiều người chơi, Car cho vật lý.
import { Car } from "./car.js";
import { Net } from "./net.js";
import { terrainHeight } from "./terrain.js";
import { CHECKPOINT_RADIUS, LAPS_TO_WIN, WAYPOINTS, nextCheckpoint } from "./track.js";

const T = window.THREE;
const $ = (id) => document.getElementById(id);
const COLORS = [0x3b82f6, 0xef4444, 0x22c55e, 0xeab308, 0xec4899, 0x06b6d4, 0xf97316, 0xa855f7];

// ================= cảnh 3D (đồ hoạ cao) =================
const canvas = $("view");
const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFSoftShadowMap;
renderer.outputEncoding = T.sRGBEncoding;
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new T.Scene();
scene.background = new T.Color(0xaed6e8);
scene.fog = new T.Fog(0xaed6e8, 160, 480);
const camera = new T.PerspectiveCamera(66, innerWidth / innerHeight, 0.1, 1000);

// Ánh sáng: hemisphere cho bóng đổ môi trường dịu, directional làm "nắng" chính có đổ bóng thật.
scene.add(new T.HemisphereLight(0xdfefff, 0x4a3a2a, 0.9));
const sun = new T.DirectionalLight(0xfff2d8, 1.5);
sun.position.set(90, 160, 70);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -160; sun.shadow.camera.right = 160;
sun.shadow.camera.top = 160; sun.shadow.camera.bottom = -160;
sun.shadow.camera.near = 10; sun.shadow.camera.far = 400;
sun.shadow.bias = -0.0015;
scene.add(sun);

// Mặt đất offroad: lưới dày, đẩy đỉnh theo terrainHeight() để tạo gò đồi, nhận đổ bóng.
const groundGeo = new T.PlaneGeometry(500, 500, 110, 110);
groundGeo.rotateX(-Math.PI / 2);
{
  const pos = groundGeo.attributes.position;
  const color = new T.BufferAttribute(new Float32Array(pos.count * 3), 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = terrainHeight(x, z);
    pos.setY(i, h);
    const shade = 0.42 + Math.max(0, Math.min(1, (h + 2) / 4)) * 0.22;
    color.setXYZ(i, shade * 0.62, shade * 0.78, shade * 0.38);
  }
  groundGeo.setAttribute("color", color);
  groundGeo.computeVertexNormals();
}
const ground = new T.Mesh(groundGeo, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.02, flatShading: true }));
ground.receiveShadow = true;
scene.add(ground);

// Đường đua: dải đất màu nâu đậm nối các chốt (đường mòn offroad) + cổng mốc màu tại mỗi chốt.
const trailPts = [...WAYPOINTS, WAYPOINTS[0]].map(([x, z]) => new T.Vector3(x, terrainHeight(x, z) + 0.15, z));
scene.add(new T.Line(new T.BufferGeometry().setFromPoints(trailPts), new T.LineBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.65 })));
const gateGeo = new T.CylinderGeometry(0.6, 0.6, 6, 8);
WAYPOINTS.forEach(([x, z], i) => {
  const h = terrainHeight(x, z);
  const mat = new T.MeshStandardMaterial({ color: i === 0 ? 0xffd166 : 0xff5a4d, roughness: 0.6 });
  for (const side of [-1, 1]) {
    const pole = new T.Mesh(gateGeo, mat);
    pole.position.set(x + side * 4.5, h + 3, z);
    pole.castShadow = true;
    scene.add(pole);
  }
});

/** Dựng một thân xe offroad low-poly, có 4 bánh xoay riêng + đèn pha, màu theo người chơi. */
function buildCarMesh(color) {
  const g = new T.Group();
  const body = new T.Mesh(new T.BoxGeometry(2.6, 1.0, 4.4), new T.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.2 }));
  body.position.y = 0.9; body.castShadow = true;
  g.add(body);
  const cabin = new T.Mesh(new T.BoxGeometry(1.9, 0.85, 2.0), new T.MeshStandardMaterial({ color: 0xf2f6fb, roughness: 0.3, metalness: 0.1 }));
  cabin.position.set(0, 1.65, -0.2); cabin.castShadow = true;
  g.add(cabin);
  const bar = new T.Mesh(new T.BoxGeometry(2.4, 0.18, 0.18), new T.MeshStandardMaterial({ color: 0x222831, roughness: 0.4, metalness: 0.6 }));
  bar.position.set(0, 2.05, -1.1);
  g.add(bar);
  const wheelGeo = new T.CylinderGeometry(0.62, 0.62, 0.5, 16);
  const wheelMat = new T.MeshStandardMaterial({ color: 0x15181c, roughness: 0.9 });
  const wheels = [];
  for (const [sx, sz] of [[-1.25, 1.5], [1.25, 1.5], [-1.25, -1.5], [1.25, -1.5]]) {
    const wheel = new T.Mesh(wheelGeo, wheelMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(sx, 0.62, sz);
    wheel.castShadow = true;
    g.add(wheel);
    wheels.push(wheel);
  }
  return { group: g, wheels, frontWheels: [wheels[0], wheels[1]] };
}

// ================= trạng thái trận =================
let net = null;
let myCar = null;
let myColor = 0;
let myRig = null;
const otherRigs = new Map(); // id -> {group, wheels, frontWheels, target:{x,z,yaw}}
let playing = false;

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
resize();

// ================= điều khiển bàn phím =================
const keys = new Set();
addEventListener("keydown", (e) => keys.add(e.code));
addEventListener("keyup", (e) => keys.delete(e.code));
function readIntent() {
  const throttle = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
  const steer = (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0) - (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0);
  const drift = keys.has("Space") || keys.has("ShiftLeft");
  return { throttle, steer, drift };
}

// ================= menu / phòng chờ =================
$("btn-create").onclick = () => enter({ t: "create", name: $("name").value.trim() });
$("btn-join").onclick = () => enter({ t: "join", name: $("name").value.trim(), code: $("code").value.trim() });
$("btn-leave").onclick = () => location.reload();
$("btn-start").onclick = () => net && net.start();

async function enter(request) {
  $("err").textContent = "";
  try {
    net = await Net.connect(request);
  } catch (e) { $("err").textContent = e.message; return; }
  $("menu").hidden = true;
  $("lobby").hidden = false;
  $("lobby-code").textContent = net.code;
  renderLobby();
  tickLobby();
}

function renderLobby() {
  $("lobby-list").textContent = "";
  for (const [id, c] of net.cars) {
    const li = document.createElement("li");
    li.textContent = c.name + (id === net.me ? " (bạn)" : "") + (id === net.owner ? " · chủ phòng" : "");
    $("lobby-list").appendChild(li);
  }
  $("btn-start").hidden = !net.isOwner;
  $("lobby-wait").hidden = net.isOwner;
}

function tickLobby() {
  if (!net || net.started) return;
  if (net.lost) { location.reload(); return; }
  renderLobby();
  requestAnimationFrame(tickLobby);
}

setInterval(() => { if (net && net.started && !playing) beginRace(); }, 200);

function beginRace() {
  playing = true;
  $("lobby").hidden = true;
  $("hud").hidden = false;
  const idx = [...net.cars.keys()].indexOf(net.me);
  myColor = COLORS[Math.max(0, idx) % COLORS.length];
  const [sx, sz] = WAYPOINTS[WAYPOINTS.length - 1];
  myCar = new Car(sx + idx * 4 - 14, sz, 0);
  for (const [id] of net.cars) {
    if (id === net.me) continue;
    const rig = buildCarMesh(COLORS[[...net.cars.keys()].indexOf(id) % COLORS.length]);
    scene.add(rig.group);
    otherRigs.set(id, { ...rig, target: { x: 0, z: 0, yaw: 0 } });
  }
  myRig = buildCarMesh(myColor);
  scene.add(myRig.group);
  last = performance.now();
  requestAnimationFrame(frame);
}

// ================= HUD =================
function syncHud() {
  if (!myCar) return;
  $("hud-lap").textContent = myCar.finished ? "Về đích!" : `Vòng ${Math.min(myCar.lap + 1, LAPS_TO_WIN)} / ${LAPS_TO_WIN}`;
  const place = net.standings.find((s) => s.id === net.me)?.place;
  const rank = net.standings.map((s) => `${s.place}. ${s.name}${s.id === net.me ? " (bạn)" : ""} — vòng ${s.lap}`).join("\n");
  $("hud-rank").textContent = place ? `Hạng ${place}/${net.standings.length}\n${rank}` : rank;
  $("hud-rank").style.whiteSpace = "pre-line";
  const left = Math.ceil(net.countdown);
  $("hud-countdown").textContent = left > 0 ? String(left) : "";
  const fmt = (ms) => (ms / 1000).toFixed(2) + "s";
  const records = net.records.map((r, i) => `${i + 1}. ${r.name} — ${fmt(r.bestLap)}`).join("\n");
  const recEl = $("hud-records");
  if (recEl) { recEl.textContent = records ? `🏆 Kỷ lục 1 vòng\n${records}` : ""; recEl.style.whiteSpace = "pre-line"; }
  if (myCar.finished && $("hud-finish").hidden) {
    $("hud-finish").hidden = false;
    $("hud-finish").innerHTML = `🏁 Bạn đã về đích!<br>Cứ chạy tiếp để phá kỷ lục vòng nhanh nhất nhé.`;
  }
}

// ================= vòng lặp chính =================
let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  if (net.lost) { location.reload(); return; }

  if (net.countdown <= 0) {
    myCar.update(readIntent(), dt);
    net.pose(myCar.x, myCar.z, myCar.yaw);
    const target = WAYPOINTS[myCar.checkpoint];
    if (Math.hypot(myCar.x - target[0], myCar.z - target[1]) < CHECKPOINT_RADIUS) {
      net.checkpoint(myCar.checkpoint);
      const was = myCar.checkpoint;
      myCar.checkpoint = nextCheckpoint(was);
      if (myCar.checkpoint === 0) {
        myCar.boost();
        if (!myCar.finished) {
          myCar.lap += 1;
          if (myCar.lap >= LAPS_TO_WIN) myCar.finished = true;
        }
      }
    }
  } else {
    myCar.update({ throttle: 0, steer: 0, drift: false }, dt);
  }

  // xe của mình: bám mặt đất gồ ghề, nghiêng theo trôi (slip)
  const h = terrainHeight(myCar.x, myCar.z);
  myRig.group.position.set(myCar.x, h, myCar.z);
  myRig.group.rotation.y = (myCar.yaw * Math.PI) / 180;
  myRig.group.rotation.z = Math.max(-0.35, Math.min(0.35, -myCar.slip * 0.01));
  const wheelSpin = myCar.speed * 0.6;
  for (const w of myRig.wheels) w.rotation.x += wheelSpin * dt;
  const steerAngle = Math.max(-0.5, Math.min(0.5, readIntent().steer * 0.5));
  for (const w of myRig.frontWheels) w.rotation.y = steerAngle;

  // xe người khác: trượt mượt về vị trí mới nhất nhận được
  for (const [id, c] of net.cars) {
    if (id === net.me) continue;
    const o = otherRigs.get(id);
    if (!o) continue;
    const k = Math.min(1, dt * 8);
    o.group.position.x += (c.x - o.group.position.x) * k;
    o.group.position.z += (c.z - o.group.position.z) * k;
    o.group.position.y = terrainHeight(o.group.position.x, o.group.position.z);
    const targetYawRad = (c.yaw * Math.PI) / 180;
    o.group.rotation.y += ((targetYawRad - o.group.rotation.y + Math.PI * 3) % (Math.PI * 2) - Math.PI) * k;
    for (const w of o.wheels) w.rotation.x += 6 * dt;
  }

  // camera bám sau đuôi xe, hơi cao để thấy rõ địa hình gồ ghề phía trước
  const yawRad = (myCar.yaw * Math.PI) / 180;
  const behind = new T.Vector3(Math.sin(yawRad) * -13, 6.5, Math.cos(yawRad) * -13);
  camera.position.lerp(new T.Vector3(myCar.x + behind.x, h + 6.5, myCar.z + behind.z), Math.min(1, dt * 4));
  camera.lookAt(myCar.x, h + 1.2, myCar.z);

  syncHud();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
