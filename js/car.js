// Vật lý xe kiểu arcade offroad: ga tiến/lùi, rẽ trái/phải, trôi bánh (drift) khi cua gấp ở tốc độ cao.
const MAX_SPEED = 30; // m/s
const ACCEL = 16;
const BRAKE = 24;
const DRAG = 0.85;
const TURN_RATE = 110; // độ/giây ở tốc độ tối đa
const BOOST_ADD = 14; // tốc độ cộng thêm mỗi lần chạm vạch xuất phát/về đích
const DRIFT_GRIP = 0.88; // bám đường khi trôi (nhỏ hơn 1 = trượt ngang)

export class Car {
  constructor(x = 0, z = 0, yaw = 0) {
    this.x = x; this.z = z; this.yaw = yaw;
    this.speed = 0;
    this.slip = 0; // độ trôi ngang hiện tại, dùng để nghiêng thân xe khi vẽ
    this.checkpoint = 0;
    this.lap = 0;
    this.finished = false;
  }

  /** Chạm vạch xuất phát/về đích: cộng ngay một cú tăng tốc, chơi tiếp thoải mái dù đã về đích hay chưa. */
  boost() { this.speed = Math.min(MAX_SPEED * 1.6, this.speed + BOOST_ADD); }

  /** intent: {throttle: -1..1, steer: -1..1, drift: bool}. Về đích rồi vẫn lái bình thường (để đi tiếp phá kỷ lục vòng). */
  update(intent, dt) {
    const want = intent.throttle > 0 ? MAX_SPEED * intent.throttle : MAX_SPEED * 0.5 * intent.throttle;
    const accel = intent.throttle !== 0 ? (want > this.speed ? ACCEL : BRAKE) : BRAKE * 0.55;
    this.speed += Math.sign(want - this.speed) * Math.min(Math.abs(want - this.speed), accel * dt);
    this.speed *= 1 - DRAG * dt * 0.12;

    const turnFactor = Math.min(1, Math.abs(this.speed) / (MAX_SPEED * 0.45));
    const grip = intent.drift ? DRIFT_GRIP : 1;
    const turn = intent.steer * TURN_RATE * turnFactor * dt * Math.sign(this.speed || 1);
    this.yaw += turn;
    // Khi trôi, một phần lực quay "trễ" lại thành độ trượt ngang trực quan (chỉ ảnh hưởng hình ảnh nghiêng xe).
    this.slip += (turn * (1 - grip) * 2 - this.slip) * Math.min(1, dt * 6);

    this._drift(dt);
  }

  _drift(dt) {
    const rad = (this.yaw * Math.PI) / 180;
    this.x += Math.sin(rad) * this.speed * dt;
    this.z += Math.cos(rad) * this.speed * dt;
  }
}
