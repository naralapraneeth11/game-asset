/** A sample landscape drawn on a canvas, so visitors can try the converter without a photo of their own. */
export async function sampleLandscape(): Promise<File> {
  const width = 480, height = 320;
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const sky = ctx.createLinearGradient(0, 0, 0, height * 0.7);
  sky.addColorStop(0, "#1d2b53"); sky.addColorStop(0.55, "#7e5a9b"); sky.addColorStop(1, "#ffb07a");
  ctx.fillStyle = sky; ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(330, 190, 10, 330, 190, 120);
  glow.addColorStop(0, "rgba(255, 236, 160, 0.95)"); glow.addColorStop(0.25, "rgba(255, 200, 120, 0.6)"); glow.addColorStop(1, "rgba(255, 160, 100, 0)");
  ctx.fillStyle = glow; ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#fff1c4"; ctx.beginPath(); ctx.arc(330, 190, 34, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
  for (const [x, y, s] of [[90, 70, 1], [150, 60, 0.7], [400, 90, 0.9]]) { ctx.beginPath(); ctx.ellipse(x, y, 40 * s, 12 * s, 0, 0, Math.PI * 2); ctx.ellipse(x + 25 * s, y - 8 * s, 26 * s, 12 * s, 0, 0, Math.PI * 2); ctx.fill(); }
  const ridge = (base: number, amplitude: number, frequency: number, phase: number, color: string) => {
    ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(0, height);
    for (let x = 0; x <= width; x += 4) ctx.lineTo(x, base + Math.sin(x * frequency + phase) * amplitude + Math.sin(x * frequency * 2.7 + phase) * amplitude * 0.35);
    ctx.lineTo(width, height); ctx.closePath(); ctx.fill();
  };
  ridge(205, 26, 0.012, 1, "#5f4a7d");
  ridge(232, 18, 0.018, 2.5, "#3f6f5a");
  const ground = ctx.createLinearGradient(0, 250, 0, height);
  ground.addColorStop(0, "#5daf3c"); ground.addColorStop(1, "#2f6e3a");
  ridge(258, 12, 0.025, 4, "#4a9131");
  ctx.fillStyle = ground; ctx.fillRect(0, 280, width, 40);
  ctx.fillStyle = "#6b4a2b"; ctx.fillRect(108, 210, 12, 60);
  ctx.fillStyle = "#2f8a4a";
  for (const [x, y, r] of [[114, 205, 30], [96, 222, 22], [134, 222, 22]]) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = "#8fd36a";
  for (const [x, y, r] of [[106, 194, 10], [126, 212, 8]]) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => (value ? resolve(value) : reject(new Error("The sample could not be drawn."))), "image/png"));
  return new File([blob], "sample-landscape.png", { type: "image/png" });
}
