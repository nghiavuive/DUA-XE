// Phòng đua offroad: nhận người chơi bằng mã, đếm vòng qua các chốt kiểm tra tự báo lên, phát vị trí mọi xe cho cả phòng.
import { LAPS_TO_WIN, WAYPOINTS } from "../js/track.js";

export const PROTOCOL = 1;
const MAX_PLAYERS = 8;
const SNAPSHOT_RATE = 15; // lần/giây
const COUNTDOWN_SECS = 3;
const CHECKPOINT_RADIUS = 10;

const cleanName = (raw, fallback) => {
  const name = String(raw ?? "").replace(/[\u0000-\u001f<>&"]/g, "").trim().slice(0, 16);
  return name || fallback;
};

class Room {
  constructor(code, hub) {
    this.hub = hub;
    this.code = code;
    this.members = new Map(); // id -> {conn, name, x, z, yaw, checkpoint, lap, finished, finishAt, lapStartAt, bestLap}
    this.owner = null;
    this.nextId = 1;
    this.started = false;
    this.countdown = 0; // > 0: đang đếm ngược trước khi vào đua
    this.snapT = 0;
    this.idle = 0;
    this.finishOrder = [];
  }

  get playerCount() { return this.members.size; }

  join(conn, rawName) {
    const id = this.nextId++;
    const taken = new Set([...this.members.values()].map((m) => m.name));
    let name = cleanName(rawName, `Tay đua ${id}`), n = 2;
    const base = name;
    while (taken.has(name)) name = `${base.slice(0, 12)} ${n++}`;
    const spot = (this.members.size % WAYPOINTS.length);
    const [sx, sz] = WAYPOINTS[WAYPOINTS.length - 1];
    this.members.set(id, { conn, name, x: sx + spot * 4 - 14, z: sz, yaw: 0, checkpoint: 0, lap: 0, finished: false, finishAt: 0,
      lapStartAt: 0, bestLap: null });
    if (this.owner === null) this.owner = id;
    conn.send({ t: "welcome", v: PROTOCOL, id, code: this.code });
    this.roster();
    return id;
  }

  leave(id) {
    if (!this.members.delete(id)) return;
    const players = [...this.members.keys()];
    if (this.owner === id) this.owner = players.length ? Math.min(...players) : null;
    this.roster();
  }

  broadcast(message, skip = null) {
    for (const [id, m] of this.members) if (id !== skip) m.conn.send(message);
  }

  roster() {
    this.broadcast({
      t: "roster",
      owner: this.owner,
      started: this.started,
      players: [...this.members].map(([id, m]) => ({ id, name: m.name, x: m.x, z: m.z, yaw: m.yaw, lap: m.lap, finished: m.finished })),
    });
  }

  handle(id, m) {
    const me = this.members.get(id);
    switch (m.t) {
      case "pose": {
        // Về đích rồi vẫn cho đi tiếp (luyện phá kỷ lục vòng), không khoá nữa.
        if (!this.started) break;
        me.x = Number(m.x) || 0; me.z = Number(m.z) || 0; me.yaw = Number(m.yaw) || 0;
        break;
      }
      case "checkpoint": {
        if (!this.started) break;
        const i = Number(m.i);
        if (i !== me.checkpoint) break; // phải đúng thứ tự, không nhảy cóc
        const d = Math.hypot(me.x - WAYPOINTS[i][0], me.z - WAYPOINTS[i][1]);
        if (d > CHECKPOINT_RADIUS * 2.5) break; // máy chủ tự kiểm lại, chống báo khống từ xa
        me.checkpoint = (i + 1) % WAYPOINTS.length;
        if (me.checkpoint === 0) {
          // Chạm lại vạch xuất phát/về đích: tính giờ vòng vừa chạy (máy chủ tự bấm giờ), ghi kỷ lục nếu nhanh hơn,
          // rồi bấm giờ lại cho vòng kế tiếp — không reset lại giờ tổng của trận.
          const now = this.hub.clock();
          if (me.lapStartAt > 0) {
            const lapTime = now - me.lapStartAt;
            if (me.bestLap === null || lapTime < me.bestLap) me.bestLap = lapTime;
          }
          me.lapStartAt = now;
          if (!me.finished) {
            me.lap += 1;
            if (me.lap >= LAPS_TO_WIN) { me.finished = true; me.finishAt = now; this.finishOrder.push(id); }
          }
        }
        this._standings();
        break;
      }
      case "start":
        if (id === this.owner && !this.started && this.countdown === 0) {
          this.countdown = COUNTDOWN_SECS;
          this.broadcast({ t: "countdown", left: this.countdown });
        }
        break;
      case "reset":
        if (id === this.owner) {
          this.started = false; this.countdown = 0; this.finishOrder = [];
          // Kỷ lục vòng (bestLap) cố ý giữ nguyên qua các lần đua mới trong cùng phòng — nó là "kỷ lục phòng".
          for (const mm of this.members.values()) { mm.checkpoint = 0; mm.lap = 0; mm.finished = false; mm.finishAt = 0; mm.lapStartAt = 0; }
          this.broadcast({ t: "roster", owner: this.owner, started: false,
            players: [...this.members].map(([pid, mm]) => ({ id: pid, name: mm.name, x: mm.x, z: mm.z, yaw: mm.yaw, lap: mm.lap, finished: mm.finished })) });
        }
        break;
      default:
    }
  }

  _standings() {
    const list = [...this.members.entries()]
      .sort((a, b) => (b[1].lap - a[1].lap) || (a[1].finishAt && b[1].finishAt ? a[1].finishAt - b[1].finishAt : 0))
      .map(([id, mm], i) => ({ id, name: mm.name, place: i + 1, lap: mm.lap, finished: mm.finished, bestLap: mm.bestLap }));
    this.broadcast({ t: "standings", list });
    const records = [...this.members.values()].filter((mm) => mm.bestLap !== null)
      .sort((a, b) => a.bestLap - b.bestLap).map((mm) => ({ name: mm.name, bestLap: mm.bestLap }));
    this.broadcast({ t: "records", list: records });
  }

  tick(dt) {
    if (!this.members.size) { this.idle += dt; return; }
    this.idle = 0;
    if (this.countdown > 0) {
      const before = Math.ceil(this.countdown);
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this.countdown = 0; this.started = true;
        const now = this.hub.clock();
        for (const mm of this.members.values()) mm.lapStartAt = now; // bắt đầu bấm giờ vòng 1 ngay lúc xuất phát
        this.broadcast({ t: "start" });
      } else {
        const after = Math.ceil(this.countdown);
        if (after !== before) this.broadcast({ t: "countdown", left: after });
      }
    }
    this.snapT -= dt;
    if (this.snapT <= 0 && this.started) {
      this.snapT = 1 / SNAPSHOT_RATE;
      this.broadcast({ t: "snap", p: [...this.members].map(([id, m]) => [id, m.x, m.z, m.yaw]) });
    }
  }
}

export class Hub {
  constructor({ maxRooms = 40, rng = Math.random, clock = () => Date.now() / 1000 } = {}) {
    this.rooms = new Map();
    this.where = new Map();
    this.maxRooms = maxRooms;
    this.rng = rng;
    this.clock = clock;
  }

  list() {
    const out = [];
    for (const [code, room] of this.rooms) {
      out.push({ code, players: room.playerCount, max: MAX_PLAYERS, started: room.started });
    }
    return out.sort((a, b) => Number(a.started) - Number(b.started) || b.players - a.players).slice(0, 30);
  }

  receive(conn, m) {
    if (!m || typeof m !== "object") return;
    const seat = this.where.get(conn);
    try {
      if (seat) { seat.room.handle(seat.id, m); return; }
      if (m.v !== PROTOCOL) { conn.send({ t: "refuse", why: "Trang game và máy chủ khác phiên bản. Tải lại trang." }); return; }
      if (m.t === "create") {
        if (this.rooms.size >= this.maxRooms) { conn.send({ t: "refuse", why: "Máy chủ đang đầy phòng." }); return; }
        let code;
        do { code = String(Math.floor(this.rng() * 9000) + 1000); } while (this.rooms.has(code));
        const room = new Room(code, this);
        this.rooms.set(code, room);
        this.where.set(conn, { room, id: room.join(conn, m.name) });
      } else if (m.t === "join") {
        const room = this.rooms.get(String(m.code ?? "").trim());
        const why = !room ? "Không có phòng nào mang mã này." : room.playerCount >= MAX_PLAYERS ? "Phòng đã đủ người."
          : room.started ? "Đang đua, chờ ván sau nhé." : null;
        if (why) { conn.send({ t: "refuse", why }); return; }
        this.where.set(conn, { room, id: room.join(conn, m.name) });
      }
    } catch { /* gói tin sai định dạng: bỏ qua */ }
  }

  drop(conn) {
    const seat = this.where.get(conn);
    if (!seat) return;
    this.where.delete(conn);
    seat.room.leave(seat.id);
  }

  tick(dt) {
    for (const [code, room] of this.rooms) {
      try { room.tick(dt); }
      catch (error) { console.error(`[lỗi] phòng ${code}:`, error); this.rooms.delete(code); continue; }
      if (room.idle > 60) this.rooms.delete(code);
    }
  }
}
