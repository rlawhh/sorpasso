import {
  KENNEY_CHARACTERS,
  type KenneyCharacter,
} from '../../outfit/kenneyOutfit';
import { serializeTwinFile, TwinFileError } from '../../parse/twinFile';
import { MINI_BOTTOM, MINI_SHOES } from '../../twin/miniRunner';
import type { Run } from '../course/run';
import { formatKm } from '../upload/totals';
import { SHIRTS } from '../versus/stage';
import {
  PLAIN_PERSON,
  readLook,
  readPerson,
  writeLook,
  writePerson,
  type PersonLook,
  type TwinLook,
} from './looks';
import { showTwin, type Dressed } from './twinStage';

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

type Part = keyof PersonLook;
const PARTS: [Part, string][] = [
  ['shirt', '상의'],
  ['bottom', '하의'],
  ['shoes', '신발'],
];
/** The colours most people mean by their names. Any other is a click further, in the browser's own picker. */
const COLOURS: [string, string][] = [
  ['빨강', SHIRTS[0]],
  ['주황', '#e8843c'],
  ['노랑', '#f2c84b'],
  ['초록', '#4c9a61'],
  ['하늘', '#86c5e6'],
  ['파랑', '#2f65b8'],
  ['보라', '#7d60b4'],
  ['분홍', '#ee9ab4'],
  ['흰색', PLAIN_PERSON.shirt],
  ['검정', PLAIN_PERSON.bottom],
];

/** One row per garment: the simple colours to press, and the picker for an exact one. */
const colourRows = (look: PersonLook) =>
  PARTS.map(
    ([part, name]) => `
  <div class="twin-part" data-part="${part}" role="group" aria-label="${name} 색">
    <p>${name}<span class="twin-named"></span></p>
    <label>직접 고르기<input type="color" name="${part}" value="${look[part]}" aria-label="${name} 색 직접 고르기" /></label>
    <div class="twin-colours">
      ${COLOURS.map(
        ([colour, value]) =>
          `<button type="button" value="${value}" aria-label="${colour}" title="${colour}" style="--colour:${value}"></button>`,
      ).join('')}
    </div>
  </div>`,
  ).join('');

/** The questions about my battle character: who it is and what it wears. */
const characters = (picked: KenneyCharacter) => `
  <fieldset class="twin-who">
    <legend>캐릭터</legend>
    ${(['female', 'male'] as const)
      .map(
        (group) =>
          `<div><b aria-hidden="true">${group === 'female' ? '여자' : '남자'}</b>${KENNEY_CHARACTERS.filter(
            (character) => character.startsWith(group),
          )
            .map(
              (character) =>
                `<label><input type="radio" name="character" value="${character}" aria-label="${characterName(character)}"${character === picked ? ' checked' : ''} /><span>${characterName(character).slice(-1)}</span></label>`,
            )
            .join('')}</div>`,
      )
      .join('')}
  </fieldset>`;

/** What the file will give away, and what came of the button. */
const fineprint = `
  <p class="twin-warning">파일에는 달린 길의 위치가 그대로 들어가요. 집 앞에서 출발했다면 받는 사람이 그곳을 알 수 있어요. 이름과 날짜는 들어가지 않아요.</p>
  <p class="twin-said" role="status"></p>`;

const coloursOf = (form: HTMLFormElement): PersonLook => {
  const of = (part: Part) =>
    form.querySelector<HTMLInputElement>(`input[name="${part}"]`)!.value;
  return { shirt: of('shirt'), bottom: of('bottom'), shoes: of('shoes') };
};
const lookOfForm = (form: HTMLFormElement): Required<TwinLook> => ({
  character: new FormData(form).get('character') as KenneyCharacter,
  ...coloursOf(form),
});

/** Marks which of the simple colours is on, and says its name; another colour is marked at the picker. */
function markColours(form: HTMLFormElement): void {
  for (const row of form.querySelectorAll<HTMLElement>('.twin-part')) {
    const input = row.querySelector('input')!;
    const named = COLOURS.find(([, value]) => value === input.value);
    row.querySelector('.twin-named')!.textContent = named?.[0] ?? '';
    input.classList.toggle('twin-on', !named);
    for (const button of row.querySelectorAll('button'))
      button.setAttribute('aria-pressed', String(button.value === input.value));
  }
}

/**
 * Pressing a simple colour sets the picker beside it, as if it had been picked there: `input` goes out for every
 * colour on the way (the picker sends one for every move in it), `change` once it is settled.
 */
function wireColours(form: HTMLFormElement): void {
  form.addEventListener('click', ({ target }) => {
    const button = (target as Element).closest<HTMLButtonElement>(
      '.twin-colours button',
    );
    if (!button) return;
    const input = button
      .closest('.twin-part')!
      .querySelector<HTMLInputElement>('input')!;
    input.value = button.value;
    for (const type of ['input', 'change'])
      input.dispatchEvent(new Event(type, { bubbles: true }));
  });
  form.addEventListener('input', () => markColours(form));
  form.addEventListener('change', () => markColours(form));
  markColours(form);
}

/** Hands the twin file to the browser to save. `day` goes into the file's name only, so I can tell my files apart. */
function save(
  run: Run,
  day: string,
  form: HTMLFormElement,
  look: TwinLook,
): void {
  // On the screen the outcome is said beside the button. The small sheet has closed by now, so it can only alert.
  const said = form.closest('dialog') ? null : form.querySelector('.twin-said');
  let json: string;
  try {
    json = twinFileOf(run, look);
  } catch (error) {
    // 김재환's writer refuses a run it would not read back (a GPS jump, for one) and says why.
    console.error(error);
    const words =
      error instanceof TwinFileError
        ? `분신 파일을 만들지 못했어요. ${error.message}`
        : '분신 파일을 만들지 못했어요.';
    if (said) said.textContent = words;
    else alert(words);
    return;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob([json], { type: 'application/json' }),
  );
  link.download = `sorpasso-twin-${day}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
  if (said) said.textContent = `${link.download} 파일로 내려받았어요.`;
}

/**
 * The twin picked for this record before, or one to start from. The one to start from follows from the record's
 * id, so a record shows the same twin wherever it is asked about; without an id, any character.
 */
function lookFor(id?: string): Required<TwinLook> {
  const kept = id ? readLook(id) : null;
  if (kept) return kept;
  const number = id
    ? [...id].reduce((sum, sign) => (sum * 31 + sign.charCodeAt(0)) >>> 0, 7)
    : Math.floor(Math.random() * KENNEY_CHARACTERS.length);
  return {
    character: KENNEY_CHARACTERS[number % KENNEY_CHARACTERS.length],
    shirt: SHIRTS[0],
    bottom: PLAIN_PERSON.bottom,
    shoes: PLAIN_PERSON.shirt,
  };
}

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
  const start = lookFor(id);
  const dialog = document.createElement('dialog');
  dialog.className = 'twin-export';
  dialog.innerHTML = `
    <form method="dialog">
      <h2>기록과 분신 내보내기</h2>
      <p>이 기록과 분신을 파일 하나로 만들어요. 친구는 대결에서 이 파일을 올리면 돼요.</p>
      ${characters(start.character)}
      ${colourRows(start)}
      ${fineprint}
      <div class="twin-actions">
        <button type="submit" value="cancel" class="btn-plain">취소</button>
        <button type="submit" value="save" class="btn-main">내보내기</button>
      </div>
    </form>
  `;
  const form = dialog.querySelector('form')!;
  wireColours(form);
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'save') {
      const look = lookOfForm(form);
      if (id) writeLook(id, look);
      save(run, day, form, look);
    }
    dialog.remove();
  });
  host.append(dialog);
  dialog.showModal();
}

type Kind = Dressed['kind'];
/** Which of the two was looked at last: another record opens on the same one. */
let lookedAt: Kind = 'person';

/**
 * My twins as a screen of the app: the human one that runs on home and in comparisons, and the character that runs in
 * battles. One of them stands there as it is dressed and changes with every colour touched; each record keeps the
 * clothes of both. The file made here takes the battle character, as the sheet's does.
 */
export function createTwinPanel(
  run: Run,
  day: string,
  /** The record's id: given, the twins picked for it are shown, and every change is kept for it. */
  id?: string,
): HTMLElement {
  let game = lookFor(id);
  let person = (id && readPerson(id)) || PLAIN_PERSON;
  // What is shown here is what runs in a battle, also for someone who changes nothing.
  if (id && !readLook(id)) writeLook(id, game);
  const panel = document.createElement('section');
  panel.className = 'twin-panel';
  panel.innerHTML = `
    <header class="twin-head">
      <h1>내 분신</h1>
      <p>기록마다 옷을 따로 정할 수 있어요.</p>
    </header>
    <div class="twin-stage" tabindex="0" role="slider" aria-label="분신 돌려 보기" aria-valuemin="0" aria-valuemax="359">
      <p class="twin-far" aria-hidden="true">${formatKm(run.metres)}</p>
      <p class="vs-wait" role="status">분신을 불러오는 중이에요</p>
      <p class="twin-hint">끌어서 돌려 보세요</p>
    </div>
    <form class="twin-form">
      <div class="twin-kinds" role="group" aria-label="꾸밀 아바타">
        <button type="button" value="person"><b>사람 아바타</b>홈과 기록 비교에서 달려요</button>
        <button type="button" value="game"><b>게임 아바타</b>친구와 대결에서 달려요</button>
      </div>
      ${characters(game.character)}
      ${colourRows(person)}
      ${fineprint}
      <button type="submit" class="btn-main">기록과 게임 아바타 내보내기</button>
    </form>
  `;
  const form = panel.querySelector('form')!;
  const box = panel.querySelector<HTMLElement>('.twin-stage')!;
  const kinds = form.querySelectorAll<HTMLButtonElement>('.twin-kinds button');
  const who = form.querySelector<HTMLFieldSetElement>('.twin-who')!;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    save(run, day, form, game);
  });

  let kind = lookedAt;
  const dressed = (): Dressed =>
    kind === 'person' ? { kind, look: person } : { kind, look: game };
  const stage = showTwin(box, dressed());
  /** Puts one of the two on the stage and its clothes into the form. */
  function choose(next: Kind): void {
    kind = lookedAt = next;
    for (const button of kinds)
      button.setAttribute('aria-pressed', String(button.value === kind));
    who.hidden = kind === 'person';
    const look: PersonLook = dressed().look;
    for (const [part] of PARTS)
      form.querySelector<HTMLInputElement>(`input[name="${part}"]`)!.value =
        look[part];
    markColours(form);
    stage.show(dressed());
  }
  for (const button of kinds)
    button.addEventListener('click', () => choose(button.value as Kind));
  wireColours(form);
  const wear = () => {
    if (kind === 'person') person = coloursOf(form);
    else game = lookOfForm(form);
    stage.show(dressed());
  };
  // Every colour on the way is worn at once; only the one it ends at is kept.
  form.addEventListener('input', wear);
  form.addEventListener('change', () => {
    wear();
    if (!id) return;
    if (kind === 'person') writePerson(id, person);
    else writeLook(id, game);
  });
  choose(kind);
  return panel;
}
