/**
 * What makes a ceremony festive: paper and streamers in the air, and light behind the winner. Drawn with a 2D pen, so
 * the screen and the picture that is shared get the same. Nothing here is by chance: the same moment always looks the
 * same.
 */

/** Orange-red and gold between the runners' own colours. */
export const CHEER = '#f0512d';
export const GOLD = '#e8b63a';

const BURST = 130;
const GENTLE = 46;
const STREAMERS = 14;

/** A number from 0 to 1 that belongs to `k`, and looks like any other. */
const any = (k: number, salt: number) => {
  const wild = Math.sin(k * 127.1 + salt * 311.7) * 43758.5453;
  return wild - Math.floor(wild);
};

/** An oval where no paper is wanted: a face, or words that have to be read. Half its width and half its height. */
export interface Quiet {
  x: number;
  y: number;
  wide: number;
  tall: number;
}

/**
 * The paper in the air `seconds` after the winner stands, in a picture `wide` by `tall`. It bursts up from both sides
 * of (`x`, `y`), sinks, and some of it goes on falling for as long as anyone looks. It gets fainter over `quiet`.
 */
export function drawPaper(
  pen: CanvasRenderingContext2D,
  wide: number,
  tall: number,
  seconds: number,
  colours: readonly string[],
  x: number,
  y: number,
  quiet: readonly Quiet[] = [],
): void {
  if (seconds < 0) return;
  // Everything is measured in this, so a bigger picture has bigger paper.
  const unit = tall / 900;
  const colour = (k: number) => colours[k % colours.length];
  const seen = (at: { x: number; y: number }) =>
    quiet.reduce((least, oval) => {
      const off = Math.hypot(
        (at.x - oval.x) / oval.wide,
        (at.y - oval.y) / oval.tall,
      );
      return Math.min(least, Math.max((off - 0.9) * 4, 0));
    }, 1);
  /** Thrown with a speed (units per second), held back by the air, then sinking steadily. */
  const thrown = (k: number) => {
    const side = k % 2 ? 1 : -1;
    const force = 500 + any(k, 1) * 1000;
    const angle = (0.12 + any(k, 2) * 0.36) * Math.PI;
    const slowed = (1 - Math.exp(-2.3 * seconds)) / 2.3;
    const sink = 95 + any(k, 3) * 75;
    return {
      x:
        x +
        side * unit * (110 + Math.cos(angle) * force * slowed) +
        Math.sin(seconds * (1.4 + any(k, 4)) + k) * 14 * unit,
      y:
        y -
        unit * Math.sin(angle) * force * 1.25 * slowed +
        unit * sink * Math.max(seconds - 0.35, 0),
    };
  };
  const piece = (k: number, at: { x: number; y: number }, fade: number) => {
    const turn = seconds * (2 + any(k, 5) * 4) + k;
    pen.save();
    pen.globalAlpha = fade * seen(at);
    pen.translate(at.x, at.y);
    pen.rotate(turn * 0.6);
    // It tumbles: seen from its edge it is thin.
    pen.scale(1, 0.25 + 0.75 * Math.abs(Math.cos(turn)));
    pen.fillStyle = colour(k);
    const size = (9 + any(k, 6) * 7) * unit;
    if (k % 5 === 0) {
      pen.beginPath();
      pen.arc(0, 0, size * 0.5, 0, Math.PI * 2);
      pen.fill();
    } else pen.fillRect(-size / 2, -size * 0.8, size, size * 1.6);
    pen.restore();
  };
  for (let k = 0; k < BURST; k++) {
    const at = thrown(k);
    if (at.y < tall + 20) piece(k, at, Math.min(seconds * 12, 1));
  }
  pen.lineCap = 'round';
  for (let k = 0; k < STREAMERS; k++) {
    const at = thrown(k * 7 + 3);
    if (at.y > tall + 120 * unit) continue;
    // It is long: it has to keep away with all of it.
    pen.globalAlpha =
      Math.min(seconds * 8, 1) *
      Math.min(
        ...[0, 50, 100, 150].map((down) =>
          seen({ x: at.x, y: at.y + down * unit }),
        ),
      );
    pen.strokeStyle = colour(k + 1);
    pen.lineWidth = 5 * unit;
    pen.beginPath();
    const lean = (any(k, 8) - 0.5) * 1.4;
    for (let s = 0; s <= 20; s++) {
      const along = (s / 20) * (80 + any(k, 7) * 70) * unit;
      const wave = Math.sin(s * 0.75 + seconds * 3 + k) * 10 * unit;
      pen.lineTo(at.x + along * lean + wave, at.y + along);
    }
    pen.stroke();
  }
  // The gentle rest: each piece falls through the whole picture, again and again.
  for (let k = 0; k < GENTLE; k++) {
    const long = 7 + any(k, 9) * 6;
    const begun = seconds - 0.8 - any(k, 10) * long;
    if (begun < 0) continue;
    const fallen = (begun % long) / long;
    piece(
      k + 200,
      {
        x: any(k, 11) * wide + Math.sin(begun * 1.3 + k) * 26 * unit,
        y: (fallen * 1.1 - 0.05) * tall,
      },
      0.95,
    );
  }
  pen.globalAlpha = 1;
}

/** Light that opens from behind the winner, over the sky: wide, soft and only a little brighter than it. */
export function drawRays(
  pen: CanvasRenderingContext2D,
  x: number,
  y: number,
  reach: number,
): void {
  const light = (far: number, strength: number) => {
    const fading = pen.createRadialGradient(x, y, 0, x, y, far);
    fading.addColorStop(0, `rgb(255 255 255 / ${strength})`);
    fading.addColorStop(0.45, `rgb(255 255 255 / ${strength * 0.42})`);
    fading.addColorStop(1, 'rgb(255 255 255 / 0)');
    return fading;
  };
  pen.fillStyle = light(reach, 0.3);
  const count = 20;
  for (let k = 0; k < count; k++) {
    const from = ((k + 0.25) / count) * Math.PI * 2;
    pen.beginPath();
    pen.moveTo(x, y);
    pen.arc(x, y, reach, from, from + Math.PI / count);
    pen.fill();
  }
  pen.fillStyle = light(reach * 0.6, 0.6);
  pen.fillRect(x - reach, y - reach, reach * 2, reach * 2);
}
