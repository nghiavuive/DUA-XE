// Đường đua offroad: vòng lặp kín gồm các chốt kiểm tra (checkpoint), zig-zag nhiều khúc cua hơn đường nhựa thường.
// Mốc i là chốt thứ i; qua đủ hết các chốt theo đúng thứ tự rồi quay lại chốt 0 thì tính xong 1 vòng (chốt 0 = vạch đen xuất phát/về đích).
export const CHECKPOINT_RADIUS = 10;
export const LAPS_TO_WIN = 3;

export const WAYPOINTS = [
  [0, -90],
  [45, -75],
  [70, -30],
  [40, 0],
  [85, 35],
  [55, 80],
  [0, 95],
  [-55, 80],
  [-85, 35],
  [-40, 0],
  [-70, -30],
  [-45, -75],
];

export function nextCheckpoint(i) { return (i + 1) % WAYPOINTS.length; }
