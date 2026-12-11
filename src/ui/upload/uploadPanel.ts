import './upload.css';
import {
  formatClock,
  formatDay,
  formatDuration,
  readRecordFiles,
  type UploadedRecord,
  type UploadProblem,
} from './records';

/** Shown until the summary calculation (김재환) gives distance and pace. */
const NOT_YET = '–';
const NOT_YET_TITLE = '거리 계산 준비 중';

/**
 * The "my records" panel: pick or drop GPX files, see why a file was refused, and list what was read.
 * Records live only in this panel for now; saving (IndexedDB) comes with 김재환's store module.
 */
export function createUploadPanel(): HTMLElement {
  const panel = document.createElement('section');
  panel.className = 'up-panel';
  panel.innerHTML = `
    <header class="up-head">
      <h2>내 기록</h2>
      <button type="button" class="up-add">기록 올리기</button>
      <input type="file" multiple accept=".gpx,.fit,.zip" hidden />
    </header>
    <p class="up-hint">GPX 파일을 여기에 끌어다 놓거나 [기록 올리기]를 눌러요.</p>
    <ul class="up-problems" aria-live="polite"></ul>
    <div class="up-list"></div>
    <p class="up-note">기록은 이 브라우저 안에서만 읽어요. 새로고침하면 사라져요 (저장은 준비 중).</p>
  `;
  const addButton = panel.querySelector<HTMLButtonElement>('.up-add')!;
  const input = panel.querySelector<HTMLInputElement>('input[type="file"]')!;
  const problemList = panel.querySelector<HTMLUListElement>('.up-problems')!;
  const list = panel.querySelector<HTMLDivElement>('.up-list')!;

  let records: UploadedRecord[] = [];

  async function add(files: File[]): Promise<void> {
    if (files.length === 0) return;
    const known = new Set(records.map((record) => record.startMs));
    const { added, problems } = await readRecordFiles(files, known);
    records = [...records, ...added].sort((a, b) => b.startMs - a.startMs);
    showProblems(problemList, problems);
    showRecords(list, records);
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

  showRecords(list, records);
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

function showRecords(list: HTMLDivElement, records: UploadedRecord[]): void {
  if (records.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'up-empty';
    empty.textContent = '아직 올린 기록이 없어요.';
    list.replaceChildren(empty);
    return;
  }
  const head = row('up-th', ['기록', '출발', '시간', '거리', '페이스']);
  list.replaceChildren(
    head,
    ...records.map((record) => {
      const line = row('', [
        '',
        formatClock(record.startMs),
        formatDuration(record.endMs - record.startMs),
        NOT_YET,
        NOT_YET,
      ]);
      const main = line.firstElementChild!;
      const day = document.createElement('b');
      day.textContent = formatDay(record.startMs);
      const file = document.createElement('small');
      file.textContent = record.fileName;
      main.append(day, file);
      for (const cell of Array.from(line.children).slice(3)) {
        (cell as HTMLElement).title = NOT_YET_TITLE;
        cell.classList.add('up-not-yet');
      }
      return line;
    }),
  );
}

/** One table line: a wide first cell, then number cells. */
function row(className: string, cells: string[]): HTMLDivElement {
  const line = document.createElement('div');
  line.className = `up-row ${className}`.trim();
  cells.forEach((text, index) => {
    const cell = document.createElement('span');
    cell.className = index === 0 ? 'up-main' : 'up-c';
    cell.textContent = text;
    line.append(cell);
  });
  return line;
}
