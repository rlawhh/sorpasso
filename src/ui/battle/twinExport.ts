import {
  KENNEY_CHARACTERS,
  type KenneyCharacter,
} from '../../outfit/kenneyOutfit';
import { serializeTwinFile, TwinFileError } from '../../parse/twinFile';
import { MINI_BOTTOM, MINI_SHOES } from '../../twin/miniRunner';
import type { Run } from '../course/run';
import { SHIRTS } from '../versus/stage';
import { readLook, writeLook, type TwinLook } from './looks';
import { showCast } from './podiumStage';

export type { TwinLook } from './looks';
import './twinExport.css';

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
const fields = ({
  character: picked,
  shirt,
  bottom,
  shoes,
}: Required<TwinLook>) => `
  <fieldset class="twin-who">
    <legend>캐릭터</legend>
    ${KENNEY_CHARACTERS.map(
      (character) =>
        `<label><input type="radio" name="character" value="${character}"${character === picked ? ' checked' : ''} /><span>${characterName(character)}</span></label>`,
    ).join('')}
  </fieldset>
  <label class="twin-colour">셔츠 색 <input type="color" name="shirt" value="${shirt}" /></label>
  <label class="twin-colour">바지 색 <input type="color" name="bottom" value="${bottom}" /></label>
  <label class="twin-colour">신발 색 <input type="color" name="shoes" value="${shoes}" /></label>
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

/** The twin picked for this record before, or one to start from. */
const lookFor = (id?: string): Required<TwinLook> =>
  (id ? readLook(id) : null) ?? {
    character:
      KENNEY_CHARACTERS[Math.floor(Math.random() * KENNEY_CHARACTERS.length)],
    shirt: SHIRTS[0],
    bottom: MINI_BOTTOM,
    shoes: MINI_SHOES,
  };

/**
 * Asks who my twin is and what it wears on a small sheet, then hands the file to the browser to save. `day` is
 * "2026-12-13".
 */
export function openTwinExport(
  host: HTMLElement,
  run: Run,
  day: string,
  /** The record's id: given, the twin picked for it is shown, and what is picked now is kept for it. */
  id?: string,
): void {
  const dialog = document.createElement('dialog');
  dialog.className = 'twin-export';
  dialog.innerHTML = `
    <form method="dialog">
      <h2>분신 파일 만들기</h2>
      <p>이 기록을 친구에게 보낼 파일로 만들어요. 친구는 대결에서 이 파일을 올리면 돼요.</p>
      ${fields(lookFor(id))}
      <div class="twin-actions">
        <button type="submit" value="cancel" class="btn-plain">취소</button>
        <button type="submit" value="save" class="btn-main">파일 받기</button>
      </div>
    </form>
  `;
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'save') {
      const form = dialog.querySelector('form')!;
      if (id) writeLook(id, lookOfForm(form));
      save(run, day, form);
    }
    dialog.remove();
  });
  host.append(dialog);
  dialog.showModal();
}

/**
 * My twin as a screen of the app: it stands there as it is dressed, and changes as I choose. The same questions as
 * the sheet, and the same file.
 */
export function createTwinPanel(
  run: Run,
  day: string,
  /** The record's id: given, the twin picked for it is shown, and every change is kept for it. */
  id?: string,
): HTMLElement {
  const panel = document.createElement('section');
  panel.className = 'twin-panel';
  panel.innerHTML = `
    <header class="twin-head">
      <h1>내 분신</h1>
      <p>이 기록을 달리는 내 분신이에요. 기록마다 따로 정할 수 있고, 대결에서도 이 모습으로 달려요.</p>
    </header>
    <div class="twin-stage">
      <p class="vs-wait" role="status">분신을 부르는 중이에요</p>
    </div>
    <form class="twin-form">
      ${fields(lookFor(id))}
      <button type="submit" class="btn-main">기록과 분신 함께 내보내기</button>
      <p class="twin-note">파일 하나에 이 기록과 분신이 같이 들어가요. 친구가 대결에서 이 파일을 올리면 나와 겨룰 수 있어요.</p>
    </form>
  `;
  const form = panel.querySelector('form')!;
  const box = panel.querySelector<HTMLElement>('.twin-stage')!;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    save(run, day, form);
  });

  const { refresh } = showCast(box, () => {
    const { character, shirt, bottom, shoes } = lookOfForm(form);
    return { looks: [{ character, shirt, bottom, shoes }], places: [1] };
  });
  form.addEventListener('change', () => {
    if (id) writeLook(id, lookOfForm(form));
    refresh();
  });
  return panel;
}
