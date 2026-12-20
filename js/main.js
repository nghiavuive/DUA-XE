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

// Bầu trời: gradient từ xanh đậm trên đỉnh xuống xanh nhạt/vàng ở chân trời, trông sống động hơn màu phẳng.
function buildSkyTexture() {
  const c = document.createElement("canvas");
  c.width = 2; c.height = 512;
  const ctx = c.getContext("2d");
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, "#1c5fa8");
  grad.addColorStop(0.45, "#6fb3e0");
  grad.addColorStop(0.78, "#cfe9ee");
  grad.addColorStop(1, "#eef7e0");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 2, 512);
  const tex = new T.CanvasTexture(c);
  tex.encoding = T.sRGBEncoding;
  return tex;
}
scene.background = buildSkyTexture();
scene.fog = new T.Fog(0xcfe9ee, 170, 460);
const camera = new T.PerspectiveCamera(66, innerWidth / innerHeight, 0.1, 1000);

// Mây low-poly: vài cụm khối bo tròn thả rải rác trên cao, trôi chậm theo thời gian.
const clouds = [];
{
  const cloudMat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true, fog: false });
  for (let i = 0; i < 16; i++) {
    const g = new T.Group();
    const puffs = 3 + Math.floor(Math.random() * 3);
    for (let p = 0; p < puffs; p++) {
      const puff = new T.Mesh(new T.IcosahedronGeometry(3 + Math.random() * 2.5, 0), cloudMat);
      puff.position.set((Math.random() - 0.5) * 10, Math.random() * 1.5, (Math.random() - 0.5) * 6);
      puff.scale.y = 0.55;
      g.add(puff);
    }
    g.position.set((Math.random() - 0.5) * 460, 85 + Math.random() * 45, (Math.random() - 0.5) * 460);
    scene.add(g);
    clouds.push(g);
  }
}

// Dãy núi low-poly ở xa viền bản đồ, tạo chiều sâu cho đường chân trời.
{
  const mountainMat = new T.MeshStandardMaterial({ color: 0x5c7a8a, roughness: 1, flatShading: true });
  const ringR = 230;
  const count = 28;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const r = ringR + (Math.random() - 0.5) * 40;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = 30 + Math.random() * 45;
    const cone = new T.Mesh(new T.ConeGeometry(22 + Math.random() * 14, h, 5), mountainMat);
    cone.position.set(x, h / 2 - 4, z);
    cone.rotation.y = Math.random() * Math.PI;
    scene.add(cone);
  }
}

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
    // Trộn giữa cỏ xanh (vùng thấp/bằng) và đất đá xám-nâu (vùng cao), cộng thêm đốm loang tự nhiên theo nhiễu.
    const high = Math.max(0, Math.min(1, (h + 1.5) / 3.5));
    const patch = (Math.sin(x * 0.07 + z * 0.05) + Math.sin(x * 0.02 - z * 0.09)) * 0.5;
    const grass = { r: 0.30 + patch * 0.05, g: 0.56 + patch * 0.08, b: 0.26 + patch * 0.03 };
    const rocky = { r: 0.48, g: 0.44, b: 0.40 };
    const r = grass.r + (rocky.r - grass.r) * high;
    const g = grass.g + (rocky.g - grass.g) * high;
    const b = grass.b + (rocky.b - grass.b) * high;
    color.setXYZ(i, Math.max(0, r), Math.max(0, g), Math.max(0, b));
  }
  groundGeo.setAttribute("color", color);
  groundGeo.computeVertexNormals();
}
// Vệt bánh xe: vẽ trực tiếp lên texture của mặt đất (bám đúng từng gò đồi), đi qua nhiều lần vệt tự đậm dần lên.
const SKID_RES = 1024, WORLD_SIZE = 500;
const skidCanvas = document.createElement("canvas");
skidCanvas.width = skidCanvas.height = SKID_RES;
const skidCtx = skidCanvas.getContext("2d");
skidCtx.fillStyle = "#ffffff";
skidCtx.fillRect(0, 0, SKID_RES, SKID_RES);

function worldToSkidPx(x, z) {
  const u = x / WORLD_SIZE + 0.5;
  const v = -z / WORLD_SIZE + 0.5;
  return [u * SKID_RES, (1 - v) * SKID_RES];
}

// Vẽ sẵn con đường đất nâu dọc theo các chốt, để người chơi thấy rõ đường đi ngay từ đầu (không phải chờ tích vệt).
{
  const pts = [...WAYPOINTS, WAYPOINTS[0]].map(([x, z]) => worldToSkidPx(x, z));
  const layers = [
    { width: 76, color: "rgba(107,78,46,0.3)" },
    { width: 54, color: "rgba(99,70,40,0.5)" },
    { width: 34, color: "rgba(89,61,34,0.75)" },
  ];
  for (const layer of layers) {
    skidCtx.strokeStyle = layer.color;
    skidCtx.lineWidth = layer.width;
    skidCtx.lineCap = "round";
    skidCtx.lineJoin = "round";
    skidCtx.beginPath();
    pts.forEach(([px, py], i) => (i === 0 ? skidCtx.moveTo(px, py) : skidCtx.lineTo(px, py)));
    skidCtx.stroke();
  }
}

const skidTexture = new T.CanvasTexture(skidCanvas);
skidTexture.encoding = T.sRGBEncoding;

const ground = new T.Mesh(groundGeo, new T.MeshStandardMaterial({ vertexColors: true, map: skidTexture, roughness: 0.95, metalness: 0.02, flatShading: true }));
ground.receiveShadow = true;
scene.add(ground);

const skidLast = new Map(); // id -> {x, z}
let skidDirty = false;
function paintSkid(id, x, z, yaw) {
  const prev = skidLast.get(id);
  skidLast.set(id, { x, z });
  if (!prev) return;
  const dist = Math.hypot(x - prev.x, z - prev.z);
  if (dist < 0.03 || dist > 6) return; // bỏ qua lúc đứng yên hoặc mới xuất phát/teleport
  const rad = (yaw * Math.PI) / 180;
  const perp = { x: Math.cos(rad) * 0.55, z: -Math.sin(rad) * 0.55 }; // vuông góc hướng đi, nửa bề ngang vệt bánh
  skidCtx.strokeStyle = "rgba(40,28,18,0.1)";
  skidCtx.lineWidth = 3;
  skidCtx.lineCap = "round";
  for (const side of [-1, 1]) {
    const [px1, py1] = worldToSkidPx(prev.x + perp.x * side, prev.z + perp.z * side);
    const [px2, py2] = worldToSkidPx(x + perp.x * side, z + perp.z * side);
    skidCtx.beginPath();
    skidCtx.moveTo(px1, py1);
    skidCtx.lineTo(px2, py2);
    skidCtx.stroke();
  }
  skidDirty = true;
}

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

  // Vạch xuất phát/về đích (chốt 0): dựng thêm cổng vòm caro đen-trắng + chữ FINISH nổi bật,
  // để không bị nhầm với các chốt kiểm tra thường (chỉ khác màu cọc, dễ lướt qua không để ý).
  if (i === 0) {
    const checkerCanvas = document.createElement("canvas");
    checkerCanvas.width = checkerCanvas.height = 64;
    const cctx = checkerCanvas.getContext("2d");
    const cell = 16;
    for (let cy = 0; cy < 4; cy++) for (let cx = 0; cx < 4; cx++) {
      cctx.fillStyle = (cx + cy) % 2 === 0 ? "#111" : "#fff";
      cctx.fillRect(cx * cell, cy * cell, cell, cell);
    }
    const checkerTex = new T.CanvasTexture(checkerCanvas);
    checkerTex.wrapS = checkerTex.wrapT = T.RepeatWrapping;
    checkerTex.repeat.set(5, 1);
    const archAngle = Math.atan2(WAYPOINTS[1][0] - x, WAYPOINTS[1][1] - z);
    const arch = new T.Mesh(
      new T.BoxGeometry(10, 1.1, 0.5),
      new T.MeshStandardMaterial({ map: checkerTex, roughness: 0.7 })
    );
    arch.position.set(x, h + 6.1, z);
    arch.rotation.y = archAngle;
    arch.castShadow = true;
    scene.add(arch);

    const tagCanvas = document.createElement("canvas");
    tagCanvas.width = 256; tagCanvas.height = 64;
    const tctx = tagCanvas.getContext("2d");
    tctx.fillStyle = "#ffd166";
    tctx.font = "bold 44px sans-serif";
    tctx.textAlign = "center";
    tctx.textBaseline = "middle";
    tctx.fillText("FINISH", 128, 34);
    const finishTag = new T.Mesh(
      new T.PlaneGeometry(6, 1.5),
      new T.MeshStandardMaterial({ map: new T.CanvasTexture(tagCanvas), transparent: true })
    );
    finishTag.position.set(x, h + 7.3, z);
    finishTag.rotation.y = archAngle;
    scene.add(finishTag);
  }

  // biển chỉ dẫn: đặt lệch bên phải đường, mũi tên quay về hướng chốt kế tiếp
  const [nx, nz] = WAYPOINTS[nextCheckpoint(i)];
  const dirAngle = Math.atan2(nx - x, nz - z);
  const perpX = Math.cos(dirAngle), perpZ = -Math.sin(dirAngle);
  const sign = buildSignMesh(String(i === 0 ? LAPS_TO_WIN : i), i === 0 ? 0xffd166 : 0x2fae4b);
  sign.position.set(x + perpX * 6.5, h, z + perpZ * 6.5);
  sign.rotation.y = dirAngle;
  scene.add(sign);
});

// Cây & đá low-poly rải rác hai bên đường để cảnh thêm sống động (tránh mọc ngay trên đường đua).
function buildTree() {
  const g = new T.Group();
  const trunk = new T.Mesh(
    new T.CylinderGeometry(0.22, 0.3, 1.8, 6),
    new T.MeshStandardMaterial({ color: 0x5a4027, roughness: 1, flatShading: true })
  );
  trunk.position.y = 0.9;
  trunk.castShadow = true;
  g.add(trunk);
  const leafColor = [0x2f7a3b, 0x3a8f45, 0x276b34][Math.floor(Math.random() * 3)];
  const leafMat = new T.MeshStandardMaterial({ color: leafColor, roughness: 0.9, flatShading: true });
  for (let i = 0; i < 3; i++) {
    const cone = new T.Mesh(new T.ConeGeometry(1.3 - i * 0.28, 1.5, 7), leafMat);
    cone.position.y = 1.9 + i * 1.0;
    cone.castShadow = true;
    g.add(cone);
  }
  return g;
}
function buildRock() {
  const geo = new T.DodecahedronGeometry(0.5 + Math.random() * 0.5, 0);
  const mat = new T.MeshStandardMaterial({ color: 0x8a8578, roughness: 1, flatShading: true });
  const rock = new T.Mesh(geo, mat);
  rock.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
  rock.castShadow = true;
  return rock;
}
{
  const minDistToPath = (x, z) => {
    let best = Infinity;
    for (const [wx, wz] of WAYPOINTS) best = Math.min(best, Math.hypot(x - wx, z - wz));
    return best;
  };
  let placed = 0, attempts = 0;
  while (placed < 90 && attempts < 1000) {
    attempts++;
    const x = (Math.random() - 0.5) * 420;
    const z = (Math.random() - 0.5) * 420;
    if (minDistToPath(x, z) < 22) continue;
    const h = terrainHeight(x, z);
    const deco = Math.random() < 0.7 ? buildTree() : buildRock();
    deco.position.x = x; deco.position.z = z; deco.position.y += h;
    const s = 0.8 + Math.random() * 0.6;
    deco.scale.setScalar(s);
    scene.add(deco);
    placed++;
  }
}

// Biển chỉ dẫn: cọc gỗ + tấm mũi tên low-poly, đặt bên đường tại mỗi chốt, xoay theo hướng tới chốt kế tiếp.
function buildSignMesh(label, color) {
  const g = new T.Group();
  const post = new T.Mesh(
    new T.CylinderGeometry(0.18, 0.22, 3.4, 6),
    new T.MeshStandardMaterial({ color: 0x6b4e2e, roughness: 0.9, flatShading: true })
  );
  post.position.y = 1.7;
  post.castShadow = true;
  g.add(post);

  // tấm bảng hình mũi tên (đa giác low-poly) chỉ hướng đi tiếp theo
  const arrowShape = new T.Shape();
  arrowShape.moveTo(-0.9, -0.55);
  arrowShape.lineTo(0.35, -0.55);
  arrowShape.lineTo(0.35, -1.0);
  arrowShape.lineTo(1.15, 0);
  arrowShape.lineTo(0.35, 1.0);
  arrowShape.lineTo(0.35, 0.55);
  arrowShape.lineTo(-0.9, 0.55);
  arrowShape.closePath();
  const board = new T.Mesh(
    new T.ExtrudeGeometry(arrowShape, { depth: 0.1, bevelEnabled: false }),
    new T.MeshStandardMaterial({ color, roughness: 0.6, flatShading: true })
  );
  board.rotation.y = -Math.PI / 2;
  board.position.set(0, 3.0, 0);
  board.castShadow = true;
  g.add(board);

  // số thứ tự chốt, vẽ lên texture nhỏ dán mặt sau tấm bảng cho dễ đọc
  const tagCanvas = document.createElement("canvas");
  tagCanvas.width = tagCanvas.height = 64;
  const tctx = tagCanvas.getContext("2d");
  tctx.fillStyle = "#1c1206";
  tctx.font = "bold 40px sans-serif";
  tctx.textAlign = "center";
  tctx.textBaseline = "middle";
  tctx.fillText(label, 32, 34);
  const tag = new T.Mesh(
    new T.PlaneGeometry(0.6, 0.6),
    new T.MeshStandardMaterial({ map: new T.CanvasTexture(tagCanvas), transparent: true })
  );
  tag.position.set(-0.28, 3.0, -0.06);
  tag.rotation.y = -Math.PI / 2;
  g.add(tag);

  return g;
}

/** Dựng một thân xe offroad low-poly, có 4 bánh xoay riêng + đèn pha, màu theo người chơi. */
function buildCarMesh(color) {
  const g = new T.Group();
  const bodyMat = new T.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.25, flatShading: true });
  const darkMat = new T.MeshStandardMaterial({ color: 0x1c2026, roughness: 0.6, metalness: 0.3, flatShading: true });
  const glassMat = new T.MeshStandardMaterial({ color: 0x2b3a4a, roughness: 0.2, metalness: 0.4 });

  // Thân chính: sàn xe thấp, ca-pô trước thon hơn để tạo dáng bán tải offroad thay vì khối hộp đều.
  const chassis = new T.Mesh(new T.BoxGeometry(2.6, 0.7, 4.6), bodyMat);
  chassis.position.y = 0.72; chassis.castShadow = true;
  g.add(chassis);
  const hood = new T.Mesh(new T.BoxGeometry(2.3, 0.55, 1.5), bodyMat);
  hood.position.set(0, 0.95, 1.65); hood.castShadow = true;
  g.add(hood);
  const bed = new T.Mesh(new T.BoxGeometry(2.3, 0.45, 1.6), bodyMat);
  bed.position.set(0, 1.0, -1.6); bed.castShadow = true;
  g.add(bed);

  // Ca-bin + kính chắn gió nghiêng nhẹ, mui có màu sáng tương phản thân xe.
  const cabin = new T.Mesh(new T.BoxGeometry(1.9, 0.8, 2.0), new T.MeshStandardMaterial({ color: 0xf2f6fb, roughness: 0.4, flatShading: true }));
  cabin.position.set(0, 1.55, -0.1); cabin.castShadow = true;
  g.add(cabin);
  const windshield = new T.Mesh(new T.BoxGeometry(1.75, 0.6, 0.1), glassMat);
  windshield.position.set(0, 1.55, 0.85); windshield.rotation.x = -0.25;
  g.add(windshield);

  // Khung bảo vệ (roll cage) nhiều thanh thay vì một thanh đơn.
  const barMat = new T.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.4, metalness: 0.6 });
  const roofBar = new T.Mesh(new T.BoxGeometry(2.0, 0.12, 0.12), barMat);
  roofBar.position.set(0, 1.98, -1.05);
  g.add(roofBar);
  for (const sx of [-0.95, 0.95]) {
    const pillar = new T.Mesh(new T.BoxGeometry(0.12, 0.9, 0.12), barMat);
    pillar.position.set(sx, 1.55, -1.05);
    g.add(pillar);
  }

  // Cản trước/sau + chắn bùn (fender) phía trên mỗi bánh cho dáng offroad gồ ghề.
  const bumperFront = new T.Mesh(new T.BoxGeometry(2.5, 0.35, 0.3), darkMat);
  bumperFront.position.set(0, 0.55, 2.35); bumperFront.castShadow = true;
  g.add(bumperFront);
  const bumperRear = new T.Mesh(new T.BoxGeometry(2.5, 0.35, 0.3), darkMat);
  bumperRear.position.set(0, 0.55, -2.35); bumperRear.castShadow = true;
  g.add(bumperRear);
  for (const [sx, sz] of [[-1.25, 1.5], [1.25, 1.5], [-1.25, -1.5], [1.25, -1.5]]) {
    const fender = new T.Mesh(new T.BoxGeometry(0.7, 0.25, 1.0), darkMat);
    fender.position.set(sx, 1.05, sz);
    g.add(fender);
  }

  // Đèn pha trắng + đèn hậu đỏ phát sáng nhẹ (emissive) để nhận diện đầu/đuôi xe rõ hơn.
  const headMat = new T.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xfff2b0, emissiveIntensity: 0.9, roughness: 0.3 });
  const tailMat = new T.MeshStandardMaterial({ color: 0xaa1f1f, emissive: 0xff2020, emissiveIntensity: 0.8, roughness: 0.3 });
  for (const sx of [-0.85, 0.85]) {
    const head = new T.Mesh(new T.BoxGeometry(0.4, 0.22, 0.12), headMat);
    head.position.set(sx, 0.95, 2.4);
    g.add(head);
    const tail = new T.Mesh(new T.BoxGeometry(0.4, 0.2, 0.1), tailMat);
    tail.position.set(sx, 0.95, -2.4);
    g.add(tail);
  }

  // Bánh xe: lốp chunky + la-zăng tương phản ở giữa, chắn bùn mỏng phía sau mỗi bánh.
  const wheelGeo = new T.CylinderGeometry(0.66, 0.66, 0.55, 14);
  const wheelMat = new T.MeshStandardMaterial({ color: 0x15181c, roughness: 0.95, flatShading: true });
  const rimGeo = new T.CylinderGeometry(0.3, 0.3, 0.58, 8);
  const rimMat = new T.MeshStandardMaterial({ color: 0xcfd6dd, roughness: 0.4, metalness: 0.6 });
  const flapMat = new T.MeshStandardMaterial({ color: 0x14171b, roughness: 0.9, side: T.DoubleSide });
  const wheels = [];
  for (const [sx, sz] of [[-1.25, 1.5], [1.25, 1.5], [-1.25, -1.5], [1.25, -1.5]]) {
    const wheel = new T.Mesh(wheelGeo, wheelMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(sx, 0.62, sz);
    wheel.castShadow = true;
    const rim = new T.Mesh(rimGeo, rimMat);
    rim.rotation.z = Math.PI / 2;
    wheel.add(rim);
    g.add(wheel);
    wheels.push(wheel);

    const flap = new T.Mesh(new T.PlaneGeometry(0.55, 0.4), flapMat);
    flap.position.set(sx, 0.45, sz + Math.sign(sz) * 0.65);
    flap.rotation.x = -0.35;
    g.add(flap);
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
  const fmt = (secs) => secs.toFixed(2) + "s"; // bestLap từ server đã tính bằng giây, không phải mili-giây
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

  for (const cloud of clouds) {
    cloud.position.x += dt * 1.1;
    if (cloud.position.x > 260) cloud.position.x = -260;
  }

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
  paintSkid("me", myCar.x, myCar.z, myCar.yaw);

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
    paintSkid(id, o.group.position.x, o.group.position.z, c.yaw);
  }
  if (skidDirty) { skidTexture.needsUpdate = true; skidDirty = false; }

  // camera bám sau đuôi xe, hơi cao để thấy rõ địa hình gồ ghề phía trước
  const yawRad = (myCar.yaw * Math.PI) / 180;
  const behind = new T.Vector3(Math.sin(yawRad) * -13, 6.5, Math.cos(yawRad) * -13);
  camera.position.lerp(new T.Vector3(myCar.x + behind.x, h + 6.5, myCar.z + behind.z), Math.min(1, dt * 4));
  camera.lookAt(myCar.x, h + 1.2, myCar.z);

  syncHud();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
