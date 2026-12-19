import '../upload/upload.css';
import './lineup.css';
import {
  formatDuration,
  readRecordFiles,
  type UploadProblem,
} from '../upload/records';
import {
  formatKm,
  formatPace,
  runTotals,
  type RunTotals,
} from '../upload/totals';
import { parseTwinFile, TwinFileError } from '../../parse/twinFile';
import { trackRun } from '../course/run';
import {
  defaultName,
  lookOf,
  MAX_ENTRANTS,
  type Entrant,
} from './battleScreen';

const HINT =
  '한 사람에 기록 파일(GPX나 FIT)이나 받은 분신 파일 하나씩, 네 명까지 올려요. 내 기록을 먼저 올려 주세요. 코스가 달라도 출발부터 같은 거리끼리 겨뤄요.';
const FULL_MESSAGE = '네 명까지만 함께 달릴 수 있어요.';
const NOTHING_TO_RACE = '움직인 거리가 없는 기록은 겨룰 수 없어요. 빼 주세요.';

export interface LineupPanelOptions {
  /** The main button was pressed with two to four people entered. The names are as typed: empty where none was. */
  onStart?: (entrants: Entrant[]) => void;
  /** Shows a way back with this on it. */
  backTo?: string;
  onBack?: () => void;
}

/**
 * Who runs in a battle: one GPX or FIT file per person, in the order they were put in, each with a name. Nothing is
 * kept after a reload. Files friends export from this app (분신 파일) come in here too, once that format exists.
 */
export function createLineupPanel({
  onStart,
  backTo,
  onBack,
}: LineupPanelOptions = {}): HTMLElement {
  const panel = document.createElement('section');
  panel.className = 'up-panel lu-panel';
  panel.innerHTML = `
    ${backTo ? `<button type="button" class="lu-back btn-plain btn-back">${backTo}</button>` : ''}
    <header class="up-head">
      <h1>누구와 달릴까요?</h1>
      <p class="up-hint">${HINT}</p>
      <button type="button" class="up-add btn-plain">기록 파일 올리기</button>
      <input type="file" multiple accept=".gpx,.fit,.zip,.json" hidden />
    </header>
    <ul class="up-problems" aria-live="polite"></ul>
    <ol class="up-list lu-list"></ol>
    <p class="up-note">기록은 이 브라우저 안에서만 읽어요. 새로고침하면 사라져요.</p>
    <footer class="up-foot">
      <span class="up-count"></span>
      <button type="button" class="up-start btn-main" disabled>대결 시작</button>
    </footer>
  `;
  const find = <T extends HTMLElement>(selector: string) =>
    panel.querySelector<T>(selector)!;
  const input = find<HTMLInputElement>('input[type="file"]');
  const list = find('.lu-list');

  let entrants: Entrant[] = [];

  async function add(files: File[]): Promise<void> {
    const problems: UploadProblem[] = [];
    // One file at a time, so people stand in the order their files were picked.
    for (const file of files) {
      const joining: Entrant[] = [];
      if (file.name.toLowerCase().endsWith('.json')) {
        // A twin file a friend sent. Its parser says what is wrong in words meant for the screen.
        try {
          const twin = parseTwinFile(await file.text());
          joining.push({ name: '', twin, fileName: file.name });
        } catch (error) {
          problems.push({
            fileName: file.name,
            message:
              error instanceof TwinFileError
                ? error.message
                : '파일을 읽지 못했어요.',
          });
        }
      } else {
        const read = await readRecordFiles(
          [file],
          new Set(
            entrants.flatMap((entrant) =>
              'record' in entrant ? [entrant.record.id] : [],
            ),
          ),
        );
        problems.push(...read.problems);
        joining.push(...read.added.map((record) => ({ name: '', record })));
      }
      for (const entrant of joining) {
        if (entrants.length < MAX_ENTRANTS) entrants.push(entrant);
        else problems.push({ fileName: file.name, message: FULL_MESSAGE });
      }
    }
    find('.up-problems').replaceChildren(
      ...problems.map(({ fileName, message }) => {
        const item = document.createElement('li');
        item.textContent = `${fileName}: ${message}`;
        return item;
      }),
    );
    show();
  }

  function show(): void {
    if (entrants.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'up-empty';
      empty.textContent =
        '아직 아무도 없어요. 내 기록과 친구에게 받은 기록 파일을 올려 주세요.';
      list.replaceChildren(empty);
    } else {
      list.replaceChildren(
        ...entrants.map((entrant, lane) =>
          row(entrant, lane, () => {
            entrants = entrants.filter((other) => other !== entrant);
            show();
          }),
        ),
      );
    }
    // A battle goes over the distance everyone has; with someone who never moved there is none.
    const still = entrants.some((entrant) => totalsOf(entrant).metres <= 0);
    find('.up-count').textContent = still
      ? NOTHING_TO_RACE
      : entrants.length
        ? `${entrants.length}명`
        : '';
    find<HTMLButtonElement>('.up-start').disabled =
      entrants.length < 2 || still;
  }

  // Uploads run one after another: a second pick while the first is still reading must see its records.
  let queue = Promise.resolve();
  let pending = 0;
  function enqueue(files: File[]): void {
    if (files.length === 0) return;
    pending++;
    list.setAttribute('aria-busy', 'true');
    queue = queue
      .then(() => add(files))
      .catch((error: unknown) => console.error(error))
      .finally(() => {
        pending--;
        if (pending === 0) list.setAttribute('aria-busy', 'false');
      });
  }

  find('.up-add').addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    enqueue(Array.from(input.files ?? []));
    input.value = ''; // so picking the same file again still fires 'change'
  });
  panel.addEventListener('dragover', (event) => {
    event.preventDefault();
    panel.classList.add('up-dragging');
  });
  panel.addEventListener('dragleave', () =>
    panel.classList.remove('up-dragging'),
  );
  panel.addEventListener('drop', (event) => {
    event.preventDefault();
    panel.classList.remove('up-dragging');
    enqueue(Array.from(event.dataTransfer?.files ?? []));
  });
  find('.up-start').addEventListener('click', () => onStart?.([...entrants]));
  panel.querySelector('.lu-back')?.addEventListener('click', () => onBack?.());

  show();
  return panel;
}

/** Distance, time and pace of what an entrant brought. */
const totalsOf = (entrant: Entrant): RunTotals =>
  'twin' in entrant ? trackRun(entrant.twin.record) : runTotals(entrant.record);

/** One person: the colour of their lane, a name to type, what they ran, and a way out. */
function row(entrant: Entrant, lane: number, leave: () => void): HTMLElement {
  const { metres, seconds, pace } = totalsOf(entrant);
  const line = document.createElement('li');
  line.className = 'lu-row';

  const dot = document.createElement('i');
  dot.style.background = lookOf(entrant, lane).shirt;

  const main = document.createElement('span');
  main.className = 'up-main';
  const name = document.createElement('input');
  name.className = 'lu-name';
  name.maxLength = 10;
  name.value = entrant.name;
  name.placeholder = defaultName(lane);
  name.autocomplete = 'off';
  name.setAttribute('aria-label', `${lane + 1}번 레인 이름`);
  name.addEventListener('input', () => (entrant.name = name.value));
  const file = document.createElement('small');
  file.textContent =
    'twin' in entrant
      ? `${entrant.fileName} · 분신 파일`
      : entrant.record.fileName;
  main.append(name, file);

  const number = (className: string, text: string) => {
    const cell = document.createElement('span');
    cell.className = `up-c ${className}`;
    cell.textContent = text;
    return cell;
  };
  const out = document.createElement('button');
  out.type = 'button';
  out.className = 'lu-leave btn-plain';
  out.textContent = '빼기';
  out.setAttribute('aria-label', `${lane + 1}번 레인 빼기`);
  out.addEventListener('click', leave);

  line.append(
    dot,
    main,
    number('up-distance', formatKm(metres)),
    number('up-pace', formatPace(pace)),
    number('up-time', formatDuration(seconds * 1000)),
    out,
  );
  return line;
}
