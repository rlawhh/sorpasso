import './upload.css';
import { MAX_PICK, togglePick } from './pick';
import {
  formatClock,
  formatDay,
  formatDuration,
  formatLongDay,
  readRecordFiles,
  type UploadedRecord,
  type UploadProblem,
} from './records';
import { routeGlyph } from './routeGlyph';
import { formatKm, formatPace, runTotals } from './totals';

const HINT =
  '하나를 고르면 코스를, 두 개에서 네 개를 고르면 비교해요. GPX나 FIT 파일은 여기에 끌어다 놓아도 돼요.';

const NOTHING_TO_COMPARE = '움직인 거리가 없는 기록은 비교할 수 없어요.';

export interface UploadPanelOptions {
  /** The main button was pressed with one to four records picked. Gets those and all records, newest first. */
  onStart?: (picked: UploadedRecord[], all: UploadedRecord[]) => void;
}

interface RecordRow {
  line: HTMLElement;
  box: HTMLInputElement;
  /** Did GPS see it cover any distance? */
  moved: boolean;
}

/**
 * The "my records" screen: pick or drop GPX or FIT files, see why a file was refused, and pick records:
 * one to view its course, or up to four to compare. Records live only here for now; saving
 * (IndexedDB) comes with 김재환's store module.
 */
export function createUploadPanel(
  options: UploadPanelOptions = {},
): HTMLElement {
  const panel = document.createElement('section');
  panel.className = 'up-panel';
  panel.innerHTML = `
    <header class="up-head">
      <h1>어떤 기록을 볼까요?</h1>
      <p class="up-hint">${HINT}</p>
      <button type="button" class="up-add btn-plain">기록 파일 올리기</button>
      <input type="file" multiple accept=".gpx,.fit,.zip" hidden />
    </header>
    <ul class="up-problems" aria-live="polite"></ul>
    <div class="up-list"></div>
    <p class="up-note">기록은 이 브라우저 안에서만 읽어요. 새로고침하면 사라져요.</p>
    <footer class="up-foot">
      <span class="up-count"></span>
      <button type="button" class="up-start btn-main" disabled></button>
    </footer>
  `;
  const count = panel.querySelector<HTMLElement>('.up-count')!;
  const addButton = panel.querySelector<HTMLButtonElement>('.up-add')!;
  const input = panel.querySelector<HTMLInputElement>('input[type="file"]')!;
  const problemList = panel.querySelector<HTMLUListElement>('.up-problems')!;
  const list = panel.querySelector<HTMLDivElement>('.up-list')!;
  const startButton = panel.querySelector<HTMLButtonElement>('.up-start')!;

  let records: UploadedRecord[] = [];
  let picked: string[] = [];
  let rows = new Map<string, RecordRow>();

  async function add(files: File[]): Promise<void> {
    if (files.length === 0) return;
    const known = new Set(records.map((record) => record.id));
    const { added, problems } = await readRecordFiles(files, known);
    records = [...records, ...added].sort((a, b) => b.startMs - a.startMs);
    showProblems(problemList, problems);
    showRecords();
  }

  function showRecords(): void {
    rows = new Map();
    if (records.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'up-empty';
      empty.textContent =
        '아직 올린 기록이 없어요. 러닝 앱이나 시계에서 내보낸 GPX나 FIT 파일을 올려 주세요.';
      list.replaceChildren(empty);
    } else {
      list.replaceChildren(
        ...records.map((record) => {
          const recordRow = recordLine(record);
          recordRow.box.addEventListener('change', () => {
            picked = togglePick(picked, record.id);
            showPicks();
          });
          rows.set(record.id, recordRow);
          return recordRow.line;
        }),
      );
    }
    showPicks();
  }

  /** Updates checks and the button in place, so keyboard focus stays on the checkbox. */
  function showPicks(): void {
    const full = picked.length >= MAX_PICK;
    for (const [id, { line, box }] of rows) {
      const on = picked.includes(id);
      box.checked = on;
      box.disabled = full && !on;
      line.classList.toggle('up-picked', on);
      line.classList.toggle('up-off', full && !on);
    }
    const chosen = records.filter((record) => picked.includes(record.id));
    // Runs are compared over the distance they share; with one that never moved there is none.
    const still =
      chosen.length > 1 && chosen.some((record) => !rows.get(record.id)?.moved);
    count.textContent = still
      ? NOTHING_TO_COMPARE
      : chosen.map((record) => formatDay(record.startMs)).join(', ');
    startButton.disabled = picked.length === 0 || still;
    startButton.textContent =
      picked.length > 1 ? `${picked.length}개 비교하기` : '코스 보기';
  }

  // Uploads run one after another: a second pick while the first is still reading must see its records,
  // or the same run would be added twice. The list is aria-busy while files are being read.
  let queue = Promise.resolve();
  let pending = 0;
  function enqueue(files: File[]): void {
    pending++;
    list.setAttribute('aria-busy', 'true');
    queue = queue
      .then(() => add(files))
      .catch((error: unknown) => {
        console.error(error);
      })
      .finally(() => {
        pending--;
        if (pending === 0) list.setAttribute('aria-busy', 'false');
      });
  }

  addButton.addEventListener('click', () => input.click());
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

  startButton.addEventListener('click', () =>
    options.onStart?.(
      records.filter((record) => picked.includes(record.id)),
      records,
    ),
  );

  showRecords();
  return panel;
}

function showProblems(list: HTMLUListElement, problems: UploadProblem[]): void {
  list.replaceChildren(
    ...problems.map(({ fileName, message }) => {
      const item = document.createElement('li');
      item.textContent = `${fileName}: ${message}`;
      return item;
    }),
  );
}

/** A record line is a label, so clicking anywhere on it ticks its checkbox. */
function recordLine(record: UploadedRecord): RecordRow {
  const { metres, seconds, pace } = runTotals(record);
  const line = document.createElement('label');
  line.className = 'up-row';

  const box = document.createElement('input');
  box.type = 'checkbox';
  box.className = 'up-box';
  const tick = document.createElement('span');
  tick.className = 'up-tick';

  const main = document.createElement('span');
  main.className = 'up-main';
  const day = document.createElement('b');
  day.textContent = formatLongDay(record.startMs);
  const file = document.createElement('small');
  file.textContent = `${formatClock(record.startMs)}, ${record.fileName}`;
  main.append(day, file);

  const number = (className: string, text: string) => {
    const cell = document.createElement('span');
    cell.className = `up-c ${className}`;
    cell.textContent = text;
    return cell;
  };
  line.append(
    box,
    tick,
    routeGlyph(record),
    main,
    number('up-distance', formatKm(metres)),
    number('up-pace', formatPace(pace)),
    number('up-time', formatDuration(seconds * 1000)),
  );
  return { line, box, moved: metres > 0 };
}
