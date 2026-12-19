// Kết nối WebSocket tới máy chủ phòng: tạo phòng mới hoặc vào bằng mã, gửi vị trí xe, nhận vị trí người khác + bảng xếp hạng.
const PROTOCOL = 1;

export class Net {
  static connect(request, timeout = 20000) {
    return new Promise((resolve, reject) => {
      let done = false;
      const url = new URL(location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.pathname = "/ws"; url.search = ""; url.hash = "";
      const socket = new WebSocket(url.toString());
      const fail = (why) => { if (done) return; done = true; clearTimeout(timer); try { socket.close(); } catch { /* bỏ qua */ } reject(new Error(why)); };
      const timer = setTimeout(() => fail("Máy chủ không trả lời."), timeout);
      socket.onopen = () => socket.send(JSON.stringify({ ...request, v: PROTOCOL }));
      socket.onerror = () => fail("Không kết nối được tới máy chủ.");
      socket.onclose = () => fail("Mất kết nối.");
      socket.onmessage = (event) => {
        const m = JSON.parse(event.data);
        if (m.t === "refuse") fail(m.why);
        else if (m.t === "welcome") { done = true; clearTimeout(timer); resolve(new Net(socket, m)); }
      };
    });
  }

  constructor(socket, welcome) {
    this.socket = socket;
    this.me = welcome.id;
    this.code = welcome.code;
    this.owner = null;
    this.started = false;
    this.lost = false;
    this.cars = new Map(); // id -> {name, x, z, yaw, lap, place, finished}
    this.standings = [];
    this.records = []; // bảng xếp hạng kỷ lục 1 vòng nhanh nhất, [{name, bestLap}], sắp xếp nhanh → chậm
    this.countdown = 0;
    socket.onmessage = (event) => { try { this._receive(JSON.parse(event.data)); } catch { /* bỏ qua gói lỗi */ } };
    socket.onclose = () => { this.lost = true; };
    socket.onerror = () => { this.lost = true; };
  }

  get isOwner() { return this.owner === this.me; }

  _receive(m) {
    if (m.t === "roster") {
      this.owner = m.owner; this.started = m.started;
      const seen = new Set();
      for (const p of m.players) {
        seen.add(p.id);
        const c = this.cars.get(p.id) || {};
        Object.assign(c, p);
        this.cars.set(p.id, c);
      }
      for (const id of [...this.cars.keys()]) if (!seen.has(id)) this.cars.delete(id);
    } else if (m.t === "countdown") {
      this.countdown = m.left;
    } else if (m.t === "start") {
      this.started = true;
      this.countdown = 0;
    } else if (m.t === "snap") {
      for (const [id, x, z, yaw] of m.p) {
        const c = this.cars.get(id);
        if (c) { c.x = x; c.z = z; c.yaw = yaw; }
      }
    } else if (m.t === "standings") {
      this.standings = m.list;
    } else if (m.t === "records") {
      this.records = m.list;
    }
  }

  send(msg) { if (this.socket.readyState === 1) this.socket.send(JSON.stringify(msg)); }
  start() { this.send({ t: "start" }); }
  reset() { this.send({ t: "reset" }); }
  pose(x, z, yaw) { this.send({ t: "pose", x: +x.toFixed(2), z: +z.toFixed(2), yaw: +yaw.toFixed(1) }); }
  checkpoint(index) { this.send({ t: "checkpoint", i: index }); }
  close() { this.socket.onclose = null; try { this.socket.close(); } catch { /* bỏ qua */ } }
}
