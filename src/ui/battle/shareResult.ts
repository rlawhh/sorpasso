import { LIGHTS, skyline } from '../stadium';
import { formatLongDay } from '../upload/records';
import { formatKm } from '../upload/totals';
import { resultText, timeText, wordsOf, type Battle } from './battleHistory';
import { behindText } from './entrants';
import { CHEER, drawPaper, drawRays, GOLD } from './festive';
import { createPodium, POSED_S } from './podiumStage';

/** The picture: upright, as it is shown full size on a phone. */
const WIDE = 1080;
const TALL = 1350;
const EDGE = 72;
/** Where the podium stands in it, and how far up it may reach. */
const GROUND = 1062;
const FIGURES = 620;
const FACE =
  '"Instrument Sans", "Pretendard Variable", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
const INK = '#1c2a33';

/** The colours and places (0 to 1) of a CSS gradient that runs from the top down. */
function stops(gradient: string): [number, string][] {
  const found = [...gradient.matchAll(/(#[0-9a-f]{6})(?:\s+([\d.]+)%)?/gi)];
  return found.map(([, colour, at], k) => [
    at ? Number(at) / 100 : k / (found.length - 1),
    colour,
  ]);
}

async function picture(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

/**
 * A result as a picture to send to friends: the ceremony at its best moment, who it was and how long they took. No
 * map and no course: where anybody ran is nobody else's business.
 */
export async function makePicture(battle: Battle): Promise<Blob> {
  const { runners } = battle;
  const { title, say } = wordsOf(battle);
  const date = formatLongDay(battle.at);
  const distance = battle.same
    ? `${formatKm(battle.metres)} 대결`
    : `서로 다른 코스, ${formatKm(battle.metres)}까지의 기록`;
  // Korean letters come in many small files: those that are needed here must have come before they are drawn.
  const letters =
    [title, say, date, distance, ...runners.map(({ name }) => name)].join('') +
    '등분초뒤순위없음끊김GPS0123456789:';
  await Promise.allSettled(
    ['Instrument Sans', 'Pretendard Variable'].flatMap((face) =>
      [500, 700].map((weight) =>
        document.fonts.load(`${weight} 40px "${face}"`, letters),
      ),
    ),
  );

  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [WIDE, TALL];
  const pen = canvas.getContext('2d')!;
  // The stage draws at the size it has on a page, so it gets one there, out of sight.
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-${WIDE * 2}px;top:0;width:${WIDE}px;height:${TALL}px;overflow:hidden;pointer-events:none`;
  host.inert = true;
  const scene = document.createElement('canvas');
  scene.style.cssText = 'display:block;width:100%;height:100%';
  host.append(scene);
  document.body.append(host);
  try {
    const stage = await createPodium(
      scene,
      runners.map(({ look }) => look),
      runners.map(({ place }) => place),
      () => ({ ground: GROUND, tall: FIGURES, wide: WIDE - 40 }),
    );
    try {
      const { sky, trees, horizon } = LIGHTS.noon;
      const far = skyline(LIGHTS.noon);
      const [wood, posts] = await Promise.all(
        [far.trees, far.lamps].map((url) => picture(url.slice(5, -2))),
      );
      const spots = stage.draw(stage.won + POSED_S);
      const line = stage.horizon;
      const air = pen.createLinearGradient(0, 0, 0, line);
      for (const [at, colour] of stops(sky)) air.addColorStop(at, colour);
      pen.fillStyle = horizon;
      pen.fillRect(0, 0, WIDE, TALL);
      pen.fillStyle = air;
      pen.fillRect(0, 0, WIDE, line + 4);
      // Out of focus, as far things are.
      pen.filter = 'blur(5px)';
      pen.globalAlpha = 0.8;
      pen.drawImage(posts, -190, line - 420, 2240, 420);
      pen.globalAlpha = 1;
      pen.drawImage(wood, -300, line - 124, 2240, 126);
      pen.filter = 'none';
      // The ground ends in haze: what shows through it is the foot of the trees.
      pen.fillStyle = trees;
      pen.fillRect(0, line - 12, WIDE, 40);
      drawRays(pen, spots[0].x, spots[0].head + 70, TALL * 0.72);
      pen.drawImage(scene, 0, 0, WIDE, TALL);

      // Darker at the foot, so that white can be read there.
      const foot = pen.createLinearGradient(0, GROUND - 60, 0, TALL);
      foot.addColorStop(0, 'rgb(28 42 51 / 0)');
      foot.addColorStop(0.35, 'rgb(28 42 51 / 0.5)');
      foot.addColorStop(1, 'rgb(28 42 51 / 0.66)');
      pen.fillStyle = foot;
      pen.fillRect(0, GROUND - 60, WIDE, TALL);
      drawPaper(
        pen,
        WIDE,
        TALL,
        POSED_S,
        [...runners.map(({ look }) => look.shirt), CHEER, GOLD, '#ffffff'],
        spots[0].x,
        spots[0].head + 220,
        [
          ...spots.map(({ face }) => face),
          { x: WIDE / 2, y: 322, wide: 340, tall: 44 },
          { x: 170, y: 78, wide: 150, tall: 50 },
          { x: WIDE - 180, y: 78, wide: 150, tall: 50 },
        ],
      );

      /** Writes a line, smaller when it would be wider than `most`. */
      const write = (
        words: string,
        x: number,
        y: number,
        pixels: number,
        {
          weight = 600,
          colour = '#ffffff',
          align = 'center' as CanvasTextAlign,
          most = WIDE - EDGE * 2,
          edge = 0,
        } = {},
      ): void => {
        pen.textAlign = align;
        pen.textBaseline = 'alphabetic';
        pen.font = `${weight} ${pixels}px ${FACE}`;
        const size = Math.min(
          pixels,
          (pixels * most) / Math.max(pen.measureText(words).width, 1),
        );
        pen.font = `${weight} ${size}px ${FACE}`;
        if (edge) {
          pen.lineJoin = 'round';
          pen.lineWidth = edge;
          pen.strokeStyle = '#ffffff';
          pen.strokeText(words, x, y);
        }
        pen.fillStyle = colour;
        pen.fillText(words, x, y);
      };
      // The mark of the app, as it stands in its bar.
      pen.lineWidth = 6;
      pen.lineCap = pen.lineJoin = 'round';
      for (const [left, opacity] of [
        [0, 0.6],
        [16, 1],
      ]) {
        pen.strokeStyle = `rgb(255 255 255 / ${opacity})`;
        pen.beginPath();
        pen.moveTo(EDGE + left + 4, 66);
        pen.lineTo(EDGE + left + 16, 78);
        pen.lineTo(EDGE + left + 4, 90);
        pen.stroke();
      }
      write('Sorpasso', EDGE + 48, 89, 34, { align: 'left' });
      write(date, WIDE - EDGE, 89, 30, { align: 'right', weight: 500 });
      write(title, WIDE / 2, 258, 158, {
        weight: 700,
        colour: CHEER,
        edge: 22,
      });
      write(say, WIDE / 2, 336, 44, { colour: INK });

      runners.forEach((runner, k) => {
        const { x } = spots[k];
        const most = stage.apart - 18;
        const { name, place, seconds } = runner;
        const onBlock = place >= 1 && place <= 3;
        write(
          onBlock ? name : `${place ? `${place}등` : '순위 없음'} ${name}`,
          x,
          GROUND + 62,
          38,
          { most, weight: 700 },
        );
        write(timeText(runner), x, GROUND + 108, 38, { most, weight: 500 });
        if (place > 1 && seconds !== null)
          write(
            behindText(seconds - runners[0].seconds!, true),
            x,
            GROUND + 146,
            27,
            { most, weight: 500 },
          );
      });
      write(distance, WIDE / 2, TALL - 62, 34, { weight: 500 });
    } finally {
      stage.close();
    }
  } finally {
    host.remove();
  }
  return new Promise((done, fail) =>
    canvas.toBlob(
      (blob) => (blob ? done(blob) : fail(new Error('No picture came out.'))),
      'image/png',
    ),
  );
}

/** Shows the picture of a result and what can be done with it. The app itself sends nothing anywhere. */
export function openShare(host: HTMLElement, battle: Battle): void {
  const day = new Date(battle.at);
  const fileName = `sorpasso-${day.getMonth() + 1}-${day.getDate()}.png`;
  const sheet = document.createElement('dialog');
  sheet.className = 'rs-sheet';
  sheet.setAttribute('aria-label', '결과 공유');
  sheet.innerHTML = `
    <div class="rs-picture"><p role="status">이미지를 만드는 중이에요</p></div>
    <div class="rs-side">
      <h2>결과 공유</h2>
      <p>이름과 기록만 들어가요. 달린 길은 나오지 않아요.</p>
      <button type="button" class="rs-save btn-main" disabled>이미지 저장</button>
      <button type="button" class="rs-copy btn-line" disabled>복사하기</button>
      <button type="button" class="rs-send btn-line" hidden>공유하기</button>
      <p class="rs-said" role="status"></p>
      <button type="button" class="rs-close btn-plain">닫기</button>
    </div>`;
  const find = <T extends HTMLElement>(selector: string) =>
    sheet.querySelector<T>(selector)!;
  const said = (words: string): void => {
    find('.rs-said').textContent = words;
  };
  let url = '';
  // Escape closes this sheet alone: the ceremony under it listens for the same key.
  sheet.addEventListener('keydown', (event) => event.stopPropagation());
  sheet.addEventListener('click', (event) => {
    if (event.target === sheet) sheet.close();
  });
  sheet.addEventListener('close', () => {
    if (url) URL.revokeObjectURL(url);
    sheet.remove();
  });
  find('.rs-close').addEventListener('click', () => sheet.close());
  host.append(sheet);
  sheet.showModal();

  const copyWords = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(resultText(battle));
      said('이미지는 복사할 수 없어서 글로 복사했어요.');
    } catch (error) {
      console.error(error);
      said('복사하지 못했어요. 이미지를 저장해서 보내 주세요.');
    }
  };
  makePicture(battle).then(
    (blob) => {
      if (!sheet.isConnected) return;
      url = URL.createObjectURL(blob);
      const image = document.createElement('img');
      image.src = url;
      image.alt = resultText(battle);
      find('.rs-picture').replaceChildren(image);
      const save = find<HTMLButtonElement>('.rs-save');
      save.disabled = false;
      save.addEventListener('click', () => {
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        link.click();
        said(`${fileName} 파일로 저장했어요.`);
      });
      const copy = find<HTMLButtonElement>('.rs-copy');
      copy.disabled = false;
      copy.addEventListener('click', () => {
        void (async () => {
          try {
            await navigator.clipboard.write([
              new ClipboardItem({ 'image/png': blob }),
            ]);
            said('이미지를 복사했어요. 대화창에 붙여 넣으면 돼요.');
          } catch {
            await copyWords();
          }
        })();
      });
      const file = new File([blob], fileName, { type: 'image/png' });
      const send = find<HTMLButtonElement>('.rs-send');
      send.hidden = !navigator.canShare?.({ files: [file] });
      send.addEventListener('click', () => {
        navigator.share({ files: [file] }).catch((error: unknown) => {
          // Closing the system's own sheet is no failure.
          if (error instanceof DOMException && error.name === 'AbortError')
            return;
          console.error(error);
          said('공유하지 못했어요. 이미지를 저장해서 보내 주세요.');
        });
      });
      save.focus();
    },
    (error: unknown) => {
      // Without the picture (no 3D, no network) the words can still go.
      console.error(error);
      find('.rs-picture').textContent = '이미지를 만들지 못했어요.';
      const copy = find<HTMLButtonElement>('.rs-copy');
      copy.textContent = '글로 복사하기';
      copy.disabled = false;
      copy.addEventListener('click', () => {
        navigator.clipboard.writeText(resultText(battle)).then(
          () => said('결과를 글로 복사했어요.'),
          () => said('복사하지 못했어요.'),
        );
      });
    },
  );
}
