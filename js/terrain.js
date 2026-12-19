// Địa hình offroad: hàm độ cao dùng chung để vẽ mặt đất gồ ghề + làm xe tự nảy/nghiêng theo gò khi chạy qua (chỉ cho hiệu ứng, không ảnh hưởng vật lý va chạm).
export function terrainHeight(x, z) {
  return (
    Math.sin(x * 0.045) * 1.6 +
    Math.cos(z * 0.05) * 1.4 +
    Math.sin((x + z) * 0.03) * 1.1 +
    Math.sin(x * 0.12 + z * 0.08) * 0.4
  );
}
