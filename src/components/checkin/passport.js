// Demo passports for the lobby kiosk: an ICAO 9303-style SPECIMEN data page of "Utopia" (UTO, the fictional state ICAO
// uses for specimens), drawn on a canvas from the server's specimen data (names of today's arrivals, valid MRZ check
// digits). It imitates no real country's passport. Returned as a JPEG for Azure AI Document Intelligence to read.

const W = 1250;
const H = 880;
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const shortDate = (iso) => `${iso.slice(8, 10)} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const upper = (s) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toUpperCase();

function guilloche(ctx) {
  ctx.save();
  ctx.lineWidth = 1;
  for (let k = 0; k < 26; k++) {
    ctx.strokeStyle = k % 2 ? "rgba(46,125,140,0.10)" : "rgba(184,140,60,0.10)";
    ctx.beginPath();
    for (let x = 0; x <= W; x += 6) {
      const y = 120 + k * 22 + 14 * Math.sin(x / 38 + k * 0.7) + 6 * Math.sin(x / 11 + k);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function portrait(ctx, x, y, w, h, sex) {
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, "#dfe7ee");
  g.addColorStop(1, "#c9d3dc");
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = "#8d9aa6";
  // Shoulders, neck and head: a neutral silhouette, never a real face.
  ctx.beginPath();
  ctx.ellipse(x + w / 2, y + h * 0.98, w * 0.46, h * 0.3, 0, Math.PI, 2 * Math.PI);
  ctx.fill();
  ctx.fillRect(x + w / 2 - w * 0.09, y + h * 0.55, w * 0.18, h * 0.16);
  ctx.beginPath();
  ctx.ellipse(x + w / 2, y + h * 0.4, w * 0.21, h * 0.2, 0, 0, 2 * Math.PI);
  ctx.fill();
  if (sex === "F") {
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h * 0.36, w * 0.25, h * 0.2, 0, Math.PI, 2 * Math.PI);
    ctx.fill();
  }
  ctx.strokeStyle = "#7c8894";
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
}

function field(ctx, x, y, label, value, size = 30) {
  ctx.fillStyle = "#4f5f6d";
  ctx.font = "500 17px 'Segoe UI', Arial, sans-serif";
  ctx.fillText(label, x, y);
  ctx.fillStyle = "#101418";
  ctx.font = `700 ${size}px 'Segoe UI', Arial, sans-serif`;
  ctx.fillText(value, x, y + size + 6);
}

/** Draws the specimen data page on `canvas` and returns it as a JPEG data URL. */
export function drawSpecimen(canvas, s) {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.textBaseline = "alphabetic";
  const paper = ctx.createLinearGradient(0, 0, W, H);
  paper.addColorStop(0, "#f4f1e8");
  paper.addColorStop(0.55, "#eef3f1");
  paper.addColorStop(1, "#f3eee2");
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);
  guilloche(ctx);

  // Header.
  ctx.fillStyle = "#123a5a";
  ctx.fillRect(0, 0, W, 92);
  ctx.fillStyle = "#f4e3b5";
  ctx.font = "800 40px 'Segoe UI', Arial, sans-serif";
  ctx.fillText("UTOPIA", 60, 60);
  ctx.font = "600 26px 'Segoe UI', Arial, sans-serif";
  ctx.fillText("PASSPORT  ·  PASSEPORT", 420, 58);
  ctx.fillStyle = "#ffb4a8";
  ctx.font = "800 24px 'Segoe UI', Arial, sans-serif";
  ctx.fillText("SPECIMEN", W - 190, 58);

  portrait(ctx, 60, 140, 300, 390, s.sex);
  ctx.fillStyle = "#4f5f6d";
  ctx.font = "500 16px 'Segoe UI', Arial, sans-serif";
  ctx.fillText("Holder's signature / Signature du titulaire", 60, 572);
  ctx.strokeStyle = "#1d3557";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(78, 625);
  for (let i = 0; i < 9; i++) ctx.quadraticCurveTo(100 + i * 26, 590 + (i % 2) * 50, 115 + i * 26, 615);
  ctx.stroke();

  const x1 = 410;
  const x2 = 700;
  const x3 = 930;
  field(ctx, x1, 140, "Type / Type", "P");
  field(ctx, x2, 140, "Code / Code", "UTO");
  field(ctx, x3, 140, "Passport No. / N° du passeport", s.number);
  field(ctx, x1, 222, "Surname / Nom", upper(s.surname), 34);
  field(ctx, x1, 308, "Given names / Prénoms", upper(s.given), 34);
  field(ctx, x1, 394, "Nationality / Nationalité", "UTOPIAN");
  field(ctx, x1, 472, "Date of birth / Date de naissance", shortDate(s.birth));
  field(ctx, x3, 472, "Sex / Sexe", s.sex);
  field(ctx, x1, 550, "Date of issue / Date de délivrance", shortDate(s.issued));
  field(ctx, x3, 550, "Authority / Autorité", "UTOPIA PASSPORTS", 24);
  field(ctx, x1, 628, "Date of expiry / Date d'expiration", shortDate(s.expiry));

  // A light SPECIMEN watermark across the page.
  ctx.save();
  ctx.translate(W / 2 + 120, H / 2 - 40);
  ctx.rotate(-0.32);
  ctx.fillStyle = "rgba(200,40,40,0.09)";
  ctx.font = "900 150px 'Segoe UI', Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("SPECIMEN", 0, 0);
  ctx.restore();

  // The machine-readable zone.
  ctx.fillStyle = "#fbfbf8";
  ctx.fillRect(0, 712, W, H - 712);
  ctx.fillStyle = "#0b0d10";
  ctx.font = "700 44px Consolas, 'Courier New', monospace";
  const charWidth = (W - 90) / 44;
  s.mrz.forEach((line, row) => {
    [...line].forEach((c, i) => ctx.fillText(c, 45 + i * charWidth, 780 + row * 66));
  });
  return canvas.toDataURL("image/jpeg", 0.92);
}
