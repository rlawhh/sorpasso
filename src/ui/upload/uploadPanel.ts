import './upload.css';
import { baseRecord, MAX_PICK, togglePick } from './pick';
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
/** One picked record is viewed on its own; from two on they are compared. */
const MIN_COMPARE = 2;

export interface UploadPanelOptions {
  /** "기록 보기" (one picked) or "비교하기" (two or more) was pressed. Gets the picked records, newest first. */
  onStart?: (records: UploadedRecord[]) => void;
  /** The picks changed. Gets the base record (newest picked), or null when nothing is picked. */
  onPickChange?: (base: UploadedRecord | null) => void;
}

interface RecordRow {
  line: HTMLElement;
  box: HTMLInputElement;
  tag: HTMLElement;
}

/**
 * The "my records" panel: pick or drop GPX files, see why a file was refused, and pick records:
 * one to view on its own, or up to four to compare. Records live only in this panel for now; saving
 * (IndexedDB) comes with 김재환's store module.
 */
export function createUploadPanel(
  options: UploadPanelOptions = {},
): HTMLElement {
  const panel = document.createElement('section');
  panel.className = 'up-panel';
  panel.innerHTML = `
    <header class="up-head">
      <div class="up-title">
        <h2>기록을 골라요</h2>
        <span class="up-count"></span>
      </div>
      <button type="button" class="up-add">기록 올리기</button>
      <input type="file" multiple accept=".gpx,.fit,.zip" hidden />
    </header>
    <p class="up-hint">최대 4개까지 나란히 비교할 수 있어요. GPX 파일은 여기에 끌어다 놓거나 [기록 올리기]를 눌러요.</p>
    <ul class="up-problems" aria-live="polite"></ul>
    <div class="up-list"></div>
    <button type="button" class="up-start" disabled>기록 보기</button>
    <p class="up-start-hint">1개를 고르면 기록을 보고, 2개 이상 고르면 비교할 수 있어요</p>
    <p class="up-note">기록은 이 브라우저 안에서만 읽어요. 새로고침하면 사라져요 (저장은 준비 중).</p>
  `;
  const count = panel.querySelector<HTMLElement>('.up-count')!;
  const addButton = panel.querySelector<HTMLButtonElement>('.up-add')!;
  const input = panel.querySelector<HTMLInputElement>('input[type="file"]')!;
  const problemList = panel.querySelector<HTMLUListElement>('.up-problems')!;
  const list = panel.querySelector<HTMLDivElement>('.up-list')!;
  const startButton = panel.querySelector<HTMLButtonElement>('.up-start')!;
  const startHint = panel.querySelector<HTMLElement>('.up-start-hint')!;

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
      empty.textContent = '아직 올린 기록이 없어요.';
      list.replaceChildren(empty);
    } else {
      const head = row('div', 'up-th', [
        '기록',
        '출발',
        '시간',
        '거리',
        '페이스',
      ]);
      list.replaceChildren(
        head,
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

  /** Updates checks, the base tag and the button in place, so keyboard focus stays on the checkbox. */
  function showPicks(): void {
    const base = baseRecord(records, picked);
    const full = picked.length >= MAX_PICK;
    for (const [id, { line, box, tag }] of rows) {
      const on = picked.includes(id);
      box.checked = on;
      box.disabled = full && !on;
      line.classList.toggle('up-picked', on);
      line.classList.toggle('up-off', full && !on);
      tag.hidden = base?.id !== id;
    }
    count.innerHTML = `<b>${picked.length}</b> / ${MAX_PICK}`;
    startButton.disabled = picked.length === 0;
    startButton.textContent =
      picked.length >= MIN_COMPARE ? '비교하기' : '기록 보기';
    startHint.hidden = picked.length > 0;
    options.onPickChange?.(base);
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
    options.onStart?.(records.filter((record) => picked.includes(record.id))),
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
  const day = formatDay(record.startMs);
  const line = row('label', '', [
    '',
    formatClock(record.startMs),
    formatDuration(record.endMs - record.startMs),
    NOT_YET,
    NOT_YET,
  ]);

  const box = document.createElement('input');
  box.type = 'checkbox';
  box.className = 'up-box';
  line.querySelector('.up-box')!.replaceWith(box);

  const dayText = document.createElement('b');
  dayText.textContent = day;
  const tag = document.createElement('span');
  tag.className = 'up-tag';
  tag.textContent = '기준';
  const file = document.createElement('small');
  file.textContent = record.fileName;
  line.querySelector('.up-main')!.append(dayText, tag, file);

  for (const cell of Array.from(line.querySelectorAll('.up-c')).slice(2)) {
    (cell as HTMLElement).title = NOT_YET_TITLE;
    cell.classList.add('up-not-yet');
  }
  return { line, box, tag };
}

/** One table line: a checkbox slot, a wide first cell, then number cells. */
function row(
  tag: 'div' | 'label',
  className: string,
  cells: string[],
): HTMLElement {
  const line = document.createElement(tag);
  line.className = `up-row ${className}`.trim();
  const box = document.createElement('span');
  box.className = 'up-box';
  line.append(box);
  cells.forEach((text, index) => {
    const cell = document.createElement('span');
    cell.className = index === 0 ? 'up-main' : 'up-c';
    cell.textContent = text;
    line.append(cell);
  });
  return line;
}
