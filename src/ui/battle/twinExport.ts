import {
  KENNEY_CHARACTERS,
  type KenneyCharacter,
} from '../../outfit/kenneyOutfit';
import { serializeTwinFile, TwinFileError } from '../../parse/twinFile';
import { MINI_BOTTOM, MINI_SHOES } from '../../twin/miniRunner';
import type { Run } from '../course/run';
import { SHIRTS } from '../versus/stage';
import { createPodium, type PodiumStage } from './podiumStage';
import './twinExport.css';

/** What I choose for my twin: who it is and what it wears. Colours are "#rrggbb". */
export interface TwinLook {
  character: KenneyCharacter;
  shirt: string;
  /** Left out, the trousers and shoes everybody wears. */
  bottom?: string;
  shoes?: string;
}

/**
 * My run as the twin file a friend can load: the run second by second, the character and its clothes. No name, no
 * file name and no date go in; the places the run went through do.
 */
export function twinFileOf(
  run: Run,
  { character, shirt, bottom = MINI_BOTTOM, shoes = MINI_SHOES }: TwinLook,
): string {
  return serializeTwinFile({
    record: run.track,
    characterId: character,
    outfit: { top: shirt, bottom, shoes },
  });
}

/** "여자 A" … "남자 G", in the order of the character files. */
const characterName = (character: KenneyCharacter) =>
  `${character.startsWith('female') ? '여자' : '남자'} ${character.slice(-1).toUpperCase()}`;

/** The questions about my twin: who it is, what it wears, and what the file will give away. */
const fields = (picked: KenneyCharacter) => `
  <fieldset class="twin-who">
    <legend>캐릭터</legend>
    ${KENNEY_CHARACTERS.map(
      (character) =>
        `<label><input type="radio" name="character" value="${character}"${character === picked ? ' checked' : ''} /><span>${characterName(character)}</span></label>`,
    ).join('')}
  </fieldset>
  <label class="twin-colour">셔츠 색 <input type="color" name="shirt" value="${SHIRTS[0]}" /></label>
  <label class="twin-colour">바지 색 <input type="color" name="bottom" value="${MINI_BOTTOM}" /></label>
  <label class="twin-colour">신발 색 <input type="color" name="shoes" value="${MINI_SHOES}" /></label>
  <p class="twin-warning">파일에는 달린 길의 위치가 그대로 들어가요. 집 앞에서 출발했다면 받는 사람이 그곳을 알 수 있어요. 이름과 날짜는 들어가지 않아요.</p>`;

const lookOfForm = (form: HTMLFormElement): Required<TwinLook> => {
  const answers = new FormData(form);
  return {
    character: answers.get('character') as KenneyCharacter,
    shirt: String(answers.get('shirt')),
    bottom: String(answers.get('bottom')),
    shoes: String(answers.get('shoes')),
  };
};

/** Hands the twin file to the browser to save. `day` goes into the file's name only, so I can tell my files apart. */
function save(run: Run, day: string, form: HTMLFormElement): void {
  let json: string;
  try {
    json = twinFileOf(run, lookOfForm(form));
  } catch (error) {
    // 김재환's writer refuses a run it would not read back (a GPS jump, for one) and says why.
    console.error(error);
    alert(
      error instanceof TwinFileError
        ? `분신 파일을 만들지 못했어요. ${error.message}`
        : '분신 파일을 만들지 못했어요.',
    );
    return;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob([json], { type: 'application/json' }),
  );
  link.download = `sorpasso-twin-${day}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
}

const anyCharacter = () =>
  KENNEY_CHARACTERS[Math.floor(Math.random() * KENNEY_CHARACTERS.length)];

/**
 * Asks who my twin is and what it wears on a small sheet, then hands the file to the browser to save. `day` is
 * "2026-12-13".
 */
export function openTwinExport(host: HTMLElement, run: Run, day: string): void {
  const dialog = document.createElement('dialog');
  dialog.className = 'twin-export';
  dialog.innerHTML = `
    <form method="dialog">
      <h2>분신 파일 만들기</h2>
      <p>이 기록을 친구에게 보낼 파일로 만들어요. 친구는 대결에서 이 파일을 올리면 돼요.</p>
      ${fields(anyCharacter())}
      <div class="twin-actions">
        <button type="submit" value="cancel" class="btn-plain">취소</button>
        <button type="submit" value="save" class="btn-main">파일 받기</button>
      </div>
    </form>
  `;
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'save')
      save(run, day, dialog.querySelector('form')!);
    dialog.remove();
  });
  host.append(dialog);
  dialog.showModal();
}

/**
 * My twin as a screen of the app: it stands there as it is dressed, and changes as I choose. The same questions as
 * the sheet, and the same file.
 */
export function createTwinPanel(run: Run, day: string): HTMLElement {
  const panel = document.createElement('section');
  panel.className = 'twin-panel';
  panel.innerHTML = `
    <header class="twin-head">
      <h1>내 분신</h1>
      <p>친구에게 보낼 내 분신이에요. 친구는 대결에서 이 파일을 올려 나와 겨뤄요.</p>
    </header>
    <div class="twin-stage">
      <p class="vs-wait" role="status">분신을 부르는 중이에요</p>
    </div>
    <form class="twin-form">
      ${fields(anyCharacter())}
      <button type="submit" class="btn-main">분신 파일 받기</button>
    </form>
  `;
  const form = panel.querySelector('form')!;
  const box = panel.querySelector<HTMLElement>('.twin-stage')!;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    save(run, day, form);
  });

  // The picture is there only while the screen is looked at: a hidden one would hold a 3D picture for nothing.
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let shown: { stage: PodiumStage; canvas: HTMLCanvasElement } | null = null;
  let asked = 0;
  let frame = 0;
  function put(): void {
    cancelAnimationFrame(frame);
    shown?.stage.close();
    shown?.canvas.remove();
    shown = null;
  }
  /** Every change gets a picture of its own, swapped in when it is ready: the one before stays until then. */
  async function dress(): Promise<void> {
    const mine = ++asked;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    box.prepend(canvas);
    let stage: PodiumStage;
    try {
      const { character, shirt, bottom, shoes } = lookOfForm(form);
      stage = await createPodium(
        canvas,
        [{ character, shirt, bottom, shoes }],
        [1],
      );
    } catch (error) {
      // The choices and the file do not need the picture.
      console.error(error);
      canvas.remove();
      return;
    }
    if (mine !== asked) {
      stage.close();
      canvas.remove();
      return;
    }
    put();
    shown = { stage, canvas };
    panel.classList.add('vs-ready');
    const draw = (now: number): void => {
      stage.draw(still ? 0.3 : now / 1000);
      if (!still) frame = requestAnimationFrame(draw);
    };
    draw(performance.now());
  }
  form.addEventListener('change', () => void dress());
  new IntersectionObserver(([{ isIntersecting }]) => {
    if (isIntersecting) void dress();
    else {
      asked++;
      put();
    }
  }).observe(box);
  new ResizeObserver(() => shown?.stage.resize()).observe(box);
  return panel;
}
